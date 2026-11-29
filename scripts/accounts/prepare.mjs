import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile, chmod } from "node:fs/promises";
const root = new URL("../../infra/accounts/", import.meta.url);
const path = new URL(".env.local", root);
const secret = () => randomBytes(32).toString("hex");
await mkdir(root,{recursive:true,mode:0o700});
let env;
try {
  env = Object.fromEntries(
    (await readFile(path, "utf8"))
      .trim()
      .split("\n")
      .map((line) => {
        const at = line.indexOf("=");
        return [line.slice(0, at), line.slice(at + 1)];
      }),
  );
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  env = {
    POSTGRES_PASSWORD: secret(),
    KEYCLOAK_DB_PASSWORD: secret(),
    APP_DB_PASSWORD: secret(),
    MIGRATOR_DB_PASSWORD: secret(),
    KEYCLOAK_ADMIN_USERNAME: "organon-operator",
    KEYCLOAK_ADMIN_PASSWORD: secret(),
    OIDC_CLIENT_SECRET: secret(),
    SESSION_ENCRYPTION_KEY: secret(),
    OIDC_ISSUER: "http://127.0.0.1:8080/realms/organon",
    OIDC_CLIENT_ID: "organon-platform",
    ACCOUNT_PORT: "4300",
    APP_ORIGINS:
      "http://127.0.0.1:4171,http://127.0.0.1:4172,http://127.0.0.1:4173,http://127.0.0.1:4174",
    ACCOUNT_LOCAL_DEVELOPMENT: "true",
  };
  env.DATABASE_URL = `postgresql://organon_app:${env.APP_DB_PASSWORD}@127.0.0.1:5433/organon`;
  env.MIGRATION_DATABASE_URL = `postgresql://organon_migrator:${env.MIGRATOR_DB_PASSWORD}@127.0.0.1:5433/organon`;
  await writeFile(
    path,
    Object.entries(env)
      .map(([key, value]) => `${key}=${value}`)
      .join("\n") + "\n",
    { mode: 0o600 },
  );
}
await chmod(path, 0o600);
const origins = env.APP_ORIGINS.split(",");
const execution = (authenticator, requirement, priority, config) => ({
  authenticator,
  requirement,
  priority,
  authenticatorFlow: false,
  userSetupAllowed: false,
  ...(config ? { authenticatorConfig: config } : {}),
});
const subflow = (flowAlias, requirement, priority) => ({
  flowAlias,
  requirement,
  priority,
  authenticatorFlow: true,
  userSetupAllowed: false,
});
const flow = (alias, topLevel, authenticationExecutions) => ({
  alias,
  description: "Organon verified-email and mandatory two-factor login",
  providerId: "basic-flow",
  builtIn: false,
  topLevel,
  authenticationExecutions,
});
const realm = {
  realm: "organon",
  enabled: true,
  registrationAllowed: true,
  registrationEmailAsUsername: true,
  loginWithEmailAllowed: true,
  duplicateEmailsAllowed: false,
  verifyEmail: true,
  resetPasswordAllowed: true,
  rememberMe: false,
  editUsernameAllowed: false,
  bruteForceProtected: true,
  permanentLockout: false,
  maxFailureWaitSeconds: 900,
  failureFactor: 5,
  passwordPolicy:
    "length(15) and notUsername(undefined) and notEmail(undefined)",
  sslRequired: "external",
  accessTokenLifespan: 300,
  ssoSessionIdleTimeout: 1800,
  ssoSessionMaxLifespan: 28800,
  browserFlow: "organon-browser",
  resetCredentialsFlow: "organon-reset",
  requiredActions: [
    {
      alias: "VERIFY_EMAIL",
      name: "Verify Email",
      providerId: "VERIFY_EMAIL",
      enabled: true,
      defaultAction: true,
      priority: 10,
      config: {},
    },
    {
      alias: "CONFIGURE_TOTP",
      name: "Configure OTP",
      providerId: "CONFIGURE_TOTP",
      enabled: true,
      defaultAction: true,
      priority: 20,
      config: {},
    },
    {
      alias: "UPDATE_PASSWORD",
      name: "Update Password",
      providerId: "UPDATE_PASSWORD",
      enabled: true,
      defaultAction: false,
      priority: 30,
      config: {},
    },
    {
      alias: "UPDATE_PROFILE",
      name: "Update Profile",
      providerId: "UPDATE_PROFILE",
      enabled: true,
      defaultAction: false,
      priority: 40,
      config: {},
    },
    {
      alias: "VERIFY_PROFILE",
      name: "Verify Profile",
      providerId: "VERIFY_PROFILE",
      enabled: true,
      defaultAction: false,
      priority: 50,
      config: {},
    },
  ],
  roles: {
    realm: [
      {
        name: "identity-reviewer",
        description:
          "Manually reviews identity and professional evidence. Assigned by the platform operator only.",
      },
    ],
  },
  smtpServer: {
    host: "mail",
    port: "1025",
    from: "accounts@organon.local",
    fromDisplayName: "Organon accounts",
    auth: "false",
    ssl: "false",
    starttls: "false",
  },
  clients: [
    { clientId: "account-console", enabled: false },
    { clientId: "account", enabled: false },
    {
      clientId: env.OIDC_CLIENT_ID,
      name: "Organon platform",
      protocol: "openid-connect",
      enabled: true,
      publicClient: false,
      secret: env.OIDC_CLIENT_SECRET,
      protocolMappers: [
        {
          name: "realm roles for account service",
          protocol: "openid-connect",
          protocolMapper: "oidc-usermodel-realm-role-mapper",
          config: {
            multivalued: "true",
            "claim.name": "realm_roles",
            "jsonType.label": "String",
            "id.token.claim": "true",
            "access.token.claim": "true",
            "userinfo.token.claim": "true",
          },
        },
      ],
      fullScopeAllowed: false,
      standardFlowEnabled: true,
      implicitFlowEnabled: false,
      directAccessGrantsEnabled: false,
      serviceAccountsEnabled: false,
      redirectUris: origins.map((origin) => `${origin}/api/account/callback`),
      webOrigins: [],
      defaultClientScopes: ["profile", "email", "roles", "acr"],
      attributes: {
        "pkce.code.challenge.method": "S256",
        "post.logout.redirect.uris": origins
          .map((origin) => `${origin}/`)
          .join("##"),
        "default.acr.values": "2",
        "minimum.acr.value": "2",
      },
    },
  ],
  scopeMappings: [{ client: env.OIDC_CLIENT_ID, roles: ["identity-reviewer"] }],
  authenticationFlows: [
    flow("organon-reset", true, [
      execution("reset-credentials-choose-user", "REQUIRED", 10),
      execution("reset-credential-email", "REQUIRED", 20),
      execution("reset-password", "REQUIRED", 30),
    ]),
    flow("organon-browser", true, [
      execution("auth-cookie", "ALTERNATIVE", 10),
      subflow("organon-step-up", "ALTERNATIVE", 20),
    ]),
    flow("organon-step-up", false, [
      subflow("organon-password", "CONDITIONAL", 10),
      subflow("organon-second-factor", "CONDITIONAL", 20),
    ]),
    flow("organon-password", false, [
      execution(
        "conditional-level-of-authentication",
        "REQUIRED",
        10,
        "organon-loa-1",
      ),
      execution("auth-username-password-form", "REQUIRED", 20),
    ]),
    flow("organon-second-factor", false, [
      execution(
        "conditional-level-of-authentication",
        "REQUIRED",
        10,
        "organon-loa-2",
      ),
      execution("auth-otp-form", "REQUIRED", 20),
    ]),
  ],
  authenticatorConfig: [
    {
      alias: "organon-loa-1",
      config: { "loa-condition-level": "1", "loa-max-age": "28800" },
    },
    {
      alias: "organon-loa-2",
      config: { "loa-condition-level": "2", "loa-max-age": "1800" },
    },
  ],
};
await mkdir(new URL("generated/", root), { recursive: true, mode: 0o700 });
await writeFile(
  new URL("generated/organon-realm.json", root),
  JSON.stringify(realm, null, 2),
  { mode: 0o600 },
);
// The local Keycloak container runs as UID 1000, matching this development checkout owner.
await chmod(new URL("generated/", root), 0o700);
await chmod(new URL("generated/organon-realm.json", root), 0o600);
console.log(
  "Local account configuration prepared. Secrets are in ignored infra/accounts/.env.local (mode 0600); no credentials printed.",
);
