import { Annotation, StateGraph, START, END } from "@langchain/langgraph";
import { z } from "zod";
import type { EnquiryPlan } from "@organon/judgement-soul";
export interface RuntimeContext {
  actorId: string;
  tenantId: string;
  applicationId: string;
  runId: string;
  grants: readonly string[];
  approvedCapabilities?: readonly string[];
  signal?: AbortSignal;
  timeoutMs?: number;
}
export interface CapabilityResult {
  status: "complete" | "unavailable";
  text: string;
  sourceRefs: string[];
  uncertainty: string[];
  sources?: { title: string; url: string }[];
  suggestions?: string[];
}
export interface Capability {
  name: string;
  sideEffect: boolean;
  input: z.ZodType;
  execute(input: unknown, context: RuntimeContext): Promise<CapabilityResult>;
}
export class CapabilityRegistry {
  private entries = new Map<string, Capability>();
  register(capability: Capability) {
    if (this.entries.has(capability.name))
      throw new Error("Duplicate capability.");
    this.entries.set(capability.name, capability);
    return this;
  }
  get(name: string) {
    return this.entries.get(name);
  }
  names() {
    return [...this.entries.keys()];
  }
}
async function abortable<T>(
  work: () => Promise<T>,
  signal: AbortSignal,
): Promise<T> {
  signal.throwIfAborted();
  let listener: () => void = () => {};
  const aborted = new Promise<never>((_resolve, reject) => {
    listener = () => reject(signal.reason ?? new Error("Enquiry cancelled."));
    signal.addEventListener("abort", listener, { once: true });
  });
  try {
    return await Promise.race([Promise.resolve().then(work), aborted]);
  } finally {
    signal.removeEventListener("abort", listener);
  }
}
export async function executeEnquiry(
  plan: EnquiryPlan,
  registry: CapabilityRegistry,
  context: RuntimeContext,
): Promise<CapabilityResult[]> {
  if (
    !context.actorId ||
    !context.tenantId ||
    !context.applicationId ||
    !context.runId
  )
    throw new Error("Trusted runtime context is incomplete.");
  if (plan.steps.length > 3) throw new Error("Enquiry step limit exceeded.");
  if (!plan.steps.length) return [];
  if (
    plan.requiresHumanApproval &&
    plan.steps.some(
      (step) => !context.approvedCapabilities?.includes(step.capability),
    )
  )
    throw new Error("This enquiry requires human approval.");
  if (
    ["LANGCHAIN_TRACING", "LANGCHAIN_TRACING_V2", "LANGSMITH_TRACING"].some(
      (key) => /^(true|1)$/i.test(process.env[key] ?? ""),
    )
  )
    throw new Error("External tracing is disabled for private enquiries.");
  const deadline = AbortSignal.timeout(
    Math.min(context.timeoutMs ?? 3000, 60000),
  );
  const signal = context.signal
    ? AbortSignal.any([context.signal, deadline])
    : deadline;
  const State = Annotation.Root({
    index: Annotation<number>,
    results: Annotation<CapabilityResult[]>,
  });
  const resultSchema = z.strictObject({
    status: z.enum(["complete", "unavailable"]),
    text: z.string().min(1).max(4000),
    sourceRefs: z.array(z.string().min(1).max(160)).max(10),
    uncertainty: z.array(z.string().min(1).max(4000)).max(5),
    suggestions: z
      .array(z.string().trim().min(1).max(160))
      .length(3)
      .optional(),
    sources: z
      .array(
        z.strictObject({
          title: z.string().min(1).max(160),
          url: z.url({ protocol: /^https$/ }).max(2048),
        }),
      )
      .max(5)
      .optional(),
  });
  const graph = new StateGraph(State)
    .addNode("invoke", async (state) => {
      signal.throwIfAborted();
      const step = plan.steps[state.index]!;
      const capability = registry.get(step.capability);
      if (!capability || !context.grants.includes(step.capability))
        throw new Error("Capability is not registered and authorised.");
      if (
        capability.sideEffect &&
        !context.approvedCapabilities?.includes(step.capability)
      )
        throw new Error("This capability requires human approval.");
      const input = capability.input.parse(step.inputs);
      const output = resultSchema.parse(
        await abortable(() => {
          signal.throwIfAborted();
          return capability.execute(input, { ...context, signal });
        }, signal),
      );
      signal.throwIfAborted();
      return { index: state.index + 1, results: [...state.results, output] };
    })
    .addEdge(START, "invoke")
    .addConditionalEdges(
      "invoke",
      (state) => (state.index < plan.steps.length ? "invoke" : END),
      ["invoke", END],
    )
    .compile();
  const result = await graph.invoke(
    { index: 0, results: [] },
    { signal, recursionLimit: 8, callbacks: [] },
  );
  return result.results;
}
export function createReferenceCapabilities() {
  const input = z.strictObject({ topic: z.string().min(1).max(2000) });
  const registry = new CapabilityRegistry();
  const add = (
    name: string,
    text: string,
    status: "complete" | "unavailable" = "complete",
  ) =>
    registry.register({
      name,
      sideEffect: false,
      input,
      async execute() {
        return {
          status,
          text,
          sourceRefs: [],
          uncertainty:
            status === "unavailable"
              ? [
                  "No approved research source is connected to this synthetic demonstration.",
                ]
              : [],
        };
      },
    });
  add(
    "conversation.listen",
    "We can take this at your pace. What would you most like me to hear or understand about this moment?",
  );
  add(
    "knowledge.explain",
    "You chose to understand. No approved research capability is connected here, so I cannot offer a sourced explanation. What would you like an authorised source or professional to help clarify?",
    "unavailable",
  );
  add(
    "reflection.options",
    "What is one small possibility you would like to explore, and what would make it worthwhile for you? We can consider it without deciding now.",
  );
  add(
    "support.options",
    "Is there someone you trust, a peer or an appropriate professional you would like to talk with? This demonstration does not contact anyone.",
  );
  return registry;
}
