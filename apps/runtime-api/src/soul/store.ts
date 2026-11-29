import type { Context, DB } from "../db.ts";
import type {
  ExperienceEvent,
  SoulSessionView,
} from "@organon/experience-contracts";
import { soulSessionViewSchema } from "@organon/experience-contracts";
import { startRecord, advanceRecord, digest, SoulError } from "./service.ts";
import type { SoulRecord } from "./service.ts";
import { compileEnquiry } from "@organon/judgement-soul";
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
export function createSoulStore(transaction: Transaction): SoulStore {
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
  return {
    start(owner, app, input, requestId) {
      return transaction({ actor: owner }, async (db) => {
        await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
          `soul:${owner}`,
        ]);
        const hash = digest({ input, app });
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
        const record = await startRecord(owner, app, input);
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
      });
    },
    get(owner, app, id) {
      return transaction({ actor: owner }, async (db) =>
        soulSessionViewSchema.parse((await row(db, app, id)).view),
      );
    },
    event(owner, app, id, event) {
      return transaction({ actor: owner }, async (db) => {
        const record = await row(db, app, id),
          hash = digest(event);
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
        const next = await advanceRecord(owner, record, event),
          plan = compileEnquiry(next.state);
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
              strategy: plan.strategy,
              capabilities: plan.steps.map((x) => x.capability),
              action: record.view.document.allowedActions.find(
                (x) => x.id === event.actionId,
              )?.kind,
            }),
          ],
        );
        return next.view;
      });
    },
    remove(owner, app, id) {
      return transaction({ actor: owner }, async (db) => {
        await db.query("DELETE FROM soul.sessions WHERE id=$1 AND app_id=$2", [
          id,
          app,
        ]);
      });
    },
  };
}
