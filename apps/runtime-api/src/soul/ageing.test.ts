import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { ExperienceEvent } from "@organon/experience-contracts";
import { fixtureAgeingDependencies } from "./ageing-fixture.ts";
import {
  ageingSystemPrompt,
  liveAgeingDependencies,
  type AgeingDependencies,
  type AgeingStage,
} from "./ageing.ts";
import { advanceRecord, startRecord, type SoulRecord } from "./service.ts";
import { createLocalAgeingResearch } from "../care-research/ageing-evidence.ts";

const owner = randomUUID();
const opener = "I am planning ahead and want to keep living independently.";
const url = "https://www.vivere-scotland.com/";

it("uses structured Gemini Interactions with provider-side storage disabled", async () => {
  vi.stubEnv("SOUL_AGEING_PROVIDER", "gemini");
  vi.stubEnv("SOUL_AGEING_GEMINI_MODEL", "gemini-3.5-flash-lite");
  vi.stubEnv("GEMINI_API_KEY", "test-key");
  vi.stubEnv("SOUL_AGEING_ALLOW_PAID", "0");
  const framework = {
    dimensions: [{ label: "Daily life", covers: "Routines", questions: [] }],
  };
  const request = vi.fn<typeof fetch>().mockResolvedValue(
    Response.json({
      status: "completed",
      model: "gemini-3.5-flash-lite",
      steps: [
        {
          type: "model_output",
          content: [{ type: "text", text: JSON.stringify(framework) }],
        },
      ],
    }),
  );
  vi.stubGlobal("fetch", request);
  try {
    const used = vi.fn();
    const output = await liveAgeingDependencies.model(
      "framework",
      "Generate a framework.",
      {},
      "default",
      new AbortController().signal,
      undefined,
      used,
    );
    expect(output).toEqual(framework);
    expect(used).toHaveBeenCalledWith("gemini-3.5-flash-lite");
    expect(request).toHaveBeenCalledTimes(1);
    const [endpoint, options] = request.mock.calls[0]!;
    expect(endpoint).toBe(
      "https://generativelanguage.googleapis.com/v1beta/interactions",
    );
    const headers = new Headers(options?.headers);
    expect(headers.get("x-goog-api-key")).toBe("test-key");
    expect(headers.get("Api-Revision")).toBe("2026-05-20");
    const body = JSON.parse(String(options?.body));
    expect(body).toMatchObject({
      model: "gemini-3.5-flash-lite",
      system_instruction: ageingSystemPrompt,
      store: false,
      generation_config: { max_output_tokens: 1300 },
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: { type: "object", required: ["dimensions"] },
      },
    });
    expect(JSON.parse(body.input)).toMatchObject({
      stage: "framework",
      input: {},
    });
    expect(body).not.toHaveProperty("previous_interaction_id");

    request.mockResolvedValueOnce(
      Response.json({
        status: "completed",
        steps: [
          {
            type: "model_output",
            content: [
              { type: "text", text: JSON.stringify({ dimensions: [] }) },
            ],
          },
        ],
      }),
    );
    const failed = vi.fn();
    const rejected = await liveAgeingDependencies.model(
      "framework",
      "Generate a framework.",
      {},
      "default",
      new AbortController().signal,
      undefined,
      undefined,
      failed,
    );
    expect(rejected).toBeUndefined();
    expect(failed).toHaveBeenCalledWith("invalid-output");
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
const start = (
  input: string,
  deps: AgeingDependencies = fixtureAgeingDependencies,
) =>
  startRecord(
    owner,
    "care-studio",
    input,
    true,
    "ageing-v1",
    undefined,
    deps,
    "openrouter",
  );
function spectrum(record: SoulRecord) {
  const block = record.view.document.blocks.find(
    (block) => block.type === "proposal_spectrum",
  );
  if (!block) throw new Error("Expected a spectrum.");
  return block.props;
}
function event(
  record: SoulRecord,
  actionId: string,
  payload: unknown = {},
): ExperienceEvent {
  return {
    schema: "organon.experience-event/v1",
    experienceId: record.view.id,
    revision: record.view.document.revision,
    actionId,
    payload,
    eventId: randomUUID(),
  };
}

describe("LV-01 opening workflow", () => {
  it("ranks ideas from mixed free text and considers companions in the same conversation", async () => {
    const priorities = [
      "A shared growing bed",
      "Accessible tools",
      "A time to meet",
      "Ways to join in",
      "Checking who can help",
    ];
    const input =
      "I want to grow food outdoors with my neighbour, who also helps me when I need it.";
    const dependencies: AgeingDependencies = {
      read: async () => undefined,
      async model(stage, _task, raw) {
        const context = raw as { input?: string };
        if (stage === "framework")
          return {
            dimensions: [
              {
                label: "Daily life",
                covers: "Meaningful activity",
                questions: [],
              },
            ],
          };
        if (stage === "match")
          return {
            companion: "soil-garden",
            candidates: priorities.map((topic, index) => ({
              topic,
              reason: "A way to explore the shared activity",
              basis: index === 0 ? "user" : "inference",
              ...(index === 0 ? { anchor: "grow food outdoors" } : {}),
            })),
          };
        if (stage === "draft")
          return {
            reply:
              context.input === input
                ? "Start with a growing activity you can do together."
                : "Let’s think about how to share the growing and the practical help.",
            options: priorities
              .slice()
              .reverse()
              .map((topic) => ({
                topic,
                label: topic,
                enquiry: `Explore ${topic.toLowerCase()} together.`,
              })),
          };
        return { accepted: true };
      },
    };
    const first = await startRecord(
      owner,
      "care-studio",
      input,
      true,
      undefined,
      undefined,
      dependencies,
    );
    expect(spectrum(first).choices.map(({ title }) => title)).toEqual(
      priorities,
    );
    expect(
      first.view.document.blocks.find(
        (block) => block.type === "judgement_protocol",
      )?.props.stages,
    ).toContainEqual(
      expect.objectContaining({
        stage: "action",
        detail: expect.stringContaining("soilGarden"),
      }),
    );
    const next = await advanceRecord(
      owner,
      first,
      event(first, spectrum(first).freeTextActionId, {
        text: "Can we combine growing food with agreeing what help I want from them?",
      }),
      undefined,
      dependencies,
    );
    expect(next.view.id).toBe(first.view.id);
    expect(next.view.document.blocks[0]?.props).toMatchObject({
      text: expect.stringContaining("share the growing and the practical help"),
    });
  });
  it("resets the enquiry scope after Forfar, combines evidence and offers five choices when the model is rate-limited", async () => {
    const forfar = await startRecord(
      owner,
      "care-studio",
      "Show me Toun Organage in Forfar.",
      true,
      undefined,
      undefined,
      { model: async () => undefined, read: async () => undefined },
    );
    const freeText = forfar.view.document.allowedActions.find(
      ({ kind }) => kind === "free_text",
    )!;
    const calls: string[] = [];
    const cached = {
      title: "Cached housing evidence",
      url: "https://council.example/edinburgh/housing",
      text: "A synthetic guide to housing in Edinburgh.",
    };
    const fresh = {
      title: "Fresh community evidence",
      url: "https://council.example/edinburgh/community",
      text: "A synthetic guide to community living in Edinburgh.",
    };
    const dependencies: AgeingDependencies = {
      read: async () => undefined,
      async model(
        _stage,
        _task,
        _input,
        _route,
        _signal,
        didCall,
        _modelUsed,
        failed,
      ) {
        didCall?.();
        failed?.("rate-limited");
        return undefined;
      },
      researchLocal: createLocalAgeingResearch(
        async (area, query) => {
          calls.push(`cache:${area}:${query}`);
          return [cached];
        },
        async (query) => {
          calls.push(`web:${query}`);
          return [fresh.url];
        },
        async () => fresh,
        true,
      ),
    };
    const input =
      "what about if I move to Edinburgh. What aging way to live there?";
    const edinburgh = await advanceRecord(
      owner,
      forfar,
      event(forfar, freeText.id, { text: input }),
      undefined,
      dependencies,
    );
    expect(edinburgh.view.id).toBe(forfar.view.id);
    expect(edinburgh.state.ageingEnquiry?.opening).toBe(
      "Show me Toun Organage in Forfar.",
    );
    expect(edinburgh.state.ageingEnquiry?.history).toContainEqual({
      kind: "message",
      text: input,
    });
    expect(calls).toEqual([
      "cache:Edinburgh:Edinburgh later life housing retirement community",
      "web:Edinburgh later life housing retirement community",
    ]);
    expect(spectrum(edinburgh).choices).toHaveLength(5);
    const document = edinburgh.view.document;
    expect(document.blocks[0]?.props).toMatchObject({
      text: expect.stringContaining("Edinburgh"),
    });
    expect(
      document.blocks
        .find((block) => block.type === "source_results")
        ?.props.sources.map(({ url }) => url),
    ).toEqual([cached.url, fresh.url]);
    const judgement = document.blocks.find(
      (block) => block.type === "judgement_protocol",
    )!;
    expect(
      judgement.props.stages.find(({ stage }) => stage === "challenge")?.detail,
    ).toContain("rate-limited");
    expect(
      judgement.props.stages.find(({ stage }) => stage === "contextualise")
        ?.detail,
    ).toContain("Fresh web search returned 1 readable page");

    const brief = await advanceRecord(
      owner,
      edinburgh,
      event(edinburgh, spectrum(edinburgh).style!.actionId, { depth: "brief" }),
      undefined,
      dependencies,
    );
    expect(brief.view.document.blocks[0]?.props).toMatchObject({
      text: expect.stringMatching(/^Here are five ways/),
    });
    expect(spectrum(brief).choices).toEqual(spectrum(edinburgh).choices);
    const changed = await advanceRecord(
      owner,
      brief,
      event(brief, spectrum(brief).freeTextActionId, {
        text: "Glasgow instead. I want swimming and public transport near an accessible home.",
      }),
      undefined,
      {
        ...dependencies,
        researchLocal: async (area, request) => {
          expect(area).toBe("Glasgow");
          expect(request).toContain("swimming and public transport");
          return {
            cached: [],
            fresh: [],
            cacheStatus: "searched",
            webStatus: "searched",
            externalCalls: 1,
          };
        },
      },
    );
    expect(changed.state.ageingEnquiry?.style).toBe("brief");
    expect(changed.view.document.blocks[0]?.props).toMatchObject({
      text: expect.stringContaining("Glasgow"),
    });
    expect(
      changed.view.document.blocks.some(
        ({ type }) => type === "source_results",
      ),
    ).toBe(false);
  });
  it("reads a source once, isolates the framework call, and gives three matchers the same context", async () => {
    const calls: { stage: AgeingStage; input: unknown; route: string }[] = [];
    const reads: string[] = [];
    const dependencies: AgeingDependencies = {
      async model(stage, task, input, route, signal) {
        calls.push({ stage, input, route });
        return fixtureAgeingDependencies.model(
          stage,
          task,
          input,
          route,
          signal,
        );
      },
      async read(link, signal) {
        reads.push(link);
        return fixtureAgeingDependencies.read(link, signal);
      },
    };
    const record = await start(
      `What options does this place offer? ${url}`,
      dependencies,
    );
    expect(reads).toEqual([url]);
    expect(calls.map(({ stage }) => stage)).toEqual([
      "framework",
      "source-intake",
      "match",
      "match",
      "match",
      "draft",
      "review",
    ]);
    expect(calls[0]?.input).toEqual({});
    const template = record.view.document.blocks.find(
      (block) => block.type === "ageing_framework",
    );
    expect(template?.props).toMatchObject({
      systemPrompt: ageingSystemPrompt,
      frameworkTask: expect.stringContaining("Generate a framework"),
      framework: {
        dimensions: expect.arrayContaining([
          expect.objectContaining({ label: "Stay at home" }),
        ]),
      },
      fallbackReply: false,
    });
    expect(calls[2]?.input).toEqual(calls[3]?.input);
    expect(calls[2]?.input).toEqual(calls[4]?.input);
    expect(calls[2]?.input).toMatchObject({
      input: expect.stringContaining(url),
      source: { url },
    });
    expect(calls.every(({ route }) => route === "openrouter")).toBe(true);
    expect(spectrum(record).choices).toHaveLength(5);
    expect(
      record.view.document.blocks.find(
        (block) => block.type === "source_results",
      )?.props.sources[0]?.url,
    ).toBe(url);
    const style = spectrum(record).style!;
    const restyled = await advanceRecord(
      owner,
      record,
      event(record, style.actionId, { depth: "technical" }),
      undefined,
      dependencies,
    );
    expect(
      restyled.view.document.blocks.find(
        (block) => block.type === "source_results",
      ),
    ).toEqual(
      record.view.document.blocks.find(
        (block) => block.type === "source_results",
      ),
    );
    expect(spectrum(restyled).choices).toEqual(spectrum(record).choices);
    expect(restyled.state.ageingEnquiry?.style).toBe("technical");
  });

  it("dispatches different choices and re-ranks after a correction", async () => {
    const opened = await start(opener);
    const [first, second] = spectrum(opened).choices;
    const a = await advanceRecord(
      owner,
      opened,
      event(opened, first!.actionId),
      undefined,
      fixtureAgeingDependencies,
    );
    const b = await advanceRecord(
      owner,
      opened,
      event(opened, second!.actionId),
      undefined,
      fixtureAgeingDependencies,
    );
    expect(a.view.document.blocks[0]?.props).toMatchObject({
      text: expect.stringContaining("Explore support and adaptations"),
    });
    expect(b.view.document.blocks[0]?.props).toMatchObject({
      text: expect.stringContaining("Compare housing"),
    });
    const corrected = await advanceRecord(
      owner,
      a,
      event(a, spectrum(a).freeTextActionId, {
        text: "Actually, swimming is my priority.",
      }),
      undefined,
      fixtureAgeingDependencies,
    );
    expect(spectrum(corrected).choices[0]?.title).toBe("Swimming access");
    await expect(
      advanceRecord(
        owner,
        corrected,
        event(opened, first!.actionId),
        undefined,
        fixtureAgeingDependencies,
      ),
    ).rejects.toMatchObject({ code: "STALE_REVISION" });
  });

  it("keeps a source gap visible and handles failed matchers", async () => {
    let match = 0;
    const record = await start(`Tell me about ${url}`, {
      read: async () => undefined,
      async model(stage, task, input, route, signal) {
        if (stage === "match" && ++match < 3)
          throw new Error("Fixture provider failure");
        return fixtureAgeingDependencies.model(
          stage,
          task,
          input,
          route,
          signal,
        );
      },
    });
    expect(spectrum(record).choices).toHaveLength(5);
    expect(
      record.view.document.blocks.find((block) => block.type === "status")
        ?.props,
    ).toMatchObject({
      message: expect.stringContaining("details about it remain unconfirmed"),
    });
    expect(
      record.view.document.blocks.some(({ type }) => type === "source_results"),
    ).toBe(false);
  });

  it("does not read a link classed as incidental", async () => {
    let reads = 0;
    const record = await start(`Help me keep active. Ignore the link ${url}`, {
      ...fixtureAgeingDependencies,
      async read() {
        reads++;
        return undefined;
      },
    });
    expect(reads).toBe(0);
    expect(spectrum(record).choices).toHaveLength(5);
  });

  it("stops without model work", async () => {
    const opened = await start(opener);
    const stop = opened.view.document.allowedActions.find(
      ({ kind }) => kind === "ask_to_stop",
    )!;
    const stopped = await advanceRecord(
      owner,
      opened,
      event(opened, stop.id),
      undefined,
      {
        read: async () => {
          throw new Error("Unexpected read");
        },
        model: async () => {
          throw new Error("Unexpected call");
        },
      },
    );
    expect(stopped.state.stopped).toBe(true);
    expect(stopped.view.decision.status).toBe("stopped");
  });
});
