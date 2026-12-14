import { describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  observe,
  compileEnquiry,
  applySelection,
} from "@organon/judgement-soul";
import {
  createReferenceCapabilities,
  executeEnquiry,
  CapabilityRegistry,
} from "@organon/runtime";
import {
  experienceDocumentSchema,
  experienceEventSchema,
} from "@organon/experience-contracts";
import {
  startRecord,
  advanceRecord,
} from "../apps/runtime-api/src/soul/service.ts";
import { createRuntimeClient } from "@organon/runtime-client";
import { z } from "zod";
import {
  soulDirectionSchema,
  soulDepthSchema,
} from "@organon/experience-contracts";
import {
  soulDirectionSchema as canonicalDirectionSchema,
  soulDepthSchema as canonicalDepthSchema,
} from "@organon/judgement-soul/contracts";
const owner = randomUUID();
const unavailableModel = { model: async () => undefined, read: async () => undefined };
const context = {
  actorId: owner,
  tenantId: `personal:${owner}`,
  applicationId: "care-studio",
  runId: randomUUID(),
  grants: ["conversation.listen"],
};
describe("Soul, runtime and Composer", () => {
  it.each([
    "I’m 49 and live in Forfar. I want to live well as I age. From 55, I’d like to explore whether a village could be an option, alongside staying in my current home. I have a private pension I could consider using. What could I help shape in a village here?",
    "I am 49 looking to live well as I age. 55 care villages come a possibilty and I have a private pension I could start to use and my existing home. I live in Forfar",
  ])("offers the local demo in the live reply for a Forfar opening", async (input) => {
    const record = await startRecord(owner, "care-studio", input, true, undefined, undefined, unavailableModel);
    expect(record.view.decision).toMatchObject({ status: "ready", mode: "live-conversation" });
    expect(record.view.document.blocks).toContainEqual({
      id: "turn-reply", type: "companion_message", props: {
        text: expect.stringContaining("Gowanbank, Forfar"), journey: "toun-organage-forfar",
      },
    });
    expect(record.view.document.allowedActions.some(({ kind }) => kind === "free_text")).toBe(true);
    expect(record.state.ageingEnquiry?.opening).toBe(input);
  });

  it("offers the demo when Forfar comes up in a later live turn", async () => {
    const first = await startRecord(owner, "care-studio", "I’d like to keep doing things with other people.", true, undefined, undefined, unavailableModel);
    const action = first.view.document.allowedActions.find(({ kind }) => kind === "free_text")!;
    const next = await advanceRecord(owner, first, {
      schema: "organon.experience-event/v1",
      experienceId: first.view.id, revision: 1, actionId: action.id, eventId: randomUUID(),
      payload: { text: "Could I help shape the village in Forfar?" },
    }, undefined, unavailableModel);
    expect(next.view.document.blocks.find((block) => block.type === "companion_message")?.props.journey).toBe("toun-organage-forfar");
    expect(next.state.ageingEnquiry?.history).toContainEqual({ kind: "message", text: "Could I help shape the village in Forfar?" });
  });
  it("re-exports the standalone Soul contracts without duplicating schemas", () => {
    expect(soulDirectionSchema).toBe(canonicalDirectionSchema);
    expect(soulDepthSchema).toBe(canonicalDepthSchema);
  });
  it("opens four directions without diagnosing distress", async () => {
    const s = await startRecord(
      owner,
      "care-studio",
      "I'm lost. I have a good spell then I'm down again.",
    );
    expect(s.view.document.blocks.map((x) => x.type)).toEqual([
      "companion_message",
      "choice_spectrum",
    ]);
    expect(s.state.offeredChoiceIds).toHaveLength(4);
    expect(s.view.decision.capabilities).toEqual([]);
    expect(JSON.stringify(s.view)).not.toMatch(
      /chemotherapy|radiotherapy|diagnosis|depression/i,
    );
  });
  it.each([
    ["be-heard", "listen", "conversation.listen"],
    ["understand", "explain", "knowledge.explain"],
    ["find-a-path", "plan", "reflection.options"],
    ["connect", "connect", "support.options"],
  ] as const)(
    "%s changes the backend plan",
    async (choiceId, strategy, capability) => {
      const s = await startRecord(
        owner,
        "care-studio",
        "Fictional uncertainty",
      );
      const action = s.view.document.allowedActions.find(
        (x) => x.kind === "select_direction",
      )!;
      const next = await advanceRecord(owner, s, {
        schema: "organon.experience-event/v1",
        experienceId: s.view.id,
        revision: 1,
        actionId: action.id,
        eventId: randomUUID(),
        payload: { choiceId },
      });
      expect(next.view.decision.strategy).toBe(strategy);
      expect(next.view.decision.capabilities).toEqual([capability]);
      expect(next.view.document.revision).toBe(2);
      if (choiceId === "understand") {
        expect(next.view.decision.status).toBe("unavailable");
        expect(
          next.view.document.blocks.find((x) => x.type === "response_text")
            ?.props.sourceRefs,
        ).toEqual([]);
      }
    },
  );
  it("depth cannot alter evidence policy or plan", () => {
    let state = applySelection(observe("fictional"), "select_direction", {
      choiceId: "understand",
    });
    const a = compileEnquiry(state);
    state = applySelection(state, "set_depth", { depth: "technical" });
    expect(compileEnquiry(state)).toEqual(a);
  });
  it("stops without further actions; change direction is explicit", async () => {
    const s = await startRecord(owner, "care-studio", "fictional");
    const stop = s.view.document.allowedActions.find(
      (x) => x.kind === "ask_to_stop",
    )!;
    const next = await advanceRecord(owner, s, {
      schema: "organon.experience-event/v1",
      experienceId: s.view.id,
      revision: 1,
      actionId: stop.id,
      eventId: randomUUID(),
      payload: {},
    });
    expect(next.view.decision.strategy).toBe("stop");
    expect(next.view.document.allowedActions).toEqual([]);
    expect(
      applySelection(
        { ...s.state, direction: "connect" },
        "change_direction",
        {},
      ).direction,
    ).toBeNull();
  });
  it("rejects stale revisions, arbitrary actions and unknown payload fields", async () => {
    const s = await startRecord(owner, "care-studio", "fictional");
    const event = {
      schema: "organon.experience-event/v1" as const,
      experienceId: s.view.id,
      revision: 2,
      actionId: randomUUID(),
      eventId: randomUUID(),
      payload: {},
    };
    await expect(advanceRecord(owner, s, event)).rejects.toMatchObject({
      code: "STALE_REVISION",
    });
    await expect(
      advanceRecord(owner, s, { ...event, revision: 1 }),
    ).rejects.toMatchObject({ code: "ACTION_NOT_ALLOWED" });
    expect(() =>
      applySelection(s.state, "free_text", { text: "x", tool: "publish" }),
    ).toThrow();
    expect(() =>
      experienceEventSchema.parse({ ...event, tenantId: "attacker" }),
    ).toThrow();
  });
  it("rejects executable and unknown component documents", async () => {
    const { view } = await startRecord(owner, "care-studio", "fictional");
    expect(() =>
      experienceDocumentSchema.parse({
        ...view.document,
        blocks: [
          {
            id: "bad",
            type: "html",
            props: { html: "<script>alert(1)</script>" },
          },
        ],
      }),
    ).toThrow();
  });
  it("enforces context, permission and approval at execution", async () => {
    const plan = compileEnquiry(
      applySelection(observe("fictional"), "select_direction", {
        choiceId: "be-heard",
      }),
    );
    await expect(
      executeEnquiry(plan, createReferenceCapabilities(), {
        ...context,
        grants: [],
      }),
    ).rejects.toThrow(/authorised/);
    const registry = new CapabilityRegistry().register({
      name: "conversation.listen",
      sideEffect: true,
      input: z.unknown(),
      async execute() {
        throw new Error("MUST NOT EXECUTE");
      },
    });
    await expect(executeEnquiry(plan, registry, context)).rejects.toThrow(
      /approval/,
    );
    await expect(
      executeEnquiry(
        {
          ...plan,
          steps: [...plan.steps, ...plan.steps, ...plan.steps, ...plan.steps],
        },
        registry,
        context,
      ),
    ).rejects.toThrow(/limit/);
  });
  it("honours cancellation", async () => {
    const plan = compileEnquiry(
      applySelection(observe("fictional"), "select_direction", {
        choiceId: "be-heard",
      }),
    );
    const controller = new AbortController();
    controller.abort();
    await expect(
      executeEnquiry(plan, createReferenceCapabilities(), {
        ...context,
        signal: controller.signal,
      }),
    ).rejects.toThrow();
  });
  it("marks explicit immediate danger for human support without diagnosis", async () => {
    const s = await startRecord(
      owner,
      "care-studio",
      "Fictional: I am in immediate danger",
    );
    expect(s.view.decision.status).toBe("needs-human");
    expect(s.view.decision.capabilities).toEqual([]);
  });
  it("browser client uses session CSRF and validates returned contracts", async () => {
    const { view } = await startRecord(owner, "care-studio", "fictional");
    const calls: { url: string; init: RequestInit | undefined }[] = [];
    const client = createRuntimeClient({
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        return Response.json(
          String(url).endsWith("/session")
            ? { csrfToken: "private-token" }
            : view,
        );
      },
    });
    await client.start("care-studio", "fictional", randomUUID());
    expect(calls[1]?.init?.headers).toMatchObject({
      "x-csrf-token": "private-token",
    });
    expect(calls[1]?.init?.credentials).toBe("same-origin");
    const bad = createRuntimeClient({
      fetch: async () => Response.json({ schema: "unsafe" }),
    });
    await expect(bad.get(view.id, "care-studio")).rejects.toThrow();
  });
});

it("cancels a capability that never settles", async () => {
  const plan = compileEnquiry(
    applySelection(observe("fictional"), "select_direction", {
      choiceId: "be-heard",
    }),
  );
  const registry = new CapabilityRegistry().register({
    name: "conversation.listen",
    sideEffect: false,
    input: z.unknown(),
    async execute() {
      return await new Promise(() => {});
    },
  });
  const controller = new AbortController();
  const result = executeEnquiry(plan, registry, {
    ...context,
    signal: controller.signal,
  });
  setTimeout(() => controller.abort(), 20);
  await expect(result).rejects.toThrow();
});
it("rejects duplicate IDs and mismatched component actions", async () => {
  const { view } = await startRecord(owner, "care-studio", "fictional");
  expect(() =>
    experienceDocumentSchema.parse({
      ...view.document,
      allowedActions: [
        ...view.document.allowedActions,
        view.document.allowedActions[0],
      ],
    }),
  ).toThrow();
  expect(() =>
    experienceDocumentSchema.parse({ ...view.document, allowedActions: [] }),
  ).toThrow();
});

it("DELETE sends CSRF without an empty JSON content type", async () => {
  let headers: HeadersInit | undefined;
  const client = createRuntimeClient({
    fetch: async (url, init) => {
      if (String(url).endsWith("/session"))
        return Response.json({ csrfToken: "fixture" });
      headers = init?.headers;
      return Response.json({ deleted: true });
    },
  });
  await client.remove(owner, "care-studio");
  expect(new Headers(headers).get("content-type")).toBeNull();
  expect(new Headers(headers).get("x-csrf-token")).toBe("fixture");
});

it("executes at most three authorised steps in order", async () => {
  const one = compileEnquiry(
    applySelection(observe("fictional"), "select_direction", {
      choiceId: "be-heard",
    }),
  );
  const results = await executeEnquiry(
    { ...one, steps: [...one.steps, ...one.steps, ...one.steps] },
    createReferenceCapabilities(),
    context,
  );
  expect(results).toHaveLength(3);
});

it("SOUL-SPECTRUM-01 branches from the same opening and reuses a corrected priority", async () => {
  const opening =
    "I am 49. As I age I want to stay independent. What would life in a longevity village be like?";
  const act = (
    record: Awaited<ReturnType<typeof startRecord>>,
    kind: string,
    payload: unknown,
  ) => {
    const action = record.view.document.allowedActions.find(
      (item) => item.kind === kind,
    )!;
    return advanceRecord(owner, record, {
      schema: "organon.experience-event/v1",
      experienceId: record.view.id,
      revision: record.view.document.revision,
      actionId: action.id,
      eventId: randomUUID(),
      payload,
    });
  };
  const a = await startRecord(owner, "care-studio", opening);
  const b = await startRecord(owner, "care-studio", opening);
  expect(a.view.decision.capabilities).toEqual([]);
  expect(
    a.view.document.blocks.find((block) => block.type === "choice_spectrum")
      ?.props.explicitSubmit,
  ).toBe(true);
  const reflection = await act(a, "select_direction", {
    choiceId: "ageing-priorities",
  });
  const scenario = await act(b, "select_direction", {
    choiceId: "village-life",
  });
  expect(reflection.view.decision.capabilities).toEqual(["uc00.reflect"]);
  expect(scenario.view.decision.capabilities).toEqual(["uc00.explain"]);
  expect(
    scenario.view.document.blocks.some(
      (block) => block.type === "village_scenario",
    ),
  ).toBe(true);
  const updated = await act(reflection, "confirm_priority", {
    text: "Walking to shops matters to me.",
  });
  expect(updated.view.decision.capabilities).toEqual([]);
  const corrected = await act(updated, "confirm_priority", {
    text: "I care more about outdoor space.",
  });
  expect(
    corrected.view.document.blocks.find(
      (block) => block.type === "priority_editor",
    )?.props.priority,
  ).toBe("I care more about outdoor space.");
  const next = await act(corrected, "select_direction", {
    choiceId: "ageing-priorities",
  });
  expect(
    next.view.document.blocks.find((block) => block.type === "response_text")
      ?.props.text,
  ).toContain("outdoor space");
  const search = await act(b, "select_direction", {
    choiceId: "village-examples",
  });
  expect(search.view.decision.capabilities).toEqual(["uc00.search"]);
  expect(
    search.view.document.blocks.find((block) => block.type === "source_results")
      ?.props.sources,
  ).toEqual([]);
});

it("uses a configured model with a general task and a fixed public query for YouTube", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        choices: [
          {
            message: { content: "What would make it easier to walk to shops?" },
          },
        ],
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        items: [
          {
            id: { videoId: "ABCDEFGHIJK" },
            snippet: { title: "Fixture tour" },
          },
        ],
      }),
    );
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("SOUL_UC00_MODEL_PROVIDER", "openrouter");
  vi.stubEnv("SOUL_UC00_MODEL", "example/model:free");
  vi.stubEnv("OPENROUTER_API_KEY", "fixture");
  vi.stubEnv("SOUL_UC00_YOUTUBE_API_KEY", "fixture");
  try {
    const original = await startRecord(
      owner,
      "care-studio",
      "I want a longevity village near Secret Place as I age.",
    );
    const act = (record: typeof original, kind: string, payload: unknown) =>
      advanceRecord(owner, record, {
        schema: "organon.experience-event/v1",
        experienceId: record.view.id,
        revision: record.view.document.revision,
        actionId: record.view.document.allowedActions.find(
          (item) => item.kind === kind,
        )!.id,
        eventId: randomUUID(),
        payload,
      });
    const confirmed = await act(original, "confirm_priority", {
      text: "I need to walk from Secret Place to shops.",
    });
    expect(fetch).not.toHaveBeenCalled();
    const reflection = await act(confirmed, "select_direction", {
      choiceId: "ageing-priorities",
    });
    expect(
      reflection.view.document.blocks.find(
        (block) => block.type === "response_text",
      )?.props.text,
    ).toMatch(/walk to shops/);
    expect(fetch.mock.calls[0]![0]).toBe(
      "https://openrouter.ai/api/v1/chat/completions",
    );
    const body = fetch.mock.calls[0]![1].body;
    expect(body).toContain("access to shops or transport");
    expect(body).not.toContain("Secret Place");
    const search = await act(confirmed, "select_direction", {
      choiceId: "village-examples",
    });
    expect(
      search.view.document.blocks.find(
        (block) => block.type === "source_results",
      )?.props.sources,
    ).toEqual([
      {
        title: "Fixture tour",
        url: "https://www.youtube.com/watch?v=ABCDEFGHIJK",
      },
    ]);
    expect(String(fetch.mock.calls[1]![0])).not.toContain("Secret Place");
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

const uc00Opening =
  "I’m 49. My home works for me now, but as I age I want to stay active and independent. What would everyday life in a longevity village be like?";

it("assembles grounded independent proposals, dispatches their tasks and supersedes corrected context", async () => {
  const reply = (value: unknown) =>
    Response.json({
      model: "fixture-model",
      choices: [{ message: { content: JSON.stringify(value) } }],
    });
  type Context = { id: string; interpretation: string };
  const requests: {
    system: string;
    data: {
      latest?: string;
      context: Context[];
      selected?: { task: { prompt?: string } };
      dialogue: unknown[];
    };
  }[] = [];
  const fetch = vi.fn(async (_url, options) => {
    const body = JSON.parse(options.body);
    const system = body.messages[0].content;
    const data = JSON.parse(body.messages[1].content);
    requests.push({ system, data });
    if (system.includes("Extract only from latest")) {
      return reply({
        reply: data.selected
          ? "Here is a hypothetical example."
          : "Let’s explore what matters to you.",
        claims:
          data.latest === uc00Opening
            ? [
                {
                  kind: "fact",
                  wording: "I’m 49",
                  interpretation: "Age 49",
                  confidence: "stated",
                },
                {
                  kind: "current-situation",
                  wording: "My home works for me now",
                  interpretation: "Current home works",
                  confidence: "stated",
                },
                {
                  kind: "goal",
                  wording: "stay active and independent",
                  interpretation: "Independence",
                  confidence: "stated",
                },
                {
                  kind: "fact",
                  wording: "I wish to move next winter",
                  interpretation: "Unsupported",
                  confidence: "stated",
                },
              ]
            : data.latest
              ? [
                  {
                    kind: "goal",
                    wording: "I want to walk to shops",
                    interpretation: "Walk to shops",
                    confidence: "stated",
                    replaces: data.context.find(
                      (entry: Context) =>
                        entry.interpretation === "Independence",
                    )?.id,
                  },
                ]
              : [],
      });
    }
    const corrected = data.context.find(
      (entry: Context) => entry.interpretation === "Walk to shops",
    );
    if (system.startsWith("Pursue a useful connection"))
      return reply({
        proposal: {
          label: "Ungrounded",
          goal: "Ungrounded",
          reason: "Cannot tie this to an entry",
          contextIds: [randomUUID()],
          task: { kind: "conversation", prompt: "Do not run this" },
        },
      });
    if (!corrected && system.startsWith("Find a meaningful uncertainty"))
      return reply({
        proposal: {
          label: "Imagine the village",
          goal: "Explore daily life",
          reason: "Duplicate goal",
          contextIds: [data.context[0].id],
          task: { kind: "conversation", prompt: "Duplicate task" },
        },
      });
    return reply({
      proposal: {
        label: corrected
          ? "Consider a walk to the shops"
          : "Picture a day near home",
        goal: corrected ? "Compare walking access" : "Explore daily life",
        reason: "Matches expressed priorities",
        contextIds: [(corrected ?? data.context[0]).id],
        task: {
          kind: "conversation",
          prompt: corrected
            ? "Compare walking routes"
            : "Describe an ordinary morning",
        },
      },
    });
  });
  vi.stubGlobal("fetch", fetch);
  vi.stubEnv("SOUL_UC00_MODEL_PROVIDER", "openrouter");
  vi.stubEnv("SOUL_UC00_MODEL", "openrouter/free");
  vi.stubEnv("OPENROUTER_API_KEY", "fixture");
  try {
    const first = await startRecord(owner, "care-studio", uc00Opening, true);
    expect(first.view.decision.mode).toBe("live-conversation");
    expect(requests).toHaveLength(4);
    const protocol = first.view.document.blocks.find((block) => block.type === "judgement_protocol")!.props;
    expect(protocol.execution).toMatchObject({ modelCalls: 4, externalToolCalls: 0, origin: "model-assisted" });
    expect(protocol.stages).toContainEqual(expect.objectContaining({ stage: "spectrum", status: "used" }));
    expect(requests[0]?.data.latest).toBe(uc00Opening);
    const ledger = first.state.uc00!.liveContext!;
    expect(ledger.entries.map((entry) => entry.interpretation)).toEqual([
      "Age 49",
      "Current home works",
      "Independence",
    ]);
    expect(ledger.proposals).toHaveLength(1);
    expect(ledger.proposals[0]).toMatchObject({
      label: "Picture a day near home",
      model: "fixture-model",
    });
    const options = first.view.document.blocks.find(
      (block) => block.type === "proposal_spectrum",
    )!;
    expect(options.props.choices).toEqual([
      { actionId: ledger.proposals[0]!.id, title: "Picture a day near home" },
    ]);
    const act = (record: typeof first, id: string, payload: unknown) =>
      advanceRecord(owner, record, {
        schema: "organon.experience-event/v1",
        experienceId: record.view.id,
        revision: record.view.document.revision,
        actionId: id,
        eventId: randomUUID(),
        payload,
      });
    await expect(act(first, randomUUID(), {})).rejects.toMatchObject({
      code: "ACTION_NOT_ALLOWED",
    });
    const selected = await act(first, options.props.choices[0]!.actionId, {});
    expect(requests[4]?.data.latest).toBeUndefined();
    expect(requests[4]?.data.selected?.task.prompt).toBe(
      "Describe an ordinary morning",
    );
    const fresh = selected.view.document.blocks.find(
      (block) => block.type === "proposal_spectrum",
    )!;
    await expect(
      act(selected, options.props.choices[0]!.actionId, {}),
    ).rejects.toMatchObject({ code: "ACTION_NOT_ALLOWED" });
    const corrected = await act(selected, fresh.props.freeTextActionId, {
      text: "Actually, I want to walk to shops.",
    });
    expect(
      corrected.state.uc00!.liveContext!.entries.find(
        (entry) => entry.interpretation === "Independence",
      )?.superseded,
    ).toBe(true);
    expect(corrected.state.uc00!.liveContext!.proposals[0]?.label).toBe(
      "Consider a walk to the shops",
    );
    expect(
      requests[9]?.data.context.map((entry) => entry.interpretation),
    ).not.toContain("Independence");
  } finally {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  }
});

it("offers only Talk more when the model cannot build context", async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "");
  try {
    const first = await startRecord(owner, "care-studio", uc00Opening, true);
    expect(first.view.decision.status).toBe("unavailable");
    expect(
      first.view.document.blocks.find(
        (block) => block.type === "proposal_spectrum",
      )?.props.choices,
    ).toEqual([]);
    expect(
      first.view.document.allowedActions.map((action) => action.kind),
    ).toEqual(["free_text"]);
  } finally {
    vi.unstubAllEnvs();
  }
});

it("revises UC00 controls without invoking providers and rejects stale or unavailable nudges", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  try {
    const first = await startRecord(owner, "care-studio", uc00Opening, true, "village-v1");
    const event = (record: typeof first, kind: string, payload: unknown) => ({
      schema: "organon.experience-event/v1" as const,
      experienceId: record.view.id,
      revision: record.view.document.revision,
      actionId: record.view.document.allowedActions.find((action) => action.kind === kind)!.id,
      eventId: randomUUID(),
      payload,
    });
    const nudge = (record: typeof first, payload: unknown) =>
      advanceRecord(owner, record, event(record, "steer_village", payload));
    const deepEvent = event(first, "steer_village", { kind: "depth", value: "deeper" });
    const deeper = await advanceRecord(owner, first, deepEvent);
    await expect(advanceRecord(owner, deeper, deepEvent)).rejects.toMatchObject({ code: "STALE_REVISION" });
    const diagram = await nudge(deeper, { kind: "medium", value: "diagram" });
    const corrected = await advanceRecord(owner, diagram, event(diagram, "free_text", {
      text: "Actually, walkability is more important to me.",
    }));
    expect(corrected.state.villageEnquiry).toMatchObject({
      focus: "walkability", depth: "everyday", medium: "diagram", direction: "village-day",
    });
    const home = await nudge(corrected, { kind: "direction", value: "current-home" });
    const before = home.view.document.blocks.find((block) => block.type === "village_enquiry")!;
    expect(before.props.protocol?.execution.modelCalls).toBe(0);
    const rated = await advanceRecord(owner, home, event(home, "submit_feedback", { rating: "useful" }));
    const after = rated.view.document.blocks.find((block) => block.type === "village_enquiry")!;
    expect(after.props.protocol).toEqual(before.props.protocol);
    await expect(nudge(home, { kind: "medium", value: "diagram" })).rejects.toMatchObject({ code: "ACTION_NOT_ALLOWED" });
    const stopped = await advanceRecord(owner, home, event(home, "ask_to_stop", {}));
    expect(stopped.view.decision.strategy).toBe("stop");
    expect(stopped.view.document.allowedActions).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it("runs the link skill through a real Soul session without opening URLs", async () => {
  const outbound = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected fetch"));
  const started = await startRecord(
    owner, "care-studio",
    "Extract URLs: (https://EXAMPLE.org/wiki/Test_(word)). https://example.org/wiki/Test_(word) http://example.org/?a=1 https://user:secret@example.org/",
  );
  const action = started.view.document.allowedActions.find((item) => item.kind === "select_direction")!;
  const result = await advanceRecord(owner, started, {
    schema: "organon.experience-event/v1",
    experienceId: started.view.id,
    revision: 1,
    actionId: action.id,
    eventId: randomUUID(),
    payload: { choiceId: "understand" },
  });
  expect(result.view.decision.capabilities).toEqual(["links.extract"]);
  const response = result.view.document.blocks.find((block) => block.type === "response_text");
  expect(response?.props.text).toBe(
    "Links found in your text:\nhttps://example.org/wiki/Test_(word)\nhttp://example.org/?a=1",
  );
  expect(outbound).not.toHaveBeenCalled();
});
