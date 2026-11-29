import { z } from "zod";
const env = z
  .object({
    DATABASE_URL: z.string().min(1),
    OIDC_ISSUER: z.url(),
    OIDC_CLIENT_ID: z.string().min(1),
    OIDC_CLIENT_SECRET: z.string().min(32),
    SESSION_ENCRYPTION_KEY: z.string().regex(/^[a-f0-9]{64}$/),
    APP_ORIGINS: z.string().min(1),
    ACCOUNT_PORT: z.coerce.number().default(4300),
    ACCOUNT_LOCAL_DEVELOPMENT: z.enum(["true", "false"]).default("false"),
    SMTP_HOST: z.string().default("127.0.0.1"),
    SMTP_PORT: z.coerce.number().default(1025),
    SMTP_SECURE: z.enum(["true", "false"]).default("false"),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    MAIL_FROM: z.string().default("Organon accounts <accounts@organon.local>"),
    GOOGLE_CONNECTOR_CLIENT_ID: z.string().default(""),
    GOOGLE_CONNECTOR_CLIENT_SECRET: z.string().default(""),
    MICROSOFT_CONNECTOR_CLIENT_ID: z.string().default(""),
    MICROSOFT_CONNECTOR_CLIENT_SECRET: z.string().default(""),
  })
  .parse(process.env);
export const config = {
  ...env,
  local: env.ACCOUNT_LOCAL_DEVELOPMENT === "true",
  origins: env.APP_ORIGINS.split(",").map((value) => new URL(value).origin),
};
if (
  !config.local &&
  (new URL(config.OIDC_ISSUER).protocol !== "https:" ||
    config.origins.some((origin) => !origin.startsWith("https://")))
)
  throw new Error("Production identity and application origins require HTTPS.");
if (
  config.local &&
  config.origins.some(
    (origin) =>
      !["127.0.0.1", "localhost", "organon.localhost"].includes(
        new URL(origin).hostname,
      ),
  )
)
  throw new Error("Local development must use loopback application origins.");
