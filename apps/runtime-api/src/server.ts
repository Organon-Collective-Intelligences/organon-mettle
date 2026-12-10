import { registerSoul } from "./soul/routes.ts";
import { createSoulStore } from "./soul/store.ts";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import { registerAccountErrors } from "./errors.ts";
import { config } from "./config.ts";
import { pool } from "./db.ts";
import {
  registerAuth,
  authenticate,
  requireAuth,
  requireCsrf,
} from "./auth.ts";
import { transaction } from "./db.ts";
import { registerLearning } from "./learning/routes.ts";
import { registerLearningOperations } from "./learning/operations.ts";
import { registerLearningRoster } from "./learning/roster.ts";
import { createLearningStore } from "./learning/store.ts";
import { demoSource } from "./learning/source.ts";
import { careRolePlaySource } from "./learning/care-role-play.ts";
import { createModelProvider, referenceProvider } from "./learning/provider.ts";
import type { LearningProvider } from "./learning/provider.ts";
import { createOpenAIProvider } from "./learning/openai.ts";
import { registerDomain } from "./domain.ts";
import { registerPersonalProviders } from "./providers/routes.ts";
import { registerServiceConnections } from "./connections/routes.ts";
import { personalLearningProviders } from "./providers/runtime.ts";
import { deliverMail } from "./mail.ts";
export async function createServer() {
  const app = Fastify({
    logger: {
      level: "warn",
      redact: [
        "req.headers.cookie",
        "req.headers.authorization",
        "req.headers.x-csrf-token",
        "req.query",
        "req.body",
        "res.headers.set-cookie",
      ],
    },
    disableRequestLogging: true,
    bodyLimit: 16384,
  });
  await app.register(cookie);
  await app.register(rateLimit, { max: 120, timeWindow: "1 minute" });
  app.addHook("onSend", async (_request, reply) => {
    reply
      .header("Cache-Control", "no-store")
      .header("X-Content-Type-Options", "nosniff")
      .header("Referrer-Policy", "no-referrer");
    if (!config.local)
      reply.header(
        "Strict-Transport-Security",
        "max-age=31536000; includeSubDomains",
      );
  });
  registerAccountErrors(app, config.origins);
  app.get("/api/account/health", async () => {
    await pool.query("SELECT 1");
    return { available: true };
  });
  app.get("/api/account/runtime/manifest", async (request) => {
    requireAuth(await authenticate(request));
    return {
      schema: "organon.runtime/v1",
      experienceSchema: "organon.experience/v1",
      eventSchema: "organon.experience-event/v1",
      version: "0.1.0",
      modules: ["judgement-soul", "experience-composer"],
      mode: "synthetic-reference",
    };
  });
  registerAuth(app);
  registerDomain(app);
  await app.register(registerPersonalProviders);
  await app.register(registerServiceConnections);
  const providers: Partial<
    Record<"reference" | "mistral-eu" | "openai" | "private", LearningProvider>
  > = { reference: referenceProvider };
  if (
    process.env.LEARNING_MISTRAL_MODEL &&
    process.env.LEARNING_MISTRAL_API_KEY
  )
    providers["mistral-eu"] = createModelProvider({
      kind: "mistral-eu",
      baseUrl: "https://api.eu.mistral.ai",
      model: process.env.LEARNING_MISTRAL_MODEL,
      apiKey: process.env.LEARNING_MISTRAL_API_KEY,
      region: "eu",
    });
  if (process.env.LEARNING_OPENAI_MODEL && process.env.LEARNING_OPENAI_API_KEY)
    providers.openai = createOpenAIProvider({
      model: process.env.LEARNING_OPENAI_MODEL,
      apiKey: process.env.LEARNING_OPENAI_API_KEY,
    });
  if (
    process.env.LEARNING_PRIVATE_BASE_URL &&
    process.env.LEARNING_PRIVATE_MODEL
  )
    providers.private = createModelProvider({
      kind: "private",
      baseUrl: process.env.LEARNING_PRIVATE_BASE_URL,
      model: process.env.LEARNING_PRIVATE_MODEL,
      apiKey: process.env.LEARNING_PRIVATE_API_KEY,
      region: process.env.LEARNING_PRIVATE_REGION ?? "",
    });
  registerLearningOperations(app, {
    authenticate: async (request) => requireAuth(await authenticate(request)),
    serverProviders: Object.keys(providers),
    personalProviders: personalLearningProviders.list,
    soulEnabled: config.local,
  });
  registerLearningRoster(app, async (request) => requireAuth(await authenticate(request)));
  await app.register(async (learning) =>
    registerLearning(learning, {
      authenticate: async (request) => requireAuth(await authenticate(request)),
      csrf: requireCsrf,
      store: createLearningStore(transaction),
      sources: [demoSource, careRolePlaySource],
      demoEnabled: config.local,
      liveRolePlay: config.local && process.env.LEARNING_ROLEPLAY_LIVE === "1" &&
        /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/.test(process.env.LEARNING_PRIVATE_BASE_URL ?? ""),
      providers,
      personalProviders: personalLearningProviders,
    }),
  );
  await app.register(async (soul) =>
    registerSoul(soul, {
      authenticate: async (request) => requireAuth(await authenticate(request)),
      csrf: requireCsrf,
      store: createSoulStore(transaction),
      demoEnabled: config.local,
    }),
  );
  return app;
}
if (import.meta.main) {
  const app = await createServer();
  await app.listen({ port: config.ACCOUNT_PORT, host: "127.0.0.1" });
  const timer = setInterval(() => {
    void pool
      .query("SELECT accounts.prune_authentication()")
      .catch(() => app.log.warn("Expired authentication cleanup will retry."));
    void pool
      .query("SELECT learning.prune_expired()")
      .catch(() => app.log.warn("Expired learning cleanup will retry."));
    void pool
      .query("SELECT soul.prune_expired()")
      .catch(() => app.log.warn("Expired experience cleanup will retry."));
    void deliverMail().catch(() =>
      app.log.warn("Account mail delivery will retry."),
    );
  }, 15000);
  timer.unref();
  const stop = async () => {
    clearInterval(timer);
    await app.close();
    await pool.end();
  };
  process.once("SIGTERM", () => {
    void stop();
  });
  process.once("SIGINT", () => {
    void stop();
  });
  console.log(
    `Account service listening on loopback port ${config.ACCOUNT_PORT}.`,
  );
}
