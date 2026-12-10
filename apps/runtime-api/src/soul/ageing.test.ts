import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { ExperienceEvent } from "@organon/experience-contracts";
import { fixtureAgeingDependencies } from "./ageing-fixture.ts";
import type { AgeingDependencies, AgeingStage } from "./ageing.ts";
import { advanceRecord, startRecord, type SoulRecord } from "./service.ts";

const owner = randomUUID();
const opener = "I am planning ahead and want to keep living independently.";
const url = "https://www.vivere-scotland.com/";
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
