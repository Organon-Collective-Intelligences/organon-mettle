import { z } from "zod";
import { ageingModelRouteSchema, judgementProtocolSchema, soulDepthSchema, soulDirectionSchema } from "@organon/judgement-soul/contracts";
export {
  soulDirectionSchema,
  soulDepthSchema,
} from "@organon/judgement-soul/contracts";
export { judgementGroups } from "@organon/judgement-soul/contracts";
export type { JudgementProtocol } from "@organon/judgement-soul/contracts";
export type {
  SoulDirection,
  SoulDepth,
} from "@organon/judgement-soul/contracts";
const short = z.string().min(1).max(160);
const text = z.string().min(1).max(4000);
export const soulApplicationSchema = z.enum([
  "care-studio",
  "salutigenic-grow",
  "work-bench",
  "soil-garden",
  "organon-be",
]);
const actionBase = { id: z.uuid() };
export const experienceActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...actionBase,
    kind: z.literal("select_direction"),
    choiceIds: z.array(soulDirectionSchema).min(1).max(4),
  }),
  z.strictObject({ ...actionBase, kind: z.literal("free_text") }),
  z.strictObject({ ...actionBase, kind: z.literal("steer_village") }),
  z.strictObject({ ...actionBase, kind: z.literal("select_proposal") }),
  z.strictObject({ ...actionBase, kind: z.literal("confirm_priority") }),
  z.strictObject({ ...actionBase, kind: z.literal("ask_to_stop") }),
  z.strictObject({ ...actionBase, kind: z.literal("change_direction") }),
  z.strictObject({ ...actionBase, kind: z.literal("set_depth") }),
  z.strictObject({ ...actionBase, kind: z.literal("submit_feedback") }),
]);
export const publicSourceSchema = z.strictObject({
  title: short,
  url: z.url({ protocol: /^https$/ }).max(2048),
});
export const villageActivitySchema = z.enum([
  "opened", "answered-energy", "clarified", "focus", "direction", "depth", "medium", "topic",
]);
export const villageFeedbackSchema = z.enum(["useful", "missed-question"]);
export const experienceBlockSchema = z.discriminatedUnion("type", [
  z.strictObject({ id: short, type: z.literal("judgement_protocol"), props: judgementProtocolSchema }),
  z.strictObject({
    id: short,
    type: z.literal("village_enquiry"),
    props: z.strictObject({
      actionId: z.uuid(),
      focus: z.string().min(1).max(240).optional(),
      topic: z.enum(["daily-life", "energy-bills"]).optional(),
      activity: villageActivitySchema.optional(),
      protocol: judgementProtocolSchema.optional(),
      feedback: villageFeedbackSchema.optional(),
      feedbackActionId: z.uuid().optional(),
      depth: z.enum(["overview", "everyday", "detailed"]),
      medium: z.enum(["text", "diagram"]),
      direction: z.enum(["village-day", "current-home"]),
      text,
      route: z.array(z.strictObject({ place: short, detail: z.string().max(160) })).max(4),
      checks: z.array(short).max(5),
      directions: z.array(z.strictObject({
        value: z.enum(["village-day", "current-home"]),
        label: short,
      })).max(2),
    }),
  }),
  z.strictObject({
    id: short,
    type: z.literal("proposal_spectrum"),
    props: z.strictObject({
      choices: z
        .array(z.strictObject({ actionId: z.uuid(), title: short }))
        .max(5),
      freeTextActionId: z.uuid(),
      style: z.strictObject({ actionId: z.uuid(), depth: soulDepthSchema }).optional(),
    }),
  }),
  z.strictObject({
    id: short,
    type: z.literal("priority_editor"),
    props: z.strictObject({
      actionId: z.uuid(),
      priority: z.string().max(240),
    }),
  }),
  z.strictObject({
    id: short,
    type: z.literal("village_scenario"),
    props: z.strictObject({
      text,
      checks: z.array(short).min(1).max(5),
      note: text.optional(),
    }),
  }),
  z.strictObject({
    id: short,
    type: z.literal("source_results"),
    props: z.strictObject({
      text,
      sources: z.array(publicSourceSchema).max(5),
      kind: z.literal("evidence").optional(),
    }),
  }),
  z.strictObject({
    id: short,
    type: z.literal("companion_message"),
    props: z.strictObject({ text, journey: z.literal("toun-organage-forfar").optional() }),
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
      explicitSubmit: z.literal(true).optional(),
      inlineTalk: z.literal(true).optional(),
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
      const protocol = block.type === "judgement_protocol" ? block.props
        : block.type === "village_enquiry" ? block.props.protocol : undefined;
      if (protocol && protocol.replyRevision > doc.revision)
        context.addIssue({ code: "custom", message: "Judgement record belongs to a future reply." });
      if (block.type === "village_enquiry" && block.props.feedbackActionId && !doc.allowedActions.some(
        (action) => action.kind === "submit_feedback" && action.id === block.props.feedbackActionId,
      )) context.addIssue({ code: "custom", message: "Village feedback requires an allowed action." });
      if (block.type === "village_enquiry" && !doc.allowedActions.some(
        (action) => action.kind === "steer_village" && action.id === block.props.actionId,
      )) context.addIssue({ code: "custom", message: "Village controls require an allowed action." });
      if (
        block.type === "priority_editor" &&
        !doc.allowedActions.some(
          (action) =>
            action.kind === "confirm_priority" &&
            action.id === block.props.actionId,
        )
      ) {
        context.addIssue({
          code: "custom",
          message: "Priority editors require matching allowed actions.",
        });
      }
      if (block.type === "proposal_spectrum") {
        const actionIds = block.props.choices.map((choice) => choice.actionId);
        const style = block.props.style;
        if (style && !doc.allowedActions.some((action) => action.kind === "set_depth" && action.id === style.actionId))
          context.addIssue({ code: "custom", message: "Reply style requires an allowed action." });
        const free = doc.allowedActions.some(
          (action) =>
            action.kind === "free_text" &&
            action.id === block.props.freeTextActionId,
        );
        if (
          !free ||
          new Set(actionIds).size !== actionIds.length ||
          actionIds.some(
            (id) =>
              !doc.allowedActions.some(
                (action) =>
                  action.kind === "select_proposal" && action.id === id,
              ),
          )
        ) {
          context.addIssue({
            code: "custom",
            message: "Spectrum choices require matching allowed actions.",
          });
        }
      }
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
  liveConversation: z.literal(true).optional(),
  judgementLoop: z.enum(["village-v1", "ageing-v1"]).optional(),
  modelRoute: ageingModelRouteSchema.optional(),
}).superRefine((input, context) => {
  if ((input.judgementLoop === "ageing-v1" && input.applicationId !== "care-studio") ||
      (input.modelRoute && input.judgementLoop !== "ageing-v1"))
    context.addIssue({ code: "custom", message: "The ageing-well model route is available in careStudio." });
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
  mode: z.enum(["synthetic-reference", "live-conversation"]),
  practiceTopic: z.literal("bed-transfer").optional(),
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
export type ExperienceAction = z.infer<typeof experienceActionSchema>;
export type ExperienceBlock = z.infer<typeof experienceBlockSchema>;
export type ExperienceDocument = z.infer<typeof experienceDocumentSchema>;
export type ExperienceEvent = z.infer<typeof experienceEventSchema>;
export type SoulSessionView = z.infer<typeof soulSessionViewSchema>;
