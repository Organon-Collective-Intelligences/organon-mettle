import { randomUUID } from "node:crypto";
import { Annotation, StateGraph, START, END } from "@langchain/langgraph";
import type {
  PracticeMessage,
  PracticeSession,
  SourcePackage,
} from "@organon/experience-contracts";
import {
  authoriseSource,
  hashDefinition,
  practiceAgent,
  LearningError,
} from "./source.ts";
import type { LearningScope } from "./source.ts";
import type { LearningProvider, SelectionResult } from "./provider.ts";
import { playScenario } from "./role-play-agent.ts";
export function checkSession(
  session: PracticeSession,
  source: SourcePackage,
  appId: string,
  scope: LearningScope,
) {
  if (session.appId !== appId)
    throw new LearningError(
      "CONVERSATION_NOT_FOUND",
      "This conversation is unavailable.",
      404,
    );
  authoriseSource(source, appId, scope);
  if (
    session.sourceHash !== hashDefinition(source) ||
    session.sourceVersion !== source.version ||
    session.sourceId !== source.id
  )
    throw new LearningError(
      "SOURCE_CHANGED",
      "The source has changed. Start a new practice session.",
      409,
    );
  const agent = practiceAgent(source, session.variationId);
  if (session.definitionHash !== agent.hash || session.agentId !== agent.definition.id || session.agentVersion !== agent.definition.version)
    throw new LearningError(
      "AGENT_CHANGED",
      "The learning agent has changed. Start a new session.",
      409,
    );
  if (Date.parse(session.expiresAt) <= Date.now())
    throw new LearningError(
      "SESSION_EXPIRED",
      "This practice session has expired.",
      410,
    );
}
export function sourceMessage(
  source: SourcePackage,
  runId: string,
  text: string,
  speaker: "roleplayer" | "companion",
): PracticeMessage {
  if (source.review.status === "withdrawn")
    throw new LearningError(
      "SOURCE_WITHDRAWN",
      "This source is withdrawn.",
      409,
    );
  return {
    id: randomUUID(),
    role: "assistant",
    speaker,
    text,
    runId,
    adapted: true,
    citation: {
      sourceId: source.id,
      sourceVersion: source.version,
      sourceHash: hashDefinition(source),
      title: source.title,
      reviewStatus: source.review.status,
      sourceOrigin: source.authorship.origin,
    },
  };
}
// Each run executes a bounded graph; owner-scoped conversation persistence stays
// in Organon's PostgreSQL store. This is not a general durable checkpoint engine.
const TurnState = Annotation.Root({
  handoff: Annotation<boolean>,
  options: Annotation<SourcePackage["replies"]>,
  route: Annotation<SelectionResult>,
  message: Annotation<PracticeMessage>,
});
export async function executeTurn(
  session: PracticeSession,
  source: SourcePackage,
  text: string,
  runId: string,
  provider: LearningProvider,
  signal: AbortSignal,
  finish = false,
): Promise<{
  message: PracticeMessage;
  route: SelectionResult;
  handoff: boolean;
}> {
  // Source and learner text must not enter automatic external trace exports.
  if (
    ["LANGCHAIN_TRACING", "LANGCHAIN_TRACING_V2", "LANGSMITH_TRACING"].some(
      (key) => /^(true|1)$/i.test(process.env[key] ?? ""),
    )
  )
    throw new LearningError(
      "EXTERNAL_TRACING_DISABLED",
      "Disable external framework tracing before running private learning practice.",
      503,
    );
  const variation = source.variations.find(
    (item) => item.id === session.variationId,
  );
  if (variation?.rolePlay) {
    const scene = await playScenario(
      session,
      variation,
      text,
      provider,
      signal,
      finish,
    );
    const handoff = scene.end === "human-guidance";
    const message = sourceMessage(
      source,
      runId,
      scene.text,
      scene.end ? "companion" : "roleplayer",
    );
    if (scene.branch) message.scenarioBranch = scene.branch;
    if (scene.end) message.practiceEnd = scene.end;
    if (handoff) {
      message.citation = null;
      message.adapted = false;
    }
    return { message, route: scene.route, handoff };
  }
  const graph = new StateGraph(TurnState)
    .addNode("check_context", () => {
      signal.throwIfAborted();
      if (session.turns >= 8)
        throw new LearningError(
          "TURN_LIMIT",
          "This practice has reached its limit. Reflect or start a new session.",
          409,
        );
      if (!variation)
        throw new LearningError(
          "SOURCE_CHANGED",
          "The practice variation is no longer available.",
          409,
        );
      // Convenience trigger only: source allowlisting is the output boundary.
      const handoff =
        /\b(broken|fracture|injur\w*|pain|equipment|hoist|lift|diagnos\w*|treat\w*|technique|care plan|handling|emergency)\b/i.test(
          text,
        );
      const stage = session.turns % 2 === 0 ? "roleplay" : "reflection";
      const options = source.replies.filter(
        (item) =>
          item.stage === stage &&
          (variation.id !== "plan-check" ||
            stage !== "reflection" ||
            item.id === "reflect-plan"),
      );
      if (!handoff && !options.length)
        throw new LearningError(
          "SOURCE_INVALID",
          "This source has no approved reply for the practice stage.",
          409,
        );
      return { handoff, options };
    })
    .addNode("human_guidance", () => {
      signal.throwIfAborted();
      const message = sourceMessage(
        source,
        runId,
        "This practice cannot provide instructions for a real person's care. Check the current authorised plan and ask the responsible clinician or supervisor when it is unclear. You can rehearse how to ask for that guidance.",
        "companion",
      );
      message.citation = null;
      message.adapted = false;
      return {
        message,
        route: {
          replyId: "human-handoff",
          provider: "policy",
          model: "human-handoff-v1",
          endpoint: null,
          providerRequestId: null,
          inputTokens: null,
          outputTokens: null,
        },
      };
    })
    .addNode("select_reply", async (state) => {
      signal.throwIfAborted();
      const route = await provider.select({
        scene: variation!.scene,
        learnerText: text,
        options: state.options.map(({ id, text }) => ({ id, text })),
        signal,
      });
      return { route };
    })
    .addNode("validate_reply", (state) => {
      signal.throwIfAborted();
      if (!state.options.some((item) => item.id === state.route.replyId))
        throw new LearningError(
          "PROVIDER_OUTPUT_INVALID",
          "The model selected an unavailable reply.",
          502,
        );
      return { route: state.route };
    })
    .addNode("attach_attribution", (state) => {
      signal.throwIfAborted();
      const reply = state.options.find(
        (item) => item.id === state.route.replyId,
      )!;
      return {
        message: sourceMessage(source, runId, reply.text, reply.speaker),
      };
    })
    .addEdge(START, "check_context")
    .addConditionalEdges(
      "check_context",
      (state) => (state.handoff ? "human_guidance" : "select_reply"),
      ["human_guidance", "select_reply"],
    )
    .addEdge("human_guidance", END)
    .addEdge("select_reply", "validate_reply")
    .addEdge("validate_reply", "attach_attribution")
    .addEdge("attach_attribution", END)
    .compile();
  const result = await graph.invoke(
    { handoff: false, options: [] },
    { signal, recursionLimit: 8, callbacks: [] },
  );
  signal.throwIfAborted();
  return {
    message: result.message,
    route: result.route,
    handoff: result.handoff,
  };
}
