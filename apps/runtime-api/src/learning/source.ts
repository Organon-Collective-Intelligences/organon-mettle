import { createHash } from "node:crypto";
import { sourcePackageSchema } from "@organon/experience-contracts";
import type { SourcePackage } from "@organon/experience-contracts";

// Original illustrative script. No real physiotherapist has authored or reviewed it.
export const demoSource = sourcePackageSchema.parse({
  id: "care.communication.bed-transfer",
  version: "0.1.0",
  title: "Preparing a conversation about getting out of bed",
  applications: ["care-studio"],
  synthetic: true,
  authorship: {
    origin: "ai-generated",
    disclosure:
      "AI-generated illustrative script and practice replies. No physiotherapist or professional reviewer has approved this content.",
    generator:
      "Created with an AI coding assistant; original generation model/version was not recorded.",
  },
  owner: "Organon demonstration",
  licence: "AGPL-3.0-only",
  contributors: [
    {
      name: "Organon illustrative script",
      role: "AI-generated fictional training script; no professional endorsement",
      likenessAndVoiceConsent: false,
    },
  ],
  review: { status: "demo", reviewer: null, reviewedAt: null, reviewDue: null },
  audience: { kind: "signed-in" },
  objectives: [
    "Practise asking permission and listening to a person's preferences.",
    "Practise explaining uncertainty and asking an authorised supervisor for help.",
    "Reflect on communication without certifying competence.",
  ],
  boundaries: [
    "Illustrative communication practice only; this is not a reviewed transfer technique or an individual care plan.",
    "No practical handling, equipment, diagnosis or treatment instructions may be generated.",
    "Changes to an individual's needs require their current authorised plan and human guidance.",
    "Practice does not certify competence. No real person's care details should be entered.",
  ],
  transcript:
    "Illustrative source script. Worker: Would you like to talk about what would help you feel comfortable? Person: Please explain first and give me time to decide. Worker: I will listen to your preferences. If the current plan is missing or unclear, I will ask the responsible supervisor before proceeding. This is a conversation rehearsal, not a demonstration of physical movement.",
  variations: [
    {
      id: "choice",
      title: "Choice and permission",
      scene:
        "A fictional person wants time to decide whether to accept support. You are rehearsing a conversation, not performing a transfer.",
      opening:
        "Please explain what you want to discuss first. I would like time to decide.",
    },
    {
      id: "distress",
      title: "Listening when someone is distressed",
      scene:
        "A fictional person feels worried and wants their concerns heard. Distress does not establish a diagnosis or remove choice.",
      opening:
        "I feel worried. Please slow down and listen to what matters to me.",
    },
    {
      id: "plan-check",
      title: "A changed situation and an unclear plan",
      scene:
        "In a fictional situation, circumstances have changed and the current authorised plan is unclear. Rehearse checking and seeking human guidance; no movement technique is supplied.",
      opening:
        "Things have changed since last time. Can we check with the responsible person before going further?",
    },
  ],
  replies: [
    {
      id: "listen",
      stage: "roleplay",
      speaker: "roleplayer",
      text: "Thank you for giving me time. Could you ask what would help me feel heard and comfortable?",
    },
    {
      id: "clarify",
      stage: "roleplay",
      speaker: "roleplayer",
      text: "I am not ready to decide yet. Please ask about my preferences and check that I have understood.",
    },
    {
      id: "reflect-choice",
      stage: "reflection",
      speaker: "companion",
      text: "Reflect on your words: where did you ask permission, allow time and preserve the person's choice? What would you change in a second attempt? This is practice feedback, not an assessment of competence.",
    },
    {
      id: "reflect-plan",
      stage: "reflection",
      speaker: "companion",
      text: "Reflect on how you would explain uncertainty, check the current authorised plan and ask the responsible supervisor for guidance. This rehearsal supplies no handling technique and makes no assessment decision.",
    },
  ],
});
export function hashDefinition(value: unknown): string {
  // Canonical object keys ensure property order is not part of the version identity.
  const canonical = (item: unknown): unknown =>
    Array.isArray(item)
      ? item.map(canonical)
      : item && typeof item === "object"
        ? Object.fromEntries(
            Object.entries(item)
              .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
              .map(([k, v]) => [k, canonical(v)]),
          )
        : item;
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}
export const agentDefinition = Object.freeze({
  id: "organon.learning.companion",
  version: "0.1.0",
  policy: "source-bound-dialogue-v1",
  workflow: "langgraph-source-practice-v1",
  framework: "@langchain/langgraph@1.7.5",
  providerProtocol: "structured-reply-selection-v2",
  maxTurns: 8,
  maxOutputTokens: 1024,
  selectionOutputTokenLimits: { "mistral-eu": 128, private: 128, openai: 1024 },
  timeoutMs: 30000,
});
export const agentHash = hashDefinition(agentDefinition);
const rolePlayAgentDefinition = Object.freeze({
  id: "organon.learning.role-play",
  version: "0.1.0",
  policy: "source-bound-scenario-and-debrief-v1",
} as const);
const rolePlayAgentHash = hashDefinition(rolePlayAgentDefinition);

export function practiceAgent(source: SourcePackage, variationId: string) {
  return source.variations.some((variation) => variation.id === variationId && variation.rolePlay)
    ? { definition: rolePlayAgentDefinition, hash: rolePlayAgentHash }
    : { definition: agentDefinition, hash: agentHash };
}
export interface LearningScope {
  actorId: string;
  organisationIds: string[];
  demoEnabled: boolean;
}
export class LearningError extends Error {
  code: string;
  statusCode: number;
  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}
export function authoriseSource(
  source: SourcePackage,
  appId: string,
  scope: LearningScope,
  now = new Date(),
): SourcePackage {
  const parsed = sourcePackageSchema.parse(source);
  if (
    !parsed.applications.includes(
      appId as SourcePackage["applications"][number],
    )
  )
    throw new LearningError(
      "SOURCE_NOT_AVAILABLE",
      "This source is unavailable in this application.",
      404,
    );
  const reviews = [
    parsed.review,
    ...parsed.variations.flatMap(({ rolePlay }) =>
      rolePlay ? [rolePlay.review] : [],
    ),
  ];
  if (reviews.some((review) => review.status === "withdrawn"))
    throw new LearningError(
      "SOURCE_WITHDRAWN",
      "This source has been withdrawn.",
      409,
    );
  if (
    reviews.some((review) => review.status === "demo") &&
    (!scope.demoEnabled || !parsed.synthetic)
  )
    throw new LearningError(
      "SOURCE_NOT_REVIEWED",
      "This source is not available for reviewed learning.",
      403,
    );
  if (
    reviews.some(
      (review) =>
        review.status === "reviewed" &&
        (!review.reviewer ||
          !review.reviewedAt ||
          !review.reviewDue ||
          Date.parse(review.reviewedAt) > now.getTime() ||
          Date.parse(review.reviewDue) <= now.getTime()),
    )
  )
    throw new LearningError(
      "SOURCE_REVIEW_EXPIRED",
      "This source needs a current human review.",
      409,
    );
  if (
    parsed.audience.kind === "organisation" &&
    !scope.organisationIds.includes(parsed.audience.organisationId)
  )
    throw new LearningError(
      "SOURCE_NOT_AVAILABLE",
      "This source is unavailable to your account.",
      404,
    );
  return parsed;
}
