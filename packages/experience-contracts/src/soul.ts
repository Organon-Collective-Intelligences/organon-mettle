import { z } from "zod";
const short = z.string().min(1).max(160);
const text = z.string().min(1).max(4000);
export const soulApplicationSchema = z.enum([
  "care-studio",
  "salutigenic-grow",
  "work-bench",
  "soil-garden",
  "organon-be",
]);
export const soulDirectionSchema = z.enum([
  "be-heard",
  "understand",
  "find-a-path",
  "connect",
]);
export const soulDepthSchema = z.enum(["brief", "accessible", "technical"]);
const actionBase = { id: z.uuid() };
export const experienceActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...actionBase,
    kind: z.literal("select_direction"),
    choiceIds: z.array(soulDirectionSchema).min(1).max(4),
  }),
  z.strictObject({ ...actionBase, kind: z.literal("free_text") }),
  z.strictObject({ ...actionBase, kind: z.literal("ask_to_stop") }),
  z.strictObject({ ...actionBase, kind: z.literal("change_direction") }),
  z.strictObject({ ...actionBase, kind: z.literal("set_depth") }),
  z.strictObject({ ...actionBase, kind: z.literal("submit_feedback") }),
]);
export const experienceBlockSchema = z.discriminatedUnion("type", [
  z.strictObject({
    id: short,
    type: z.literal("companion_message"),
    props: z.strictObject({ text }),
  }),
  z.strictObject({
    id: short,
    type: z.literal("choice_spectrum"),
    props: z.strictObject({
      prompt: text,
      actionId: z.uuid(),
      choices: z
        .array(
          z.strictObject({
            id: soulDirectionSchema,
            title: short,
            description: text,
          }),
        )
        .min(1)
        .max(4),
      freeTextActionId: z.uuid(),
    }),
  }),
  z.strictObject({
    id: short,
    type: z.literal("status"),
    props: z.strictObject({
      state: z.enum([
        "ready",
        "complete",
        "unavailable",
        "stopped",
        "needs-human",
      ]),
      message: text,
    }),
  }),
  z.strictObject({
    id: short,
    type: z.literal("response_text"),
    props: z.strictObject({
      text,
      sourceRefs: z.array(short).max(10),
      uncertainty: z.array(text).max(5),
    }),
  }),
]);
export const experienceDocumentSchema = z
  .strictObject({
    schema: z.literal("organon.experience/v1"),
    experienceId: z.uuid(),
    sessionId: z.uuid(),
    applicationId: soulApplicationSchema,
    revision: z.number().int().min(1),
    blocks: z.array(experienceBlockSchema).min(1).max(12),
    allowedActions: z.array(experienceActionSchema).max(12),
  })
  .superRefine((doc, context) => {
    const ids = doc.allowedActions.map((x) => x.id),
      blocks = doc.blocks.map((x) => x.id);
    if (
      new Set(ids).size !== ids.length ||
      new Set(blocks).size !== blocks.length
    )
      context.addIssue({
        code: "custom",
        message: "Experience IDs must be unique.",
      });
    for (const block of doc.blocks) {
      if (block.type !== "choice_spectrum") continue;
      const action = doc.allowedActions.find(
          (x) => x.id === block.props.actionId,
        ),
        free = doc.allowedActions.find(
          (x) => x.id === block.props.freeTextActionId,
        );
      if (
        action?.kind !== "select_direction" ||
        free?.kind !== "free_text" ||
        block.props.choices.some(
          (choice) => !action.choiceIds.includes(choice.id),
        )
      )
        context.addIssue({
          code: "custom",
          message: "Choice blocks require matching allowed actions.",
        });
    }
  });
export const experienceEventSchema = z.strictObject({
  schema: z.literal("organon.experience-event/v1"),
  experienceId: z.uuid(),
  revision: z.number().int().min(1),
  actionId: z.uuid(),
  eventId: z.uuid(),
  payload: z.unknown(),
});
export const startSoulSchema = z.strictObject({
  applicationId: soulApplicationSchema,
  input: z.string().trim().min(1).max(2000),
  requestId: z.uuid(),
  fictionalOnly: z.literal(true),
});
export const soulDecisionSchema = z.strictObject({
  strategy: z.enum([
    "listen",
    "explain",
    "plan",
    "connect",
    "escalate",
    "stop",
  ]),
  capabilities: z.array(short).max(3),
  status: z.enum([
    "ready",
    "complete",
    "unavailable",
    "stopped",
    "needs-human",
  ]),
  agentId: z.literal("organon.judgement-soul"),
  agentVersion: z.literal("0.1.0"),
  mode: z.literal("synthetic-reference"),
});
export const soulSessionViewSchema = z
  .strictObject({
    id: z.uuid(),
    expiresAt: z.iso.datetime(),
    document: experienceDocumentSchema,
    decision: soulDecisionSchema,
    idempotentReplay: z.boolean().optional(),
  })
  .superRefine((value, context) => {
    if (
      value.id !== value.document.sessionId ||
      value.id !== value.document.experienceId
    )
      context.addIssue({
        code: "custom",
        message: "Session and document IDs must match.",
      });
  });
export type SoulDirection = z.infer<typeof soulDirectionSchema>;
export type SoulDepth = z.infer<typeof soulDepthSchema>;
export type ExperienceAction = z.infer<typeof experienceActionSchema>;
export type ExperienceBlock = z.infer<typeof experienceBlockSchema>;
export type ExperienceDocument = z.infer<typeof experienceDocumentSchema>;
export type ExperienceEvent = z.infer<typeof experienceEventSchema>;
export type SoulSessionView = z.infer<typeof soulSessionViewSchema>;
