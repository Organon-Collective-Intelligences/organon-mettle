import type { CalendarProvider, StoredCalendarTokens } from "./store.ts";
import { connectionStore } from "./store.ts";
import { ConnectorError, refreshTokens } from "./oauth.ts";

async function tokenFor(owner: string, provider: CalendarProvider) {
  const connection = await connectionStore.get(owner, provider, "email");
  if (!connection)
    throw new ConnectorError(404, "Connect an email account before using this action.");
  let tokens = connection.tokens;
  if (tokens.expires_at <= Date.now() + 60_000) {
    tokens = await refreshTokens(provider, tokens);
    await connectionStore.updateTokens(owner, provider, "email", tokens);
  }
  return tokens;
}

async function providerRequest(
  tokens: StoredCalendarTokens,
  url: string,
  init: RequestInit,
) {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${tokens.access_token}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw new ConnectorError(502, "The email provider could not be reached.");
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403)
      throw new ConnectorError(401, "The email permission expired or changed. Reconnect the account and try again.");
    throw new ConnectorError(502, "The email provider could not complete the approved send.");
  }
  if (response.status === 202) return { accepted: true };
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    throw new ConnectorError(502, "The email provider returned an invalid response.");
  }
}

export async function sendApprovedEmail(
  owner: string,
  provider: CalendarProvider,
  email: { recipients: string[]; subject: string; body: string },
) {
  const tokens = await tokenFor(owner, provider);
  if (provider === "google") {
    const message = [
      `To: ${email.recipients.join(", ")}`,
      `Subject: ${email.subject}`,
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: 8bit",
      "",
      email.body.replace(/\r?\n/g, "\r\n"),
    ].join("\r\n");
    const result = await providerRequest(
      tokens,
      "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
      {
        method: "POST",
        body: JSON.stringify({ raw: Buffer.from(message, "utf8").toString("base64url") }),
      },
    );
    if (typeof result.id !== "string")
      throw new ConnectorError(502, "The email provider did not confirm the sent message.");
    return result.id;
  }
  const result = await providerRequest(
    tokens,
    "https://graph.microsoft.com/v1.0/me/sendMail",
    {
      method: "POST",
      body: JSON.stringify({
        message: {
          subject: email.subject,
          body: { contentType: "Text", content: email.body },
          toRecipients: email.recipients.map((address) => ({ emailAddress: { address } })),
        },
        saveToSentItems: true,
      }),
    },
  );
  return typeof result.id === "string" ? result.id : "accepted";
}
