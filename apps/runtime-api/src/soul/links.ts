import { z } from "zod";
import type { Capability } from "@organon/runtime";

export const linkExtraction: Capability = {
  name: "links.extract",
  sideEffect: false,
  discovery: {
    kind: "tool",
    description: "Extract and deduplicate literal HTTP and HTTPS links from supplied text. Returns links present in the text without fetching them.",
  },
  input: z.strictObject({
    topic: z.string().min(1).max(2000),
    priority: z.string().optional(),
  }),
  async execute(input) {
    const { topic } = linkExtraction.input.parse(input) as { topic: string };
    const links = new Set<string>();
    for (const match of topic.matchAll(/\bhttps?:\/\/[^\s<>"']+/giu)) {
      let candidate = match[0].replace(/[.,!?;:]+$/, "");
      // Keep balanced parentheses in real URLs, including Wikipedia article names.
      while (candidate.endsWith(")") &&
        candidate.split(")").length > candidate.split("(").length) {
        candidate = candidate.slice(0, -1);
      }
      if (!URL.canParse(candidate)) continue;
      const url = new URL(candidate);
      if (!url.username && !url.password) links.add(url.href);
    }
    const list = [...links];
    const shown: string[] = [];
    let length = 0;
    for (const link of list) {
      // Leave room for the result heading and the omission notice.
      if (length + link.length + 1 > 3700) break;
      shown.push(link);
      length += link.length + 1;
    }
    const omitted = list.length - shown.length;
    const heading = list.length ? "Links found in your text:" : "No HTTP or HTTPS links found in your text.";
    return {
      status: "complete",
      text: [heading, ...shown, ...(omitted ? [`${omitted} link(s) omitted because the result is too long.`] : [])].join("\n"),
      sourceRefs: [],
      uncertainty: [],
    };
  },
};
