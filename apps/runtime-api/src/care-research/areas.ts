// Public locality names used to scope evidence. Keep private addresses and other
// free text out of discovery requests. This is coverage data for the pilot.
const areas = [
  "Aberdeen",
  "Aberdeenshire",
  "Barnton",
  "Corstorphine",
  "Cramond",
  "Dundee",
  "Edinburgh",
  "Forfar",
  "Gilmerton",
  "Glasgow",
  "Inverness",
  "Leith",
  "Murrayfield",
  "Perth",
  "Portobello",
  "Stirling",
  "Stockbridge",
] as const;
export type PublicArea = (typeof areas)[number];
const names = areas.join("|");
const destination = new RegExp(
  `\\b(?:mov(?:e|ing)|relocat(?:e|ing)|retir(?:e|ing)|look(?:ing)?)\\s+(?:to|in|around|near)\\s+(${names})\\b`,
  "gi",
);
const mention = new RegExp(`\\b(${names})\\b`, "gi");
const move = /\b(?:mov(?:e|ing)|relocat(?:e|ing))\s+to\b/i;

export function publicArea(input: string): PublicArea | undefined {
  const text = input.replace(/https?:\/\/[^\s<>]+/gi, "");
  if (/\b(?:do not|don[’']t)\s+(?:search|look)\b/i.test(text)) return;
  const explicit = [...text.matchAll(destination)].at(-1)?.[1];
  if (!explicit && move.test(text)) return;
  const mentions = [
    ...new Set(
      [...text.matchAll(mention)].map((match) => match[1]!.toLowerCase()),
    ),
  ];
  const name =
    explicit?.toLowerCase() ??
    (mentions.length === 1 ? mentions[0] : undefined);
  return areas.find((area) => area.toLowerCase() === name);
}

export function mayChangeArea(input: string) {
  return (
    move.test(input) ||
    /\b(?:instead|different (?:place|city|town)|do not search|don[’']t search)\b/i.test(
      input,
    ) ||
    new Set(
      [...input.matchAll(mention)].map((match) => match[1]!.toLowerCase()),
    ).size > 1
  );
}
