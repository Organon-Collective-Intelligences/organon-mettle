import { z } from "zod";
import { scenarioInputSchema, soulDepthSchema, soulDirectionSchema } from "@organon/experience-contracts";
import { randomUUID, createHash } from "node:crypto";
import {
  observe,
  applySelection,
  compileEnquiry,
  createExperienceIntent,
  openVillageEnquiry,
  applyVillageNudge,
  describeVillageEnquiry,
  villageNudgeSchema,
  readVillageFocusCorrection,
  readVillageQuestionTopic,
  villageFocusQuestion,
  recordVillageProtocol,
  suggestCarePractice,
  carePracticeNeedsHuman,
} from "@organon/judgement-soul";
import type { SoulState } from "@organon/judgement-soul";
import type { EmergenceAdapter } from "@organon/judgement-soul/emergence";
import { composeEmergentExperience, composeExperience, composeLiveExperience, composeVillageExperience } from "@organon/experience-composer";
import { createReferenceCapabilities, executeEnquiry } from "@organon/runtime";
import { runCapabilityAction } from "@organon/runtime/discovery";
import type { CapabilityActionOptions, CapabilityDiscoveryModel } from "@organon/runtime/discovery";
import { soulSessionViewSchema, villageActivitySchema, villageFeedbackSchema } from "@organon/experience-contracts";
import type {
  ExperienceEvent,
  JudgementProtocol,
  SoulSessionView,
} from "@organon/experience-contracts";
import { generateLiveJson, registerUc00 } from "./uc00.ts";
import { composeLiveTurn } from "./live.ts";

import { linkExtraction } from "./links.ts";
import { researchRequest, type Research } from "../care-research/research.ts";
import { composeAgeingTurn, restyleAgeingReply, type AgeingDependencies, type AgeingModelRoute } from "./ageing.ts";
import { generateEmergentTurn, liveEmergenceAdapter, renderCapabilityResults, renderEmergentTurn } from "./emergence.ts";
import type { EmergenceSession } from "./emergence.ts";

import { rainwaterVolume } from "./rainwater.ts";
import { calculateScenario, describeScenario, scenarioCapabilities } from "./scenario.ts";

export class SoulError extends Error {
  statusCode: number;
  code: string;
  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}
export const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export interface SoulRecord {
  state: SoulState & { emergence?: EmergenceSession };
  view: SoulSessionView;
}
export function usesEmergencePreview(live: true | undefined, loop?: "village-v1" | "ageing-v1") {
  return process.env.SOUL_EMERGENCE_PREVIEW === "1" && live === true && !loop;
}

export function usesCareConversation(
  app: SoulSessionView["document"]["applicationId"],
  live: true | undefined,
  loop?: "village-v1" | "ageing-v1",
) {
  return app === "care-studio" && (loop === "ageing-v1" || Boolean(live && !loop));
}

export function continuesCareConversation(record: SoulRecord, event: ExperienceEvent) {
  return record.view.document.applicationId === "care-studio" &&
    Boolean(record.state.uc00?.dialogue) &&
    record.view.document.allowedActions.some(({ id, kind }) => id === event.actionId && kind === "free_text");
}
const registry = registerUc00(createReferenceCapabilities()).register(linkExtraction);
// Public preview grants are host-owned and apply across companions.
const sharedPreviewCapabilities = [linkExtraction, rainwaterVolume, ...scenarioCapabilities];
for (const capability of [rainwaterVolume, ...scenarioCapabilities]) registry.register(capability);
export const listSoulCapabilities = () => registry.names();

const discoverWithMistral: CapabilityDiscoveryModel = async (_stage, prompt, input, signal) => {
  if (process.env.SOUL_AGEING_ALLOW_PAID !== "1") throw new Error("Paid Soul model calls are disabled.");
  return (await generateLiveJson(z.unknown(), prompt, input, signal, 1200, undefined, {
    route: "mistral-eu",
    model: process.env.SOUL_AGEING_MISTRAL_MODEL ?? "mistral-small-2603",
    allowPaid: true,
  }))?.value;
};

/** Server-side entry for authenticated emergent pathway selections and explicit action requests. */
export function runSoulCapabilityAction(
  options: Omit<CapabilityActionOptions, "registry" | "model"> & { model?: CapabilityDiscoveryModel },
) {
  return runCapabilityAction({ ...options, registry, model: options.model ?? discoverWithMistral });
}

function preparedExecution(origin: JudgementProtocol["execution"]["origin"]): JudgementProtocol["execution"] {
  return { modelCalls: 0, externalToolCalls: 0, context: "current-conversation", origin };
}

function composeVillage(
  record: SoulRecord,
  activity: z.infer<typeof villageActivitySchema> = "opened",
  reply?: string,
  feedback?: z.infer<typeof villageFeedbackSchema>,
  previousProtocol?: JudgementProtocol,
): SoulRecord {
  const enquiry = record.state.villageEnquiry!;
  return {
    state: record.state,
    view: soulSessionViewSchema.parse({
      ...record.view,
      document: composeVillageExperience(record.view.document, {
        direction: enquiry.direction,
        topic: enquiry.topic,
        activity,
        protocol: feedback || activity === "medium"
          ? previousProtocol
          : recordVillageProtocol(enquiry, activity,
              activity === "depth" ? previousProtocol?.replyRevision ?? record.view.document.revision : record.view.document.revision,
              preparedExecution("prepared-example")),
        feedback,
        focus: enquiry.focus,
        depth: enquiry.depth,
        medium: enquiry.medium,
        ...describeVillageEnquiry(enquiry),
      }, reply ?? (enquiry.focus && enquiry.topic !== "energy-bills" ? villageFocusQuestion(enquiry.focus) : undefined)),
      decision: {
        ...record.view.decision,
        strategy: "explain",
        capabilities: [],
        status: "ready",
        mode: "synthetic-reference",
      },
    }),
  };
}

async function composeCareResearch(record: SoulRecord, research: Research): Promise<SoulRecord | undefined> {
  if (
    record.view.document.applicationId !== "care-studio" ||
    record.state.stopped ||
    record.state.urgent
  ) return;
  const request = researchRequest(record.state.input);
  if (!request) return;
  const result = await research(request);
  const sources = result.sources?.length
    ? { ...result, kind: "evidence" as const, text: result.uncertainty[0] || "Sources read for this reply." }
    : undefined;
  return {
    state: record.state,
    view: soulSessionViewSchema.parse({
      ...record.view,
      document: composeLiveExperience(record.view.document, result.text, [], sources),
      decision: {
        ...record.view.decision,
        strategy: "explain",
        capabilities: ["care.research"],
        status: result.status,
        mode: "live-conversation",
      },
    }),
  };
}

async function compose(
  owner: string,
  applicationId: SoulSessionView["document"]["applicationId"],
  record: SoulRecord,
  research?: Research,
): Promise<SoulRecord> {
  const practiceTopic = applicationId === "care-studio" && !record.state.stopped && !record.state.urgent
    ? suggestCarePractice(record.state.input) : undefined;
  if (practiceTopic) {
    const needsHuman = carePracticeNeedsHuman(record.state.input);
    const document = composeLiveExperience(record.view.document,
      needsHuman
        ? "For a real resident’s care, follow your care home’s procedures and contact the responsible supervisor or clinician. If there is immediate danger, use your emergency procedure."
        : "For care on shift, use the person’s current authorised plan and ask your supervisor if it is unclear. You can use Practice to rehearse what you would say in a fictional situation.",
      [],
    );
    return { ...record, view: soulSessionViewSchema.parse({ ...record.view, document,
      decision: { ...record.view.decision, strategy: needsHuman ? "escalate" : "explain",
        capabilities: [], status: needsHuman ? "needs-human" : "complete",
        practiceTopic: needsHuman ? undefined : practiceTopic },
    }) };
  }
  if (research) {
    const result = await composeCareResearch(record, research);
    if (result) return result;
  }
  if (record.state.villageEnquiry && !record.state.stopped && !record.state.urgent)
    return composeVillage(record);
  if (
    record.state.uc00?.dialogue &&
    !record.state.stopped &&
    !record.state.urgent
  ) {
    return composeLiveTurn(record);
  }
  const plan = compileEnquiry(record.state);
  const results = await executeEnquiry(plan, registry, {
    actorId: owner,
    tenantId: `personal:${owner}`,
    applicationId,
    runId: randomUUID(),
    grants: registry.names(),
    ...(record.state.uc00
      ? { timeoutMs: record.state.uc00.dialogue ? 60000 : 12000 }
      : {}),
  });
  let document = composeExperience({
    id: record.view.id,
    applicationId,
    revision: record.view.document.revision,
    state: record.state,
    intent: createExperienceIntent(record.state, results[0]?.suggestions),
    plan,
    results,
  });
  if (record.state.villageEnquiry && (record.state.stopped || record.state.urgent)) {
    document = {
      ...document,
      blocks: [...document.blocks, {
        id: "judgement-protocol",
        type: "judgement_protocol",
        props: recordVillageProtocol(
          record.state.villageEnquiry,
          record.state.stopped ? "stopped" : "urgent",
          document.revision,
          preparedExecution("local-policy"),
        ),
      }],
    };
  }
  const status = record.state.stopped
    ? "stopped"
    : record.state.urgent
      ? "needs-human"
      : results.some((x) => x.status === "unavailable")
        ? "unavailable"
        : record.state.direction
          ? "complete"
          : "ready";
  const assistant = results[0];
  const scope = record.state.uc00;
  const state =
    scope?.dialogue && assistant?.status === "complete"
      ? {
          ...record.state,
          uc00: {
            ...scope,
            dialogue: [
              ...scope.dialogue,
              {
                role: "assistant" as const,
                content: assistant.text.slice(0, 2000),
              },
            ].slice(-8),
          },
        }
      : record.state;
  return {
    state,
    view: soulSessionViewSchema.parse({
      ...record.view,
      document,
      decision: {
        strategy: plan.strategy,
        capabilities: plan.steps.map((x) => x.capability),
        status,
        agentId: "organon.judgement-soul",
        agentVersion: "0.1.0",
        mode: record.state.uc00?.dialogue
          ? "live-conversation"
          : "synthetic-reference",
      },
    }),
  };
}
async function careTurn(
  owner: string,
  record: SoulRecord,
  dependencies: AgeingDependencies,
  selected?: NonNullable<SoulState["ageingEnquiry"]>["options"][number],
  signal?: AbortSignal,
) {
  const practiceTopic = suggestCarePractice(record.state.input);
  if (practiceTopic && carePracticeNeedsHuman(record.state.input))
    return compose(owner, record.view.document.applicationId, record);
  const next = await composeAgeingTurn(record, dependencies, selected, signal);
  return {
    ...next,
    view: soulSessionViewSchema.parse({
      ...next.view,
      decision: { ...next.view.decision, practiceTopic },
    }),
  };
}

export async function startRecord(
  owner: string,
  applicationId: SoulSessionView["document"]["applicationId"],
  input: string,
  liveConversation?: true,
  judgementLoop?: "village-v1" | "ageing-v1",
  research?: Research,
  ageing?: AgeingDependencies,
  modelRoute: AgeingModelRoute = "default",
  signal?: AbortSignal,
  emergence: EmergenceAdapter = liveEmergenceAdapter,
): Promise<SoulRecord> {
  const id = randomUUID();
  const useEmergence = usesEmergencePreview(liveConversation, judgementLoop);
  const useAgeing = !useEmergence && usesCareConversation(applicationId, liveConversation, judgementLoop) &&
    Boolean(ageing || judgementLoop === "ageing-v1");
  const villageEnquiry = !useAgeing && judgementLoop === "village-v1" && applicationId === "care-studio" && !suggestCarePractice(input)
    ? openVillageEnquiry(input)
    : undefined;
  if (useAgeing && !ageing) throw new SoulError("AGEING_UNAVAILABLE", "Ageing-well exploration is unavailable.", 503);
  const record: SoulRecord = {
    state: {
      ...observe(input, !useEmergence && !useAgeing && !villageEnquiry && liveConversation),
      ...(villageEnquiry ? { villageEnquiry } : {}),
      ...(useAgeing ? { ageingEnquiry: { modelRoute, opening: input, options: [] } } : {}),
    },
    view: {
      id,
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      document: {
        schema: "organon.experience/v1",
        experienceId: id,
        sessionId: id,
        applicationId,
        revision: 1,
        blocks: [],
        allowedActions: [],
      },
      decision: {
        strategy: "listen",
        capabilities: [],
        status: "ready",
        agentId: "organon.judgement-soul",
        agentVersion: "0.1.0",
        mode: "synthetic-reference",
      },
    },
  };
  if (useEmergence && !record.state.urgent && !(suggestCarePractice(input) && carePracticeNeedsHuman(input))) {
    return generateEmergentTurn(record, input, emergence, signal);
  }
  if (useAgeing && !record.state.urgent)
    return careTurn(owner, record, ageing!, undefined, signal);
  return compose(owner, applicationId, record, research);
}
export async function advanceRecord(
  owner: string,
  record: SoulRecord,
  event: ExperienceEvent,
  research?: Research,
  ageing?: AgeingDependencies,
  signal?: AbortSignal,
  emergence: EmergenceAdapter = liveEmergenceAdapter,
  discovery?: CapabilityDiscoveryModel,
): Promise<SoulRecord> {
  const doc = record.view.document;
  if (event.experienceId !== doc.experienceId)
    throw new SoulError(
      "WRONG_EXPERIENCE",
      "This action belongs to another experience.",
      409,
    );
  if (event.revision !== doc.revision)
    throw new SoulError(
      "STALE_REVISION",
      "This experience changed. Reload it before choosing again.",
      409,
    );
  const action = doc.allowedActions.find((x) => x.id === event.actionId);
  if (!action)
    throw new SoulError(
      "ACTION_NOT_ALLOWED",
      "This action is not offered.",
      403,
    );
  if (record.state.emergence) {
    const next: SoulRecord = { ...record, view: { ...record.view, document: { ...doc, revision: doc.revision + 1 } } };
    if (action.kind === "ask_to_stop" || action.kind === "free_text") {
      const { emergence: history, ...state } = record.state;
      const updated = applySelection(state, action.kind, event.payload);
      next.state = updated;
      if (updated.stopped || updated.urgent || (suggestCarePractice(updated.input) && carePracticeNeedsHuman(updated.input))) {
        return compose(owner, doc.applicationId, next);
      }
      next.state.emergence = history;
      return generateEmergentTurn(next, updated.input, emergence, signal);
    }
    const scenario = doc.blocks.find((block) => block.type === "scenario_explorer")?.props;
    if (action.kind === "calculate_scenario" && scenario?.calculateActionId === action.id) {
      const parsed = scenarioInputSchema.safeParse(event.payload);
      if (!parsed.success) throw new SoulError("INVALID_SCENARIO", "Enter valid fictional figures and agree to calculate the comparison.");
      const result = calculateScenario(parsed.data);
      return { state: next.state, view: soulSessionViewSchema.parse({
        ...next.view,
        document: composeEmergentExperience(next.view.document, {
          reply: "Compare the two paths below. You can revise the figures or bring the result into the conversation.",
          scenario: { result },
        }),
        decision: { ...next.view.decision, status: "complete" },
      }) };
    }
    if (action.kind === "share_scenario" && scenario?.shareActionId === action.id && scenario.result) {
      z.strictObject({}).parse(event.payload);
      const enquiry = "What does this fictional comparison change about the options I can explore? " + describeScenario(scenario.result);
      const reviewed = await generateEmergentTurn(next, enquiry, emergence, signal);
      if (reviewed.view.decision.status === "ready") return reviewed;
      return { state: record.state, view: soulSessionViewSchema.parse({
        ...next.view,
        document: composeEmergentExperience(next.view.document, {
          reply: "The companion couldn’t prepare a reviewed reply about this result. Your comparison is still here, and you can try discussing it again.",
          scenario: { result: scenario.result },
        }),
      }) };
    }
    if (action.kind === "select_pathway") {
      z.strictObject({}).parse(event.payload);
      const framework = doc.blocks.find((item) => item.type === "framework_explorer")?.props;
      const choices = doc.blocks.find((item) => item.type === "pathway_spectrum")?.props.choices ?? [];
      const reply = doc.blocks.find((item) => item.type === "companion_message")?.props.text;
      const pathwayIndex = choices.findIndex(({ actionId }) => actionId === action.id);
      if (!framework || !reply || pathwayIndex < 0 || record.state.urgent || record.state.stopped) {
        throw new SoulError("ACTION_NOT_ALLOWED", "This pathway is no longer offered.", 403);
      }
      const enquiry = choices[pathwayIndex]!.enquiry;
      const outcome = await runSoulCapabilityAction({
        action: { kind: "select-pathway", pathwayIndex },
        releasedTurn: { status: "released", framework, judgement: {
          schema: "organon.emergent-judgement/v1", reply,
          pathways: choices.map(({ label, enquiry, sectionIds }) => ({ label, enquiry, sectionIds })),
        } },
        context: { actorId: owner, tenantId: `personal:${owner}`, applicationId: doc.applicationId, runId: event.eventId,
          grants: sharedPreviewCapabilities.map(({ name }) => name), timeoutMs: 12_000, signal },
        model: discovery,
      }).catch((error: unknown) => {
        if (error instanceof z.ZodError) {
          throw new SoulError("INVALID_DISCOVERY", "The companion couldn’t prepare that option. Please try again.", 502);
        }
        throw error;
      });
      if (outcome.status === "executed") return renderCapabilityResults(next, enquiry, outcome.results);
      if (outcome.status === "blocked") {
        const messages = new Set(outcome.issues.map((issue) => issue.status === "missing"
          ? `No matching capability is available for this requirement: ${issue.requirement}`
          : issue.status === "needs-input" ? issue.detail ?? "More information is needed for this option."
            : "This option requires access or approval that is unavailable in this conversation."));
        return renderEmergentTurn(next, enquiry, {
          reply: "I couldn’t complete that enquiry.",
          results: [...messages].map((text) => ({ status: "unavailable", text, sourceRefs: [], uncertainty: [] })),
        }, "unavailable");
      }
      return generateEmergentTurn(next, enquiry, emergence, signal);
    }
    throw new SoulError("ACTION_NOT_ALLOWED", "This action is not offered for the current enquiry.", 403);
  }
  if (ageing && !record.state.ageingEnquiry && continuesCareConversation(record, event)) {
    const state = applySelection(record.state, "free_text", event.payload);
    const next = { state, view: { ...record.view, document: { ...doc, revision: doc.revision + 1 } } };
    if (state.urgent || state.stopped) return compose(owner, doc.applicationId, next);
    next.state = {
      ...state,
      ageingEnquiry: {
        opening: state.input, options: [], modelRoute: "default",
        history: record.state.uc00?.dialogue
          ?.filter(({ role }) => role === "user")
          .map(({ content }) => ({ kind: "message" as const, text: content }))
          .slice(-6),
      },
    };
    return careTurn(owner, next, ageing, undefined, signal);
  }
  if (record.state.ageingEnquiry) {
    const enquiry = record.state.ageingEnquiry;
    const next: SoulRecord = {
      state: record.state,
      view: { ...record.view, document: { ...doc, revision: doc.revision + 1 } },
    };
    if (action.kind === "ask_to_stop" || action.kind === "free_text") {
      next.state = applySelection(record.state, action.kind, event.payload);
      if (next.state.stopped || next.state.urgent)
        return compose(owner, doc.applicationId, next);
      if (ageing) {
        next.state.ageingEnquiry = {
          ...enquiry,
          history: [...(enquiry.history ?? []), { kind: "message" as const, text: next.state.input }].slice(-6),
        };
        return careTurn(owner, next, ageing, undefined, signal);
      }
    }
    if (ageing && action.kind === "select_proposal") {
      z.strictObject({}).parse(event.payload);
      const selected = enquiry.options.find((option) => option.id === action.id);
      if (selected) {
        next.state = { ...next.state, ageingEnquiry: {
          ...enquiry,
          history: [...(enquiry.history ?? []), { kind: "selected-enquiry" as const, text: selected.enquiry }].slice(-6),
        } };
        return careTurn(owner, next, ageing, selected, signal);
      }
    }
    if (ageing && action.kind === "set_depth") {
      const { depth } = z.strictObject({ depth: soulDepthSchema }).parse(event.payload);
      next.state = { ...next.state, ageingEnquiry: { ...enquiry, style: depth } };
      return restyleAgeingReply(next, ageing, signal);
    }
    throw new SoulError("ACTION_NOT_ALLOWED", "This ageing-well action is not available.", 403);
  }
  if (record.state.villageEnquiry && action.kind === "submit_feedback") {
    const { rating } = z.strictObject({ rating: villageFeedbackSchema }).parse(event.payload);
    const previous = doc.blocks.find((block) => block.type === "village_enquiry");
    if (!previous || previous.props.feedbackActionId !== action.id)
      throw new SoulError("ACTION_NOT_ALLOWED", "This feedback is no longer available.", 403);
    const reply = doc.blocks.find((block) => block.type === "companion_message");
    return composeVillage({
      ...record,
      view: { ...record.view, document: { ...doc, revision: doc.revision + 1 } },
    }, previous.props.activity, reply?.props.text, rating, previous.props.protocol);
  }
  if (record.state.villageEnquiry && (action.kind === "steer_village" || action.kind === "free_text")) {
    const state = record.state;
    if (state.stopped || state.urgent)
      throw new SoulError("ACTION_NOT_ALLOWED", "This enquiry cannot be changed.", 403);
    const nudge = action.kind === "steer_village" ? villageNudgeSchema.parse(event.payload) : undefined;
    const updated = action.kind === "free_text" ? applySelection(state, "free_text", event.payload) : state;
    // A focus edit is also user-authored text and must go through the existing urgent signal guard.
    const guarded = nudge?.kind === "focus" ? applySelection(state, "free_text", { text: nudge.value }) : updated;
    const next = {
      state: guarded,
      view: { ...record.view, document: { ...doc, revision: doc.revision + 1 } },
    };
    if (guarded.urgent) return compose(owner, doc.applicationId, next);
    if (research && action.kind === "free_text") {
      const result = await composeCareResearch(next, research);
      if (result) return result;
    }
    let reply: string | undefined;
    let activity: z.infer<typeof villageActivitySchema> = "clarified";
    try {
      const correction = action.kind === "free_text" ? readVillageFocusCorrection(guarded.input) : undefined;
      const topic = action.kind === "free_text" && !correction ? readVillageQuestionTopic(guarded.input) : undefined;
      const command = nudge ?? (correction ? { kind: "focus", value: correction } : topic ? { kind: "topic", value: topic } : undefined);
      activity = topic ? "answered-energy" : command?.kind ?? "clarified";
      if (command) {
        next.state = { ...guarded, villageEnquiry: applyVillageNudge(state.villageEnquiry!, command) };

      } else {
        reply = "What part of that would you like to explore? If it changes what matters most, you can update the focus.";
      }
    } catch (error) {
      if (error instanceof RangeError) throw new SoulError("ACTION_NOT_ALLOWED", error.message, 403);
      throw error;
    }
    const previous = doc.blocks.find((block) => block.type === "village_enquiry");
    return composeVillage(next, activity, reply, undefined, previous?.props.protocol);
  }
  if (action.kind === "select_proposal") {
    z.strictObject({}).parse(event.payload);
    const scope = record.state.uc00;
    const proposal = scope?.liveContext?.proposals.find(
      (item) => item.id === action.id,
    );
    if (
      !proposal ||
      !scope?.dialogue ||
      record.state.stopped ||
      record.state.urgent
    ) {
      throw new SoulError(
        "ACTION_NOT_ALLOWED",
        "This proposal is not offered.",
        403,
      );
    }
    return composeLiveTurn(
      {
        state: {
          ...record.state,
          uc00: {
            ...scope,
            dialogue: [
              ...scope.dialogue,
              { role: "user" as const, content: proposal.label },
            ].slice(-8),
          },
        },
        view: {
          ...record.view,
          document: { ...doc, revision: doc.revision + 1 },
        },
      },
      proposal,
    );
  }
  if (action.kind === "select_direction") {
    const { choiceId } = z
      .strictObject({ choiceId: soulDirectionSchema })
      .parse(event.payload);
    if (!action.choiceIds.includes(choiceId))
      throw new SoulError(
        "ACTION_NOT_ALLOWED",
        "This choice is not offered.",
        403,
      );
  }
  const state = applySelection(record.state, action.kind, event.payload);
  if (state.uc00?.dialogue && action.kind === "select_direction") {
    const spectrum = doc.blocks.find(
      (block) => block.type === "choice_spectrum",
    );
    const choice = spectrum?.props.choices.find(
      (candidate) => candidate.id === state.direction,
    );
    if (choice)
      state.uc00.dialogue = [
        ...state.uc00.dialogue,
        { role: "user" as const, content: choice.title },
      ].slice(-8);
  }
  return compose(owner, doc.applicationId, {
    state,
    view: { ...record.view, document: { ...doc, revision: doc.revision + 1 } },
  }, action.kind === "free_text" ? research : undefined);
}
