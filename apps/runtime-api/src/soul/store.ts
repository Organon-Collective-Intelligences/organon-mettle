import { randomUUID } from "node:crypto";
import type { Context, DB } from "../db.ts";
import type {
  ExperienceEvent,
  SoulSessionView,
} from "@organon/experience-contracts";
import { soulSessionViewSchema, villageFeedbackSchema } from "@organon/experience-contracts";
import { startRecord, advanceRecord, digest, SoulError, usesCareConversation, usesEmergencePreview, continuesCareConversation } from "./service.ts";
import type { SoulRecord } from "./service.ts";
import { researchWithDb } from "../care-research/research.ts";
import type { Research } from "../care-research/research.ts";
import { fixtureAgeingDependencies } from "./ageing-fixture.ts";
import { liveAgeingDependencies, type AgeingDependencies, type AgeingModelRoute } from "./ageing.ts";
import { createLocalAgeingResearch, retrieveAgeingPages } from "../care-research/ageing-evidence.ts";
type Transaction = <T>(
  context: Context,
  work: (db: DB) => Promise<T>,
) => Promise<T>;
export interface SoulStore {
  start(
    owner: string,
    app: SoulSessionView["document"]["applicationId"],
    input: string,
    requestId: string,
    liveConversation?: true,
    judgementLoop?: "village-v1" | "ageing-v1",
    modelRoute?: AgeingModelRoute,
  ): Promise<SoulSessionView>;
  get(owner: string, app: string, id: string): Promise<SoulSessionView>;
  event(
    owner: string,
    app: string,
    id: string,
    event: ExperienceEvent,
  ): Promise<SoulSessionView>;
  remove(owner: string, app: string, id: string): Promise<void>;
}
export function createSoulStore(
  transaction: Transaction,
  researchFactory: (db: DB) => Research = researchWithDb,
  ageing: AgeingDependencies = process.env.SOUL_AGEING_FIXTURE === "1"
    ? fixtureAgeingDependencies : liveAgeingDependencies,
): SoulStore {
  function ageingWithResearch(context: Context): AgeingDependencies {
    if (ageing.fixture || ageing.researchLocal) return ageing;
    return {
      ...ageing,
      researchLocal: createLocalAgeingResearch((area, query) =>
        transaction(context, (db) => retrieveAgeingPages(db, area, query))),
    };
  }
  async function row(db: DB, app: string, id: string) {
    const record = (
      await db.query(
        "SELECT state,view FROM soul.sessions WHERE id=$1 AND app_id=$2 AND expires_at>now() FOR UPDATE",
        [id, app],
      )
    ).rows[0] as SoulRecord | undefined;
    if (!record)
      throw new SoulError(
        "NOT_FOUND",
        "This experience is unavailable or expired.",
        404,
      );
    return record;
  }
  const pending = new Map<string, { hash: string; result: Promise<SoulSessionView>; controller: AbortController; session?: string }>();

  async function once(key: string, hash: string, session: string | undefined, work: (signal: AbortSignal) => Promise<SoulSessionView>) {
    const previous = pending.get(key);
    if (previous) {
      if (previous.hash !== hash)
        throw new SoulError("REQUEST_CONFLICT", "Use a new identifier for different input.", 409);
      return { ...await previous.result, idempotentReplay: true };
    }
    const controller = new AbortController();
    const result = work(controller.signal);
    pending.set(key, { hash, result, controller, session });
    try {
      return await result;
    } finally {
      pending.delete(key);
    }
  }

  async function claim(db: DB, owner: string, key: string, hash: string) {
    const lease = randomUUID();
    const { rowCount } = await db.query(
      `INSERT INTO soul.ageing_turns (owner_id,run_key,request_hash,lease_id,expires_at)
       VALUES ($1,$2,$3,$4,now()+interval '50 seconds')
       ON CONFLICT (owner_id,run_key) DO UPDATE
       SET request_hash=excluded.request_hash,lease_id=excluded.lease_id,expires_at=excluded.expires_at
       WHERE soul.ageing_turns.expires_at<=now()`,
      [owner, key, hash, lease],
    );
    if (rowCount) return lease;
    const { rows } = await db.query(
      "SELECT request_hash FROM soul.ageing_turns WHERE owner_id=$1 AND run_key=$2",
      [owner, key],
    );
    if (rows[0]?.request_hash !== hash)
      throw new SoulError("REQUEST_CONFLICT", "Use a new identifier for different input.", 409);
    throw new SoulError("TURN_IN_PROGRESS", "This turn is still running. Retry shortly.", 409);
  }

  async function release(db: DB, owner: string, key: string, lease: string) {
    const result = await db.query(
      "DELETE FROM soul.ageing_turns WHERE owner_id=$1 AND run_key=$2 AND lease_id=$3",
      [owner, key, lease],
    );
    return Boolean(result.rowCount);
  }

  async function finishLease(db: DB, owner: string, key: string, lease: string) {
    if (!await release(db, owner, key, lease))
      throw new SoulError("STALE_REVISION", "This turn is no longer current.", 409);
  }

  async function checkStart(db: DB, owner: string, app: string, requestId: string, hash: string) {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      `soul:${owner}`,
    ]);
    const existing = (
      await db.query(
        "SELECT request_hash,view,expires_at>now() AS active FROM soul.sessions WHERE owner_id=$1 AND app_id=$2 AND request_id=$3",
        [owner, app, requestId],
      )
    ).rows[0];
    if (existing) {
      if (existing.request_hash !== hash)
        throw new SoulError(
          "REQUEST_CONFLICT",
          "Use a new request for different input.",
          409,
        );
      if (!existing.active)
        throw new SoulError("EXPIRED", "Start a new experience.", 410);
      return {
        ...soulSessionViewSchema.parse(existing.view),
        idempotentReplay: true,
      };
    }
    const count = (
      await db.query(
        "SELECT count(*)::int AS n FROM soul.sessions WHERE owner_id=$1 AND created_at>now()-interval '1 day'",
        [owner],
      )
    ).rows[0].n;
    if (count >= 50)
      throw new SoulError(
        "SESSION_LIMIT",
        "The daily demonstration limit has been reached.",
        429,
      );
  }

  async function saveStart(db: DB, owner: string, app: string, requestId: string, hash: string, record: SoulRecord) {
    await db.query(
      "INSERT INTO soul.sessions(id,owner_id,app_id,request_id,request_hash,state,view,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
      [
        record.view.id,
        owner,
        app,
        requestId,
        hash,
        JSON.stringify(record.state),
        JSON.stringify(record.view),
        record.view.expiresAt,
      ],
    );
    return record.view;
  }

  async function checkEvent(db: DB, id: string, event: ExperienceEvent, hash: string) {
    const prior = (
      await db.query(
        "SELECT request_hash,result FROM soul.events WHERE session_id=$1 AND event_id=$2",
        [id, event.eventId],
      )
    ).rows[0];
    if (prior) {
      if (prior.request_hash !== hash)
        throw new SoulError(
          "EVENT_CONFLICT",
          "This event identifier has already been used.",
          409,
        );
      return {
        ...soulSessionViewSchema.parse(prior.result),
        idempotentReplay: true,
      };
    }
    if (
      (
        await db.query(
          "SELECT count(*)::int AS n FROM soul.events WHERE session_id=$1",
          [id],
        )
      ).rows[0].n >= 40
    )
      throw new SoulError(
        "EVENT_LIMIT",
        "Start a new demonstration to continue.",
        429,
      );
  }

  async function saveEvent(db: DB, owner: string, app: string, id: string, event: ExperienceEvent, hash: string, record: SoulRecord, next: SoulRecord) {
    const before = record.view.document.blocks.find((block) => block.type === "village_enquiry");
    const after = next.view.document.blocks.find((block) => block.type === "village_enquiry");
    const protocolBlock = next.view.document.blocks.find((block) => block.type === "judgement_protocol");
    const protocol = after?.props.protocol ?? protocolBlock?.props;
    const feedback = before?.props.feedbackActionId === event.actionId && after?.props.feedback
      ? villageFeedbackSchema.parse(after.props.feedback) : undefined;
    await db.query(
      "UPDATE soul.sessions SET state=$2,view=$3 WHERE id=$1",
      [id, JSON.stringify(next.state), JSON.stringify(next.view)],
    );
    await db.query(
      "INSERT INTO soul.events(session_id,owner_id,app_id,event_id,request_hash,result,trace) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [
        id,
        owner,
        app,
        event.eventId,
        hash,
        JSON.stringify(next.view),
        JSON.stringify({
          revision: next.view.document.revision,
          offered: record.state.offeredChoiceIds,
          chosen: next.state.chosenChoiceIds,
          strategy: next.view.decision.strategy,
          capabilities: next.view.decision.capabilities,
          ...(after ? { activity: after.props.activity, topic: after.props.topic ?? "daily-life" } : {}),
          ...(protocol ? { protocol } : {}),
          ...(next.state.ageingEnquiry?.models ? { ageingModels: next.state.ageingEnquiry.models } : {}),
          ...(feedback ? { feedback, reviewedRevision: record.view.document.revision } : {}),
          ...(record.state.uc00?.liveContext
            ? {
                offeredProposals:
                  record.state.uc00.liveContext.proposals.map(
                    ({ id, agent, model }) => ({ id, agent, model }),
                  ),
                selectedProposal:
                  record.state.uc00.liveContext.proposals.find(
                    ({ id }) => id === event.actionId,
                  )?.id,
              }
            : {}),
          action: record.view.document.allowedActions.find(
            (x) => x.id === event.actionId,
          )?.kind,
        }),
      ],
    );
    return next.view;
  }

  return {
    start(owner, app, input, requestId, liveConversation, judgementLoop, modelRoute) {
      const hash = digest({
        input, app,
        ...(liveConversation ? { liveConversation } : {}),
        ...(judgementLoop ? { judgementLoop } : {}),
        ...(modelRoute ? { modelRoute } : {}),
      });
      const context = { actor: owner };
      if (usesEmergencePreview(liveConversation, judgementLoop) || usesCareConversation(app, liveConversation, judgementLoop)) {
        const key = `start:${requestId}`;
        return once(`${owner}:${key}`, hash, undefined, async (signal) => {
          const prepared = await transaction(context, async (db) => {
            const replay = await checkStart(db, owner, app, requestId, hash);
            return replay ? { replay } : { lease: await claim(db, owner, key, hash) };
          });
          if (prepared.replay) return prepared.replay;
          const lease = prepared.lease!;
          try {
            const record = await startRecord(owner, app, input, liveConversation, judgementLoop, undefined, ageingWithResearch(context), modelRoute, signal);
            return await transaction(context, async (db) => {
              const replay = await checkStart(db, owner, app, requestId, hash);
              await finishLease(db, owner, key, lease);
              return replay ?? saveStart(db, owner, app, requestId, hash, record);
            });
          } catch (error) {
            await transaction(context, (db) => release(db, owner, key, lease));
            throw error;
          }
        });
      }
      return transaction(context, async (db) => {
        const existing = await checkStart(db, owner, app, requestId, hash);
        if (existing) return existing;
        const record = await startRecord(owner, app, input, liveConversation, judgementLoop, researchFactory(db));
        return saveStart(db, owner, app, requestId, hash, record);
      });
    },
    get(owner, app, id) {
      return transaction({ actor: owner }, async (db) =>
        soulSessionViewSchema.parse((await row(db, app, id)).view),
      );
    },
    async event(owner, app, id, event) {
      const context = { actor: owner };
      const hash = digest(event);
      const initial = await transaction(context, async (db) => {
        const record = await row(db, app, id);
        const replay = await checkEvent(db, id, event, hash);
        if (replay) return { view: replay };
        if (record.state.emergence || record.state.ageingEnquiry || continuesCareConversation(record, event)) return { record };
        const next = await advanceRecord(owner, record, event, researchFactory(db));
        return { view: await saveEvent(db, owner, app, id, event, hash, record, next) };
      });
      if (initial.view) return initial.view;
      const key = initial.record.state.emergence ? `event:${id}:revision:${event.revision}` : `event:${id}:${event.eventId}`;
      return once(`${owner}:${key}`, hash, id, async (signal) => {
        const prepared = await transaction(context, async (db) => {
          const current = await row(db, app, id);
          const replay = await checkEvent(db, id, event, hash);
          if (replay) return { replay };
          if (current.view.document.revision !== event.revision)
            throw new SoulError("STALE_REVISION", "This experience changed. Reload it before choosing again.", 409);
          return { current, lease: await claim(db, owner, key, hash) };
        });
        if (prepared.replay) return prepared.replay;
        const { current: record, lease } = prepared;
        if (!record || !lease) throw new Error("Prepared ageing-well turn is incomplete.");
        try {
          const next = await advanceRecord(owner, record, event, undefined, ageingWithResearch(context), signal);
          const view = await transaction(context, async (db) => {
            const current = await row(db, app, id);
            const replay = await checkEvent(db, id, event, hash);
            if (!replay && current.view.document.revision !== event.revision)
              throw new SoulError("STALE_REVISION", "This experience changed. Reload it before choosing again.", 409);
            await finishLease(db, owner, key, lease);
            return replay ?? saveEvent(db, owner, app, id, event, hash, current, next);
          });
          if (next.state.stopped || next.state.urgent)
            for (const task of pending.values())
              if (task.session === id && task.controller.signal !== signal) task.controller.abort();
          return view;
        } catch (error) {
          await transaction(context, (db) => release(db, owner, key, lease));
          throw error;
        }
      });
    },
    remove(owner, app, id) {
      return transaction({ actor: owner }, async (db) => {
        const deleted = await db.query("DELETE FROM soul.sessions WHERE id=$1 AND app_id=$2", [id, app]);
        if (deleted.rowCount)
          for (const task of pending.values())
            if (task.session === id) task.controller.abort();
      });
    },
  };
}
