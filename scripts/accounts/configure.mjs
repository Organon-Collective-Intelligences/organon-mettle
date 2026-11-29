import { localClientOrigins } from "./origin-settings.mjs";
// Apply the security changes to an existing local realm. Initial imports alone
// deliberately do not overwrite an existing Keycloak realm.
import { readFile } from "node:fs/promises";
const root = new URL("../../infra/accounts/", import.meta.url);
const env = Object.fromEntries(
  (await readFile(new URL(".env.local", root), "utf8"))
    .trim()
    .split("\n")
    .map((line) => {
      const at = line.indexOf("=");
      return [line.slice(0, at), line.slice(at + 1)];
    }),
);
const realm = JSON.parse(
  await readFile(new URL("generated/organon-realm.json", root), "utf8"),
);
const clientOrigins = localClientOrigins(env.APP_ORIGINS);
const base = new URL(env.OIDC_ISSUER).origin;
const tokenResponse = await fetch(
  `${base}/realms/master/protocol/openid-connect/token`,
  {
    method: "POST",
    body: new URLSearchParams({
      client_id: "admin-cli",
      grant_type: "password",
      username: env.KEYCLOAK_ADMIN_USERNAME,
      password: env.KEYCLOAK_ADMIN_PASSWORD,
    }),
  },
);
if (!tokenResponse.ok)
  throw new Error(
    "Local realm administration failed; check the operator credentials privately.",
  );
const { access_token } = await tokenResponse.json();
async function api(path, method = "GET", body) {
  const r = await fetch(`${base}/admin/realms/organon/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${access_token}`,
      "Content-Type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!r.ok)
    throw new Error(`Realm configuration failed (${r.status}) at ${path}.`);
  return r.status === 204 || r.headers.get("content-length") === "0"
    ? null
    : r.json().catch(() => null);
}
let actions = await api("authentication/required-actions");
for (const action of realm.requiredActions) {
  if (!actions.some((item) => item.alias === action.alias))
    await api("authentication/register-required-action", "POST", {
      providerId: action.providerId,
      name: action.name,
    });
  await api(`authentication/required-actions/${action.alias}`, "PUT", action);
}
const flows = await api("authentication/flows");
if (!flows.some((flow) => flow.alias === "organon-reset")) {
  await api("authentication/flows", "POST", {
    alias: "organon-reset",
    description: "Password recovery keeps the existing second factor",
    providerId: "basic-flow",
    topLevel: true,
    builtIn: false,
  });
  for (const provider of [
    "reset-credentials-choose-user",
    "reset-credential-email",
    "reset-password",
  ])
    await api(
      "authentication/flows/organon-reset/executions/execution",
      "POST",
      { provider },
    );
}
for (const execution of await api(
  "authentication/flows/organon-reset/executions",
))
  await api("authentication/flows/organon-reset/executions", "PUT", {
    ...execution,
    requirement: "REQUIRED",
  });
await api("", "PUT", { resetCredentialsFlow: "organon-reset" });
// The platform uses fresh OIDC required actions for profile/password/OTP.
// Disable the separate account console so another client cannot offer a
// lower-assurance route to credential removal in this realm.
for (const clientId of ["account", "account-console"]) {
  for (const client of await api(`clients?clientId=${clientId}`))
    await api(`clients/${client.id}`, "PUT", { ...client, enabled: false });
}
const clients = await api(
  `clients?clientId=${encodeURIComponent(env.OIDC_CLIENT_ID)}`,
);
if (clients.length !== 1) throw new Error("Expected one platform OIDC client.");
await api(`clients/${clients[0].id}`, "PUT", {
  ...clients[0],
  fullScopeAllowed: false,
  redirectUris: clientOrigins.redirectUris,
  webOrigins: [],
  attributes: {
    ...clients[0].attributes,
    "post.logout.redirect.uris": clientOrigins.logoutUris,
  },
});
const reviewerRole = await api("roles/identity-reviewer");
await api(`clients/${clients[0].id}/scope-mappings/realm`, "POST", [
  reviewerRole,
]);
console.log(
  "Local realm updated: password/profile actions enabled; password recovery preserves the second factor.",
);
