import { z } from "zod";
import { soulDirectionSchema } from "@organon/experience-contracts";
import { randomUUID, createHash } from "node:crypto";
import {
  observe,
  applySelection,
  compileEnquiry,
} from "@organon/judgement-soul";
import type { SoulState } from "@organon/judgement-soul";
import { composeExperience } from "@organon/experience-composer";
import { createReferenceCapabilities, executeEnquiry } from "@organon/runtime";
import { soulSessionViewSchema } from "@organon/experience-contracts";
import type {
  ExperienceEvent,
  SoulSessionView,
} from "@organon/experience-contracts";
export class SoulError extends Error {
  statusCode: number;
  code: string;
  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}
export const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export interface SoulRecord {
  state: SoulState;
  view: SoulSessionView;
}
const registry = createReferenceCapabilities();
async function compose(
  owner: string,
  applicationId: SoulSessionView["document"]["applicationId"],
  record: SoulRecord,
): Promise<SoulRecord> {
  const plan = compileEnquiry(record.state);
  const results = await executeEnquiry(plan, registry, {
    actorId: owner,
    tenantId: `personal:${owner}`,
    applicationId,
    runId: randomUUID(),
    grants: registry.names(),
  });
  const document = composeExperience({
    id: record.view.id,
    applicationId,
    revision: record.view.document.revision,
    state: record.state,
    plan,
    results,
  });
  const status = record.state.stopped
    ? "stopped"
    : record.state.urgent
      ? "needs-human"
      : results.some((x) => x.status === "unavailable")
        ? "unavailable"
        : record.state.direction
          ? "complete"
          : "ready";
  return {
    state: record.state,
    view: soulSessionViewSchema.parse({
      ...record.view,
      document,
      decision: {
        strategy: plan.strategy,
        capabilities: plan.steps.map((x) => x.capability),
        status,
        agentId: "organon.judgement-soul",
        agentVersion: "0.1.0",
        mode: "synthetic-reference",
      },
    }),
  };
}
export async function startRecord(
  owner: string,
  applicationId: SoulSessionView["document"]["applicationId"],
  input: string,
): Promise<SoulRecord> {
  const id = randomUUID();
  return compose(owner, applicationId, {
    state: observe(input),
    view: {
      id,
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      document: {
        schema: "organon.experience/v1",
        experienceId: id,
        sessionId: id,
        applicationId,
        revision: 1,
        blocks: [],
        allowedActions: [],
      },
      decision: {
        strategy: "listen",
        capabilities: [],
        status: "ready",
        agentId: "organon.judgement-soul",
        agentVersion: "0.1.0",
        mode: "synthetic-reference",
      },
    },
  });
}
export async function advanceRecord(
  owner: string,
  record: SoulRecord,
  event: ExperienceEvent,
): Promise<SoulRecord> {
  const doc = record.view.document;
  if (event.experienceId !== doc.experienceId)
    throw new SoulError(
      "WRONG_EXPERIENCE",
      "This action belongs to another experience.",
      409,
    );
  if (event.revision !== doc.revision)
    throw new SoulError(
      "STALE_REVISION",
      "This experience changed. Reload it before choosing again.",
      409,
    );
  const action = doc.allowedActions.find((x) => x.id === event.actionId);
  if (!action)
    throw new SoulError(
      "ACTION_NOT_ALLOWED",
      "This action is not offered.",
      403,
    );
  if (action.kind === "select_direction") {
    const { choiceId } = z
      .strictObject({ choiceId: soulDirectionSchema })
      .parse(event.payload);
    if (!action.choiceIds.includes(choiceId))
      throw new SoulError(
        "ACTION_NOT_ALLOWED",
        "This choice is not offered.",
        403,
      );
  }
  const state = applySelection(record.state, action.kind, event.payload);
  return compose(owner, doc.applicationId, {
    state,
    view: { ...record.view, document: { ...doc, revision: doc.revision + 1 } },
  });
}
