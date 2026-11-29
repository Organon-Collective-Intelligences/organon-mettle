import { randomUUID } from "node:crypto";
import { experienceDocumentSchema } from "@organon/experience-contracts";
import type {
  ExperienceDocument,
  ExperienceAction,
} from "@organon/experience-contracts";
import type { SoulState, EnquiryPlan } from "@organon/judgement-soul";
import { spectrum } from "@organon/judgement-soul";
import type { CapabilityResult } from "@organon/runtime";
export const componentManifest = {
  version: "1",
  types: ["companion_message", "choice_spectrum", "status", "response_text"],
  accessibility: { keyboard: true, reducedMotion: true, textAlternative: true },
} as const;
export function composeExperience(
  input: {
    id: string;
    applicationId: ExperienceDocument["applicationId"];
    revision: number;
    state: SoulState;
    plan: EnquiryPlan;
    results: CapabilityResult[];
  },
  idFactory: () => string = randomUUID,
): ExperienceDocument {
  const { state, plan } = input;
  const actions: ExperienceAction[] = [];
  const add = (
    kind:
      | "free_text"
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
    if (!state.direction) {
      blocks.push({
        id: "acknowledgement",
        type: "companion_message",
        props: {
          text: "That sounds difficult. We can take this at your pace. What would help you now?",
        },
      });
      const actionId = idFactory();
      actions.push({
        id: actionId,
        kind: "select_direction",
        choiceIds: spectrum.map((item) => item.id),
      });
      blocks.push({
        id: "directions",
        type: "choice_spectrum",
        props: {
          prompt: "What would help you now?",
          actionId,
          choices: spectrum,
          freeTextActionId: add("free_text"),
        },
      });
    } else {
      for (const [index, result] of input.results.entries())
        blocks.push({
          id: `response-${index}`,
          type: "response_text",
          props: {
            text: result.text,
            sourceRefs: result.sourceRefs,
            uncertainty: result.uncertainty,
          },
        });
      blocks.push({
        id: "progress",
        type: "status",
        props: {
          state: input.results.some((item) => item.status === "unavailable")
            ? "unavailable"
            : "complete",
          message: input.results.some((item) => item.status === "unavailable")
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
