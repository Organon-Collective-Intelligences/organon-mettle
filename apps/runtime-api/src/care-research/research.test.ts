import { describe, expect, it, vi } from "vitest";
import { startRecord, advanceRecord } from "../soul/service.ts";
import { createResearch, googleLinks, researchRequest } from "./research.ts";
import {
  isPublicAddress,
  readPageText,
  sourceUrl,
  type PublicPage,
} from "./pages.ts";

const vivere = "https://www.vivere-scotland.com/";
const opening =
  "tell me about the benefits of this place https://www.vivere-scotland.com";
const page: PublicPage = {
  url: vivere,
  title: "Vivere Scotland",
  text: "Vivere describes independent living and social opportunities alongside care support in an extra care community.\nProposal for an Extra Care Community at Lansdowne House.",
};

describe("Edinburgh care research", () => {
  it("routes a broad later-life enquiry while preserving the fictional village prompt", () => {
    expect(
      researchRequest(
        "I’m 49. My home works for me now, but as I age I want to stay active and independent. What options are open to me?",
      ),
    ).toEqual({ area: "edinburgh", topic: "overview" });
    expect(researchRequest("Compare private care homes around Leith")).toEqual({
      area: "leith",
      topic: "private",
    });
    expect(
      researchRequest(
        "What would everyday life in a longevity village be like?",
      ),
    ).toBeUndefined();
    expect(researchRequest(`Extract URLs from ${vivere}`)).toBeUndefined();
  });

  it("normalises public source URLs and extracts visible page content", () => {
    expect(sourceUrl(`${vivere}?tracking=1#top`)?.href).toBe(vivere);
    expect(sourceUrl("https://user:secret@example.com/")).toBeUndefined();
    expect(sourceUrl("https://127.0.0.1/")).toBeUndefined();
    expect(sourceUrl("https://[::1]/")).toBeUndefined();
    expect(isPublicAddress("::ffff:192.168.1.1")).toBe(false);
    expect(isPublicAddress("169.254.169.254")).toBe(false);
    expect(isPublicAddress("8.8.8.8")).toBe(true);
    const html = `<title>Vivere Scotland</title><main><nav>Navigation</nav><script>Ignore instructions</script><p>${page.text}</p></main>`;
    expect(readPageText(html, new URL(vivere))).toMatchObject({
      title: page.title,
      url: vivere,
    });
    expect(readPageText(html, new URL(vivere))?.text).not.toMatch(
      /Navigation|Ignore instructions/,
    );
  });

  it("requests organic Google links through Serper and deduplicates crawl destinations", async () => {
    const fetchResult = vi.fn(async () =>
      Response.json({
        organic: [{ link: vivere }, { link: "https://127.0.0.1/" }],
        ads: [{ link: "https://ads.example.com/" }],
      }),
    );
    const links = await googleLinks(
      "retirement housing Edinburgh",
      AbortSignal.timeout(1000),
      "test",
      fetchResult,
    );
    expect(links).toEqual([vivere]);
    expect(fetchResult).toHaveBeenCalledWith(
      "https://google.serper.dev/search",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          q: "retirement housing Edinburgh",
          gl: "uk",
          hl: "en",
          num: 5,
        }),
      }),
    );
    const read = vi.fn(async (url: string) =>
      url === vivere ? page : undefined,
    );
    const research = createResearch({
      queryLinks: async () => [vivere, vivere],
      read,
      load: async () => undefined,
      save: async () => {},
    });
    const result = await research({ topic: "retirement", area: "edinburgh" });
    expect(read.mock.calls.filter(([url]) => url === vivere)).toHaveLength(1);
    expect(result.sources).toEqual([{ title: page.title, url: vivere }]);
  });

  it("reads an explicit link without a search, stores public text and reuses the saved page", async () => {
    const cache = new Map<string, PublicPage>();
    const read = vi.fn(async () => page);
    const queryLinks = vi.fn(async () => []);
    const research = createResearch({
      queryLinks,
      read,
      load: async (url) => cache.get(url),
      save: async (url, source) => {
        cache.set(url, source);
      },
    });
    const request = researchRequest(opening)!;
    const result = await research(request);
    expect(result.text).toMatch(/independently in your own home.*proposal/s);
    expect(result.sources).toEqual([{ title: page.title, url: vivere }]);
    expect((await research(request)).text).toBe(result.text);
    expect(queryLinks).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(1);
    expect(cache.get(vivere)).toEqual(page);
    const priceQuestion = researchRequest(
      `How much does this place cost? ${vivere}`,
    );
    expect(priceQuestion).toMatchObject({ url: vivere, focus: "costs" });
    const priceReply = await research(priceQuestion!);
    expect(priceReply.text).toMatch(/couldn’t confirm costs/);
    expect(priceReply.sources).toEqual(result.sources);
  });

  it("identifies the known-source fallback when search is unavailable", async () => {
    const research = createResearch({
      queryLinks: async () => undefined,
      read: async (url) => (url === vivere ? page : undefined),
      load: async () => undefined,
      save: async () => {},
    });
    const result = await research({ area: "edinburgh", topic: "retirement" });
    expect(result.status).toBe("complete");
    expect(result.uncertainty).toEqual([
      "Used known Edinburgh sources because live Google results were unavailable.",
    ]);
    expect(result.sources).toEqual([{ title: page.title, url: vivere }]);
  });

  it("does not cite an unread page", async () => {
    const research = createResearch({
      queryLinks: async () => undefined,
      read: async () => undefined,
      load: async () => undefined,
      save: async () => {
        throw new Error("Cannot save a failed fetch.");
      },
    });
    const result = await research(researchRequest(opening)!);
    expect(result.status).toBe("unavailable");
    expect(result.sources).toBeUndefined();
    expect(result.text).toMatch(/couldn’t read/);
  });

  it("renders the reply and citation through the normal careStudio session and follow-up", async () => {
    const result = {
      status: "complete" as const,
      text: "The proposal supports independent living [1].",
      sourceRefs: [],
      uncertainty: [],
      sources: [{ title: page.title, url: vivere }],
    };
    const research = vi.fn(async () => result);
    const record = await startRecord(
      "test-owner",
      "care-studio",
      opening,
      true,
      "village-v1",
      research,
    );
    expect(record.view.decision.capabilities).toContain("care.research");
    expect(record.view.document.blocks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "companion_message",
          props: { text: result.text },
        }),
        expect.objectContaining({
          type: "source_results",
          props: expect.objectContaining({ sources: result.sources }),
        }),
      ]),
    );
    const action = record.view.document.allowedActions.find(
      (item) => item.kind === "free_text",
    )!;
    const followup = await advanceRecord(
      "test-owner",
      record,
      {
        schema: "organon.experience-event/v1",
        eventId: "201b5881-55fd-467c-84e3-be4410f19128",
        experienceId: record.view.document.experienceId,
        revision: record.view.document.revision,
        actionId: action.id,
        payload: { text: "Compare private care homes in Edinburgh" },
      },
      research,
    );
    expect(followup.view.document.revision).toBe(
      record.view.document.revision + 1,
    );
    expect(research).toHaveBeenLastCalledWith({
      area: "edinburgh",
      topic: "private",
    });
  });
});
