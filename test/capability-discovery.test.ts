import { expect, it, vi } from "vitest";
import { z } from "zod";
import { CapabilityRegistry } from "@organon/runtime";
import type { Capability, RuntimeContext } from "@organon/runtime";
import { runCapabilityAction } from "@organon/runtime/discovery";
import type { CapabilityActionOptions } from "@organon/runtime/discovery";
import { runSoulCapabilityAction } from "../apps/runtime-api/src/soul/service.ts";

const context: RuntimeContext = {
  actorId: "peer", tenantId: "tenant", applicationId: "care-studio", runId: "run",
  grants: ["discover.rooms", "agent.compare", "links.extract"],
};
const input = z.strictObject({ topic: z.string().min(1) });
const result = (text: string): Awaited<ReturnType<Capability["execute"]>> => ({
  status: "complete", text, sourceRefs: [], uncertainty: [],
});
const room = { id: "room", description: "Find rooms that are available at the times discussed." };
const compare = { id: "compare", description: "Compare these options against the peer's timing needs." };
const action = { kind: "request-action", enquiry: "Find an evening room and compare the options." } as const;
const turn: NonNullable<CapabilityActionOptions["releasedTurn"]> = {
  status: "released",
  framework: {
    schema: "organon.emergent-framework/v1",
    sections: [
      { id: "timing", title: "Evenings", summary: "Meet after work." },
      { id: "access", title: "Room availability", summary: "Find space with evening access." },
      { id: "private", title: "Unrelated detail", summary: "Keep this outside the chosen enquiry." },
    ],
    relationships: [{ from: "timing", to: "access", description: "The meeting time constrains which rooms are available." }],
  },
  judgement: {
    schema: "organon.emergent-judgement/v1", reply: "Compare access and timing.",
    pathways: [{ label: "Find an evening room", enquiry: action.enquiry, sectionIds: ["timing", "access"] }],
  },
};

it("discovers a newly registered agent after selection and passes its declared dependency result", async () => {
  const first = vi.fn(async () => result("Room A is open after work."));
  const second = vi.fn<Capability["execute"]>(async (_, runtime) => {
    expect(runtime.dependencyResults).toEqual([{ capability: "discover.rooms", result: result("Room A is open after work.") }]);
    return result("Room A meets the timing requirement.");
  });
  const registry = new CapabilityRegistry().register({
    name: "discover.rooms", sideEffect: false, input, discovery: { kind: "tool", description: "Find open rooms." }, execute: first,
  });
  const model = vi.fn<CapabilityActionOptions["model"]>(async (stage, _, data) => {
    if (stage === "identify-requirements") {
      expect(data).toEqual({ enquiry: action.enquiry, sections: turn.framework.sections.slice(0, 2), relationships: turn.framework.relationships });
      return { requirements: [room, compare] };
    }
    const { catalogue } = data as { catalogue: ReturnType<CapabilityRegistry["catalogue"]> };
    const comparison = catalogue.find(({ description }) => description === "Compare room results against a timing requirement.");
    if (!comparison) return { decisions: [
      { kind: "match", requirementId: room.id, capability: "discover.rooms", inputs: { topic: "Evenings" }, dependsOn: [] },
      { kind: "missing", requirementId: compare.id },
    ] };
    expect(comparison.inputSchema).toMatchObject({ required: ["topic"] });
    return { decisions: [
      { kind: "match", requirementId: room.id, capability: "discover.rooms", inputs: { topic: "Evenings" }, dependsOn: [] },
      { kind: "match", requirementId: compare.id, capability: comparison.name, inputs: { topic: "Evenings" }, dependsOn: [room.id] },
    ] };
  });
  const options = { action: { kind: "select-pathway", pathwayIndex: 0 } as const, releasedTurn: turn, context, registry, model };
  await expect(runCapabilityAction(options)).resolves.toEqual({ status: "blocked", issues: [{ status: "missing", requirement: compare.description }] });
  expect(first).not.toHaveBeenCalled();

  registry.register({
    name: "agent.compare", sideEffect: false, input,
    discovery: { kind: "agent", description: "Compare room results against a timing requirement.", acceptsDependencies: true },
    execute: second,
  });
  await expect(runCapabilityAction(options)).resolves.toEqual({ status: "executed", results: [
    { capability: "discover.rooms", result: result("Room A is open after work.") },
    { capability: "agent.compare", result: result("Room A meets the timing requirement.") },
  ] });
  expect(first).toHaveBeenCalledTimes(1);
  expect(second).toHaveBeenCalledTimes(1);
  expect(model.mock.calls[1]?.[1]).toBe(model.mock.calls[3]?.[1]);
});

it("separates permissions, approvals and missing required inputs without partial execution", async () => {
  const execute = vi.fn(async () => result("Never execute."));
  const registry = new CapabilityRegistry().register({
    name: "discover.rooms", sideEffect: true, input,
    discovery: { kind: "tool", description: "Reserve a room." }, execute,
  });
  const model: CapabilityActionOptions["model"] = async stage => stage === "identify-requirements"
    ? { requirements: [room] }
    : { decisions: [{ kind: "match", requirementId: room.id, capability: "discover.rooms", inputs: {}, dependsOn: [] }] };
  for (const [permission, status] of [
    [{ ...context, grants: [] }, "not-permitted"], [context, "approval-required"],
    [{ ...context, approvedCapabilities: ["discover.rooms"] }, "needs-input"],
  ] as const) {
    await expect(runCapabilityAction({ action, context: permission, registry, model })).resolves.toEqual({
      status: "blocked", issues: [{ status, requirement: room.description }],
    });
  }
  expect(execute).not.toHaveBeenCalled();
});

it("requires an offered, released selection and rejects fabricated capability matches", async () => {
  const model = vi.fn<CapabilityActionOptions["model"]>(async () => ({ requirements: [] }));
  const registry = new CapabilityRegistry();
  await expect(runCapabilityAction({ action: { kind: "select-pathway", pathwayIndex: 0 }, context, registry, model })).rejects.toThrow(/released/);
  await expect(runCapabilityAction({ action: { kind: "select-pathway", pathwayIndex: 1 }, releasedTurn: turn, context, registry, model })).rejects.toThrow(/not offered/);
  expect(model).not.toHaveBeenCalled();
  await expect(runCapabilityAction({ action, context, registry, model })).resolves.toEqual({ status: "no-capability-needed" });
  registry.register({ name: "discover.rooms", input, sideEffect: false, discovery: { kind: "tool", description: "Find open rooms." }, async execute() { return result("Found"); } });
  model.mockResolvedValueOnce({ requirements: [room] }).mockResolvedValueOnce({ decisions: [
    { kind: "match", requirementId: room.id, capability: "invented", inputs: {}, dependsOn: [] },
  ] });
  await expect(runCapabilityAction({ action, context, registry, model })).rejects.toThrow(/unoffered capability/);
});

it("runs an explicit request through the actual Soul registry and link extraction tool", async () => {
  const enquiry = "Extract the links from this text: https://example.com/report";
  const model: CapabilityActionOptions["model"] = async stage => stage === "identify-requirements"
    ? { requirements: [{ id: "extract", description: "Find the literal links in the supplied text." }] }
    : { decisions: [{ kind: "match", requirementId: "extract", capability: "links.extract", inputs: { topic: enquiry }, dependsOn: [] }] };
  const response = await runSoulCapabilityAction({ action: { kind: "request-action", enquiry }, context, model });
  expect(response).toMatchObject({ status: "executed", results: [{ capability: "links.extract", result: { status: "complete", text: expect.stringContaining("https://example.com/report") } }] });
});

it("rejects a forward dependency and skips a dependant when its prerequisite is unavailable", async () => {
  const first = vi.fn<Capability["execute"]>(async () => ({ ...result("Rooms could not be checked."), status: "unavailable" }));
  const second = vi.fn(async () => result("Must not run."));
  const registry = new CapabilityRegistry().register({
    name: "discover.rooms", sideEffect: false, input, discovery: { kind: "tool", description: "Find rooms." }, execute: first,
  }).register({
    name: "agent.compare", sideEffect: false, input,
    discovery: { kind: "agent", description: "Compare the earlier results.", acceptsDependencies: true }, execute: second,
  });
  const lookup = { kind: "match", requirementId: room.id, capability: "discover.rooms", inputs: { topic: "Evening" }, dependsOn: [] };
  const comparison = { kind: "match", requirementId: compare.id, capability: "agent.compare", inputs: { topic: "Evening" }, dependsOn: [room.id] };
  const model = vi.fn<CapabilityActionOptions["model"]>()
    .mockResolvedValueOnce({ requirements: [room, compare] }).mockResolvedValueOnce({ decisions: [comparison, lookup] })
    .mockResolvedValueOnce({ requirements: [room, compare] }).mockResolvedValueOnce({ decisions: [lookup, comparison] });
  const options = { action, context, registry, model };
  await expect(runCapabilityAction(options)).rejects.toThrow(/Invalid capability dependency/);
  expect(first).not.toHaveBeenCalled();
  await expect(runCapabilityAction(options)).resolves.toMatchObject({ status: "executed", results: [
    { result: { status: "unavailable", text: "Rooms could not be checked." } },
    { result: { status: "unavailable", text: "A required capability did not produce a result." } },
  ] });
  expect(second).not.toHaveBeenCalled();
});
