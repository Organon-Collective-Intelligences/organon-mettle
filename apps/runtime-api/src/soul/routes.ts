import { z, ZodError } from "zod";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { Auth } from "../auth.ts";
import {
  startSoulSchema,
  experienceEventSchema,
  soulApplicationSchema,
} from "@organon/experience-contracts";
import type { SoulStore } from "./store.ts";
import { SoulError } from "./service.ts";
export interface SoulDependencies {
  authenticate(request: FastifyRequest): Promise<Auth>;
  csrf(request: FastifyRequest, auth: Auth): void;
  store: SoulStore;
  demoEnabled: boolean;
}
export async function registerSoul(
  app: FastifyInstance,
  deps: SoulDependencies,
) {
  app.setErrorHandler((error, _request, reply) => {
    const status =
      error instanceof ZodError
        ? 400
        : error instanceof SoulError
          ? error.statusCode
          : [400, 401, 403, 429].includes(
                Number((error as { statusCode?: number }).statusCode),
              )
            ? Number((error as { statusCode: number }).statusCode)
            : 503;
    if (status === 503)
      app.log.warn(
        { code: "SOUL_UNAVAILABLE" },
        "Experience request failed; no narrative or credentials logged.",
      );
    return reply.code(status).send({
      error: {
        code:
          error instanceof SoulError
            ? error.code
            : status === 400
              ? "INVALID_REQUEST"
              : status === 401
                ? "SIGN_IN_REQUIRED"
                : status === 403
                  ? "NOT_AUTHORISED"
                  : "SOUL_UNAVAILABLE",
        message:
          error instanceof SoulError
            ? error.message
            : status === 400
              ? "This experience request is invalid."
              : status === 401
                ? "Sign in to continue."
                : status === 403
                  ? "This experience request is not authorised."
                  : "The experience is unavailable. Please try again.",
      },
    });
  });
  const prefix = "/api/account/soul/sessions";
  const scope = (request: FastifyRequest) => ({
    id: z.uuid().parse((request.params as { id: string }).id),
    app: soulApplicationSchema.parse(
      (request.query as { applicationId: string }).applicationId,
    ),
  });
  const allowed = () => {
    if (!deps.demoEnabled)
      throw new SoulError(
        "DEMO_DISABLED",
        "This synthetic demonstration is not enabled.",
        403,
      );
  };
  app.post(prefix, async (request) => {
    const auth = await deps.authenticate(request);
    deps.csrf(request, auth);
    allowed();
    const input = startSoulSchema.parse(request.body);
    return deps.store.start(
      auth.id,
      input.applicationId,
      input.input,
      input.requestId,
      input.liveConversation,
      input.judgementLoop,
      input.modelRoute,
    );
  });
  app.get(`${prefix}/:id`, async (request) => {
    const auth = await deps.authenticate(request);
    allowed();
    const { id, app } = scope(request);
    return deps.store.get(auth.id, app, id);
  });
  app.post(`${prefix}/:id/events`, async (request) => {
    const auth = await deps.authenticate(request);
    deps.csrf(request, auth);
    allowed();
    const { id, app } = scope(request);
    return deps.store.event(
      auth.id,
      app,
      id,
      experienceEventSchema.parse(request.body),
    );
  });
  app.delete(`${prefix}/:id`, async (request) => {
    const auth = await deps.authenticate(request);
    deps.csrf(request, auth);
    const { id, app } = scope(request);
    await deps.store.remove(auth.id, app, id);
    return { deleted: true };
  });
}
