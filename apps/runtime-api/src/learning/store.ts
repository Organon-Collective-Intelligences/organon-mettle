import { randomUUID } from "node:crypto";
import { practiceSessionSchema } from "@organon/experience-contracts";
import type {
  PracticeRun,
  PracticeSession,
  PracticeTurn,
  SourcePackage,
} from "@organon/experience-contracts";
import type { DB } from "../db.ts";
import type { Context } from "../db.ts";
import { authoriseSource, LearningError, hashDefinition } from "./source.ts";
import type { LearningScope } from "./source.ts";
import { checkSession } from "./runtime.ts";
import { subscriptionPlanCatalog } from "@organon/account-contracts";
export type Transaction = <T>(
  context: Context,
  work: (db: DB) => Promise<T>,
) => Promise<T>;
export interface LearningStore {
  scope(actor: string, demoEnabled: boolean): Promise<LearningScope>;
  create(
    actor: string,
    requestId: string,
    requestHash: string,
    session: PracticeSession,
  ): Promise<PracticeSession>;
  get(actor: string, app: string, id: string): Promise<PracticeSession>;
  list(actor: string, app: string): Promise<PracticeSession[]>;
  begin(
    actor: string,
    app: string,
    id: string,
    turn: PracticeTurn,
  ): Promise<{ session: PracticeSession; run: PracticeRun; replay: boolean }>;
  finish(
    actor: string,
    app: string,
    id: string,
    runId: string,
    message: PracticeSession["messages"][number],
    route: Omit<PracticeRun, "id" | "status" | "code">,
    handoff: boolean,
    source: SourcePackage,
    demoEnabled: boolean,
  ): Promise<PracticeSession>;
  stop(
    actor: string,
    app: string,
    id: string,
    runId: string,
    code: string,
  ): Promise<PracticeSession>;
  remove(actor: string, app: string, id: string): Promise<void>;
}
function runFromRow(row: Record<string, unknown>): PracticeRun {
  return {
    id: row.id as string,
    status: row.status as PracticeRun["status"],
    code: row.code as string | null,
    provider: row.provider as string,
    model: row.model as string,
    endpoint: row.endpoint as string | null,
    inferenceRegion: (row.inference_region as "eu" | null) ?? null,
    providerRequestId: row.provider_request_id as string | null,
    inputTokens: row.input_tokens as number | null,
    outputTokens: row.output_tokens as number | null,
  };
}
export function createLearningStore(transaction: Transaction): LearningStore {
  async function read(
    db: DB,
    app: string,
    id: string,
    lock = false,
  ): Promise<PracticeSession> {
    const record = await db.query(
      `SELECT state FROM learning.conversations WHERE id=$1 AND app_id=$2 AND expires_at>now()${lock ? " FOR UPDATE" : ""}`,
      [id, app],
    );
    if (!record.rowCount)
      throw new LearningError(
        "CONVERSATION_NOT_FOUND",
        "This conversation is unavailable.",
        404,
      );
    await db.query(
      "UPDATE learning.runs SET status='failed',code='RUN_INTERRUPTED' WHERE conversation_id=$1 AND status='running' AND deadline<=now()",
      [id],
    );
    await db.query(
      "UPDATE accounts.learning_usage SET status='released',tokens=0 WHERE status='reserved' AND run_id IN (SELECT id FROM learning.runs WHERE conversation_id=$1 AND code='RUN_INTERRUPTED')",
      [id],
    );
    const runs = await db.query(
      "SELECT * FROM learning.runs WHERE conversation_id=$1 ORDER BY created_at,id",
      [id],
    );
    return practiceSessionSchema.parse({
      ...record.rows[0].state,
      runs: runs.rows.map(runFromRow),
    });
  }
  const store: LearningStore = {
    scope: (actor, demoEnabled) =>
      transaction({ actor }, async (db) => ({
        actorId: actor,
        demoEnabled,
        organisationIds: (
          await db.query(
            "SELECT organisation_id FROM accounts.memberships WHERE person_id=$1",
            [actor],
          )
        ).rows.map((row) => row.organisation_id),
      })),
    create: (actor, requestId, requestHash, session) =>
      transaction({ actor }, async (db) => {
        await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          actor,
        ]);
        const previous = await db.query(
          "SELECT id FROM learning.conversations WHERE owner_id=$1 AND app_id=$2 AND request_id=$3",
          [actor, session.appId, requestId],
        );
        const count = await db.query(
          "SELECT count(*)::int AS n FROM learning.conversations WHERE created_at>now()-interval '1 day'",
        );
        if (!previous.rowCount && count.rows[0].n >= 50)
          throw new LearningError(
            "DAILY_LIMIT",
            "The daily practice limit has been reached.",
            429,
          );
        await db.query(
          "INSERT INTO learning.conversations(id,owner_id,app_id,request_id,request_hash,state,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(owner_id,app_id,request_id) DO NOTHING",
          [
            session.id,
            actor,
            session.appId,
            requestId,
            requestHash,
            JSON.stringify({ ...session, runs: [] }),
            session.expiresAt,
          ],
        );
        const prior = (
          await db.query(
            "SELECT id,request_hash FROM learning.conversations WHERE owner_id=$1 AND app_id=$2 AND request_id=$3",
            [actor, session.appId, requestId],
          )
        ).rows[0];
        if (prior.request_hash !== requestHash)
          throw new LearningError(
            "IDEMPOTENCY_CONFLICT",
            "This request identifier was already used for another action.",
            409,
          );
        if (prior.id === session.id) {
          const opening = session.messages[0]!;
          await db.query(
            "INSERT INTO learning.runs(id,owner_id,app_id,conversation_id,request_id,request_hash,input_text,status,provider,model) VALUES($1,$2,$3,$4,$5,$6,'','completed','reference','authored-opening-v1')",
            [
              opening.runId,
              actor,
              session.appId,
              session.id,
              requestId,
              requestHash,
            ],
          );
          await db.query(
            "INSERT INTO accounts.audit_events(actor_id,action,target_id) VALUES($1,'learning.conversation.created',$2)",
            [actor, session.id],
          );
        }
        return read(db, session.appId, prior.id);
      }),
    get: (actor, app, id) => transaction({ actor }, (db) => read(db, app, id)),
    list: (actor, app) =>
      transaction({ actor }, async (db) => {
        const rows = await db.query(
          "SELECT id FROM learning.conversations WHERE app_id=$1 AND expires_at>now() ORDER BY created_at DESC LIMIT 5",
          [app],
        );
        return Promise.all(rows.rows.map((row) => read(db, app, row.id)));
      }),
    begin: (actor, app, id, turn) =>
      transaction({ actor }, async (db) => {
        await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          actor,
        ]);
        let session = await read(db, app, id, true);
        await db.query(
          "UPDATE learning.runs SET status='failed',code='RUN_INTERRUPTED' WHERE conversation_id=$1 AND status='running' AND deadline<=now()",
          [id],
        );
        const prior = (
          await db.query(
            "SELECT * FROM learning.runs WHERE conversation_id=$1 AND request_id=$2",
            [id, turn.requestId],
          )
        ).rows[0];
        if (prior) {
          if (prior.request_hash !== hashDefinition(turn))
            throw new LearningError(
              "IDEMPOTENCY_CONFLICT",
              "This request identifier was already used for another message.",
              409,
            );
          if (prior.status === "running")
            throw new LearningError(
              "RUN_IN_PROGRESS",
              "A reply is still being prepared. Resume the conversation shortly.",
              409,
            );
          return {
            session: await read(db, app, id),
            run: runFromRow(prior),
            replay: true,
          };
        }
        const daily = await db.query(
          "SELECT count(*)::int AS n FROM learning.runs WHERE created_at>now()-interval '1 day'",
        );
        if (daily.rows[0].n >= 100)
          throw new LearningError(
            "DAILY_LIMIT",
            "The daily learning-run limit has been reached.",
            429,
          );
        if (turn.expectedTurns !== undefined && turn.expectedTurns !== session.turns)
          throw new LearningError("STALE_PRACTICE", "The practice changed. Resume it before replying.", 409);
        if (session.messages.some((message) => message.practiceEnd))
          throw new LearningError("PRACTICE_FINISHED", "Start a new practice to try again.", 409);
        if ((!turn.finish && session.turns >= 8) || session.runs.length >= 20)
          throw new LearningError(
            "TURN_LIMIT",
            "This practice has reached its limit. Start a new session.",
            409,
          );
        const selectedPlan = (
          await db.query(
            "SELECT plan_code,sponsor_org_id FROM accounts.plan_selections WHERE person_id=$1",
            [actor],
          )
        ).rows[0];
        const planCode = (selectedPlan?.plan_code ??
          "care-worker-direct") as keyof typeof subscriptionPlanCatalog;
        const plan = subscriptionPlanCatalog[planCode];
        const reserveTokens = turn.finish ? 0 : Math.max(1, Math.ceil(turn.text.length / 4)) + 1024;
        if (selectedPlan?.sponsor_org_id)
          await db.query(
            "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            [`workspace:${selectedPlan.sponsor_org_id}`],
          );
        const personalUsage = (
          await db.query(
            "SELECT COALESCE(sum(tokens) FILTER(WHERE created_at>=now()-interval '5 hours'),0)::bigint AS five_hour,COALESCE(sum(tokens) FILTER(WHERE created_at>=now()-interval '7 days'),0)::bigint AS week,COALESCE(sum(tokens) FILTER(WHERE created_at>=now()-interval '30 days'),0)::bigint AS month FROM accounts.learning_usage WHERE person_id=$1 AND status<>'released'",
            [actor],
          )
        ).rows[0];
        if (
          Number(personalUsage.five_hour) + reserveTokens >
          plan.fiveHourTokens
        )
          throw new LearningError(
            "LEARNING_BUDGET_5H",
            "Your rolling five-hour learning token budget is used. It will refresh as older activity leaves the window.",
            429,
          );
        if (Number(personalUsage.week) + reserveTokens > plan.weeklyTokens)
          throw new LearningError(
            "LEARNING_BUDGET_WEEK",
            "Your rolling weekly learning token budget is used. It will refresh as older activity leaves the window.",
            429,
          );
        if (Number(personalUsage.month) + reserveTokens > plan.includedTokens)
          throw new LearningError(
            "LEARNING_BUDGET_MONTH",
            "Your monthly learning token allowance is used. Choose a larger plan or wait for the rolling month to refresh.",
            429,
          );
        if (selectedPlan?.sponsor_org_id) {
          const orgPlan = (
            await db.query(
              "SELECT plan_code FROM accounts.plan_selections WHERE organisation_id=$1",
              [selectedPlan.sponsor_org_id],
            )
          ).rows[0];
          if (!orgPlan)
            throw new LearningError(
              "WORKSPACE_BUDGET_UNAVAILABLE",
              "Your sponsoring organisation's learning budget is unavailable. Contact its administrator.",
              429,
            );
          const orgLimits =
            subscriptionPlanCatalog[
              orgPlan.plan_code as keyof typeof subscriptionPlanCatalog
            ];
          const orgUsage = (
            await db.query(
              "SELECT COALESCE(sum(tokens) FILTER(WHERE created_at>=now()-interval '5 hours'),0)::bigint AS five_hour,COALESCE(sum(tokens) FILTER(WHERE created_at>=now()-interval '7 days'),0)::bigint AS week,COALESCE(sum(tokens) FILTER(WHERE created_at>=now()-interval '30 days'),0)::bigint AS month FROM accounts.learning_usage WHERE organisation_id=$1 AND status<>'released'",
              [selectedPlan.sponsor_org_id],
            )
          ).rows[0];
          if (
            Number(orgUsage.five_hour) + reserveTokens >
            orgLimits.fiveHourTokens
          )
            throw new LearningError(
              "WORKSPACE_BUDGET_5H",
              "Your care home's five-hour learning pool has been used. Please contact your manager.",
              429,
            );
          if (Number(orgUsage.week) + reserveTokens > orgLimits.weeklyTokens)
            throw new LearningError(
              "WORKSPACE_BUDGET_WEEK",
              "Your care home's weekly learning pool has been used. Please contact your manager.",
              429,
            );
          if (Number(orgUsage.month) + reserveTokens > orgLimits.includedTokens)
            throw new LearningError(
              "WORKSPACE_BUDGET_MONTH",
              "Your care home's monthly learning pool has been used. Please contact your manager.",
              429,
            );
        }
        if (
          (
            await db.query(
              "SELECT 1 FROM learning.runs WHERE conversation_id=$1 AND status='running'",
              [id],
            )
          ).rowCount
        )
          throw new LearningError(
            "RUN_IN_PROGRESS",
            "Wait for the current reply or cancel it first.",
            409,
          );
        const runId = randomUUID();
        const result = await db.query(
          "INSERT INTO learning.runs(id,owner_id,app_id,conversation_id,request_id,request_hash,input_text,status,provider) VALUES($1,$2,$3,$4,$5,$6,$7,'running',$8) RETURNING *",
          [
            runId,
            actor,
            app,
            id,
            turn.requestId,
            hashDefinition(turn),
            turn.text,
            turn.provider,
          ],
        );
        await db.query(
          "INSERT INTO accounts.learning_usage(person_id,organisation_id,run_id,tokens,estimated,status,app_id) VALUES($1,$2,$3,$4,true,'reserved',$5)",
          [actor, selectedPlan?.sponsor_org_id ?? null, runId, reserveTokens, app],
        );
        if (!turn.finish) session = {
          ...session,
          messages: [
            ...session.messages,
            {
              id: randomUUID(),
              role: "user",
              speaker: "learner",
              text: turn.text,
              runId,
              citation: null,
              adapted: false,
            },
          ],
        };
        // Successful and failed attempts share the 20-run bound; preserve their transcript.
        await db.query(
          "UPDATE learning.conversations SET state=$2 WHERE id=$1",
          [id, JSON.stringify({ ...session, runs: [] })],
        );
        return { session, run: runFromRow(result.rows[0]), replay: false };
      }),
    finish: (
      actor,
      app,
      id,
      runId,
      message,
      route,
      handoff,
      source,
      demoEnabled,
    ) =>
      transaction({ actor }, async (db) => {
        const session = await read(db, app, id, true);
        const memberships = await db.query(
          "SELECT organisation_id FROM accounts.memberships WHERE person_id=$1 FOR SHARE",
          [actor],
        );
        const scope = {
          actorId: actor,
          demoEnabled,
          organisationIds: memberships.rows.map(
            (row) => row.organisation_id as string,
          ),
        };
        authoriseSource(source, app, scope);
        checkSession(session, source, app, scope);
        const updated = await db.query(
          "UPDATE learning.runs SET status=$3,provider=$4,model=$5,endpoint=$6,provider_request_id=$7,input_tokens=$8,output_tokens=$9,inference_region=$10 WHERE id=$1 AND conversation_id=$2 AND status='running' AND deadline>now()",
          [
            runId,
            id,
            handoff ? "awaiting_human" : "completed",
            route.provider,
            route.model,
            route.endpoint,
            route.providerRequestId,
            route.inputTokens,
            route.outputTokens,
            route.inferenceRegion ?? null,
          ],
        );
        if (!updated.rowCount)
          throw new LearningError(
            "RUN_STOPPED",
            "This run was cancelled or interrupted. Resume the conversation.",
            409,
          );
        const lastLearnerMessage = [...session.messages]
          .reverse()
          .find((item) => item.speaker === "learner");
        const estimatedInput = Math.max(
          1,
          Math.ceil((lastLearnerMessage?.text.length ?? 0) / 4),
        );
        const estimatedOutput = Math.max(1, Math.ceil(message.text.length / 4));
        const inputTokens = route.inputTokens ?? estimatedInput;
        const outputTokens = route.outputTokens ?? estimatedOutput;
        const committedUsage = await db.query(
          "UPDATE accounts.learning_usage SET tokens=$2,estimated=$3,status='committed',outcome=$5 WHERE run_id=$1 AND person_id=$4 AND status='reserved'",
          [
            runId,
            inputTokens + outputTokens,
            route.inputTokens === null || route.outputTokens === null,
            actor,
            handoff ? "awaiting_human" : "completed",
          ],
        );
        if (!committedUsage.rowCount)
          throw new LearningError(
            "USAGE_RESERVATION_LOST",
            "This learning turn could not be added to your token budget. Please retry.",
            409,
          );
        await db.query(
          "UPDATE learning.conversations SET state=$2 WHERE id=$1",
          [
            id,
            JSON.stringify({
              ...session,
              turns: session.turns + (message.practiceEnd === "finished" ? 0 : 1),
              messages: [...session.messages, message],
              runs: [],
            }),
          ],
        );
        await db.query(
          "INSERT INTO accounts.audit_events(actor_id,action,target_id) VALUES($1,$2,$3)",
          [
            actor,
            handoff ? "learning.handoff" : "learning.run.completed",
            runId,
          ],
        );
        return read(db, app, id);
      }),
    stop: (actor, app, id, runId, code) =>
      transaction({ actor }, async (db) => {
        await read(db, app, id, true);
        await db.query(
          "UPDATE learning.runs SET status=$3,code=$4 WHERE id=$1 AND conversation_id=$2 AND status='running'",
          [runId, id, code === "CANCELLED" ? "cancelled" : "failed", code],
        );
        await db.query(
          "UPDATE accounts.learning_usage SET status='released',tokens=0 WHERE run_id=$1 AND status='reserved'",
          [runId],
        );
        return read(db, app, id);
      }),
    remove: (actor, app, id) =>
      transaction({ actor }, async (db) => {
        await read(db, app, id, true);
        await db.query(
          "DELETE FROM learning.conversations WHERE id=$1 AND app_id=$2",
          [id, app],
        );
        await db.query(
          "INSERT INTO accounts.audit_events(actor_id,action,target_id) VALUES($1,'learning.conversation.deleted',$2)",
          [actor, id],
        );
      }),
  };
  return store;
}
