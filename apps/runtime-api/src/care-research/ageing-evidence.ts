import type { DB } from "../db.ts";
import { googleLinks } from "./research.ts";
import { readPublicPage, type PublicPage } from "./pages.ts";

import type { PublicArea } from "./areas.ts";

export interface LocalAgeingEvidence {
  cached: CachedPage[];
  fresh: PublicPage[];
  cacheStatus: "searched" | "unavailable";
  webStatus: "searched" | "unavailable" | "not-configured";
  externalCalls: number;
  rechecked?: number;
}
type CachedPage = PublicPage & { checkedOn?: string };

const interests = [
  [/\b(swim\w*|pools?)\b/i, "swimming pool access"],
  [/\b(walk\w*|transport|bus\w*)\b/i, "walkability public transport"],
  [/\b(accessib\w*|step.free|mobilit\w*)\b/i, "accessible housing"],
  [/\b(cohousing|communit\w*|shared)\b/i, "community-led housing cohousing"],
  [/\b(costs?|fees?|rent|budget)\b/i, "housing costs"],
  [/\b(care|support)\b/i, "care and support at home"],
] as const;

export function ageingSearchQuery(area: PublicArea, request: string) {
  const modifiers = interests
    .filter(([pattern]) => pattern.test(request))
    .map(([, term]) => term);
  return [
    `${area} later life housing retirement community`,
    ...modifiers.slice(0, 2),
  ].join(" ");
}

export async function retrieveAgeingPages(
  db: DB,
  area: PublicArea,
  query: string,
): Promise<CachedPage[]> {
  const { rows } = await db.query<CachedPage>(
    `SELECT url,title,left(text,4500) AS text,
            to_char(fetched_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS "checkedOn"
     FROM (
       SELECT DISTINCT ON (url) url,title,text,fetched_at FROM care_research.pages
       WHERE url ILIKE $2 OR title ILIKE $2 OR text ILIKE $2
       ORDER BY url, fetched_at DESC
     ) pages
     ORDER BY ts_rank(to_tsvector('english', title || ' ' || left(text,12000)),
                      plainto_tsquery('english', $3)) DESC,
              ts_rank(to_tsvector('english', title || ' ' || left(text,12000)),
                      to_tsquery('english', $1)) DESC, fetched_at DESC LIMIT 3`,
    [
      query
        .toLowerCase()
        .match(/[a-z]+/g)!
        .join(" | "),
      `%${area}%`,
      area,
    ],
  );
  return rows;
}

export function createLocalAgeingResearch(
  retrieve: (area: PublicArea, query: string) => Promise<CachedPage[]>,
  search: typeof googleLinks = googleLinks,
  read: typeof readPublicPage = readPublicPage,
  searchConfigured = Boolean(process.env.ORGANON_CARE_SERPER_API_KEY),
) {
  return async (
    area: PublicArea,
    request: string,
    signal: AbortSignal,
  ): Promise<LocalAgeingEvidence> => {
    const query = ageingSearchQuery(area, request);
    const local = retrieve(area, query)
      .then((cached) => ({ cached, cacheStatus: "searched" as const }))
      .catch(() => ({ cached: [], cacheStatus: "unavailable" as const }));
    const attempted = searchConfigured && !signal.aborted;
    const [cache, links] = await Promise.all([
      local,
      attempted
        ? search(
            query,
            AbortSignal.any([signal, AbortSignal.timeout(3_200)]),
          ).catch(() => undefined)
        : undefined,
    ]);
    const recheck = !links?.length;
    const urls = signal.aborted
      ? []
      : [
          ...new Set(recheck ? cache.cached.map(({ url }) => url) : links),
        ].slice(0, 2);
    const webSignal = AbortSignal.any([signal, AbortSignal.timeout(5_000)]);
    const pages = await Promise.all(
      urls.map((url) => read(url, webSignal).catch(() => undefined)),
    );
    const fresh = pages.filter((page): page is PublicPage => Boolean(page));
    return {
      ...cache,
      fresh,
      webStatus: !searchConfigured
        ? "not-configured"
        : links
          ? "searched"
          : "unavailable",
      externalCalls: (attempted ? 1 : 0) + urls.length,
      ...(recheck ? { rechecked: fresh.length } : {}),
    };
  };
}
