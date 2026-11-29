import { createHash, randomBytes } from "node:crypto";
import type { CalendarProvider, ServiceResource, StoredCalendarTokens } from "./store.ts";
import { config } from "../config.ts";

export class ConnectorError extends Error {
  readonly statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}
const scopes: Record<CalendarProvider, Record<ServiceResource, string[]>> = {
  google: {
    calendar: [
      "openid",
      "email",
      "profile",
      "https://www.googleapis.com/auth/calendar.freebusy",
      "https://www.googleapis.com/auth/calendar.events.owned",
    ],
    email: [
      "openid",
      "email",
      "profile",
      "https://www.googleapis.com/auth/gmail.send",
    ],
  },
  microsoft: {
    calendar: ["openid", "profile", "email", "offline_access", "User.Read", "Calendars.ReadWrite"],
    email: ["openid", "profile", "email", "offline_access", "User.Read", "Mail.Send"],
  },
};
const providerConfig = (provider: CalendarProvider) =>
  provider === "google"
    ? {
        clientId: config.GOOGLE_CONNECTOR_CLIENT_ID,
        clientSecret: config.GOOGLE_CONNECTOR_CLIENT_SECRET,
        authorizationEndpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        tokenEndpoint: "https://oauth2.googleapis.com/token",
        userInfoEndpoint: "https://openidconnect.googleapis.com/v1/userinfo",
      }
    : {
        clientId: config.MICROSOFT_CONNECTOR_CLIENT_ID,
        clientSecret: config.MICROSOFT_CONNECTOR_CLIENT_SECRET,
        authorizationEndpoint:
          "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
        tokenEndpoint:
          "https://login.microsoftonline.com/common/oauth2/v2.0/token",
        userInfoEndpoint:
          "https://graph.microsoft.com/v1.0/me?$select=id,displayName,mail,userPrincipalName",
      };
export function connectorConfigured(provider: CalendarProvider) {
  const settings = providerConfig(provider);
  return Boolean(settings.clientId && settings.clientSecret);
}
export function requiredScopes(provider: CalendarProvider, resource: ServiceResource) {
  return provider === "google"
    ? resource === "calendar"
      ? scopes.google.calendar.slice(3)
      : ["https://www.googleapis.com/auth/gmail.send"]
    : [resource === "calendar" ? "Calendars.ReadWrite" : "Mail.Send"];
}
export function createAuthorizationUrl(input: {
  provider: CalendarProvider;
  resource: ServiceResource;
  state: string;
  verifier: string;
  redirectUri: string;
}) {
  const settings = providerConfig(input.provider);
  if (!settings.clientId || !settings.clientSecret)
    throw new ConnectorError(
      503,
      "This service connection is not configured yet.",
    );
  const challenge = createHash("sha256")
    .update(input.verifier)
    .digest("base64url");
  const url = new URL(settings.authorizationEndpoint);
  url.search = new URLSearchParams({
    client_id: settings.clientId,
    response_type: "code",
    redirect_uri: input.redirectUri,
    response_mode: "query",
    scope: scopes[input.provider][input.resource].join(" "),
    state: input.state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...(input.provider === "google"
      ? { access_type: "offline", prompt: "consent", include_granted_scopes: "true" }
      : {}),
  }).toString();
  return url.toString();
}
function tokenShape(data: unknown) {
  if (!data || typeof data !== "object")
    throw new ConnectorError(502, "The provider returned an invalid response.");
  const value = data as Record<string, unknown>;
  if (
    typeof value.access_token !== "string" ||
    typeof value.expires_in !== "number"
  )
    throw new ConnectorError(502, "The provider returned an invalid response.");
  return value;
}
async function tokenRequest(
  provider: CalendarProvider,
  body: URLSearchParams,
): Promise<Record<string, unknown>> {
  const settings = providerConfig(provider);
  if (!settings.clientId || !settings.clientSecret)
    throw new ConnectorError(503, "This service connection is unavailable.");
  body.set("client_id", settings.clientId);
  body.set("client_secret", settings.clientSecret);
  let response: Response;
  try {
    response = await fetch(settings.tokenEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new ConnectorError(502, "The provider could not be reached.");
  }
  if (!response.ok)
    throw new ConnectorError(
      400,
      "The provider did not complete authorization. Disconnect and try again.",
    );
  try {
    return tokenShape(await response.json());
  } catch (error) {
    if (error instanceof ConnectorError) throw error;
    throw new ConnectorError(502, "The provider returned an invalid response.");
  }
}
export async function exchangeAuthorizationCode(input: {
  provider: CalendarProvider;
  resource: ServiceResource;
  code: string;
  verifier: string;
  redirectUri: string;
}): Promise<StoredCalendarTokens> {
  const data = await tokenRequest(
    input.provider,
    new URLSearchParams({
      grant_type: "authorization_code",
      code: input.code,
      redirect_uri: input.redirectUri,
      code_verifier: input.verifier,
    }),
  );
  return {
    access_token: data.access_token as string,
    refresh_token:
      typeof data.refresh_token === "string" ? data.refresh_token : "",
    token_type: typeof data.token_type === "string" ? data.token_type : "Bearer",
    expires_at: Date.now() + (data.expires_in as number) * 1000,
    scope:
      typeof data.scope === "string"
        ? data.scope
        : scopes[input.provider][input.resource].join(" "),
  };
}
export async function refreshTokens(
  provider: CalendarProvider,
  previous: StoredCalendarTokens,
): Promise<StoredCalendarTokens> {
  if (!previous.refresh_token)
    throw new ConnectorError(
      401,
      "Reconnect this calendar account to continue.",
    );
  const data = await tokenRequest(
    provider,
    new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: previous.refresh_token,
    }),
  );
  return {
    access_token: data.access_token as string,
    refresh_token:
      typeof data.refresh_token === "string"
        ? data.refresh_token
        : previous.refresh_token,
    token_type:
      typeof data.token_type === "string" ? data.token_type : previous.token_type,
    expires_at: Date.now() + (data.expires_in as number) * 1000,
    scope: typeof data.scope === "string" ? data.scope : previous.scope,
  };
}
export async function fetchProviderProfile(
  provider: CalendarProvider,
  accessToken: string,
) {
  const settings = providerConfig(provider);
  let response: Response;
  try {
    response = await fetch(settings.userInfoEndpoint, {
      headers: { Authorization: `Bearer ${accessToken}` },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new ConnectorError(502, "The provider could not confirm the account.");
  }
  if (!response.ok)
    throw new ConnectorError(400, "The provider could not confirm the account.");
  const data = (await response.json()) as Record<string, unknown>;
  if (provider === "google") {
    if (
      typeof data.sub !== "string" ||
      typeof data.email !== "string" ||
      data.email_verified !== true
    )
      throw new ConnectorError(400, "Use a provider account with a verified email.");
    return {
      subject: data.sub,
      email: data.email,
      displayName: typeof data.name === "string" ? data.name : data.email,
    };
  }
  if (typeof data.id !== "string")
    throw new ConnectorError(400, "The provider could not confirm the account.");
  const email =
    typeof data.mail === "string" && data.mail
      ? data.mail
      : typeof data.userPrincipalName === "string"
        ? data.userPrincipalName
        : "";
  if (!email.includes("@"))
    throw new ConnectorError(400, "The provider did not return a usable account email.");
  return {
    subject: data.id,
    email,
    displayName:
      typeof data.displayName === "string" ? data.displayName : email,
  };
}
export function newOAuthAttempt() {
  return {
    state: randomBytes(32).toString("base64url"),
    verifier: randomBytes(48).toString("base64url"),
  };
}
