import {
  ageingFrameworkSchema,
  ageingOptionSchema,
} from "@organon/judgement-soul";
import { expect, it } from "vitest";
import { z } from "zod";
import { ageingSystemPrompt, frameworkTask } from "./ageing.ts";

const model = process.env.OLLAMA_TEST_MODEL ?? "qwen2.5:1.5b";
const opening =
  "I’m 49 and live in Forfar. I want to live well as I age. From 55, I’d like to explore whether a village could be an option, alongside staying in my current home. I have a private pension I could consider using. What could I help shape in a village here?";
const replySchema = z.strictObject({
  reply: z.string().trim().min(1).max(900),
  options: z.array(ageingOptionSchema).min(1).max(5),
});

async function askOllama<T>(input: unknown, schema: z.ZodType<T>): Promise<T> {
  const format = z.toJSONSchema(schema);
  delete format.$schema;
  const response = await fetch("http://127.0.0.1:11434/api/chat", {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(90_000),
    body: JSON.stringify({
      model,
      stream: false,
      messages: [
        { role: "system", content: ageingSystemPrompt },
        { role: "user", content: JSON.stringify(input) },
      ],
      format,
      options: { temperature: 0, num_predict: 1300 },
    }),
  });
  if (!response.ok)
    throw new Error(`Ollama returned HTTP ${response.status} for ${model}.`);
  const result = z
    .object({
      done: z.literal(true),
      message: z.object({ content: z.string().min(1) }),
    })
    .parse(await response.json());
  return schema.parse(JSON.parse(result.message.content));
}

it.runIf(process.env.ORGANON_TEST_OLLAMA === "1")(
  "uses local Ollama to generate an ageing-well framework and apply it to Forfar",
  async () => {
    // Synthetic input only. This compares two model calls outside the Companion's runtime deadlines.
    const framework = await askOllama(
      { task: frameworkTask },
      ageingFrameworkSchema,
    );
    console.log(`Framework from ${model}`, JSON.stringify(framework, null, 2));

    const response = await askOllama(
      {
        input: opening,
        framework,
        evidence:
          "Toun Organage at Gowanbank is an illustrative Land Studio demo in Forfar.",
        task: "Answer what the person could help shape in the village. Include staying in their current home as a comparison. Give up to five distinct next enquiries with a short label, an enquiry purpose and a topic. Use plain language. Avoid assuming they will move, asserting eligibility or inventing local facts.",
      },
      replySchema,
    );
    console.log("Forfar reply", JSON.stringify(response, null, 2));

    const answer = [
      response.reply,
      ...response.options.map(({ label, enquiry }) => `${label} ${enquiry}`),
    ].join("\n");
    expect(answer).toMatch(/\bForfar\b/i);
    expect(answer).toMatch(
      /current home|stay(?:ing)? (?:put|at home)|keep(?:ing)? (?:my|your|their) home/i,
    );
    expect(answer).toMatch(
      /(?:design|shape|layout|shared space|greenhouse|pool|common house)/i,
    );
    expect(
      new Set(response.options.map(({ label }) => label.toLowerCase())).size,
    ).toBe(response.options.length);
  },
  190_000,
);
