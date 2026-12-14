import { randomUUID } from "node:crypto";
import { experienceDocumentSchema } from "@organon/experience-contracts";
import type { scenarioResultSchema } from "@organon/experience-contracts";
import type { z } from "zod";
import type {
  ExperienceDocument,
  ExperienceAction,
} from "@organon/experience-contracts";
import type {
  SoulState,
  EnquiryPlan,
  ExperienceIntent,
} from "@organon/judgement-soul";
import { createExperienceIntent } from "@organon/judgement-soul";
import { emergentJudgementSchema } from "@organon/judgement-soul/contracts";
import type { EmergentFramework, EmergentJudgement } from "@organon/judgement-soul/contracts";
import type { CapabilityResult } from "@organon/runtime";
export const componentManifest = {
  version: "1",
  types: [
    "companion_message",
    "choice_spectrum",
    "status",
    "response_text",
    "priority_editor",
    "village_scenario",
    "source_results",
    "framework_explorer",
    "pathway_spectrum",
    "scenario_explorer",
  ],
  accessibility: { keyboard: true, reducedMotion: true, textAlternative: true },
} as const;
export function composeExperience(
  input: {
    id: string;
    applicationId: ExperienceDocument["applicationId"];
    revision: number;
    state: SoulState;
    intent?: ExperienceIntent;
    plan: EnquiryPlan;
    results: CapabilityResult[];
  },
  idFactory: () => string = randomUUID,
): ExperienceDocument {
  const { state, plan } = input;
  const intent = input.intent ?? createExperienceIntent(state);
  const actions: ExperienceAction[] = [];
  const add = (
    kind:
      | "free_text"
      | "confirm_priority"
      | "ask_to_stop"
      | "change_direction"
      | "set_depth"
      | "submit_feedback",
  ) => {
    const id = idFactory();
    actions.push({ id, kind });
    return id;
  };
  const blocks: ExperienceDocument["blocks"] = [];
  if (state.stopped)
    blocks.push({
      id: "stopped",
      type: "status",
      props: {
        state: "stopped",
        message:
          "This enquiry is stopped. You can start a new fictional session when you choose.",
      },
    });
  else if (state.urgent) {
    blocks.push({
      id: "human-guidance",
      type: "status",
      props: {
        state: "needs-human",
        message:
          "This may need immediate human support. If there is immediate danger, contact local emergency services or a trusted person who can stay with you. This demonstration cannot provide emergency support.",
      },
    });
    add("ask_to_stop");
  } else {
    if (
      state.uc00 &&
      !state.uc00.dialogue &&
      intent.allowedActionKinds.includes("confirm_priority")
    ) {
      blocks.push({
        id: "future-home-priority",
        type: "priority_editor",
        props: {
          actionId: add("confirm_priority"),
          priority: state.uc00.priority ?? "",
        },
      });
    }
    if (intent.communication === "offer-spectrum") {
      const live = state.uc00?.dialogue;
      if (live) {
        for (const result of input.results) {
          if (
            state.direction === "village-examples" &&
            result.sources?.length
          ) {
            blocks.push({
              id: "turn-sources",
              type: "source_results",
              props: { text: result.text, sources: result.sources },
            });
          } else {
            blocks.push({
              id: "turn-reply",
              type: "companion_message",
              props: { text: result.text },
            });
          }
        }
      } else
        blocks.push({
          id: "acknowledgement",
          type: "companion_message",
          props: {
            text: state.uc00
              ? "Let’s start with what you want to keep doing as you age and what that could mean for your future home."
              : "That sounds difficult. We can take this at your pace. What would help you now?",
          },
        });
      const actionId = idFactory();
      actions.push({
        id: actionId,
        kind: "select_direction",
        choiceIds: intent.choices.map((item) => item.id),
      });
      blocks.push({
        id: "directions",
        type: "choice_spectrum",
        props: {
          prompt: live
            ? "How would you like to continue?"
            : "What would help you now?",
          actionId,
          choices: intent.choices,
          ...(live
            ? { inlineTalk: true as const }
            : state.uc00
              ? { explicitSubmit: true as const }
              : {}),
          freeTextActionId: add("free_text"),
        },
      });
    } else {
      for (const [index, result] of input.results.entries()) {
        if (state.direction === "village-examples") {
          blocks.push({
            id: `sources-${index}`,
            type: "source_results",
            props: { text: result.text, sources: result.sources ?? [] },
          });
          continue;
        }
        if (
          state.direction === "village-life" &&
          result.status === "complete"
        ) {
          blocks.push({
            id: `scenario-${index}`,
            type: "village_scenario",
            props: {
              text: result.text,
              ...(result.uncertainty[0] ? { note: result.uncertainty[0] } : {}),
              checks: [
                "Walking routes and transport",
                "Access to everyday services",
                "What support is available and when",
              ],
            },
          });
          continue;
        }
        blocks.push({
          id: `response-${index}`,
          type: "response_text",
          props: {
            text: result.text,
            sourceRefs: result.sourceRefs,
            uncertainty: result.uncertainty,
          },
        });
      }
      blocks.push({
        id: "progress",
        type: "status",
        props: {
          state: input.results.some((item) => item.status === "unavailable")
            ? "unavailable"
            : "complete",
          message: state.uc00
            ? input.results.some((item) => item.status === "unavailable")
              ? "This direction is temporarily unavailable."
              : "You can change direction, update your priority or stop."
            : input.results.some((item) => item.status === "unavailable")
              ? "The requested evidence service is unavailable. No scientific explanation has been generated."
              : "Your chosen enquiry direction has been followed using a synthetic reference capability.",
        },
      });
      add("change_direction");
      add("free_text");
    }
    add("ask_to_stop");
  }
  // Composer handles presentation only; it cannot modify the evidence plan.
  if (plan.strategy === "stop" && !state.stopped)
    throw new Error("Inconsistent Soul state.");
  return experienceDocumentSchema.parse({
    schema: "organon.experience/v1",
    experienceId: input.id,
    sessionId: input.id,
    applicationId: input.applicationId,
    revision: input.revision,
    blocks,
    allowedActions: actions,
  });
}

export function composeEmergentExperience(
  previous: ExperienceDocument,
  outcome: { framework: EmergentFramework; judgement: EmergentJudgement } |
    { reply: string; results?: readonly CapabilityResult[]; stopped?: boolean; scenario?: { result?: z.infer<typeof scenarioResultSchema> } },
): ExperienceDocument {
  const judgement = "judgement" in outcome ? emergentJudgementSchema.parse(outcome.judgement) : undefined;
  const choices = (judgement?.pathways ?? []).map((pathway) => ({ ...pathway, actionId: randomUUID() }));
  const reply = "reply" in outcome ? outcome.reply : judgement!.reply;
  const scenario = "scenario" in outcome ? outcome.scenario : undefined;
  const surface = scenario && { calculateActionId: randomUUID(),
    ...(scenario.result ? { result: scenario.result, shareActionId: randomUUID() } : {}),
  };
  return experienceDocumentSchema.parse({
    ...previous,
    blocks: [
      { id: "turn-reply", type: "companion_message", props: { text: reply } },
      ...("framework" in outcome ? [{ id: "turn-framework", type: "framework_explorer", props: outcome.framework }] : []),
      ...(choices.length ? [{ id: "turn-pathways", type: "pathway_spectrum", props: { choices } }] : []),
      ...("results" in outcome ? (outcome.results ?? []).flatMap((result, index) => [
        { id: `result-${index}`, type: "response_text", props: { text: result.text, uncertainty: result.uncertainty, sourceRefs: result.sourceRefs } },
        ...(result.sources?.length ? [{ id: `sources-${index}`, type: "source_results",
          props: { kind: "evidence", text: "Sources for this result", sources: result.sources } }] : []),
      ]) : []),
      ...(surface ? [{ id: "scenario", type: "scenario_explorer", props: surface }] : []),
    ],
    allowedActions: [
      ...(surface ? [{ id: surface.calculateActionId, kind: "calculate_scenario" }] : []),
      ...(surface?.shareActionId ? [{ id: surface.shareActionId, kind: "share_scenario" }] : []),
      ...choices.map(({ actionId }) => ({ id: actionId, kind: "select_pathway" })),
      ...("stopped" in outcome && outcome.stopped ? [] : [
        { id: randomUUID(), kind: "free_text" }, { id: randomUUID(), kind: "ask_to_stop" },
      ]),
    ],
  });
}

/** Render the proposals from this turn. Actions contain opaque IDs only. */
export function composeLiveExperience(
  previous: ExperienceDocument,
  reply: string,
  proposals: readonly { id: string; label: string }[],
  search?: CapabilityResult & { kind?: "evidence" },
  protocol?: Extract<ExperienceDocument["blocks"][number], { type: "judgement_protocol" }>["props"],
  journey?: Extract<ExperienceDocument["blocks"][number], { type: "companion_message" }>["props"]["journey"],
): ExperienceDocument {
  const freeTextActionId = randomUUID();
  return experienceDocumentSchema.parse({
    ...previous,
    blocks: [
      { id: "turn-reply", type: "companion_message", props: { text: reply, ...(journey ? { journey } : {}) } },
      ...(search
        ? [
            {
              id: "turn-sources",
              type: "source_results",
              props: {
                text: search.text,
                sources: search.sources ?? [],
                ...(search.kind ? { kind: search.kind } : {}),
              },
            },
          ]
        : []),
      {
        id: "turn-options",
        type: "proposal_spectrum",
        props: {
          choices: proposals.map((proposal) => ({
            actionId: proposal.id,
            title: proposal.label,
          })),
          freeTextActionId,
        },
      },
      ...(protocol ? [{ id: "judgement-protocol", type: "judgement_protocol", props: protocol }] : []),
    ],
    allowedActions: [
      ...proposals.map((proposal) => ({
        id: proposal.id,
        kind: "select_proposal",
      })),
      { id: freeTextActionId, kind: "free_text" },
    ],
  });
}

/** Compose the deterministic village example and its server-issued controls. */
export function composeVillageExperience(
  previous: ExperienceDocument,
  enquiry: Omit<Extract<ExperienceDocument["blocks"][number], { type: "village_enquiry" }>["props"], "actionId">,
  reply?: string,
): ExperienceDocument {
  const actionId = randomUUID();
  const feedbackActionId = enquiry.feedback ? undefined : randomUUID();
  return experienceDocumentSchema.parse({
    ...previous,
    blocks: [
      ...(reply ? [{ id: "village-reply", type: "companion_message", props: { text: reply } }] : []),
      { id: "village-enquiry", type: "village_enquiry", props: { ...enquiry, actionId, feedbackActionId } },
    ],
    allowedActions: [
      { id: actionId, kind: "steer_village" },
      ...(feedbackActionId ? [{ id: feedbackActionId, kind: "submit_feedback" }] : []),
      { id: randomUUID(), kind: "free_text" },
      { id: randomUUID(), kind: "ask_to_stop" },
    ],
  });
}
