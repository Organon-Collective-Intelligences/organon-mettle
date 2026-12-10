import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { createSoulStore } from "./store.ts";
import { fixtureAgeingDependencies } from "./ageing-fixture.ts";
import { registerSoul } from "./routes.ts";
import type { SoulSessionView } from "@organon/experience-contracts";
describe.skipIf(process.env.SOUL_DATABASE_TESTS !== "1")(
  "Soul API and PostgreSQL isolation",
  () => {
    let admin: pg.Pool,
      pool: pg.Pool,
      store: ReturnType<typeof createSoulStore>,
      app: ReturnType<typeof Fastify>;
    let replica: ReturnType<typeof createSoulStore>;
    let holdDraft: (() => Promise<void>) | undefined;
    let calls = 0;
    const owner = randomUUID(),
      other = randomUUID();
    beforeAll(async () => {
      admin = new pg.Pool({
        connectionString: process.env.MIGRATION_DATABASE_URL,
      });
      pool = new pg.Pool({
        connectionString: process.env.DATABASE_URL,
        max: 3,
      });
      expect(
        (
          await pool.query(
            "SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user",
          )
        ).rows[0],
      ).toEqual({ rolsuper: false, rolbypassrls: false });
      await admin.query(
        "INSERT INTO accounts.people(id,issuer,subject,email,display_name) VALUES($1::uuid,'soul-test',$1::uuid::text,$3,'Fictional'),($2::uuid,'soul-test',$2::uuid::text,$4,'Fictional')",
        [owner, other, `${owner}@example.test`, `${other}@example.test`],
      );
      const transaction: Parameters<typeof createSoulStore>[0] = async (context, work) => {
        const db = await pool.connect();
        try {
          await db.query("BEGIN");
          await db.query("SELECT set_config('app.actor',$1,true)", [
            context.actor ?? "",
          ]);
          const result = await work(db);
          await db.query("COMMIT");
          return result;
        } catch (error) {
          await db.query("ROLLBACK");
          throw error;
        } finally {
          db.release();
        }
      };
      replica = createSoulStore(transaction, undefined, fixtureAgeingDependencies);
      store = createSoulStore(transaction, undefined, {
        ...fixtureAgeingDependencies,
        async model(stage, task, input, route, signal) {
          calls++;
          if (stage === "draft" && holdDraft) await holdDraft();
          return fixtureAgeingDependencies.model(stage, task, input, route, signal);
        },
      });
      app = Fastify();
      await app.register(async (child: FastifyInstance) =>
        registerSoul(child, {
          store,
          demoEnabled: true,
          async authenticate(request) {
            if (request.headers.authorization !== "fixture")
              throw Object.assign(new Error(), { statusCode: 401 });
            return {
              id: owner,
              email: "fictional@example.test",
              reviewer: false,
              csrf: "fixture",
              sessionHash: "fixture",
            };
          },
          csrf(request) {
            if (
              request.headers["x-csrf-token"] !== "fixture" ||
              request.headers.origin !== "https://organon.localhost:4443"
            )
              throw Object.assign(new Error(), { statusCode: 403 });
          },
        }),
      );
    });
    afterAll(async () => {
      await app?.close();
      if (admin) {
        await admin.query(
          "DELETE FROM accounts.people WHERE id=ANY($1::uuid[])",
          [[owner, other]],
        );
        await admin.end();
      }
      await pool?.end();
    });
    it("rejects unauthenticated, cross-origin and malformed requests", async () => {
      const body = {
        applicationId: "care-studio",
        input: "fictional",
        requestId: randomUUID(),
        fictionalOnly: true,
      };
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/account/soul/sessions",
            payload: body,
          })
        ).statusCode,
      ).toBe(401);
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/account/soul/sessions",
            headers: { authorization: "fixture" },
            payload: body,
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: "POST",
            url: "/api/account/soul/sessions",
            headers: {
              authorization: "fixture",
              "x-csrf-token": "fixture",
              origin: "https://organon.localhost:4443",
            },
            payload: { ...body, ownerId: other },
          })
        ).statusCode,
      ).toBe(400);
    });
    it("persists owned sessions, enforces app isolation and database RLS", async () => {
      const s = await store.start(
        owner,
        "care-studio",
        "fictional",
        randomUUID(),
      );
      expect((await store.get(owner, "care-studio", s.id)).id).toBe(s.id);
      await expect(store.get(other, "care-studio", s.id)).rejects.toMatchObject(
        { statusCode: 404 },
      );
      await expect(store.get(owner, "organon-be", s.id)).rejects.toMatchObject({
        statusCode: 404,
      });
      expect(
        (await pool.query("SELECT id FROM soul.sessions WHERE id=$1", [s.id]))
          .rowCount,
      ).toBe(0);
    });
    it("deduplicates starts and concurrent events, rejects conflicts and stale actions", async () => {
      const request = randomUUID(),
        s = await store.start(owner, "care-studio", "fictional", request);
      expect(
        (await store.start(owner, "care-studio", "fictional", request))
          .idempotentReplay,
      ).toBe(true);
      await expect(
        store.start(owner, "care-studio", "different", request),
      ).rejects.toMatchObject({ statusCode: 409 });
      const event = {
        schema: "organon.experience-event/v1" as const,
        experienceId: s.id,
        revision: 1,
        actionId: s.document.allowedActions.find(
          (x) => x.kind === "select_direction",
        )!.id,
        eventId: randomUUID(),
        payload: { choiceId: "understand" },
      };
      const [a, b] = await Promise.all([
        store.event(owner, "care-studio", s.id, event),
        store.event(owner, "care-studio", s.id, event),
      ]);
      expect([a, b].filter((x) => x.idempotentReplay)).toHaveLength(1);
      expect(a.decision.status).toBe("unavailable");
      await expect(
        store.event(owner, "care-studio", s.id, {
          ...event,
          payload: { choiceId: "connect" },
        }),
      ).rejects.toMatchObject({ code: "EVENT_CONFLICT" });
      await expect(
        store.event(owner, "care-studio", s.id, {
          ...event,
          eventId: randomUUID(),
        }),
      ).rejects.toMatchObject({ code: "STALE_REVISION" });
    });
    it("coalesces ageing-well requests and rejects a late reply after a stop", async () => {
      const request = randomUUID();
      const open = () => store.start(owner, "care-studio", "I want to plan ahead.", request, true, "ageing-v1");
      const before = calls;
      const [first, replay] = await Promise.all([open(), open()]);
      expect(first.id).toBe(replay.id);
      expect([first, replay].filter((item) => item.idempotentReplay)).toHaveLength(1);
      expect(calls - before).toBe(6);
      const eventBase = {
        schema: "organon.experience-event/v1" as const,
        experienceId: first.id,
        revision: first.document.revision,
        payload: {},
      };
      const action = (kind: string) => first.document.allowedActions.find((item) => item.kind === kind)!.id;
      let markEntered!: () => void;
      let releaseDraft!: () => void;
      const entered = new Promise<void>((resolve) => { markEntered = resolve; });
      const release = new Promise<void>((resolve) => { releaseDraft = resolve; });
      holdDraft = async () => { markEntered(); await release; };
      const selection = { ...eventBase, actionId: action("select_proposal"), eventId: randomUUID() };
      const slow = store.event(owner, "care-studio", first.id, selection);
      const rejected = expect(slow).rejects.toMatchObject({ code: "STALE_REVISION" });
      try {
        await entered;
        expect((await store.get(owner, "care-studio", first.id)).document.revision).toBe(eventBase.revision);
        await expect(replica.event(owner, "care-studio", first.id, selection))
          .rejects.toMatchObject({ code: "TURN_IN_PROGRESS" });
        const stopped = await replica.event(owner, "care-studio", first.id, {
          ...eventBase, actionId: action("ask_to_stop"), eventId: randomUUID(),
        });
        expect(stopped.decision.status).toBe("stopped");
        await expect(store.get(other, "care-studio", first.id)).rejects.toMatchObject({ statusCode: 404 });
      } finally {
        holdDraft = undefined;
        releaseDraft();
        await rejected;
      }
    });
    it("links feedback to the reviewed revision and removes it with the session", async () => {
      const session = await store.start(owner, "care-studio", "What is daily life like in a longevity village?", randomUUID(), true, "village-v1");
      const eventId = randomUUID();
      const event = {
        schema: "organon.experience-event/v1" as const,
        experienceId: session.id,
        revision: session.document.revision,
        actionId: session.document.allowedActions.find((action) => action.kind === "submit_feedback")!.id,
        eventId,
        payload: { rating: "missed-question" },
      };
      await expect(store.event(other, "care-studio", session.id, event)).rejects.toMatchObject({ statusCode: 404 });
      const rated = await store.event(owner, "care-studio", session.id, event);
      expect(rated.document.allowedActions.some((action) => action.kind === "submit_feedback")).toBe(false);
      expect((await store.event(owner, "care-studio", session.id, event)).idempotentReplay).toBe(true);
      const trace = await admin.query("SELECT trace FROM soul.events WHERE event_id=$1", [eventId]);
      expect(trace.rows).toHaveLength(1);
      expect(trace.rows[0].trace).toMatchObject({
        reviewedRevision: 1, feedback: "missed-question", activity: "opened",
        protocol: { schema: "organon.judgement-protocol/v1", replyRevision: 1 },
      });
      expect(trace.rows[0].trace.protocol.stages).toHaveLength(13);
      expect(JSON.stringify(trace.rows[0].trace)).not.toContain("What is daily life");
      await store.remove(owner, "care-studio", session.id);
      expect((await admin.query("SELECT 1 FROM soul.events WHERE event_id=$1", [eventId])).rowCount).toBe(0);
    });
    it("runs API stop, expiry and deletion without durable memory", async () => {
      const s = await store.start(
        owner,
        "care-studio",
        "fictional",
        randomUUID(),
      );
      const response = await app.inject({
        method: "POST",
        url: `/api/account/soul/sessions/${s.id}/events?applicationId=care-studio`,
        headers: {
          authorization: "fixture",
          "x-csrf-token": "fixture",
          origin: "https://organon.localhost:4443",
        },
        payload: {
          schema: "organon.experience-event/v1",
          experienceId: s.id,
          revision: 1,
          actionId: s.document.allowedActions.find(
            (x) => x.kind === "ask_to_stop",
          )!.id,
          eventId: randomUUID(),
          payload: {},
        },
      });
      expect(response.statusCode).toBe(200);
      expect(
        (response.json() as SoulSessionView).document.allowedActions,
      ).toEqual([]);
      await admin.query(
        "UPDATE soul.sessions SET expires_at=now()-interval '1 second' WHERE id=$1",
        [s.id],
      );
      await expect(store.get(owner, "care-studio", s.id)).rejects.toMatchObject(
        { statusCode: 404 },
      );
      await store.remove(owner, "care-studio", s.id);
      expect(
        (
          await admin.query("SELECT * FROM soul.events WHERE session_id=$1", [
            s.id,
          ])
        ).rowCount,
      ).toBe(0);
    });
  },
);
