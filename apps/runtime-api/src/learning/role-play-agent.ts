import { carePracticeNeedsHuman } from "@organon/judgement-soul";
import type {
  PracticeSession,
  SourcePackage,
} from "@organon/experience-contracts";
import type { LearningProvider, SelectionResult } from "./provider.ts";
import { referenceProvider } from "./provider.ts";
import { LearningError } from "./source.ts";

type Variation = SourcePackage["variations"][number];

function localSelection(replyId: string): SelectionResult {
  return {
    replyId,
    provider: "reference",
    model: "authored-scenario-v1",
    endpoint: null,
    providerRequestId: null,
    inputTokens: 0,
    outputTokens: 0,
  };
}

const cues: Record<string, RegExp> = {
  "ask-preference":
    /\b(?:hear|heard|prefer|communication|communicate|help you understand)\b/i,
  "preserve-choice":
    /\b(?:understand|clear|make sense|want|would you like|ready|your choice|take your time)\b/i,
  "check-plan":
    /\b(?:check|confirm|ask|speak|consult)\b.{0,55}\b(?:plan|supervisor|nurse|guidance|manager)\b/i,
  "explain-handoff":
    /\b(?:supervisor|nurse|manager|keep you informed|let you know|come back|what matters)\b/i,
};

export async function playScenario(
  session: PracticeSession,
  variation: Variation,
  text: string,
  provider: LearningProvider,
  signal: AbortSignal,
  finish = false,
) {
  signal.throwIfAborted();
  const scenario = variation.rolePlay!;
  const branches = scenario.steps.flatMap((step) => step.branches);
  const previous = [...session.messages]
    .reverse()
    .find((message) => message.scenarioBranch);
  const lastBranch = branches.find(
    (branch) => branch.id === previous?.scenarioBranch,
  );
  if (session.messages.some((message) => message.practiceEnd))
    throw new LearningError(
      "PRACTICE_FINISHED",
      "Start a new practice to try again.",
      409,
    );
  if (finish) {
    const learner =
      previous &&
      session.messages.find(
        (message) =>
          message.runId === previous.runId && message.speaker === "learner",
      );
    const excerpt = learner?.text.replace(/\s+/g, " ").slice(0, 240);
    return {
      text:
        lastBranch && excerpt
          ? `You said: “${excerpt}”\n\n${lastBranch.feedback}`
          : `For another attempt, focus on this goal: ${scenario.objective}`,
      route: localSelection("debrief"),
      end: "finished" as const,
    };
  }
  if (carePracticeNeedsHuman(text))
    return {
      text: "Pause practice. For a real resident’s care, follow your care home’s procedures and contact the responsible supervisor or clinician. If there is immediate danger, use your emergency procedure.",
      route: localSelection("human-guidance"),
      end: "human-guidance" as const,
    };
  const step = scenario.steps.find(
    (item) => item.id === (lastBranch?.next ?? scenario.entry),
  )!;
  const positive = step.branches
    .slice(0, -1)
    .find((branch) => cues[branch.id]?.test(text));
  const fallback = step.branches.at(-1)!;
  if (provider === referenceProvider) {
    const branch =
      positive &&
      !/\b(?:won't|will not|don't|do not|no need to)\s+(?:check|ask|confirm|listen)\b/i.test(
        text,
      )
        ? positive
        : fallback;
    return {
      text: branch.reply,
      route: localSelection(branch.id),
      branch: branch.id,
    };
  }
  const route = await provider.select({
    scene: `${variation.scene}\nResident's last line: ${previous?.text ?? variation.opening}\nSelect the branch that best matches what the worker actually said.`,
    learnerText: text,
    options: step.branches.map((branch) => ({
      id: branch.id,
      text: branch.cue,
    })),
    signal,
  });
  const branch = step.branches.find((item) => item.id === route.replyId);
  if (!branch)
    throw new LearningError(
      "PROVIDER_OUTPUT_INVALID",
      "The model selected an unavailable scenario branch.",
      502,
    );
  return { text: branch.reply, route, branch: branch.id };
}
