import { z } from "zod";
import type { LiveModelFailure } from "./uc00.ts";

const interactionSchema = z.object({
  status: z.literal("completed"),
  model: z.string().min(1).max(160).optional(),
  steps: z.array(
    z.object({ type: z.string(), content: z.unknown().optional() }),
  ),
});
const textPartSchema = z.object({ type: z.literal("text"), text: z.string() });

export async function generateGeminiJson<T>(options: {
  model: string;
  system: string;
  input: unknown;
  schema: z.ZodType<T>;
  signal: AbortSignal;
  maxTokens: number;
  didCall?: () => void;
  failed?: (reason: LiveModelFailure) => void;
}): Promise<{ value: T; model: string } | undefined> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    options.failed?.("no-credentials");
    return;
  }
  const schema = z.toJSONSchema(options.schema);
  delete schema.$schema;
  let receivedBody = false;
  try {
    options.didCall?.();
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/interactions",
      {
        method: "POST",
        redirect: "error",
        signal: options.signal,
        headers: {
          "x-goog-api-key": key,
          "Api-Revision": "2026-05-20",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: options.model,
          system_instruction: options.system,
          input: JSON.stringify(options.input),
          store: false,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema,
          },
          generation_config: { max_output_tokens: options.maxTokens },
        }),
      },
    );
    if (!response.ok) {
      options.failed?.(
        response.status === 429 ? "rate-limited" : "provider-error",
      );
      return;
    }
    receivedBody = true;
    const interaction = interactionSchema.parse(await response.json());
    const parts = z
      .array(z.unknown())
      .parse(
        interaction.steps.filter(({ type }) => type === "model_output").at(-1)
          ?.content,
      );
    const text = z
      .string()
      .min(1)
      .max(12000)
      .parse(
        parts
          .flatMap((part) => {
            const parsed = textPartSchema.safeParse(part);
            return parsed.success ? [parsed.data.text] : [];
          })
          .join(""),
      );
    return {
      value: options.schema.parse(JSON.parse(text)),
      model: interaction.model ?? options.model,
    };
  } catch {
    options.failed?.(
      options.signal.aborted
        ? "timed-out"
        : receivedBody
          ? "invalid-output"
          : "provider-error",
    );
  }
}
