import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";

export function registerAccountErrors(app: FastifyInstance, origins: string[]) {
  app.setErrorHandler(
    (error: Error & { statusCode?: number; code?: string }, request, reply) => {
      const status =
        error.statusCode && error.statusCode >= 400 && error.statusCode < 500
          ? error.statusCode
          : error instanceof ZodError
            ? 400
            : error.code === "23505"
              ? 409
              : 503;
      if (status === 503)
        app.log.warn(
          { code: error.code ?? error.name, route: request.routeOptions.url },
          "Account operation unavailable",
        );
      if (
        request.method === "GET" &&
        ["/api/account/login", "/api/account/callback"].includes(
          request.url.split("?")[0]!,
        )
      ) {
        const origin = origins.find(
          (value) => new URL(value).host === request.headers.host,
        );
        if (origin)
          return reply.redirect(
            `${origin}/?account=1&accountError=${status === 503 ? "unavailable" : "incomplete"}`,
          );
      }
      if (error instanceof ZodError)
        return reply.code(400).send({
          error: error.issues.map((issue) => issue.message).join(" "),
        });
      if (error.code === "23505")
        return reply.code(409).send({
          error:
            "This record already exists or there is already a pending request.",
        });
      return reply.code(status).send({
        error:
          status === 503
            ? "Account services are unavailable. Please try again shortly."
            : error.message,
      });
    },
  );
}
