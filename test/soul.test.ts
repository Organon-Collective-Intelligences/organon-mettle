import { describe, it, expect } from "vitest";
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
const owner = randomUUID();
const context = {
  actorId: owner,
  tenantId: `personal:${owner}`,
  applicationId: "care-studio",
  runId: randomUUID(),
  grants: ["conversation.listen"],
};
describe("Soul, runtime and Composer", () => {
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
