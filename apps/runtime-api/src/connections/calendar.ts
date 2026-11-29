import type {
  CalendarProvider,
  MeetingProposal,
  StoredCalendarTokens,
} from "./store.ts";
import { connectionStore } from "./store.ts";
import { ConnectorError, refreshTokens } from "./oauth.ts";

async function tokenFor(owner: string, provider: CalendarProvider) {
  const connection = await connectionStore.get(owner, provider, "calendar");
  if (!connection)
    throw new ConnectorError(404, "Connect a calendar before using this tool.");
  let tokens = connection.tokens;
  if (tokens.expires_at <= Date.now() + 60_000) {
    tokens = await refreshTokens(provider, tokens);
    await connectionStore.updateTokens(owner, provider, "calendar", tokens);
  }
  return { account: connection.account, tokens };
}
async function providerRequest(
  tokens: StoredCalendarTokens,
  url: string,
  init: RequestInit = {},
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
    throw new ConnectorError(502, "The calendar provider could not be reached.");
  }
  if (!response.ok) {
    if (response.status === 401 || response.status === 403)
      throw new ConnectorError(
        401,
        "The calendar permission expired or changed. Reconnect the account and try again.",
      );
    throw new ConnectorError(
      502,
      "The calendar provider could not complete that action. Check the account and try again.",
    );
  }
  if (response.status === 204) return {};
  try {
    return (await response.json()) as Record<string, any>;
  } catch {
    throw new ConnectorError(502, "The calendar provider returned an invalid response.");
  }
}
export async function readAvailability(
  owner: string,
  provider: CalendarProvider,
  startAt: string,
  endAt: string,
) {
  const { account, tokens } = await tokenFor(owner, provider);
  let intervals: Array<{ startAt: string; endAt: string }> = [];
  if (provider === "google") {
    const result = await providerRequest(
      tokens,
      "https://www.googleapis.com/calendar/v3/freeBusy",
      {
        method: "POST",
        body: JSON.stringify({
          timeMin: startAt,
          timeMax: endAt,
          items: [{ id: "primary" }],
        }),
      },
    );
    const busy = result.calendars?.primary?.busy;
    if (!Array.isArray(busy))
      throw new ConnectorError(502, "The calendar provider returned no availability.");
    intervals = busy.flatMap((item: Record<string, unknown>) =>
      typeof item.start === "string" && typeof item.end === "string"
        ? [{ startAt: item.start, endAt: item.end }]
        : [],
    );
  } else {
    const result = await providerRequest(
      tokens,
      "https://graph.microsoft.com/v1.0/me/calendar/getSchedule",
      {
        method: "POST",
        body: JSON.stringify({
          schedules: [account.accountEmail],
          startTime: { dateTime: startAt.slice(0, 19), timeZone: "UTC" },
          endTime: { dateTime: endAt.slice(0, 19), timeZone: "UTC" },
          availabilityViewInterval: 30,
        }),
      },
    );
    const scheduleItems = result.value?.[0]?.scheduleItems;
    if (!Array.isArray(scheduleItems))
      throw new ConnectorError(502, "The calendar provider returned no availability.");
    intervals = scheduleItems.flatMap((item: Record<string, any>) =>
      typeof item.start?.dateTime === "string" &&
      typeof item.end?.dateTime === "string"
        ? [
            {
              startAt: new Date(item.start.dateTime).toISOString(),
              endAt: new Date(item.end.dateTime).toISOString(),
            },
          ]
        : [],
    );
  }
  return {
    provider,
    accountEmail: account.accountEmail,
    busy: intervals,
  };
}
export async function createApprovedMeeting(
  owner: string,
  proposal: MeetingProposal,
) {
  const { tokens } = await tokenFor(owner, proposal.provider);
  if (proposal.provider === "google") {
    const result = await providerRequest(
      tokens,
      "https://www.googleapis.com/calendar/v3/calendars/primary/events?conferenceDataVersion=1&sendUpdates=all",
      {
        method: "POST",
        body: JSON.stringify({
          id: proposal.id.replaceAll("-", ""),
          summary: proposal.title,
          description: proposal.message,
          start: { dateTime: proposal.startAt, timeZone: proposal.timeZone },
          end: { dateTime: proposal.endAt, timeZone: proposal.timeZone },
          attendees: proposal.attendees.map((email) => ({ email })),
          conferenceData: {
            createRequest: {
              requestId: proposal.id,
              conferenceSolutionKey: { type: "hangoutsMeet" },
            },
          },
        }),
      },
    );
    const meetingUrl =
      (typeof result.hangoutLink === "string" && result.hangoutLink) ||
      result.conferenceData?.entryPoints?.find(
        (item: Record<string, unknown>) => item.entryPointType === "video",
      )?.uri ||
      null;
    if (typeof result.id !== "string")
      throw new ConnectorError(502, "The meeting was not confirmed by the provider.");
    return { eventId: result.id, meetingUrl };
  }
  const result = await providerRequest(
    tokens,
    "https://graph.microsoft.com/v1.0/me/events",
    {
      method: "POST",
      body: JSON.stringify({
        subject: proposal.title,
        body: { contentType: "text", content: proposal.message },
        start: {
          dateTime: proposal.startAt.slice(0, 19),
          timeZone: "UTC",
        },
        end: {
          dateTime: proposal.endAt.slice(0, 19),
          timeZone: "UTC",
        },
        attendees: proposal.attendees.map((email) => ({
          emailAddress: { address: email },
          type: "required",
        })),
        isOnlineMeeting: true,
        onlineMeetingProvider: "teamsForBusiness",
        transactionId: proposal.id,
      }),
    },
  );
  if (typeof result.id !== "string")
    throw new ConnectorError(502, "The meeting was not confirmed by the provider.");
  return {
    eventId: result.id,
    meetingUrl:
      typeof result.onlineMeeting?.joinUrl === "string"
        ? result.onlineMeeting.joinUrl
        : null,
  };
}
