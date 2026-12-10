import { randomUUID } from "node:crypto";
import { z, ZodError } from "zod";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  learningAppSchema,
  startPracticeSchema,
  practiceTurnSchema,
} from "@organon/experience-contracts";
import type {
  PracticeEvent,
  PracticeSession,
  SourcePackage,
} from "@organon/experience-contracts";
import type { Auth } from "../auth.ts";
import {
  authoriseSource,
  practiceAgent,
  hashDefinition,
  LearningError,
} from "./source.ts";
import { sourceMessage, checkSession, executeTurn } from "./runtime.ts";
import type { LearningStore } from "./store.ts";
import type { LearningProvider } from "./provider.ts";
export interface LearningDependencies {
  authenticate(request: FastifyRequest): Promise<Auth>;
  csrf(request: FastifyRequest, auth: Auth): void;
  store: LearningStore;
  sources: SourcePackage[];
  demoEnabled: boolean;
  liveRolePlay?: boolean;
  providers: Partial<
    Record<
      | "reference"
      | "mistral-eu"
      | "openai"
      | "private"
      | "openai-personal"
      | "mistral-eu-personal",
      LearningProvider
    >
  >;
  personalProviders?: {
    list(owner: string): Promise<string[]>;
    resolve(
      owner: string,
      route: string,
    ): Promise<LearningProvider | undefined>;
  };
}
const prefix = "/api/account/learning";
export async function registerLearning(
  app: FastifyInstance,
  deps: LearningDependencies,
) {
  const controllers = new Map<string, AbortController>();
  app.addHook("onClose", async () => {
    for (const controller of controllers.values()) controller.abort();
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof LearningError)
      return reply
        .code(error.statusCode)
        .send({ error: { code: error.code, message: error.message } });
    if (error instanceof ZodError)
      return reply.code(400).send({
        error: {
          code: "INVALID_REQUEST",
          message: "This learning request is invalid.",
        },
      });
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 401 || status === 403)
      return reply.code(status).send({
        error: {
          code: status === 401 ? "SIGN_IN_REQUIRED" : "REQUEST_NOT_AUTHORISED",
          message:
            status === 401
              ? "Sign in again to continue learning."
              : "This learning request is not authorised.",
        },
      });
    return reply.code(503).send({
      error: {
        code: "LEARNING_UNAVAILABLE",
        message: "Learning services are unavailable. Please try again.",
      },
    });
  });
  const appOf = (request: FastifyRequest) =>
    learningAppSchema.parse((request.query as Record<string, unknown>).appId);
  const idOf = (request: FastifyRequest) =>
    z.uuid().parse((request.params as Record<string, unknown>).id);
  async function permitted(
    auth: Auth,
    appId: string,
    sourceId: string,
    sourceVersion: string,
  ) {
    const source = deps.sources.find(
      (item) => item.id === sourceId && item.version === sourceVersion,
    );
    if (!source)
      throw new LearningError(
        "SOURCE_NOT_AVAILABLE",
        "This source is unavailable.",
        404,
      );
    return authoriseSource(
      source,
      appId,
      await deps.store.scope(auth.id, deps.demoEnabled),
    );
  }
  async function sessionFor(auth: Auth, appId: string, id: string) {
    const session = await deps.store.get(auth.id, appId, id);
    const source = await permitted(
      auth,
      appId,
      session.sourceId,
      session.sourceVersion,
    );
    checkSession(
      session,
      source,
      appId,
      await deps.store.scope(auth.id, deps.demoEnabled),
    );
    return { session, source };
  }
  app.get(`${prefix}/sources`, async (request) => {
    const auth = await deps.authenticate(request),
      appId = appOf(request),
      scope = await deps.store.scope(auth.id, deps.demoEnabled);
    const sources = deps.sources.filter((source) => {
      try {
        authoriseSource(source, appId, scope);
        return true;
      } catch {
        return false;
      }
    });
    return {
      sources,
      rolePlayProviders: deps.liveRolePlay && deps.providers.private ? ["reference", "private"] : ["reference"],
      providers: [
        ...Object.keys(deps.providers),
        ...((await deps.personalProviders?.list(auth.id)) ?? []),
      ],
    };
  });
  app.get(`${prefix}/conversations`, async (request) => {
    const auth = await deps.authenticate(request),
      appId = appOf(request),
      scope = await deps.store.scope(auth.id, deps.demoEnabled);
    const sessions = await deps.store.list(auth.id, appId);
    return {
      sessions: sessions.filter((session) => {
        const source = deps.sources.find(
          (item) =>
            item.id === session.sourceId &&
            item.version === session.sourceVersion,
        );
        try {
          if (!source) return false;
          checkSession(session, source, appId, scope);
          return true;
        } catch {
          return false;
        }
      }),
    };
  });
  app.post(`${prefix}/conversations`, async (request) => {
    const auth = await deps.authenticate(request);
    deps.csrf(request, auth);
    const input = startPracticeSchema.parse(request.body);
    const source = await permitted(
      auth,
      input.appId,
      input.sourceId,
      input.sourceVersion,
    );
    const variation = source.variations.find(
      (item) => item.id === input.variationId,
    );
    if (!variation)
      throw new LearningError(
        "VARIATION_UNAVAILABLE",
        "Choose an available practice variation.",
      );
    const id = randomUUID(),
      runId = randomUUID();
    const agent = practiceAgent(source, variation.id);
    const session: PracticeSession = {
      id,
      appId: input.appId,
      agentId: agent.definition.id,
      agentVersion: agent.definition.version,
      definitionHash: agent.hash,
      sourceId: source.id,
      sourceVersion: source.version,
      sourceHash: hashDefinition(source),
      variationId: variation.id,
      turns: 0,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 30 * 86400000).toISOString(),
      messages: [sourceMessage(source, runId, variation.opening, "roleplayer")],
      runs: [],
    };
    return deps.store.create(
      auth.id,
      input.requestId,
      hashDefinition(input),
      session,
    );
  });
  app.get(`${prefix}/conversations/:id`, async (request) => {
    const auth = await deps.authenticate(request);
    return (await sessionFor(auth, appOf(request), idOf(request))).session;
  });
  app.delete(`${prefix}/conversations/:id`, async (request) => {
    const auth = await deps.authenticate(request);
    deps.csrf(request, auth);
    // Owners can delete their records even after source withdrawal.
    await deps.store.remove(auth.id, appOf(request), idOf(request));
    return { deleted: true };
  });
  app.post(`${prefix}/conversations/:id/cancel`, async (request) => {
    const auth = await deps.authenticate(request);
    deps.csrf(request, auth);
    const appId = appOf(request),
      id = idOf(request),
      { session } = await sessionFor(auth, appId, id);
    for (const run of session.runs.filter((run) => run.status === "running")) {
      await deps.store.stop(auth.id, appId, id, run.id, "CANCELLED");
      controllers.get(run.id)?.abort();
    }
    return (await sessionFor(auth, appId, id)).session;
  });
  app.post(
    `${prefix}/conversations/:id/turns`,
    { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const auth = await deps.authenticate(request);
      deps.csrf(request, auth);
      const appId = appOf(request),
        id = idOf(request),
        turn = practiceTurnSchema.parse(request.body);
      const { source, session } = await sessionFor(auth, appId, id);
      const scenario = source.variations.find((variation) => variation.id === session.variationId)?.rolePlay;
      if ((turn.finish && !scenario) || (scenario && turn.expectedTurns === undefined))
        throw new LearningError("INVALID_PRACTICE_ACTION", "Resume the scenario and choose an available practice action.");
      if (scenario && turn.provider !== "reference" && !(deps.liveRolePlay && turn.provider === "private"))
        throw new LearningError("MODEL_ROUTE_NOT_ALLOWED", "This model route is not enabled for role-play.", 403);
      const provider = turn.provider.endsWith("-personal")
        ? await deps.personalProviders?.resolve(auth.id, turn.provider)
        : deps.providers[turn.provider];
      if (!provider)
        throw new LearningError(
          "MODEL_ROUTE_NOT_ALLOWED",
          "This model route is not configured.",
          403,
        );
      // Only the checked-in synthetic rehearsal is eligible for live inference in this slice.
      if (turn.provider !== "reference" && !source.synthetic)
        throw new LearningError(
          "MODEL_ROUTE_NOT_ALLOWED",
          "Live model routes currently accept synthetic practice sources only.",
          403,
        );
      const pending = await deps.store.begin(auth.id, appId, id, turn);
      if (pending.replay) {
        if (
          pending.run.status === "failed" ||
          pending.run.status === "cancelled"
        )
          throw new LearningError(
            "RUN_PREVIOUSLY_STOPPED",
            "That attempt was stopped. Send again to start a new attempt.",
            409,
          );
        return pending.session;
      }
      const controller = new AbortController();
      controllers.set(pending.run.id, controller);
      const timer = setTimeout(() => controller.abort(), 30000);
      // SSE exposes only a validated, source-authored result, never raw model tokens.
      reply.raw.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Accel-Buffering": "no",
      });
      reply.hijack();
      const send = (event: PracticeEvent) => {
        if (!reply.raw.destroyed)
          reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);
      };
      const disconnect = () => {
        if (!reply.raw.writableEnded) controller.abort();
      };
      reply.raw.on("close", disconnect);
      send({ type: "run.started", runId: pending.run.id });
      try {
        const result = await executeTurn(
          pending.session,
          source,
          turn.text,
          pending.run.id,
          provider,
          controller.signal,
          turn.finish,
        );
        controller.signal.throwIfAborted();
        // Recheck publication, membership, agent and source version immediately before persistence/delivery.
        await sessionFor(auth, appId, id);
        const { replyId: _selection, ...route } = result.route;
        const session = await deps.store.finish(
          auth.id,
          appId,
          id,
          pending.run.id,
          result.message,
          route,
          result.handoff,
          source,
          deps.demoEnabled,
        );
        send({
          type: "message.delta",
          runId: pending.run.id,
          text: result.message.text,
        });
        send({ type: "run.completed", session });
      } catch (error) {
        const code = controller.signal.aborted
          ? "CANCELLED"
          : error instanceof LearningError
            ? error.code
            : "PROVIDER_OUTPUT_INVALID";
        await deps.store
          .stop(auth.id, appId, id, pending.run.id, code)
          .catch(() => {});
        send({
          type: "run.failed",
          code,
          message: controller.signal.aborted
            ? "The reply was stopped. Resume the conversation to see its saved state."
            : "A grounded reply could not be completed. Resume the conversation or try another model route.",
        });
      } finally {
        clearTimeout(timer);
        controllers.delete(pending.run.id);
        reply.raw.removeListener("close", disconnect);
        reply.raw.end();
      }
    },
  );
}
