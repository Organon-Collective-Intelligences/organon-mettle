# Implementation status — 29 November 2026

## Delivered

- Layer 2 backend, canonical browser contracts, migrations and private local infrastructure/configuration moved from platform to Mettle. API prefix, session cookie path, OIDC issuer/client, keys and database volume preserved. The temporary pre-extraction source snapshot did not survive the environment restart. A current source-only snapshot is retained privately at `/home/aboynejames/.local/state/organon-mettle/backups/organon-working-source-2026-11-29.tar.gz`; it is not represented as an original rollback snapshot.
- Separately versioned Soul, bounded LangGraph runtime, Composer and browser REST client packages. Four choices produce distinct authorised capability plans. Documents/actions/revisions are server-owned and validated; unknown executable blocks are rejected.
- Owner/app-scoped PostgreSQL Soul sessions and minimal offered/chosen event traces, forced RLS, atomic retries, stale/conflicting event rejection, expiry/cleanup, stop and deletion. No durable personal profile or cross-user training memory.
- Local Node HTTPS edge at `https://organon.localhost:4443`, private local CA, exact origin/redirect registration, Secure + HttpOnly + SameSite cookies on HTTPS, existing CSRF protections, streaming proxy and restricted development HMR.
- Platform safe renderer, fictional-use/AI attribution, four rich cards, own words, change direction, stop, reload, delete, keyboard and phone layouts, safe errors and retries.
- BE remains independent. Its authenticated runtime compatibility check sends no business records; tests isolate its local store in temporary files.
- Root engineering instructions, architecture decision/boundary map, local setup and human testing runbook; Mettle Git initialised on `codex/mettle-runtime` without publishing or committing user work. Hosted workflow files prepared for pinned sibling checkouts.

## Observed verification

Machine-readable evidence: [verification.json](verification.json). Final runtime/HTTPS recheck and local startup completed on 29 November. The full account suite completed with four passing tests before the environment restart.

Results are from this local working tree, not a deployed release or clinical/business effectiveness study.

| Repository | Command | Observed result |
| --- | --- | --- |
| Mettle | `pnpm typecheck` | All packages/API and root tests typecheck |
| Mettle | `pnpm test` | 41 passed; 18 database tests skipped by default |
| Mettle | `pnpm test:integration` | 18 passed, no skips: billing, learning and Soul API/PostgreSQL isolation |
| Mettle | `pnpm test:https` | 2 passed: CA/hostname TLS, REST/SSE forwarding/host rejection, exact identity redirects |
| Platform | `pnpm test:unit` | 61 passed in 12 files |
| Platform | `pnpm typecheck` and `pnpm build` | All four applications passed |
| Platform | `pnpm test:e2e:all` | 89 passed, 3 pre-existing skips across desktop/phone apps and care-worker journey |
| Platform | `pnpm test:e2e:accounts` | 4 passed in the final repeat, including real email/2FA/account authorisation and Soul flow |
| Platform | HTTPS `playwright --grep 'Soul follows'` | Passed real registration/email verification/2FA → HTTPS → API → PostgreSQL → four choices/change/own words/stop/reload/delete, including Secure/HttpOnly/SameSite cookie assertions |
| Platform | `pnpm export:schemas` | Succeeded after canonical contract move |
| Both pnpm repos | Frozen offline install | Passed against their updated lockfiles |
| BE | `npm test` | 3 passed: read-only protocol boundary, failure/auth/version states and concurrent private-store updates |
| BE | `npm run build` | Type checking and production build passed |
| BE | `npm run lint` | Native oxlint 1.95.0 crashes with illegal CPU instruction (exit 132); not a passing lint check. Its advertised WASI package was unavailable from npm, so no fallback or dependency change was retained. |

The 18 default-skipped Mettle DB tests passed in the explicit integration run. The 3 browser skips are the existing qualification/assessor-feedback TODO on desktop and phone, and the existing phone drag/drop test skip. They remain gaps; no pass is claimed for them. The care-worker journey uses explicit source/provider/account fixtures; the separate real-account and HTTPS Soul tests use local Keycloak, PostgreSQL and the actual runtime.

Desktop choice-card output was visually inspected from a synthetic test screenshot. Automated browser certificate exceptions were limited to local test contexts; the separate Node TLS test verified the real CA and hostname. Human browser trust has not been installed automatically.

## Defects found and corrected

- Separate account browser artifacts and sequential browser runs prevent shared-server/output collisions.
- Existing registration selectors now follow the already-implemented tier choice UI.
- A bodyless DELETE no longer declares an empty JSON body; client and browser regression coverage added.
- Existing Keycloak client redirects now synchronise with the exact configured origins, retaining the client identity and secret.
- Runtime graph has bounded steps, permissions/approval checks, cancellation including a non-settling capability, schema validation and a prohibition on automatic private tracing exports.

## Limits and next gate

**Human testing is the next gate:** see [walkthrough](human-testing.md). Trust the generated public CA in your browser before using the local HTTPS origin. Existing identity service remains loopback HTTP to retain issuer identity; production identity and app origins require HTTPS.

The new Soul is a fictional deterministic reference flow. There is no live model call, reviewed evidence retrieval, diagnosis, durable learning memory, assessor adaptation, network judgement sampler or automatic external action. Existing model/provider and approved connector code was preserved; credentials remain deferred. Depth/feedback event types are reserved internally but are not offered as working UI features. Future activation requires the reviewed-source, consent/licensing, tenant/member and human judgement decisions described in the architecture briefs.

BE is still a local single-user prototype for its records, not an authenticated hosted multi-user business service. Its banking/CRM/marketing agents were not activated. Local host cookies for `organon.localhost` and `127.0.0.1` are separate.

Hosted workflows were YAML-parsed locally, not executed on GitHub. Mettle has no configured remote. Configure platform variables `ORGANON_METTLE_REPOSITORY`, `ORGANON_METTLE_REF` (full commit SHA), and `ORGANON_METTLE_READ_TOKEN` if private. Workflow setup conventions checked against primary [pnpm setup](https://github.com/pnpm/setup), [checkout](https://github.com/actions/checkout) and [setup-node](https://github.com/actions/setup-node) documentation. Do not interpret local test results as a hosted CI run or public deployment.
