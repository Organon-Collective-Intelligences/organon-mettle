import { secureCookie } from "./cookiePolicy.ts";
import {
  createHash,
  createHmac,
  randomBytes,
  createCipheriv,
  createDecipheriv,
  timingSafeEqual,
} from "node:crypto";
import * as oidc from "openid-client";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { config } from "./config.ts";
import { billingChoiceSchema } from "@organon/account-contracts";
import type { SubscriptionPlanCode } from "@organon/account-contracts";
import { applySignupChoice } from "./billing.ts";
import { allowsBillingChoice } from "./loginChoice.ts";
import { transaction, fail, publicRows } from "./db.ts";
const cookie = "organon_session";
const loginCookie = "organon_login";
const key = Buffer.from(config.SESSION_ENCRYPTION_KEY, "hex");
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export function encrypt(value: unknown) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64url");
}
function decrypt(value: string): StoredTokens {
  const data = Buffer.from(value, "base64url"),
    decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(12, 28));
  return JSON.parse(
    Buffer.concat([
      decipher.update(data.subarray(28)),
      decipher.final(),
    ]).toString("utf8"),
  );
}
interface StoredTokens {
  access_token: string;
  refresh_token: string;
  id_token: string;
  subject: string;
}
export interface Auth {
  id: string;
  email: string;
  reviewer: boolean;
  sessionHash: string;
  csrf: string;
}
const csrf = (sessionHash: string) =>
  createHmac("sha256", key).update(`csrf:${sessionHash}`).digest("base64url");
const options = (host: string | undefined) => ({
  httpOnly: true,
  secure: secureCookie(host, config.origins, config.local),
  sameSite: "lax" as const,
  path: "/api/account",
});
let discovery: Promise<oidc.Configuration> | undefined;
function provider() {
  if (!discovery)
    discovery = oidc
      .discovery(
        new URL(config.OIDC_ISSUER),
        config.OIDC_CLIENT_ID,
        config.OIDC_CLIENT_SECRET,
        oidc.ClientSecretPost(),
        config.local ? { execute: [oidc.allowInsecureRequests] } : undefined,
      )
      .catch((error) => {
        discovery = undefined;
        throw error;
      });
  return discovery;
}
export function originFor(request: FastifyRequest) {
  return (
    config.origins.find(
      (origin) => new URL(origin).host === request.headers.host,
    ) ??
    fail(400, "Open account settings from one of the configured experiences.")
  );
}
function identity(claims: oidc.IDToken | undefined) {
  if (
    !claims ||
    claims.email_verified !== true ||
    claims.acr !== "2" ||
    typeof claims.email !== "string" ||
    !claims.sub
  )
    fail(401, "Sign-in requires verified email and two-factor authentication.");
  return {
    subject: claims.sub,
    email: claims.email.toLowerCase(),
    name: typeof claims.name === "string" ? claims.name : claims.email,
    reviewer:
      Array.isArray(claims.realm_roles) &&
      claims.realm_roles.includes("identity-reviewer"),
  };
}
export async function authenticate(
  request: FastifyRequest,
): Promise<Auth | null> {
  const token = request.cookies[cookie];
  if (!token || token.length > 128) return null;
  const sessionHash = hash(token);
  return transaction({ sessionHash }, async (db) => {
    const row = (
      await db.query(
        "SELECT * FROM accounts.sessions WHERE id_hash=$1 AND expires_at>now() FOR UPDATE",
        [sessionHash],
      )
    ).rows[0];
    if (!row) return null;
    let stored = decrypt(row.tokens);
    let reviewer = row.reviewer as boolean;
    if (new Date(row.token_expires_at).getTime() < Date.now() + 15000) {
      try {
        const refreshed = await oidc.refreshTokenGrant(
          await provider(),
          stored.refresh_token,
        );
        const user = identity(refreshed.claims());
        if (user.subject !== stored.subject)
          fail(401, "Session identity changed. Please sign in again.");
        reviewer = user.reviewer;
        stored = {
          ...stored,
          access_token: refreshed.access_token,
          refresh_token: refreshed.refresh_token ?? stored.refresh_token,
          id_token: refreshed.id_token ?? stored.id_token,
        };
        await db.query(
          "UPDATE accounts.sessions SET tokens=$2,reviewer=$3,token_expires_at=$4 WHERE id_hash=$1",
          [
            sessionHash,
            encrypt(stored),
            reviewer,
            new Date(Date.now() + Number(refreshed.expires_in ?? 300) * 1000),
          ],
        );
      } catch {
        await db.query("DELETE FROM accounts.sessions WHERE id_hash=$1", [
          sessionHash,
        ]);
        return null;
      }
    }
    try {
      const info = await oidc.fetchUserInfo(
        await provider(),
        stored.access_token,
        stored.subject,
      );
      if (info.email_verified !== true || typeof info.email !== "string")
        fail(401, "Verify your current email before continuing.");
      reviewer =
        Array.isArray(info.realm_roles) &&
        info.realm_roles.includes("identity-reviewer");
      await db.query("SELECT set_config('app.login_subject',$1,true)", [
        stored.subject,
      ]);
      await db.query(
        "UPDATE accounts.people SET email=$2,display_name=$3 WHERE id=$1",
        [
          row.person_id,
          info.email.toLowerCase(),
          typeof info.name === "string" ? info.name : info.email,
        ],
      );
    } catch {
      await db.query("DELETE FROM accounts.sessions WHERE id_hash=$1", [
        sessionHash,
      ]);
      return null;
    }
    await db.query("SELECT set_config('app.actor',$1,true)", [row.person_id]);
    const person = (
      await db.query("SELECT email FROM accounts.people WHERE id=$1", [
        row.person_id,
      ])
    ).rows[0];
    return person
      ? {
          id: row.person_id,
          email: person.email,
          reviewer,
          sessionHash,
          csrf: csrf(sessionHash),
        }
      : null;
  });
}
export function requireAuth(auth: Auth | null): Auth {
  return auth ?? fail(401, "Sign in to manage your account.");
}
export function requireCsrf(request: FastifyRequest, auth: Auth) {
  const origin = request.headers.origin,
    supplied = request.headers["x-csrf-token"];
  if (
    !origin ||
    !config.origins.includes(origin) ||
    typeof supplied !== "string" ||
    supplied.length !== auth.csrf.length ||
    !timingSafeEqual(Buffer.from(supplied), Buffer.from(auth.csrf))
  )
    fail(
      403,
      "Your security token has expired. Refresh the page and try again.",
    );
}
async function beginLogin(
  origin: string,
  reply: FastifyReply,
  input: {
    purpose: string;
    fresh?: boolean;
    plan: SubscriptionPlanCode | null;
    signupSubject?: string;
    appId?: string;
  },
) {
  const { purpose } = input;
  const state = oidc.randomState(),
    nonce = oidc.randomNonce(),
    verifier = oidc.randomPKCECodeVerifier();
  await transaction({ loginHash: hash(state) }, async (db) => {
    await db.query(
      "INSERT INTO accounts.login_attempts(id_hash,verifier,nonce,origin,app_id,purpose,signup_plan,signup_subject,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()+interval '10 minutes')",
      [
        hash(state),
        verifier,
        nonce,
        origin,
        input.appId ?? "",
        purpose,
        input.plan,
        input.signupSubject ?? null,
      ],
    );
  });
  const parameters: Record<string, string> = {
    redirect_uri: `${origin}/api/account/callback`,
    scope: "openid profile email",
    state,
    nonce,
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
    acr_values: "2",
    claims: JSON.stringify({
      id_token: { acr: { essential: true, values: ["2"] } },
    }),
  };
  const actions: Record<string, string> = {
    password: "UPDATE_PASSWORD",
    "two-factor": "CONFIGURE_TOTP",
    profile: "UPDATE_PROFILE",
  };
  if (input.fresh) {
    parameters.max_age = "0";
    parameters.prompt = "login";
  }
  if (actions[purpose]) {
    parameters.kc_action = actions[purpose]!;
    parameters.max_age = "0";
    parameters.prompt = "login";
  }
  const url = oidc.buildAuthorizationUrl(await provider(), parameters);
  if (purpose === "register")
    url.pathname = url.pathname.replace(/\/auth$/, "/registrations");
  reply.setCookie(loginCookie, state, {
    ...options(new URL(origin).host),
    maxAge: 600,
  });
  return reply.redirect(url.toString());
}
export function registerAuth(app: FastifyInstance) {
  app.get("/api/account/login", async (request, reply) => {
    const origin = originFor(request),
      query = request.query as Record<string, string>,
      purpose = query.purpose ?? "login";
    if (
      !["login", "register", "password", "two-factor", "profile"].includes(
        purpose,
      )
    )
      fail(400, "Unknown account action.");
    const plan =
      query.plan === undefined
        ? null
        : billingChoiceSchema.parse({ planCode: query.plan }).planCode;
    if (plan && !allowsBillingChoice(request.headers, config.origins))
      fail(
        403,
        "Choose a plan from the Organon holding page or Plans & billing.",
      );
    if (plan && !["login", "register"].includes(purpose))
      fail(400, "Choose a plan through sign-in or registration.");
    return beginLogin(origin, reply, {
      purpose,
      plan,
      fresh: query.fresh === "1",
      appId: query.app,
    });
  });
  app.get("/api/account/callback", async (request, reply) => {
    const origin = originFor(request),
      url = new URL(request.url, origin),
      state = url.searchParams.get("state");
    if (!state || state !== request.cookies[loginCookie])
      fail(
        400,
        "Sign-in could not be confirmed in this browser. Start sign-in again.",
      );
    const attempt = await transaction(
      { loginHash: hash(state) },
      async (db) =>
        (
          await db.query(
            "DELETE FROM accounts.login_attempts WHERE id_hash=$1 AND expires_at>now() RETURNING *",
            [hash(state)],
          )
        ).rows[0],
    );
    reply.clearCookie(loginCookie, options(request.headers.host));
    if (!attempt || attempt.origin !== origin)
      fail(400, "Sign-in has expired. Start again.");
    const tokens = await oidc.authorizationCodeGrant(await provider(), url, {
      pkceCodeVerifier: attempt.verifier,
      expectedState: state,
      expectedNonce: attempt.nonce,
      idTokenExpected: true,
    });
    // Completing registration configures credentials but is not itself a
    // password + OTP authentication. Require that fresh login before any session.
    if (attempt.purpose === "register") {
      const subject = tokens.claims()?.sub;
      if (!subject) fail(401, "Registration did not establish an identity.");
      return beginLogin(origin, reply, {
        purpose: "login",
        fresh: true,
        plan: attempt.signup_plan ?? null,
        signupSubject: subject,
        appId: attempt.app_id,
      });
    }
    const user = identity(tokens.claims());
    if (attempt.signup_subject && attempt.signup_subject !== user.subject)
      fail(
        400,
        "Sign in with the account you just registered to complete its setup.",
      );
    if (!tokens.refresh_token || !tokens.id_token)
      fail(401, "The identity service did not establish a complete session.");
    const session = randomBytes(32).toString("base64url"),
      sessionHash = hash(session);
    await transaction(
      { loginSubject: user.subject, sessionHash },
      async (db) => {
        const person = (
          await db.query(
            "INSERT INTO accounts.people(issuer,subject,email,display_name) VALUES($1,$2,$3,$4) ON CONFLICT(issuer,subject) DO UPDATE SET email=excluded.email,display_name=excluded.display_name RETURNING id",
            [config.OIDC_ISSUER, user.subject, user.email, user.name],
          )
        ).rows[0];
        if (attempt.signup_plan) {
          await db.query("SELECT set_config('app.actor',$1,true)", [person.id]);
          await applySignupChoice(
            db,
            person.id,
            billingChoiceSchema.parse({ planCode: attempt.signup_plan })
              .planCode,
          );
        }
        await db.query(
          "INSERT INTO accounts.sessions(id_hash,person_id,tokens,reviewer,token_expires_at,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '8 hours')",
          [
            sessionHash,
            person.id,
            encrypt({
              access_token: tokens.access_token,
              refresh_token: tokens.refresh_token,
              id_token: tokens.id_token,
              subject: user.subject,
            }),
            user.reviewer,
            new Date(Date.now() + Number(tokens.expires_in ?? 300) * 1000),
          ],
        );
      },
    );
    reply.setCookie(cookie, session, {
      ...options(request.headers.host),
      maxAge: 28800,
    });
    return reply.redirect(
      ["password", "two-factor", "profile"].includes(attempt.purpose)
        ? `${origin}/?account=1`
        : `${origin}/`,
    );
  });
  app.get("/api/account/session", async (request) => {
    const auth = await authenticate(request);
    if (!auth)
      return {
        authenticated: false,
        user: null,
        reviewer: false,
        csrfToken: null,
        twoFactor: false,
      };
    const user = await transaction(
      { actor: auth.id },
      async (db) =>
        publicRows(
          (
            await db.query(
              `SELECT p.id,p.display_name,p.email,
      EXISTS(SELECT 1 FROM accounts.verifications v WHERE v.person_id=p.id AND v.kind='identity' AND v.status='approved') AS identity_verified,
      EXISTS(SELECT 1 FROM accounts.verifications v WHERE v.person_id=p.id AND v.kind='professional-credential' AND v.status='approved') AS professional_verified
      FROM accounts.people p WHERE p.id=$1`,
              [auth.id],
            )
          ).rows,
        )[0],
    );
    return {
      authenticated: true,
      user,
      reviewer: auth.reviewer,
      csrfToken: auth.csrf,
      twoFactor: true,
    };
  });
  app.post("/api/account/logout", async (request, reply) => {
    const auth = requireAuth(await authenticate(request));
    requireCsrf(request, auth);
    const origin = originFor(request);
    const stored = await transaction(
      { sessionHash: auth.sessionHash },
      async (db) =>
        (
          await db.query(
            "DELETE FROM accounts.sessions WHERE id_hash=$1 RETURNING tokens",
            [auth.sessionHash],
          )
        ).rows[0],
    );
    reply.clearCookie(cookie, options(request.headers.host));
    const url = oidc.buildEndSessionUrl(await provider(), {
      id_token_hint: decrypt(stored.tokens).id_token,
      post_logout_redirect_uri: `${origin}/`,
    });
    return { url: url.toString() };
  });
}
