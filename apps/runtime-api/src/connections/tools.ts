import { z } from "zod";
import {
  calendarMeetingProposalInputSchema,
  serviceConnectionProviderSchema,
} from "@organon/account-contracts";
import type { CalendarProvider } from "./store.ts";
import { connectionStore } from "./store.ts";
import { readAvailability } from "./calendar.ts";
import { ConnectorError } from "./oauth.ts";

/** Identity is injected by the authenticated runtime; tool input cannot choose an owner. */
export interface ConnectorToolContext {
  actorId: string;
  applicationId: string;
  agentId: string;
  agentVersion: string;
  runId: string;
}
const availabilityInput = z.strictObject({
  provider: serviceConnectionProviderSchema,
  startAt: z.iso.datetime(),
  endAt: z.iso.datetime(),
});
const meetingProposalInput = z.strictObject({
  provider: serviceConnectionProviderSchema,
  ...calendarMeetingProposalInputSchema.shape,
});
export const calendarToolDefinitions = {
  "calendar.availability.read": {
    description:
      "Read only busy intervals from the signed-in user's explicitly connected calendar for a bounded date range.",
    inputSchema: availabilityInput,
    sideEffect: false,
  },
  "calendar.meeting.propose": {
    description:
      "Prepare a meeting invitation for human review. This capability never sends invitations; a separate approval action is required.",
    inputSchema: meetingProposalInput,
    sideEffect: false,
  },
} as const;

export async function invokeCalendarTool(
  name: keyof typeof calendarToolDefinitions,
  context: ConnectorToolContext,
  input: unknown,
) {
  const trustedContext = [
    context.actorId,
    context.applicationId,
    context.agentId,
    context.agentVersion,
    context.runId,
  ];
  if (!trustedContext.every((item) => typeof item === "string" && item.length > 0))
    throw new Error("The connector invocation context is incomplete.");
  if (name === "calendar.availability.read") {
    const value = availabilityInput.parse(input);
    const start = Date.parse(value.startAt);
    const end = Date.parse(value.endAt);
    if (end <= start || end - start > 31 * 86400000)
      throw new ConnectorError(400, "Choose an availability range of up to 31 days.");
    try {
      const result = await readAvailability(
        context.actorId,
        value.provider as CalendarProvider,
        value.startAt,
        value.endAt,
      );
      await connectionStore.recordToolEvent(
        context,
        name,
        "succeeded",
        value.provider as CalendarProvider,
      );
      return result;
    } catch (error) {
      await connectionStore.recordToolEvent(
        context,
        name,
        "failed",
        value.provider as CalendarProvider,
      ).catch(() => undefined);
      throw error;
    }
  }
  const value = meetingProposalInput.parse(input);
  const { provider, ...proposal } = value;
  const start = Date.parse(proposal.startAt);
  const end = Date.parse(proposal.endAt);
  if (start <= Date.now() || end <= start || end - start > 3 * 60 * 60 * 1000)
    throw new ConnectorError(400, "Choose a future meeting lasting no more than three hours.");
  try {
    new Intl.DateTimeFormat("en", { timeZone: proposal.timeZone });
  } catch {
    throw new ConnectorError(400, "Choose a valid time zone.");
  }
  const connection = (await connectionStore.list(context.actorId)).find(
    (item) => item.provider === provider,
  );
  if (!connection)
    throw new ConnectorError(404, "Connect a calendar before proposing a meeting.");
  try {
    const result = await connectionStore.createProposal(
      context.actorId,
      provider as CalendarProvider,
      proposal,
    );
    await connectionStore.recordToolEvent(
      context,
      name,
      "succeeded",
      provider as CalendarProvider,
    ).catch(() => undefined);
    return result;
  } catch (error) {
    await connectionStore.recordToolEvent(
      context,
      name,
      "failed",
      provider as CalendarProvider,
    ).catch(() => undefined);
    throw error;
  }
}
