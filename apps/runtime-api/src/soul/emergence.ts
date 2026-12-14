import { z } from "zod";
import { composeEmergentExperience } from "@organon/experience-composer";
import { soulSessionViewSchema } from "@organon/experience-contracts";
import { emergenceEvaluationSchema, emergentFrameworkSchema, emergentJudgementSchema } from "@organon/judgement-soul/contracts";
import { runEmergence } from "@organon/judgement-soul/emergence";
import type { EmergenceAdapter, FrameworkRequest } from "@organon/judgement-soul/emergence";
import type { CapabilityResult } from "@organon/runtime";
import type { SoulRecord } from "./service.ts";
import { emergenceProfiles } from "./companions.ts";
import { generateLiveJson } from "./uc00.ts";

export type EmergenceSession = { dialogue: NonNullable<FrameworkRequest["dialogue"]> };

export const liveEmergenceAdapter: EmergenceAdapter = {
  // Upper bound at Small 4's EU list rates, full input context, and 1,200 output tokens.
  estimateMaxCostMicros: () => 45_000,
  async invoke({ stage, input, systemPrompt }, signal) {
    if (process.env.SOUL_AGEING_ALLOW_PAID !== "1") return undefined;
    const contract = stage === "generate-framework" || stage === "refine-framework" ? emergentFrameworkSchema
      : stage === "evaluate-framework" || stage === "evaluate-judgement" ? emergenceEvaluationSchema
        : emergentJudgementSchema;
    const schema = z.toJSONSchema(contract);
    delete schema.$schema;
    return (await generateLiveJson(z.unknown(), systemPrompt, input, signal, 1200, undefined, {
      route: "mistral-eu", model: "mistral-small-2603", allowPaid: true,
      responseFormat: { type: "json_schema", json_schema: { name: "emergent_turn", strict: true, schema } },
    }))?.value;
  },
};

type Reply = Parameters<typeof composeEmergentExperience>[1];
export function renderEmergentTurn(
  record: SoulRecord,
  enquiry: string,
  reply: Reply,
  status: SoulRecord["view"]["decision"]["status"],
  capabilities: string[] = [],
): SoulRecord {
  const assistant = "reply" in reply ? reply.reply : reply.judgement.reply;
  const dialogue: EmergenceSession["dialogue"] = [
    ...(record.state.emergence?.dialogue ?? []),
    { role: "user", content: enquiry }, { role: "assistant", content: assistant },
  ];
  return {
    state: { ...record.state, emergence: { dialogue: dialogue.slice(-8) } },
    view: soulSessionViewSchema.parse({
      ...record.view, document: composeEmergentExperience(record.view.document, reply),
      decision: { ...record.view.decision, capabilities, status, mode: "live-conversation" },
    }),
  };
}

export async function generateEmergentTurn(record: SoulRecord, enquiry: string, adapter: EmergenceAdapter, signal?: AbortSignal) {
  const result = await runEmergence({
    ...emergenceProfiles[record.view.document.applicationId],
    enquiry, dialogue: record.state.emergence?.dialogue,
  }, adapter, { signal, limits: { maxCostMicros: 360_000 } });
  return result.status === "released"
    ? renderEmergentTurn(record, enquiry, result, "ready")
    : renderEmergentTurn(record, enquiry, {
      reply: "I couldn’t prepare a reviewed reply for this turn. You can add more context or try asking again.",
    }, "unavailable");
}

export function renderCapabilityResults(record: SoulRecord, enquiry: string, entries: readonly { capability: string; result: CapabilityResult }[]) {
  const complete = entries.some(({ result }) => result.status === "complete");
  return renderEmergentTurn(record, enquiry, {
    ...(entries.some(({ result }) => result.status === "complete" && result.surface === "scenario-explorer") ? { scenario: {} } : {}),
    reply: complete ? "Here are the results for that enquiry." : "The available capability couldn’t complete that enquiry.",
    results: entries.map(({ result }) => result),
  }, complete ? "complete" : "unavailable", entries.map(({ capability }) => capability));
}
