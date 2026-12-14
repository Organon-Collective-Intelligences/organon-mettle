import { z } from "zod";
import { dialogueSchema } from "@organon/judgement-soul/contracts";
import type { CapabilityRegistry, CapabilityResult } from "@organon/runtime";

const input = z.strictObject({
  topic: z.string().min(1).max(2000),
  priority: z.string().min(1).max(240).optional(),
  dialogue: dialogueSchema.optional(),
});
const output = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().trim().min(1).max(1200),
        }),
      }),
    )
    .min(1),
});
const searchOutput = z.object({
  items: z
    .array(
      z.object({
        id: z.object({ videoId: z.string().regex(/^[\w-]{11}$/) }),
        snippet: z.object({ title: z.string().trim().min(1) }),
      }),
    )
    .max(5),
});
const routes = {
  openrouter: [
    "https://openrouter.ai/api/v1/chat/completions",
    "OPENROUTER_API_KEY",
  ],
  "mistral-eu": [
    "https://api.eu.mistral.ai/v1/chat/completions",
    "MISTRAL_API_KEY",
  ],
  gemini: [
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
    "GEMINI_API_KEY",
  ],
} as const;

type Task = "reflect" | "explain";
function fixture(task: Task, priority?: string): CapabilityResult {
  return {
    status: "complete",
    text:
      task === "reflect"
        ? priority
          ? `${priorityTopic(priority)} In an ordinary week, what would tell you that this priority was being met?`
          : "What is one thing you would most want to keep doing independently in an ordinary week?"
        : `In this fictional village, you live in your own home. You might walk to a shared garden, meet neighbours for lunch or take a local bus. ${priority ? priorityTopic(priority) + " Check that first when comparing places." : "Find out how often the bus runs and what support is available in the evenings."}`,
    sourceRefs: [],
    uncertainty: [
      task === "reflect"
        ? "Prepared demonstration question."
        : "Fictional example. Service availability would need checking.",
    ],
  };
}

function unavailable(text: string): CapabilityResult {
  return { status: "unavailable", text, sourceRefs: [], uncertainty: [] };
}

function priorityTopic(priority?: string): string {
  if (!priority) return "No priority has been confirmed yet.";
  const topics = [
    [/walk|transport|bus|shop/i, "access to shops or transport"],
    [/garden|outdoor|nature/i, "access to outdoor space"],
    [/famil|friend|neighbou?r|social/i, "staying connected to other people"],
    [/stairs|step.free|wheelchair|lift/i, "physical accessibility"],
  ] as const;
  const match = topics.find(([pattern]) => pattern.test(priority));
  return match
    ? `The confirmed priority concerns ${match[1]}.`
    : "A priority has been confirmed. Ask how it could be checked in daily life.";
}

async function modelTask(
  task: Task,
  priority: string | undefined,
  signal?: AbortSignal,
) {
  const route = process.env.SOUL_UC00_MODEL_PROVIDER;
  if (!route || route === "fixture") return fixture(task, priority);
  if (!Object.hasOwn(routes, route))
    return unavailable("This model route is unavailable.");
  const [url, keyName] = routes[route as keyof typeof routes];
  const key = process.env[keyName];
  const model = process.env.SOUL_UC00_MODEL;
  if (!key || !model || (route === "openrouter" && !model.endsWith(":free"))) {
    return unavailable("The selected test model is not configured.");
  }
  const instruction =
    task === "reflect"
      ? "Return one short question that helps a fictional adult articulate a future-home priority."
      : "Draft one short, clearly fictional example of ordinary life in a longevity village. Avoid claims about a real location.";
  try {
    const result = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: "system",
            content:
              "This is a synthetic conversation design test. Use plain text. Do not offer medical advice, ask for personal identifiers, provide links or claim to have verified evidence.",
          },
          {
            role: "user",
            content: `${instruction} ${priorityTopic(priority)}`,
          },
        ],
        max_tokens: 220,
        ...(route === "openrouter"
          ? {
              provider: {
                allow_fallbacks: false,
                max_price: { prompt: 0, completion: 0 },
              },
            }
          : {}),
      }),
    });
    if (!result.ok)
      return unavailable(
        "The selected test model did not respond. You can change direction and try again.",
      );
    const data = output.parse(await result.json());
    return {
      status: "complete" as const,
      text: data.choices[0]!.message.content,
      sourceRefs: [],
      uncertainty: [
        `AI-generated demonstration via ${route}. This response has not been reviewed as evidence.`,
      ],
    };
  } catch {
    return unavailable(
      "The selected test model did not return a usable response.",
    );
  }
}

export type LiveModelFailure = "no-credentials" | "policy-blocked" | "rate-limited" | "provider-error" | "invalid-output" | "timed-out";

export async function generateLiveJson<T>(
  schema: z.ZodType<T>,
  system: string,
  input: unknown,
  signal: AbortSignal,
  maxTokens: number,
  onRequest?: () => void,
  selection?: { route: keyof typeof routes; model: string; allowPaid?: boolean; onFailure?: (reason: LiveModelFailure) => void;
    responseFormat?: { type: "json_schema"; json_schema: { name: string; strict: true; schema: Record<string, unknown> } } },
): Promise<{ value: T; model: string } | undefined> {
  const route = selection?.route ?? process.env.SOUL_UC00_MODEL_PROVIDER ?? "openrouter";
  const model = selection?.model ?? process.env.SOUL_UC00_MODEL ?? "openrouter/free";
  if (!Object.hasOwn(routes, route)) {
    selection?.onFailure?.("policy-blocked");
    return;
  }
  const [url, keyName] = routes[route as keyof typeof routes];
  const key = process.env[keyName];
  if (!key) {
    selection?.onFailure?.("no-credentials");
    return;
  }
  if (route === "openrouter" && !selection?.allowPaid &&
      model !== "openrouter/free" &&
      !model.endsWith(":free")) {
    selection?.onFailure?.("policy-blocked");
    return;
  }
  let receivedBody = false;
  try {
    onRequest?.();
    const response = await fetch(url, {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: JSON.stringify(input) },
        ],
        max_tokens: maxTokens,
        response_format: selection?.responseFormat ?? { type: "json_object" },
        ...(route === "openrouter"
          ? {
              reasoning: { effort: "low", exclude: true },
              provider: {
                allow_fallbacks: false,
                require_parameters: true,
                ...(!selection?.allowPaid ? { max_price: { prompt: 0, completion: 0 } } : {}),
              },
            }
          : {}),
      }),
    });
    if (!response.ok) {
      selection?.onFailure?.(response.status === 429 ? "rate-limited" : "provider-error");
      return;
    }
    receivedBody = true;
    const data = z
      .object({
        model: z.string().min(1).max(160).optional(),
        choices: z
          .array(
            z.object({ message: z.object({ content: z.string().max(12000) }) }),
          )
          .min(1),
      })
      .parse(await response.json());
    return {
      value: schema.parse(JSON.parse(data.choices[0]!.message.content)),
      model: data.model ?? model,
    };
  } catch {
    selection?.onFailure?.(signal.aborted ? "timed-out" : receivedBody ? "invalid-output" : "provider-error");
    return undefined;
  }
}

export async function searchExamples(
  signal?: AbortSignal,
  publicQuery?: string,
  onRequest?: () => void,
): Promise<CapabilityResult> {
  const key = process.env.SOUL_UC00_YOUTUBE_API_KEY;
  if (!key && publicQuery)
    return unavailable("Public video search isn’t connected yet.");
  if (!key)
    return {
      status: "complete",
      text: "Search preview. A public search would look for independent tours of later-life communities and examples of walking access and transport. No live results were fetched.",
      sourceRefs: [],
      uncertainty: [],
      sources: [],
    };
  const url = new URL("https://www.googleapis.com/youtube/v3/search");
  url.search = new URLSearchParams({
    part: "snippet",
    type: "video",
    maxResults: "5",
    q:
      publicQuery ??
      "UK retirement village daily life walking transport independent living",
  }).toString();
  try {
    onRequest?.();
    const response = await fetch(url, {
      headers: { "x-goog-api-key": key },
      redirect: "error",
      signal,
    });
    if (!response.ok)
      return unavailable(
        "YouTube search is unavailable. Try another direction or try again later.",
      );
    const data = searchOutput.parse(await response.json());
    return {
      status: "complete",
      text: data.items.length
        ? "Public YouTube results. Check who made each video and verify any claims about access or support independently."
        : "This search returned no videos.",
      sources: data.items.map(({ id, snippet }) => ({
        title: snippet.title.slice(0, 160),
        url: `https://www.youtube.com/watch?v=${id.videoId}`,
      })),
      sourceRefs: [],
      uncertainty: [],
    };
  } catch {
    return unavailable("YouTube search did not return usable results.");
  }
}

export function registerUc00(registry: CapabilityRegistry) {
  for (const task of ["chat", "reflect", "explain"] as const) {
    registry.register({
      name: `uc00.${task}`,
      input,
      sideEffect: false,
      execute(value, context) {
        const parsed = input.parse(value);
        return task === "chat"
          ? Promise.resolve(unavailable("No conversation was provided."))
          : modelTask(task, parsed.priority, context.signal);
      },
    });
  }
  return registry.register({
    name: "uc00.search",
    input,
    sideEffect: false,
    execute(_value, context) {
      if (
        input.parse(_value).dialogue &&
        !process.env.SOUL_UC00_YOUTUBE_API_KEY
      ) {
        return Promise.resolve(
          unavailable(
            "Public search isn’t connected yet. We can keep talking about what you would want to find.",
          ),
        );
      }
      return searchExamples(context.signal);
    },
  });
}
