import { soulSessionViewSchema } from "@organon/experience-contracts";
import type {
  ExperienceEvent,
  SoulSessionView,
} from "@organon/experience-contracts";
export class RuntimeClientError extends Error {
  status: number;
  constructor(status: number) {
    super(
      status === 401
        ? "Sign in again to continue."
        : status === 409
          ? "This experience changed. Reload it before continuing."
          : "The experience request could not be completed.",
    );
    this.status = status;
  }
}
export function createRuntimeClient(
  options: { fetch?: typeof fetch; baseUrl?: string } = {},
) {
  const send = options.fetch ?? globalThis.fetch,
    base = options.baseUrl ?? "/api/account";
  if (!/^\/api\/account$/.test(base))
    throw new Error(
      "Runtime client requires the same-origin account API prefix.",
    );
  async function request(path: string, method = "GET", body?: unknown) {
    const headers: Record<string, string> = {};
    if (method !== "GET") {
      const session = await send(`${base}/session`, {
        credentials: "same-origin",
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });
      if (!session.ok) throw new RuntimeClientError(session.status);
      const value = (await session.json()) as {
        csrfToken?: string;
        csrf?: string;
      };
      const token = value.csrfToken ?? value.csrf;
      if (!token) throw new RuntimeClientError(401);
      headers["x-csrf-token"] = token;
      if (body !== undefined) headers["Content-Type"] = "application/json";
    }
    const response = await send(base + path, {
      method,
      headers,
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(65000),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) throw new RuntimeClientError(response.status);
    return response.json();
  }
  const path = (id: string, app: string) =>
    `/soul/sessions/${encodeURIComponent(id)}?applicationId=${encodeURIComponent(app)}`;
  return {
    async start(
      applicationId: SoulSessionView["document"]["applicationId"],
      input: string,
      requestId: string,
      liveConversation?: true,
      judgementLoop?: "village-v1" | "ageing-v1",
      modelRoute?: "default" | "openrouter" | "mistral-eu",
    ) {
      return soulSessionViewSchema.parse(
        await request("/soul/sessions", "POST", {
          applicationId,
          input,
          requestId,
          fictionalOnly: true,
          ...(liveConversation ? { liveConversation } : {}),
          ...(judgementLoop ? { judgementLoop } : {}),
          ...(modelRoute ? { modelRoute } : {}),
        }),
      );
    },
    async get(id: string, applicationId: string) {
      return soulSessionViewSchema.parse(
        await request(path(id, applicationId)),
      );
    },
    async event(id: string, applicationId: string, event: ExperienceEvent) {
      return soulSessionViewSchema.parse(
        await request(
          `/soul/sessions/${encodeURIComponent(id)}/events?applicationId=${encodeURIComponent(applicationId)}`,
          "POST",
          event,
        ),
      );
    },
    async remove(id: string, applicationId: string) {
      await request(path(id, applicationId), "DELETE");
    },
  };
}
