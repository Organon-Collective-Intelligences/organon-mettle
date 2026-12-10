import type { AgeingDependencies } from "./ageing.ts";

const dimensions = [
  {
    label: "Stay at home",
    enquiry: "Explore support and adaptations in the current home",
  },
  {
    label: "Community life",
    enquiry: "Compare housing with shared community activities",
  },
  {
    label: "Staying active",
    enquiry: "Explore ways to keep regular physical activities",
  },
  {
    label: "Support nearby",
    enquiry: "Compare ways to arrange support as needs change",
  },
  {
    label: "Costs and commitments",
    enquiry: "Identify costs and commitments to check before deciding",
  },
];
const example = "https://www.vivere-scotland.com/";
export const fixtureAgeingDependencies: AgeingDependencies = {
  fixture: true,
  async read(url) {
    if (url !== example) return;
    return {
      url,
      title: "Vivere Scotland (test fixture)",
      text: "This synthetic provider description describes an extra-care housing proposal with independent homes. It does not establish opening dates or vacancies.",
    };
  },
  async model(stage, _task, raw) {
    const input = raw as {
      input?: string;
      selected?: { enquiry: string };
      ranked?: { topic: string }[];
      source?: { text: string };
      style?: string;
      draft?: { reply: string };
    };
    if (stage === "source-intake")
      return { read: !/incidental|ignore the link/i.test(input.input ?? "") };
    if (stage === "framework")
      return {
        dimensions: dimensions.map(({ label, enquiry }) => ({
          label,
          covers: enquiry,
          questions: [],
        })),
      };
    const water = /\b(swim\w*|pool)\b/i.exec(input.input ?? "");
    const options = water
      ? [
          {
            label: "Swimming access",
            enquiry: "Explore regular access to a swimming pool",
          },
          ...dimensions.slice(0, 4),
        ]
      : dimensions;
    if (stage === "match")
      return {
        candidates: options.map(({ label, enquiry }, i) => ({
          topic: label,
          reason: enquiry,
          ...(water && i === 0
            ? { basis: "user", anchor: water[0] }
            : { basis: "inference" }),
        })),
      };
    if (stage === "draft")
      return {
        reply:
          "[Test fixture] " +
          (input.selected?.enquiry ??
            (water
              ? "Let’s start with reliable access to swimming."
              : "We can explore several ways to live well as you get older.")),
        options: options
          .filter(({ label }) =>
            input.ranked?.some(({ topic }) => topic === label),
          )
          .map(({ label, enquiry }) => ({ label, enquiry, topic: label })),
        ...(input.source
          ? { excerpt: "an extra-care housing proposal with independent homes" }
          : {}),
      };
    return {
      accepted: true,
      ...(input.draft
        ? {}
        : { reply: `[Test fixture] Reply style: ${input.style}.` }),
    };
  },
};
