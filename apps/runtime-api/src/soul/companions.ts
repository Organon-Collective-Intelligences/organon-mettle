import type { PublicArea } from "../care-research/areas.ts";

export const companions = {
  "care-studio": {
    name: "careStudio",
    purpose:
      "Explore receiving and giving care, living well, and practising a care conversation.",
  },
  "salutigenic-grow": {
    name: "SalutogenicGrow",
    purpose:
      "Explore or shape land, homes, shared spaces and community facilities.",
  },
  "soil-garden": {
    name: "soilGarden",
    purpose: "Explore soil, planting, ecology and garden work.",
  },
  "work-bench": {
    name: "workBench",
    purpose: "Explore making, practical work and skills.",
  },
} as const;
export type Companion = keyof typeof companions;

// Public catalogue entry. Its name, area and subjects are discovery metadata.
// This action uses the existing consent preview and never opens another app.
const journeys = [
  {
    id: "toun-organage-forfar",
    companion: "salutigenic-grow",
    name: /\btoun\s+organage\b/i,
    area: "Forfar",
    subjects: /\b(villages?|cohousing|shared spaces?|community design)\b/i,
    description:
      "Toun Organage is an illustrative village at Gowanbank, Forfar. You can explore ideas for homes and shared spaces in its Land Studio demo.",
  },
] as const;

export function availableJourney(
  input: string,
  area: PublicArea | undefined,
  recommended: readonly Companion[],
) {
  if (/\b(?:do not|don[’']t)\s+(?:open|show|suggest|use)\b/i.test(input))
    return;
  return journeys.find(
    (journey) =>
      journey.name.test(input) ||
      (area === journey.area &&
        journey.subjects.test(input) &&
        (recommended.includes(journey.companion) ||
          /\b(villages?|cohousing)\b/i.test(input))),
  );
}
