// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import pg from "pg";
import Fastify from "fastify";
import { createLearningStore } from "./store.ts";
import type { Transaction } from "./store.ts";
import { demoSource, agentHash, hashDefinition } from "./source.ts";
import { sourceMessage } from "./runtime.ts";
import { referenceProvider } from "./provider.ts";
import { registerLearning } from "./routes.ts";
import type {
  PracticeSession,
  PracticeTurn,
} from "@organon/experience-contracts";
const enabled = process.env.LEARNING_DATABASE_TESTS === "1";
describe.skipIf(!enabled)("learning API and PostgreSQL isolation", () => {
  let admin: pg.Pool,
    pool: pg.Pool,
    transaction: Transaction,
    store: ReturnType<typeof createLearningStore>;
  const actor = randomUUID(),
    other = randomUUID(),
    app = "care-studio",
    created: string[] = [];
  const initial = (): PracticeSession => {
    const id = randomUUID();
    created.push(id);
    return {
      id,
      appId: app,
      agentId: "organon.learning.companion",
      agentVersion: "0.1.0",
      definitionHash: agentHash,
      sourceId: demoSource.id,
      sourceVersion: demoSource.version,
      sourceHash: hashDefinition(demoSource),
      variationId: "choice",
      turns: 0,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
      messages: [
        sourceMessage(
          demoSource,
          randomUUID(),
          demoSource.variations[0]!.opening,
          "roleplayer",
        ),
      ],
      runs: [],
    };
  };
  beforeAll(async () => {
    admin = new pg.Pool({
      connectionString: process.env.MIGRATION_DATABASE_URL,
    });
    pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 3 });
    const role = (
      await pool.query(
        "SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user",
      )
    ).rows[0];
    expect(role.rolsuper).toBe(false);
    expect(role.rolbypassrls).toBe(false);
    await admin.query(
      "INSERT INTO accounts.people(id,issuer,subject,email,display_name) VALUES($1::uuid,'learning-test',$1::uuid::text,$3,'Synthetic learner'),($2::uuid,'learning-test',$2::uuid::text,$4,'Other synthetic learner')",
      [actor, other, `${actor}@example.test`, `${other}@example.test`],
    );
    transaction = async (context, work) => {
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
    store = createLearningStore(transaction);
  });
  afterAll(async () => {
    if (admin) {
      await admin.query(
        "DELETE FROM learning.conversations WHERE owner_id=ANY($1::uuid[])",
        [[actor, other]],
      );
      await admin.query(
        "DELETE FROM accounts.audit_events WHERE actor_id=ANY($1::uuid[])",
        [[actor, other]],
      );
      await admin.query(
        "DELETE FROM accounts.people WHERE id=ANY($1::uuid[])",
        [[actor, other]],
      );
      await admin.end();
    }
    await pool?.end();
  });
  it("preserves conversation identity, rejects other users/apps, and enforces idempotency", async () => {
    const session = initial(),
      request = randomUUID();
    const first = await store.create(actor, request, "start-fixture", session);
    const duplicate = await store.create(
      actor,
      request,
      "start-fixture",
      initial(),
    );
    expect(duplicate.id).toBe(first.id);
    await expect(
      store.create(actor, request, "different", initial()),
    ).rejects.toThrow("already used");
    await expect(store.get(other, app, first.id)).rejects.toThrow(
      "unavailable",
    );
    await expect(store.get(actor, "soil-garden", first.id)).rejects.toThrow(
      "unavailable",
    );
    expect(await store.list(other, app)).toEqual([]);
    const rows = await transaction({ actor: other }, (db) =>
      db.query("SELECT id FROM learning.conversations WHERE id=$1", [first.id]),
    );
    expect(rows.rowCount).toBe(0);
  });
  it("serialises turns, replays completed requests and prevents completion after cancellation", async () => {
    const session = await store.create(
      actor,
      randomUUID(),
      "concurrency-fixture",
      initial(),
    );
    const turn: PracticeTurn = {
      requestId: randomUUID(),
      text: "May I listen to your preferences?",
      provider: "reference",
    };
    const one = await store.begin(actor, app, session.id, turn);
    await expect(
      store.begin(actor, app, session.id, { ...turn, requestId: randomUUID() }),
    ).rejects.toThrow("current reply");
    await store.stop(actor, app, session.id, one.run.id, "CANCELLED");
    const result = await referenceProvider.select({
      scene: "fixture",
      learnerText: turn.text,
      options: demoSource.replies,
      signal: new AbortController().signal,
    });
    const { replyId, ...route } = result;
    await expect(
      store.finish(
        actor,
        app,
        session.id,
        one.run.id,
        sourceMessage(demoSource, one.run.id, replyId, "roleplayer"),
        route,
        false,
        demoSource,
        true,
      ),
    ).rejects.toThrow("cancelled");
    const next = {
      ...turn,
      requestId: randomUUID(),
      provider: "reference" as const,
    };
    const two = await store.begin(actor, app, session.id, next);
    const done = await store.finish(
      actor,
      app,
      session.id,
      two.run.id,
      sourceMessage(
        demoSource,
        two.run.id,
        demoSource.replies[0]!.text,
        "roleplayer",
      ),
      route,
      false,
      demoSource,
      true,
    );
    expect(done.id).toBe(session.id);
    expect(done.turns).toBe(1);
    expect((await store.begin(actor, app, session.id, next)).replay).toBe(true);
    await expect(
      store.begin(actor, app, session.id, { ...next, text: "different" }),
    ).rejects.toThrow("already used");
  });
  it("rechecks publication membership inside completion and blocks revoked access", async () => {
    const org = randomUUID();
    await admin.query(
      "INSERT INTO accounts.organisations(id,name,kind,creator_id) VALUES($1,'Synthetic learning scope','care-home',$2)",
      [org, actor],
    );
    try {
      await admin.query(
        "INSERT INTO accounts.memberships(organisation_id,person_id,role,arrangement) VALUES($1,$2,'owner','member')",
        [org, actor],
      );
      const source = {
        ...demoSource,
        audience: { kind: "organisation" as const, organisationId: org },
      };
      const original = initial();
      original.sourceHash = hashDefinition(source);
      const session = await store.create(
        actor,
        randomUUID(),
        "revocation-fixture",
        original,
      );
      const active = await store.begin(actor, app, session.id, {
        requestId: randomUUID(),
        text: "A fictional response",
        provider: "reference",
      });
      await admin.query(
        "DELETE FROM accounts.memberships WHERE organisation_id=$1",
        [org],
      );
      const selected = await referenceProvider.select({
        scene: "fixture",
        learnerText: "response",
        options: source.replies,
        signal: new AbortController().signal,
      });
      const { replyId, ...route } = selected;
      await expect(
        store.finish(
          actor,
          app,
          session.id,
          active.run.id,
          sourceMessage(source, active.run.id, replyId, "roleplayer"),
          route,
          false,
          source,
          true,
        ),
      ).rejects.toThrow("unavailable to your account");
      expect((await store.get(actor, app, session.id)).turns).toBe(0);
      await store.stop(
        actor,
        app,
        session.id,
        active.run.id,
        "SOURCE_NOT_AVAILABLE",
      );
    } finally {
      await admin.query("DELETE FROM accounts.organisations WHERE id=$1", [
        org,
      ]);
    }
  });
  it("expires stored practice and lets the restricted cleanup remove only expired records", async () => {
    const expired = await store.create(
      actor,
      randomUUID(),
      "expiry-fixture",
      initial(),
    );
    const retained = await store.create(
      actor,
      randomUUID(),
      "retained-fixture",
      initial(),
    );
    await admin.query(
      "UPDATE learning.conversations SET expires_at=now()-interval '1 day' WHERE id=$1",
      [expired.id],
    );
    await expect(store.get(actor, app, expired.id)).rejects.toThrow(
      "unavailable",
    );
    await pool.query("SELECT learning.prune_expired()");
    expect(
      (
        await admin.query("SELECT 1 FROM learning.conversations WHERE id=$1", [
          expired.id,
        ])
      ).rowCount,
    ).toBe(0);
    expect((await store.get(actor, app, retained.id)).id).toBe(retained.id);
  });
  it("recovers an interrupted run after a restart without repeating model work", async () => {
    const session = await store.create(
      actor,
      randomUUID(),
      "restart-fixture",
      initial(),
    );
    const turn: PracticeTurn = {
      requestId: randomUUID(),
      text: "Fictional response",
      provider: "reference",
    };
    const active = await store.begin(actor, app, session.id, turn);
    await admin.query(
      "UPDATE learning.runs SET deadline=now()-interval '1 second' WHERE id=$1",
      [active.run.id],
    );
    const recovered = await store.get(actor, app, session.id);
    expect(recovered.runs.find((run) => run.id === active.run.id)?.code).toBe(
      "RUN_INTERRUPTED",
    );
    expect((await store.begin(actor, app, session.id, turn)).replay).toBe(true);
  });
  it("serves source-grounded streamed replies, rejects forged authority and hides private sessions through HTTP", async () => {
    const server = Fastify();
    await server.register(async (app) =>
      registerLearning(app, {
        store,
        sources: [demoSource],
        demoEnabled: true,
        providers: { reference: referenceProvider },
        authenticate: async (request) => {
          if (
            request.headers["x-test-actor"] !== "other" &&
            request.headers["x-test-actor"] !== "owner"
          )
            throw Object.assign(new Error(), { statusCode: 401 });
          return {
            id: request.headers["x-test-actor"] === "other" ? other : actor,
            email: "synthetic@example.test",
            reviewer: false,
            sessionHash: "fixture",
            csrf: "fixture",
          };
        },
        csrf: (request) => {
          if (request.headers["x-csrf-token"] !== "fixture")
            throw Object.assign(new Error(), { statusCode: 403 });
        },
      }),
    );
    try {
      const headers = { "x-test-actor": "owner", "x-csrf-token": "fixture" };
      const input = {
        appId: app,
        sourceId: demoSource.id,
        sourceVersion: demoSource.version,
        variationId: "distress",
        requestId: randomUUID(),
        fictionalOnly: true,
      };
      const denied = await server.inject({
        method: "POST",
        url: "/api/account/learning/conversations",
        headers: { "x-test-actor": "owner" },
        payload: input,
      });
      expect(denied.statusCode).toBe(403);
      const forged = await server.inject({
        method: "POST",
        url: "/api/account/learning/conversations",
        headers,
        payload: { ...input, userId: other },
      });
      expect(forged.statusCode).toBe(400);
      const opened = await server.inject({
        method: "POST",
        url: "/api/account/learning/conversations",
        headers,
        payload: input,
      });
      expect(opened.statusCode).toBe(200);
      const session = opened.json();
      expect(session.messages[0].text).toBe(demoSource.variations[1]!.opening);
      const hidden = await server.inject({
        method: "GET",
        url: `/api/account/learning/conversations/${session.id}?appId=${app}`,
        headers: { "x-test-actor": "other" },
      });
      expect(hidden.statusCode).toBe(404);
      const reply = await server.inject({
        method: "POST",
        url: `/api/account/learning/conversations/${session.id}/turns?appId=${app}`,
        headers,
        payload: {
          requestId: randomUUID(),
          text: "I will listen to what matters to you.",
          provider: "reference",
        },
      });
      expect(reply.headers["content-type"]).toContain("text/event-stream");
      expect(reply.body).toContain("run.completed");
      expect(reply.body).toContain("sourceVersion");
      expect(reply.body).not.toContain("Authorization");
      const frames = reply.body
        .trim()
        .split("\n\n")
        .map((frame) => JSON.parse(frame.slice(6)));
      const done = frames.find(
        (frame) => frame.type === "run.completed",
      ).session;
      expect(done.messages.at(-1).text).toBe(demoSource.replies[0]!.text);
      const handoff = await server.inject({
        method: "POST",
        url: `/api/account/learning/conversations/${session.id}/turns?appId=${app}`,
        headers,
        payload: {
          requestId: randomUUID(),
          text: "Which hoist should I use?",
          provider: "reference",
        },
      });
      expect(handoff.body).toContain("awaiting_human");
      expect(handoff.body).toContain("responsible clinician");
      await store.remove(actor, app, session.id);
      await expect(store.get(actor, app, session.id)).rejects.toThrow(
        "unavailable",
      );
    } finally {
      await server.close();
    }
  });
});
