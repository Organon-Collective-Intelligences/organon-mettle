import { z } from "zod";
import type { SoulDirection, SoulDepth } from "@organon/experience-contracts";
export const spectrum = [
  {
    id: "be-heard" as const,
    title: "Be heard",
    description:
      "Talk a little more, at your pace, without rushing to a recommendation.",
  },
  {
    id: "understand" as const,
    title: "Understand",
    description:
      "Explore what you want to make sense of, with evidence and uncertainty made clear.",
  },
  {
    id: "find-a-path" as const,
    title: "Find a path",
    description: "Consider one manageable possibility and what matters to you.",
  },
  {
    id: "connect" as const,
    title: "Connect",
    description:
      "Consider support from someone you trust or appropriate professional expertise.",
  },
];
export const soulDefinition = {
  id: "organon.judgement-soul",
  version: "0.1.0",
  policy: "human-directed-enquiry-v1",
  maxSteps: 3,
} as const;
export type Strategy =
  | "listen"
  | "explain"
  | "plan"
  | "connect"
  | "escalate"
  | "stop";
export interface EnquiryPlan {
  goal: string;
  strategy: Strategy;
  steps: { capability: string; inputs: { topic: string } }[];
  evidencePolicy: {
    seekContradictions: true;
    tracePrimarySources: true;
    showUncertainty: true;
    avoidPopularityAsTruth: true;
  };
  requiresHumanApproval: boolean;
}
export interface SoulState {
  input: string;
  direction: SoulDirection | null;
  depth: SoulDepth;
  stopped: boolean;
  urgent: boolean;
  offeredChoiceIds: SoulDirection[];
  chosenChoiceIds: SoulDirection[];
}
export function observe(input: string): SoulState {
  const text = z.string().trim().min(1).max(2000).parse(input);
  return {
    input: text,
    direction: null,
    depth: "brief",
    stopped: false,
    urgent: /\b(kill myself|end my life|suicide|immediate danger)\b/i.test(
      text,
    ),
    offeredChoiceIds: spectrum.map((x) => x.id),
    chosenChoiceIds: [],
  };
}
export function compileEnquiry(state: SoulState): EnquiryPlan {
  const base = {
    evidencePolicy: {
      seekContradictions: true,
      tracePrimarySources: true,
      showUncertainty: true,
      avoidPopularityAsTruth: true,
    } as const,
    requiresHumanApproval: false,
  };
  if (state.stopped)
    return { ...base, goal: "stop", strategy: "stop", steps: [] };
  if (state.urgent)
    return {
      ...base,
      goal: "seek-human-support",
      strategy: "escalate",
      steps: [],
      requiresHumanApproval: true,
    };
  const routes = {
    "be-heard": { strategy: "listen", capability: "conversation.listen" },
    understand: { strategy: "explain", capability: "knowledge.explain" },
    "find-a-path": { strategy: "plan", capability: "reflection.options" },
    connect: { strategy: "connect", capability: "support.options" },
  } as const;
  if (!state.direction)
    return {
      ...base,
      goal: "choose-enquiry-direction",
      strategy: "listen",
      steps: [],
    };
  const route = routes[state.direction];
  // Presentation depth is excluded from evidence requests and conclusions.
  return {
    ...base,
    goal: state.direction,
    strategy: route.strategy,
    steps: [{ capability: route.capability, inputs: { topic: state.input } }],
  };
}
export function applySelection(
  state: SoulState,
  kind: string,
  payload: unknown,
): SoulState {
  const next = structuredClone(state);
  if (kind === "ask_to_stop") {
    z.strictObject({}).parse(payload);
    next.stopped = true;
    return next;
  }
  if (state.stopped)
    throw new Error("This enquiry is stopped. Start a new session.");
  if (kind === "select_direction") {
    const selected = z
      .strictObject({
        choiceId: z.enum(["be-heard", "understand", "find-a-path", "connect"]),
      })
      .parse(payload);
    if (!state.offeredChoiceIds.includes(selected.choiceId))
      throw new Error("This direction was not offered.");
    next.direction = selected.choiceId;
    next.chosenChoiceIds = [selected.choiceId];
  } else if (kind === "change_direction") {
    z.strictObject({}).parse(payload);
    next.direction = null;
    next.chosenChoiceIds = [];
  } else if (kind === "set_depth") {
    next.depth = z
      .strictObject({ depth: z.enum(["brief", "accessible", "technical"]) })
      .parse(payload).depth;
  } else if (kind === "free_text") {
    const value = z
      .strictObject({ text: z.string().trim().min(1).max(2000) })
      .parse(payload);
    next.input = value.text;
    next.urgent = observe(value.text).urgent;
    next.direction = "be-heard";
    next.chosenChoiceIds = [];
  } else if (kind === "submit_feedback") {
    z.strictObject({
      usefulness: z.enum(["helpful", "not-helpful", "unsure"]),
    }).parse(payload);
  } else throw new Error("Unsupported experience action.");
  return next;
}
