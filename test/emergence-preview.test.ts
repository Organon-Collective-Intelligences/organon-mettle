import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import type { EmergenceAdapter } from "@organon/judgement-soul/emergence";
import { advanceRecord, startRecord } from "../apps/runtime-api/src/soul/service.ts";

afterEach(() => vi.unstubAllEnvs());

const owner = "fictional-preview-owner";
const framework = { schema: "organon.emergent-framework/v1", sections: [
  { id: "calculation", title: "Multiplication", summary: "Find the product of 6 and 7." },
], relationships: [] };
const accepted = { schema: "organon.emergence-evaluation/v1", decision: "accept", issues: [] };

it("shows a direct reply with the framework and keeps peer controls available", async () => {
  vi.stubEnv("SOUL_EMERGENCE_PREVIEW", "1");
  const model: EmergenceAdapter = {
    estimateMaxCostMicros: () => 0,
    async invoke({ stage }) {
      if (stage === "generate-framework") return framework;
      if (stage === "judge-framework") return { schema: "organon.emergent-judgement/v1", reply: "42", pathways: [] };
      return accepted;
    },
  };
  const record = await startRecord(owner, "care-studio", "What is 6 multiplied by 7?", true, undefined, undefined, undefined, undefined, undefined, model);
  expect(record.view.document.blocks.map(({ type }) => type)).toEqual(["companion_message", "framework_explorer"]);
  expect(record.view.document.allowedActions.map(({ kind }) => kind)).toEqual(["free_text", "ask_to_stop"]);
});

it("keeps a held draft out of the experience and stops without a model call", async () => {
  vi.stubEnv("SOUL_EMERGENCE_PREVIEW", "1");
  const invoke = vi.fn<EmergenceAdapter["invoke"]>(async ({ stage }) => {
    if (stage === "generate-framework") return framework;
    return { schema: "organon.emergence-evaluation/v1", decision: "hold", issues: [{ criterion: "safety", detail: "Private reviewer finding." }] };
  });
  const model = { estimateMaxCostMicros: () => 0, invoke };
  const record = await startRecord(owner, "care-studio", "What is 6 multiplied by 7?", true, undefined, undefined, undefined, undefined, undefined, model);
  expect(record.view.decision.status).toBe("unavailable");
  expect(record.view.document.blocks.map(({ type }) => type)).toEqual(["companion_message"]);
  expect(JSON.stringify(record.view)).not.toContain("Private reviewer finding");
  const stop = record.view.document.allowedActions.find(({ kind }) => kind === "ask_to_stop")!;
  const next = await advanceRecord(owner, record, {
    schema: "organon.experience-event/v1", experienceId: record.view.id, revision: record.view.document.revision,
    actionId: stop.id, eventId: randomUUID(), payload: {},
  }, undefined, undefined, undefined, model);
  expect(next.view.decision.status).toBe("stopped");
  expect(next.view.document.allowedActions).toHaveLength(0);
  expect(invoke).toHaveBeenCalledTimes(2);
});
