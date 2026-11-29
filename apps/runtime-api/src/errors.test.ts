// @vitest-environment node
import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { registerAccountErrors } from "./errors.ts";

describe("account redirect errors", () => {
  for (const path of ["/api/account/login", "/api/account/callback"]) {
    for (const status of [400, 401, 503]) {
      it(`${path} distinguishes ${status === 503 ? "an unavailable service" : "an incomplete sign-in"} (${status})`, async () => {
        const app = Fastify();
        registerAccountErrors(app, ["http://127.0.0.1:4171"]);
        app.get(path, () => {
          throw Object.assign(new Error("Private diagnostic"), {
            statusCode: status,
          });
        });
        try {
          const response = await app.inject({
            url: `${path}?code=private-code&state=private-state`,
            headers: { host: "127.0.0.1:4171" },
          });
          expect(response.statusCode).toBe(302);
          expect(response.headers.location).toBe(
            `http://127.0.0.1:4171/?account=1&accountError=${status === 503 ? "unavailable" : "incomplete"}`,
          );
        } finally {
          await app.close();
        }
      });
    }
  }
  it("does not redirect an unrecognised host or expose a dependency error", async () => {
    const app = Fastify();
    registerAccountErrors(app, ["http://127.0.0.1:4171"]);
    app.get("/api/account/login", () => {
      throw Object.assign(new Error("Private database connection details"), {
        code: "ECONNREFUSED",
      });
    });
    try {
      const response = await app.inject({
        url: "/api/account/login",
        headers: { host: "untrusted.example" },
      });
      expect(response.statusCode).toBe(503);
      expect(response.headers.location).toBeUndefined();
      expect(response.json()).toEqual({
        error: "Account services are unavailable. Please try again shortly.",
      });
    } finally {
      await app.close();
    }
  });
});
