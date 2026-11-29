import { beforeAll, afterAll, describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import Fastify from "fastify";
import type { FastifyInstance } from "fastify";
import { createSoulStore } from "./store.ts";
import { registerSoul } from "./routes.ts";
import type { SoulSessionView } from "@organon/experience-contracts";
describe.skipIf(process.env.SOUL_DATABASE_TESTS !== "1")(
  "Soul API and PostgreSQL isolation",
  () => {
    let admin: pg.Pool,
      pool: pg.Pool,
      store: ReturnType<typeof createSoulStore>,
      app: ReturnType<typeof Fastify>;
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
      store = createSoulStore(async (context, work) => {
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
