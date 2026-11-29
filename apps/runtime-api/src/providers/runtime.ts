import { z } from "zod";
import type { PersonalProvider } from "@organon/account-contracts";
import { providerCredentials } from "./store.ts";
import { createOpenAIProvider } from "../learning/openai.ts";
import { createModelProvider } from "../learning/provider.ts";
import type { LearningProvider } from "../learning/provider.ts";
import { LearningError } from "../learning/source.ts";

export class ProviderConnectionError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}
function fail(statusCode: number, message: string): never {
  throw new ProviderConnectionError(statusCode, message);
}

const providerFor = (route: string): PersonalProvider | null =>
  route === "openai-personal"
    ? "openai"
    : route === "mistral-eu-personal"
      ? "mistral-eu"
      : null;
export const personalLearningProviders = {
  async list(owner: string) {
    return (await providerCredentials.list(owner))
      .filter((item) => item.configured)
      .map((item) => `${item.provider}-personal`);
  },
  async resolve(
    owner: string,
    route: string,
  ): Promise<LearningProvider | undefined> {
    const provider = providerFor(route);
    if (!provider) return undefined;
    if (
      !(await providerCredentials.list(owner)).some(
        (item) => item.provider === provider && item.configured,
      )
    )
      return undefined;
    return {
      async select(input) {
        input.signal.throwIfAborted();
        // Fetch the current credential only when the graph actually calls the
        // model. Removal/replacement applies to new uses; no shared key cache.
        const stored = await providerCredentials.getForUse(owner, provider);
        if (!stored)
          throw new LearningError(
            "MODEL_ROUTE_NOT_ALLOWED",
            "Your saved key was removed. Choose another model route.",
            403,
          );
        const model =
          provider === "openai"
            ? createOpenAIProvider(stored)
            : createModelProvider({
                kind: "mistral-eu",
                baseUrl: "https://api.eu.mistral.ai",
                model: stored.model,
                apiKey: stored.apiKey,
                region: "eu",
              });
        const result = await model.select(input);
        return { ...result, provider: route };
      },
    };
  },
};

export async function checkPersonalProvider(
  owner: string,
  provider: PersonalProvider,
) {
  const stored = await providerCredentials.getForUse(owner, provider);
  if (!stored) fail(404, "Save a key and model before checking this provider.");
  const base =
    provider === "openai"
      ? "https://api.openai.com/v1"
      : "https://api.eu.mistral.ai/v1";
  // Model access only: no conversation is sent and no completion is generated.
  const response = await fetch(
    provider === "openai"
      ? `${base}/models/${encodeURIComponent(stored.model)}`
      : `${base}/models`,
    {
      headers: { Authorization: `Bearer ${stored.apiKey}` },
      redirect: "error",
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!response.ok)
    fail(
      400,
      response.status === 401 || response.status === 403
        ? "The provider did not accept this key or its permissions. Check the key in your provider account."
        : "The provider could not confirm model access. Check the model ID and try again later.",
    );
  let accessible = false;
  try {
    const data: unknown = await response.json();
    accessible =
      provider === "openai"
        ? z.object({ id: z.string() }).parse(data).id === stored.model
        : z
            .object({ data: z.array(z.object({ id: z.string() })) })
            .parse(data)
            .data.some((item) => item.id === stored.model);
  } catch {
    fail(400, "The provider returned an unsupported model catalogue.");
  }
  if (!accessible)
    fail(
      400,
      "This model is not available to this key on the selected provider route.",
    );
  return {
    accessible: true,
    message:
      "Key accepted and model available. Dialogue compatibility and API usage limits are checked when you practise.",
  };
}
