import { z } from "zod";

const id = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-z][a-z0-9.-]*$/);
const title = z.string().min(1).max(160);
const text = z.string().max(8000);
export const appIdSchema = z.enum([
  "care-studio",
  "work-bench",
  "soil-garden",
  "salutigenic-grow",
]);
export const stageIdSchema = id;
export const assemblyModeSchema = z.enum([
  "guided",
  "practice",
  "reflection",
  "resource-study",
]);
export const moduleTypeSchema = z.enum([
  "learning.pathway",
  "learning.context",
  "learning.stage",
  "learning.resources",
  "platform.settings",
  "platform.activity",
]);
export const moduleSlotSchema = z.enum([
  "left",
  "right",
  "main",
  "bottom",
  "settings",
  "activity",
]);

const assetUrl = z
  .string()
  .max(2000)
  .refine(
    (value) => /^\/(?!\/)/.test(value) || /^https:\/\//.test(value),
    "Media must use an application asset path or HTTPS URL.",
  );
const mediaBase = { id, title };
export const mediaSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...mediaBase, kind: z.literal("text"), body: text }),
  z.strictObject({
    ...mediaBase,
    kind: z.literal("diagram"),
    src: assetUrl,
    alt: title,
    description: text,
  }),
  z.strictObject({
    ...mediaBase,
    kind: z.enum(["animation", "video"]),
    src: assetUrl,
    description: text,
    captions: z
      .strictObject({ src: assetUrl, language: title, label: title })
      .optional(),
  }),
  z.strictObject({
    ...mediaBase,
    kind: z.literal("emulation"),
    renderer: z.literal("choice"),
    instructions: text,
    choices: z
      .array(z.strictObject({ id, label: title, feedback: text }))
      .min(1)
      .max(12),
  }),
]);
export const activitySchema = z.strictObject({
  id,
  title,
  summary: text,
  kind: z.enum(["interplay", "learning"]).default("interplay"),
  stages: z
    .array(
      z.strictObject({
        id,
        title,
        body: text,
        media: z.array(mediaSchema).max(12).default([]),
      }),
    )
    .min(1)
    .max(12),
});
export const resourceSchema = z.strictObject({
  id,
  title,
  summary: text,
  body: text,
  media: z.array(mediaSchema).max(12).default([]),
  source: z.strictObject({
    label: title,
    version: title,
    status: z.enum(["example", "draft", "reviewed"]),
  }),
});
export const settingSchema = z.strictObject({
  id: z.enum(["reduced-motion", "source-details", "reflection-prompts"]),
  label: title,
  description: text,
  initial: z.boolean(),
});
export const contentBundleSchema = z.strictObject({
  pathways: z
    .array(
      z.strictObject({
        id,
        title,
        activities: z.array(activitySchema).max(30),
      }),
    )
    .min(1)
    .max(10),
  contexts: z
    .array(
      z.strictObject({
        id,
        title,
        groups: z
          .array(
            z.strictObject({
              id,
              title,
              options: z
                .array(z.strictObject({ id, label: title }))
                .min(1)
                .max(20),
            }),
          )
          .min(1)
          .max(10),
      }),
    )
    .min(1)
    .max(10),
  resources: z
    .array(
      z.strictObject({ id, title, items: z.array(resourceSchema).max(30) }),
    )
    .min(1)
    .max(10),
  settings: z
    .array(
      z.strictObject({
        id,
        title,
        description: text,
        sections: z
          .array(
            z.strictObject({
              id,
              title,
              description: text,
              fields: z.array(settingSchema).min(1).max(10),
            }),
          )
          .min(1)
          .max(10),
      }),
    )
    .min(1)
    .max(10),
});

export const moduleDescriptorSchema = z.strictObject({
  id,
  type: moduleTypeSchema,
  version: z.literal("1.0.0"),
  slot: moduleSlotSchema,
  contentRef: id,
});
export const assemblyPlanSchema = z.strictObject({
  schemaVersion: z.literal("1.0"),
  appId: appIdSchema,
  experienceId: id,
  activityId: id.nullable(),
  title,
  goal: text,
  mode: assemblyModeSchema,
  layout: z.strictObject({
    type: z.literal("shared.learning-shell"),
    version: z.literal("1.0.0"),
  }),
  modules: z.array(moduleDescriptorSchema).min(3).max(12),
});
export const experienceDefinitionSchema = z.strictObject({
  app: z.strictObject({
    id: appIdSchema,
    name: title,
    description: text,
    theme: id,
  }),
  enabledModules: z.array(moduleTypeSchema).min(3).max(6),
  learningPractice: z.boolean().optional(),
  content: contentBundleSchema,
});

export type AppId = z.infer<typeof appIdSchema>;
export type StageId = z.infer<typeof stageIdSchema>;
export type AssemblyMode = z.infer<typeof assemblyModeSchema>;
export type ModuleType = z.infer<typeof moduleTypeSchema>;
export type ModuleSlot = z.infer<typeof moduleSlotSchema>;
export type ModuleDescriptor = z.infer<typeof moduleDescriptorSchema>;
export type AssemblyPlan = z.infer<typeof assemblyPlanSchema>;
export type ExperienceDefinition = z.infer<typeof experienceDefinitionSchema>;
export type Activity = z.infer<typeof activitySchema>;
export type Resource = z.infer<typeof resourceSchema>;
export type ContentBundle = z.infer<typeof contentBundleSchema>;
export type ContextContent = ContentBundle["contexts"][number];
export type ResourcesContent = ContentBundle["resources"][number];
export type PathwayContent = ContentBundle["pathways"][number];
export type SettingsContent = ContentBundle["settings"][number];
export type PreferenceId = z.infer<typeof settingSchema>["id"];
export type Preferences = Record<PreferenceId, boolean>;
export interface ActivityEntry {
  id: number;
  message: string;
}

export type MediaContent = z.infer<typeof mediaSchema>;
export const audioAttachmentSchema = z.strictObject({
  url: z.string().max(2000).startsWith("blob:"),
  mimeType: z.string().min(1).max(100),
  durationMs: z.number().min(0).max(180_000),
});
export type AudioAttachment = z.infer<typeof audioAttachmentSchema>;
export const dialogueMessageSchema = z.strictObject({
  id: z.number().int().positive(),
  text,
  audio: audioAttachmentSchema.nullable(),
  scope: z.enum(["dialogue", "interplay"]),
  activityId: id.nullable(),
  activityTitle: title.nullable(),
  stageId: id.nullable(),
  contextIds: z.array(id).max(200),
  contextLabels: z.array(title).max(200),
  role: z.enum(["user", "assistant"]).optional(),
  speaker: z.enum(["learner", "roleplayer", "companion"]).optional(),
  runId: z.uuid().optional(),
  citation: z
    .strictObject({
      sourceId: id,
      sourceVersion: title,
      title,
      reviewStatus: z.enum(["demo", "reviewed"]),
      sourceOrigin: z
        .enum(["human", "ai-assisted", "ai-generated", "unknown"])
        .optional(),
      sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .nullable()
    .optional(),
  adapted: z.boolean().optional(),
});
export type DialogueMessage = z.infer<typeof dialogueMessageSchema>;

/** Locally registered UI actions; JSON plans never supply executable callbacks. */
export const moduleActionSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("activity.select"), activityId: id }),
  z.strictObject({ type: z.literal("context.toggle"), optionId: id }),
  z.strictObject({ type: z.literal("stage.select"), stage: stageIdSchema }),
  z.strictObject({ type: z.literal("draft.update"), value: text }),
  z.strictObject({ type: z.literal("message.send") }),
  z.strictObject({
    type: z.literal("audio.ready"),
    audio: audioAttachmentSchema,
  }),
  z.strictObject({ type: z.literal("audio.discard") }),
  z.strictObject({ type: z.literal("interplay.open") }),
  z.strictObject({ type: z.literal("interplay.close") }),
  z.strictObject({ type: z.literal("resource.select"), resourceId: id }),
  z.strictObject({ type: z.literal("resource.remove") }),
  z.strictObject({
    type: z.literal("preference.update"),
    preferenceId: settingSchema.shape.id,
    value: z.boolean(),
  }),
]);
export type ModuleAction = z.infer<typeof moduleActionSchema>;

export const moduleViewModelSchema = z.strictObject({
  descriptor: moduleDescriptorSchema,
  content: contentBundleSchema,
  activity: activitySchema.nullable(),
  selectedStage: stageIdSchema.nullable(),
  contextIds: z.array(id).max(200),
  draft: text,
  messages: z.array(dialogueMessageSchema).max(500),
  pendingAudio: audioAttachmentSchema.nullable(),
  learningPracticeActive: z.boolean().optional(),
  learningPracticeBusy: z.boolean().optional(),
  interplayOpen: z.boolean(),
  interplayAnchor: z.number().int().min(0),
  resourceAnchor: z.number().int().min(0),
  active: z.boolean(),
  selectedResourceId: id.nullable(),
  preferences: z.strictObject({
    "reduced-motion": z.boolean(),
    "source-details": z.boolean(),
    "reflection-prompts": z.boolean(),
  }),
  activityLog: z
    .array(
      z.strictObject({
        id: z.number().int().positive(),
        message: z.string().max(400),
      }),
    )
    .max(100),
});
export type ModuleViewModel = z.infer<typeof moduleViewModelSchema>;
export const moduleViewModelJsonSchema = z.toJSONSchema(moduleViewModelSchema);
export const moduleActionJsonSchema = z.toJSONSchema(moduleActionSchema);

/** Provider-neutral boundary. A future Layer 2 agent returns data through this interface. */
export interface AssemblyRequest {
  appId: AppId;
  goal: string;
  mode: AssemblyMode;
  activityId: string | null;
  contextIds: string[];
  availableModules: ModuleType[];
}
export interface AssemblyAgent {
  readonly kind: "local-deterministic" | "layer-2-api";
  propose(request: AssemblyRequest, signal: AbortSignal): Promise<unknown>;
}

/** JSON Schema can be supplied to any Layer 2 model supporting structured output. */
export const assemblyPlanJsonSchema = z.toJSONSchema(assemblyPlanSchema);

export function defineExperience(
  definition: ExperienceDefinition,
): ExperienceDefinition {
  const parsed = experienceDefinitionSchema.parse(definition);
  for (const items of [
    parsed.content.pathways,
    parsed.content.contexts,
    parsed.content.resources,
    parsed.content.settings,
  ]) {
    if (new Set(items.map((item) => item.id)).size !== items.length)
      throw new Error("Content IDs must be unique within each collection.");
  }
  const activities = parsed.content.pathways.flatMap(
    (pathway) => pathway.activities,
  );
  if (new Set(activities.map((item) => item.id)).size !== activities.length)
    throw new Error("Activity IDs must be unique.");
  const options = parsed.content.contexts.flatMap((context) =>
    context.groups.flatMap((group) => group.options),
  );
  if (new Set(options.map((item) => item.id)).size !== options.length)
    throw new Error("Context option IDs must be unique.");
  for (const activity of activities) {
    if (
      new Set(activity.stages.map((stage) => stage.id)).size !==
      activity.stages.length
    )
      throw new Error("Stage IDs must be unique within an activity.");
  }
  return parsed;
}

export const standardSettings: SettingsContent = {
  id: "workspace-settings",
  title: "Account and workspace settings",
  description:
    "Manage your account, security, organisations and professional connections. Learning preferences apply to this open session.",
  sections: [
    {
      id: "accessibility",
      title: "Accessibility",
      description: "Adjust how the experience is presented.",
      fields: [
        {
          id: "reduced-motion",
          label: "Reduce motion",
          description: "Use immediate panel transitions.",
          initial: false,
        },
      ],
    },
    {
      id: "learning-preferences",
      title: "Learning preferences",
      description: "Choose the support shown while learning.",
      fields: [
        {
          id: "source-details",
          label: "Show source details",
          description:
            "Display provenance and version information with resources.",
          initial: true,
        },
        {
          id: "reflection-prompts",
          label: "Show reflection prompts",
          description: "Display prompts during the reflection stage.",
          initial: true,
        },
      ],
    },
  ],
};

export * from "./learning.ts";

export * from "./soul.ts";

export * from "./scenario.ts";
