import { z } from "zod";
const id = z.string().regex(/^[a-z][a-z0-9.-]{0,99}$/);
const text = z.string().min(1).max(4000);
const reviewSchema = z.strictObject({
  status: z.enum(["demo", "reviewed", "withdrawn"]),
  reviewer: text.nullable(),
  reviewedAt: z.iso.datetime().nullable(),
  reviewDue: z.iso.datetime().nullable(),
});
const rolePlaySchema = z
  .strictObject({
    objective: text,
    sourceBasis: text,
    review: reviewSchema,
    entry: id,
    steps: z
      .array(
        z.strictObject({
          id,
          branches: z
            .array(
              z.strictObject({
                id,
                cue: text,
                reply: text,
                feedback: text,
                next: id,
              }),
            )
            .min(2)
            .max(6),
        }),
      )
      .min(1)
      .max(8),
  })
  .superRefine(({ entry, steps }, context) => {
    const stepIds = new Set(steps.map((step) => step.id));
    const branchIds = steps.flatMap((step) =>
      step.branches.map((branch) => branch.id),
    );
    if (
      !stepIds.has(entry) ||
      stepIds.size !== steps.length ||
      new Set(branchIds).size !== branchIds.length ||
      steps.some((step) =>
        step.branches.some((branch) => !stepIds.has(branch.next)),
      )
    )
      context.addIssue({
        code: "custom",
        message:
          "Scenario entries, branches and transitions must resolve uniquely.",
      });
  });
export const learningAppSchema = z.enum([
  "care-studio",
  "salutigenic-grow",
  "work-bench",
  "soil-garden",
]);
export const sourcePackageSchema = z.strictObject({
  id,
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  title: text,
  applications: z.array(learningAppSchema).min(1),
  synthetic: z.boolean(),
  authorship: z.strictObject({
    origin: z.enum(["human", "ai-assisted", "ai-generated", "unknown"]),
    disclosure: text,
    generator: text.nullable(),
  }),
  owner: text,
  licence: text,
  contributors: z
    .array(
      z.strictObject({
        name: text,
        role: text,
        likenessAndVoiceConsent: z.boolean(),
      }),
    )
    .min(1),
  review: reviewSchema,
  audience: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("signed-in") }),
    z.strictObject({
      kind: z.literal("organisation"),
      organisationId: z.uuid(),
    }),
  ]),
  objectives: z.array(text).min(1).max(10),
  boundaries: z.array(text).min(1).max(10),
  transcript: text,
  practiceTopic: z.literal("bed-transfer").optional(),
  media: z
    .object({ clip: z.literal("bed-transfer-intro"), transcript: text })
    .strict()
    .optional(),
  variations: z
    .array(
      z.strictObject({
        id,
        title: text,
        scene: text,
        opening: text,
        rolePlay: rolePlaySchema.optional(),
      }),
    )
    .min(1)
    .max(8),
  replies: z
    .array(
      z.strictObject({
        id,
        stage: z.enum(["roleplay", "reflection"]),
        text,
        speaker: z.enum(["roleplayer", "companion"]),
      }),
    )
    .min(1)
    .max(20),
});
export type SourcePackage = z.infer<typeof sourcePackageSchema>;
export const variationIds = ["choice", "distress", "plan-check"] as const;
export const startPracticeSchema = z.strictObject({
  appId: learningAppSchema,
  sourceId: id,
  sourceVersion: text,
  variationId: id,
  requestId: z.uuid(),
  fictionalOnly: z.literal(true),
});
export const practiceTurnSchema = z
  .strictObject({
    requestId: z.uuid(),
    text: z.string().trim().min(1).max(2000),
    provider: z
      .enum([
        "reference",
        "mistral-eu",
        "openai",
        "private",
        "openai-personal",
        "mistral-eu-personal",
      ])
      .default("reference"),
    finish: z.literal(true).optional(),
    expectedTurns: z.number().int().min(0).max(8).optional(),
  })
  .refine(
    (turn) =>
      !turn.finish ||
      (turn.provider === "reference" && turn.text === "Finish practice"),
  );
export const citationSchema = z.strictObject({
  sourceId: id,
  sourceVersion: text,
  title: text,
  reviewStatus: z.enum(["demo", "reviewed"]),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  sourceOrigin: z
    .enum(["human", "ai-assisted", "ai-generated", "unknown"])
    .optional(),
});
export const practiceMessageSchema = z.strictObject({
  id: z.uuid(),
  role: z.enum(["user", "assistant"]),
  speaker: z.enum(["learner", "roleplayer", "companion"]),
  text,
  runId: z.uuid(),
  citation: citationSchema.nullable(),
  adapted: z.boolean(),
  scenarioBranch: id.optional(),
  practiceEnd: z.enum(["finished", "human-guidance"]).optional(),
});
export const practiceRunSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum([
    "running",
    "completed",
    "failed",
    "cancelled",
    "awaiting_human",
  ]),
  code: z.string().nullable(),
  provider: z.string(),
  model: z.string(),
  endpoint: z.string().nullable(),
  providerRequestId: z.string().nullable(),
  inferenceRegion: z.enum(["eu"]).nullable().optional(),
  inputTokens: z.number().nonnegative().nullable(),
  outputTokens: z.number().nonnegative().nullable(),
});
export const practiceSessionSchema = z.strictObject({
  id: z.uuid(),
  appId: learningAppSchema,
  agentId: z.enum(["organon.learning.companion", "organon.learning.role-play"]),
  agentVersion: z.literal("0.1.0"),
  definitionHash: z.string().regex(/^[a-f0-9]{64}$/),
  sourceId: id,
  sourceVersion: text,
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  variationId: id,
  turns: z.number().int().min(0).max(8),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  messages: z.array(practiceMessageSchema).max(40),
  runs: z.array(practiceRunSchema).max(20),
});
export type PracticeSession = z.infer<typeof practiceSessionSchema>;
export type PracticeRun = z.infer<typeof practiceRunSchema>;
export type PracticeMessage = z.infer<typeof practiceMessageSchema>;
export type StartPractice = z.infer<typeof startPracticeSchema>;
export type PracticeTurn = z.infer<typeof practiceTurnSchema>;
export const practiceEventSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("run.started"), runId: z.uuid() }),
  z.strictObject({
    type: z.literal("message.delta"),
    runId: z.uuid(),
    text: z.string().max(4000),
  }),
  z.strictObject({
    type: z.literal("run.completed"),
    session: practiceSessionSchema,
  }),
  z.strictObject({
    type: z.literal("run.failed"),
    code: z.string(),
    message: z.string().max(500),
  }),
]);
export type PracticeEvent = z.infer<typeof practiceEventSchema>;

export const sourcePackageJsonSchema = z.toJSONSchema(sourcePackageSchema);
export const practiceSessionJsonSchema = z.toJSONSchema(practiceSessionSchema);
export const startPracticeJsonSchema = z.toJSONSchema(startPracticeSchema);
export const practiceTurnJsonSchema = z.toJSONSchema(practiceTurnSchema);
