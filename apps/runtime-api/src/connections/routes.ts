import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { ZodError, z } from "zod";
import {
  serviceConnectionProviderSchema,
  serviceConnectionResourceSchema,
  emailSendProposalInputSchema,
} from "@organon/account-contracts";
import { authenticate, originFor, requireAuth, requireCsrf } from "../auth.ts";
import { ConnectorError, connectorConfigured, createAuthorizationUrl, exchangeAuthorizationCode, fetchProviderProfile, newOAuthAttempt, requiredScopes } from "./oauth.ts";
import { connectionStore } from "./store.ts";
import type { CalendarProvider, MeetingProposal, ServiceResource } from "./store.ts";
import { createApprovedMeeting } from "./calendar.ts";
import { sendApprovedEmail } from "./email.ts";
import { invokeCalendarTool } from "./tools.ts";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const providerName = (provider: CalendarProvider, resource: ServiceResource) =>
  `${provider === "google" ? "Google" : "Microsoft 365"} ${resource === "calendar" ? "calendar" : "email"}`;
const callbackUri = (origin: string, provider: CalendarProvider, resource: ServiceResource) =>
  `${origin}/api/account/connections/${provider}/${resource}/callback`;
const errorMessage =
  "Connected services are unavailable. Please retry. No provider details or credentials are shown.";

export async function registerServiceConnections(app: FastifyInstance) {
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ConnectorError)
      return reply.code(error.statusCode).send({ error: error.message });
    if (error instanceof ZodError)
      return reply.code(400).send({ error: "Check the connection details and try again." });
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 401 || status === 403)
      return reply.code(status).send({
        error: status === 401
          ? "Sign in again to manage connected services."
          : "This request is not authorised.",
      });
    if (status === 404)
      return reply.code(404).send({ error: "This connection or action is unavailable." });
    if (status === 429)
      return reply.code(429).send({ error: "Too many requests. Please retry shortly." });
    return reply.code(503).send({ error: errorMessage });
  });

  app.get("/api/account/connections", async (request) => {
    const auth = requireAuth(await authenticate(request));
    const connected = await connectionStore.list(auth.id);
    return {
      providers: (["google", "microsoft"] as const).flatMap((provider) => (["calendar", "email"] as const).map((resource) => {
        const row = connected.find((item) => item.provider === provider && item.resource === resource);
        return {
          id: row?.id ?? null,
          provider,
          resource,
          providerName: providerName(provider, resource),
          configured: connectorConfigured(provider),
          connected: Boolean(row),
          accountEmail: row?.accountEmail ?? null,
          displayName: row?.displayName ?? null,
          scopes: row?.scopes ?? [],
          updatedAt: row?.updatedAt ?? null,
        };
      })),
    };
  });

  app.post("/api/account/connections/:provider/:resource/oauth", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request, reply) => {
    const auth = requireAuth(await authenticate(request));
    requireCsrf(request, auth);
    const params = request.params as { provider: string; resource: string };
    const provider = serviceConnectionProviderSchema.parse(params.provider) as CalendarProvider;
    const resource = serviceConnectionResourceSchema.parse(params.resource) as ServiceResource;
    if (!connectorConfigured(provider))
      throw new ConnectorError(503, `${providerName(provider, resource)} is not configured yet.`);
    const attempt = newOAuthAttempt();
    const stateHash = digest(attempt.state);
    const origin = originFor(request);
    await connectionStore.saveAttempt({
      stateHash,
      owner: auth.id,
      sessionHash: auth.sessionHash,
      provider,
      resource,
      origin,
      verifier: attempt.verifier,
    });
    const authorizationUrl = createAuthorizationUrl({
      provider,
      resource,
      state: attempt.state,
      verifier: attempt.verifier,
      redirectUri: callbackUri(origin, provider, resource),
    });
    return reply.send({ authorizationUrl });
  });

  app.get("/api/account/connections/:provider/:resource/callback", async (request, reply) => {
    const params = request.params as { provider: string; resource: string };
    const provider = serviceConnectionProviderSchema.parse(params.provider) as CalendarProvider;
    const resource = serviceConnectionResourceSchema.parse(params.resource) as ServiceResource;
    const origin = originFor(request);
    const auth = requireAuth(await authenticate(request));
    const url = new URL(request.url, origin);
    const state = url.searchParams.get("state");
    if (!state || state.length > 128)
      throw new ConnectorError(400, "Connection authorization expired. Start again from settings.");
    const attempt = await connectionStore.consumeAttempt({
      stateHash: digest(state),
      owner: auth.id,
      sessionHash: auth.sessionHash,
    });
    if (!attempt || attempt.origin !== origin || attempt.provider !== provider || attempt.resource !== resource)
      throw new ConnectorError(400, "Connection authorization expired. Start again from settings.");
    const returnTo = `${origin}/?serviceConnection=${provider}&resource=${resource}`;
    if (url.searchParams.has("error"))
      return reply.redirect(`${returnTo}&status=denied`);
    const code = url.searchParams.get("code");
    if (!code || code.length > 4096)
      return reply.redirect(`${returnTo}&status=failed`);
    try {
      const tokens = await exchangeAuthorizationCode({
        provider,
        resource,
        code,
        verifier: attempt.verifier,
        redirectUri: callbackUri(origin, provider, resource),
      });
      const grantedScopes = new Set(tokens.scope.split(/\s+/).map((item) => item.toLowerCase()));
      const missing = requiredScopes(provider, resource).filter((scope) =>
        !grantedScopes.has(scope.toLowerCase()),
      );
      if (missing.length)
        throw new ConnectorError(403, "The required service permissions were not granted.");
      if (!tokens.refresh_token)
        throw new ConnectorError(400, "The provider did not grant ongoing access. Reconnect and approve the requested access.");
      const profile = await fetchProviderProfile(provider, tokens.access_token);
      await connectionStore.save(auth.id, provider, resource, profile, tokens.scope.split(/\s+/), tokens);
      return reply.redirect(`${returnTo}&status=connected`);
    } catch {
      return reply.redirect(`${returnTo}&status=failed`);
    }
  });

  app.delete("/api/account/connections/:provider/:resource", async (request) => {
    const auth = requireAuth(await authenticate(request));
    requireCsrf(request, auth);
    const params = request.params as { provider: string; resource: string };
    const provider = serviceConnectionProviderSchema.parse(params.provider) as CalendarProvider;
    const resource = serviceConnectionResourceSchema.parse(params.resource) as ServiceResource;
    await connectionStore.disconnect(auth.id, provider, resource);
    return { disconnected: true };
  });

  app.get("/api/account/connections/:provider/availability", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (request) => {
    const auth = requireAuth(await authenticate(request));
    const provider = serviceConnectionProviderSchema.parse(
      (request.params as { provider: string }).provider,
    ) as CalendarProvider;
    const query = z.strictObject({
      startAt: z.iso.datetime(),
      endAt: z.iso.datetime(),
    }).parse(request.query);
    const start = Date.parse(query.startAt);
    const end = Date.parse(query.endAt);
    if (end <= start || end - start > 31 * 86400000)
      throw new ConnectorError(400, "Choose a date range of up to 31 days.");
    return invokeCalendarTool(
      "calendar.availability.read",
      {
        actorId: auth.id,
        applicationId: "account-settings",
        agentId: "organon.connected-services.settings",
        agentVersion: "0.1.0",
        runId: randomUUID(),
      },
      { provider, ...query },
    );
  });

  app.post("/api/account/connections/:provider/meeting-proposals", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request) => {
    const auth = requireAuth(await authenticate(request));
    requireCsrf(request, auth);
    const provider = serviceConnectionProviderSchema.parse(
      (request.params as { provider: string }).provider,
    ) as CalendarProvider;
    return {
      proposal: await invokeCalendarTool(
        "calendar.meeting.propose",
        {
          actorId: auth.id,
          applicationId: "account-settings",
          agentId: "organon.connected-services.settings",
          agentVersion: "0.1.0",
          runId: randomUUID(),
        },
        { provider, ...(request.body as Record<string, unknown>) },
      ),
    };
  });

  app.post("/api/account/connections/meeting-proposals/:id/approve", async (request) => {
    const auth = requireAuth(await authenticate(request));
    requireCsrf(request, auth);
    const id = z.uuid().parse((request.params as { id: string }).id);
    const prior = await connectionStore.getProposal(auth.id, id);
    if (!prior || prior.status !== "pending")
      throw new ConnectorError(409, "This meeting proposal is no longer available.");
    if (Date.parse(prior.expiresAt) <= Date.now())
      throw new ConnectorError(410, "This meeting proposal expired. Prepare it again.");
    const started = await connectionStore.beginProposal(auth.id, id);
    if (!started)
      throw new ConnectorError(409, "This meeting proposal has already been used.");
    const proposal: MeetingProposal = { ...prior, status: "executing" };
    try {
      const result = await createApprovedMeeting(auth.id, proposal);
      await connectionStore.finishProposal(auth.id, id, result);
      return {
        proposal: {
          ...proposal,
          status: "completed",
          meetingUrl: result.meetingUrl,
        },
      };
    } catch (error) {
      await connectionStore.finishProposal(auth.id, id, null);
      throw error;
    }
  });

  app.post("/api/account/connections/meeting-proposals/:id/reject", async (request) => {
    const auth = requireAuth(await authenticate(request));
    requireCsrf(request, auth);
    const id = z.uuid().parse((request.params as { id: string }).id);
    if (!(await connectionStore.cancelProposal(auth.id, id)))
      throw new ConnectorError(409, "This meeting proposal is no longer available.");
    return { rejected: true };
  });

  app.post("/api/account/connections/:provider/email-proposals", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (request) => {
    const auth = requireAuth(await authenticate(request));
    requireCsrf(request, auth);
    const provider = serviceConnectionProviderSchema.parse((request.params as { provider: string }).provider) as CalendarProvider;
    const payload = emailSendProposalInputSchema.parse(request.body);
    return { proposal: await connectionStore.createEmailProposal(auth.id, provider, payload) };
  });
  app.post("/api/account/connections/email-proposals/:id/approve", async (request) => {
    const auth = requireAuth(await authenticate(request));
    requireCsrf(request, auth);
    const id = z.uuid().parse((request.params as { id: string }).id);
    const prior = await connectionStore.getEmailProposal(auth.id, id);
    if (!prior || prior.status !== "pending") throw new ConnectorError(409, "This email proposal is no longer available.");
    if (Date.parse(prior.expiresAt) <= Date.now()) throw new ConnectorError(410, "This email proposal expired. Prepare it again.");
    const started = await connectionStore.beginEmailProposal(auth.id, id);
    if (!started) throw new ConnectorError(409, "This email proposal has already been used.");
    try {
      const providerMessageId = await sendApprovedEmail(auth.id, started.provider, started);
      await connectionStore.finishEmailProposal(auth.id, id, providerMessageId);
      return { proposal: { ...prior, status: "completed", providerMessageId } };
    } catch (error) {
      await connectionStore.finishEmailProposal(auth.id, id, null);
      throw error;
    }
  });
  app.post("/api/account/connections/email-proposals/:id/reject", async (request) => {
    const auth = requireAuth(await authenticate(request));
    requireCsrf(request, auth);
    const id = z.uuid().parse((request.params as { id: string }).id);
    if (!(await connectionStore.cancelEmailProposal(auth.id, id))) throw new ConnectorError(409, "This email proposal is no longer available.");
    return { rejected: true };
  });
}
