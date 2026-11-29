import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";
import {
  personalProviderSchema,
  savePersonalProviderSchema,
} from "@organon/account-contracts";
import { authenticate, requireAuth, requireCsrf } from "../auth.ts";
import { providerCredentials } from "./store.ts";
import { checkPersonalProvider, ProviderConnectionError } from "./runtime.ts";

export async function registerPersonalProviders(app: FastifyInstance) {
  // This scope never serialises validation input, provider payloads or errors
  // containing credentials. Only public metadata is returned.
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ProviderConnectionError)
      return reply.code(error.statusCode).send({ error: error.message });
    if (error instanceof ZodError)
      return reply.code(400).send({
        error:
          "Enter a supported provider, model ID and valid API key. No changes were saved.",
      });
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 401)
      return reply
        .code(401)
        .send({ error: "Sign in again to manage AI provider settings." });
    if (status === 403)
      return reply
        .code(403)
        .send({
          error:
            "This request was not authorised. Refresh your session and try again.",
        });
    if (status === 429)
      return reply
        .code(429)
        .send({ error: "Too many provider requests. Please retry shortly." });
    if (status && [400, 413, 422].includes(status))
      return reply
        .code(status)
        .send({
          error:
            "This provider request is invalid or too large. No changes were saved.",
        });
    return reply.code(503).send({
      error:
        "AI provider settings are unavailable. Please retry. No provider response details are shown.",
    });
  });
  const path = "/api/account/ai-providers";
  app.get(path, async (request) => {
    const auth = requireAuth(await authenticate(request));
    return { providers: await providerCredentials.list(auth.id) };
  });
  app.put(
    `${path}/:provider`,
    { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } },
    async (request) => {
      const auth = requireAuth(await authenticate(request));
      requireCsrf(request, auth);
      const provider = personalProviderSchema.parse(
        (request.params as { provider: string }).provider,
      );
      const { model, apiKey } = savePersonalProviderSchema.parse(request.body);
      await providerCredentials.save(auth.id, provider, model, apiKey);
      return { providers: await providerCredentials.list(auth.id) };
    },
  );
  app.delete(`${path}/:provider`, async (request) => {
    const auth = requireAuth(await authenticate(request));
    requireCsrf(request, auth);
    const provider = personalProviderSchema.parse(
      (request.params as { provider: string }).provider,
    );
    await providerCredentials.remove(auth.id, provider);
    return { providers: await providerCredentials.list(auth.id) };
  });
  app.post(
    `${path}/:provider/check`,
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (request) => {
      const auth = requireAuth(await authenticate(request));
      requireCsrf(request, auth);
      const provider = personalProviderSchema.parse(
        (request.params as { provider: string }).provider,
      );
      return checkPersonalProvider(auth.id, provider);
    },
  );
}
