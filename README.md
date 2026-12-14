# organon-mettle

Agent orchestration &amp; Judgement Soul

## Standalone Judgement Soul dependency

Soul's canonical implementation is now in the sibling `judgement-soul` repository, package `@organon/judgement-soul`. Mettle links its built ESM package; the former embedded `packages/judgement-soul` implementation has been removed. Composer, the bounded capability runtime and all account/session/database ownership stay here.

Use Node.js 24.12 or later, pnpm 12.18.0 and a running Docker engine with Docker Compose. Place the three checkouts in the same parent directory. Starting in the Mettle repository, run the following in terminal one.

```bash
cd ../judgement-soul
npm ci
cd ../organon-mettle
pnpm install --frozen-lockfile
pnpm dev
```

In terminal two, start in the Platform repository and run:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Open [Care Studio](https://organon.localhost:4443/), sign in and choose **Learn → Try guided enquiry**. For local certificate setup, test email and the fictional scenario walkthrough, see the [human testing guide](docs/engineering/human-testing.md).

After Soul changes, build it with `npm run build` in its repository and restart Mettle. Direction/depth schemas come from Soul's browser-safe `@organon/judgement-soul/contracts` subpath and remain re-exported from the existing experience contracts. HTTP endpoints, document/event versions and browser imports are preserved.

Hosted Mettle/Platform workflows need a pinned Soul checkout: set `ORGANON_SOUL_REPOSITORY` to `Organon-Collective-Intelligences/judgement-soul`, `ORGANON_SOUL_REF` to a reviewed full commit SHA, and `ORGANON_SOUL_READ_TOKEN` if private cross-repository access is required. Build Soul before installing Mettle. These recipes do not imply that hosted CI has run.

Extraction decisions and current verification are in the Soul repository's `docs/architecture/judgement-soul-layer2-assessment.md` and `docs/engineering/verification.md`. Earlier extraction verification below `docs/engineering/` is historical evidence, not a rerun of this change.

## Capability discovery after a peer action

`runSoulCapabilityAction` is a server-side entry point on the existing Soul registry. The authenticated host supplies a selected index from the current released judgement or an explicit action request. The host resolves ownership, revision, and idempotency before invoking it. A selected pathway contributes only the enquiry and its referenced sections and relationships. The generation and judgement calls have no registry input.

Register a capability with `CapabilityRegistry.register` and add reviewed `discovery` metadata with its `kind` and plain-language `description`. This publishes the metadata and JSON input contract to the discovery model. Use descriptions and contracts suitable for sharing with that model. Mettle identifies requirements, then matches them to available registrations. A new registration can be discovered without a prompt change. An agent can opt into `acceptsDependencies` to receive explicit earlier results in its execution context.

The planner distinguishes a missing match, missing input, missing grants, and missing approval. Any blocker withholds execution of the proposed plan. Mettle checks permissions, approvals, and inputs before execution and verifies them again in the existing executor. A dependent step is skipped if its required earlier result is unavailable.

For the fictional companion preview, set `SOUL_EMERGENCE_PREVIEW=1` and `SOUL_AGEING_ALLOW_PAID=1` in the local Mettle environment and restart it. The preview uses Mistral Small 4 on the EU route with the versioned output schemas. The generation and review loop reserves at most USD $0.36 for eight model calls using a conservative full-context upper bound. Discovery runs only after the peer selects a current pathway and has a separate 12-second window. The preview grants read-only link extraction, a soilGarden rainwater calculation, and the local finance, PIF and spreadsheet capabilities below. Mettle reuses authenticated session storage, revision checks and event replay for selections.

### Stage 10 finance journey

Open the fictional careStudio preview and start with “I am 52, working full-time, and wondering whether I could afford to live differently over the next ten years.” Inspect the generated framework and choose a finance-related pathway if one is offered. The starting prompt has no capability catalogue. The selected pathway controls discovery.

The preview registry offers a local cash-flow assumptions agent, a PIF resource and commitment check, and a spreadsheet scenario capability. The PIF implementation is an exploratory check, with no ledger, verified offers, live funding or transfers. The spreadsheet capability can open an editable two-column comparison even when figures are absent. Calculation requires explicit permission and saves the fictional inputs and table in the conversation. Sharing is a separate action and supplies a calculated summary and caveats to the reviewed framework loop.

The deterministic comparison applies the same monthly spending to both paths. With GBP 12,000 starting savings, monthly take-home income of 3,000 and 2,100, and 2,400 monthly spending, the ten-year balances are GBP 84,000 and −24,000. The alternative first shows a negative year-end balance in year four. The table exposes each year and exports numeric rows as CSV.

Run the [browser journey](../organon-platform/e2e/emergent-spectrum.spec.ts) from the platform checkout with `pnpm exec playwright test e2e/emergent-spectrum.spec.ts --grep 'fictional ten-year'`. It uses model fixtures and the real registry, session handlers, spreadsheet calculation and Vue renderer. Live Mistral runs generated a financial pathway alongside other angles. Live discovery sometimes asked for detailed intake or returned invalid output, and a live follow-up using the fixture-selected spreadsheet was held by review. The full live journey remains unverified.

### Stage 11 shared companion preview

The Soul session host selects a server-owned purpose and optional background knowledge for organon-be, careStudio, workBench, soilGarden and SalutogenicGrow. Knowledge can inform the reasoning where it applies. The peer's expression and dialogue determine the shape of the generated framework. Capability metadata is introduced only after pathway selection.

All five companions discover from the same consent- and grant-checked catalogue. A registration can identify its publishing companion independently of where it can run, so workBench can invoke soilGarden's rainwater calculation and keep the result in its own conversation. The session stays scoped to the authenticated peer and the original application. No other companion's conversation history is supplied.

See the [platform preview and five-app check](../organon-platform/README.md) for the Vue entry points. Activation is for fictional preview sessions. The live finance discovery and follow-up proof remains open.

### Stage 12 production readiness

The [production readiness assessment](docs/engineering/stage-12-production-readiness.md) defines the coding work, verification evidence and human review for production approval.

### Provider environment files and Git

`package.json` contains commands/dependencies, not provider credentials. Runtime `dev`/`start` use Node's environment-file loader for `infra/learning/.env.local` and then `infra/learning/secrets/.env.local`. No extra dotenv dependency or browser-side key import is needed.

The tracked `infra/learning/.env.example` contains blank values only. Run `pnpm learning:prepare` to prepare ignored local files. Set provider model settings in `infra/learning/.env.local` and keys only in `infra/learning/secrets/.env.local`; this directory is ignored and its credential file has mode 0600. `.env`/`.env.*` and the accidental `.nev`/`.nev.*` spelling are ignored too. `pnpm learning:status` reports configuration presence without printing credentials or contacting a provider.

A key that was committed must be revoked/replaced privately. Adding an ignore rule alone does not remove secrets from an existing commit; the rejected commit must be amended before retrying the push. Never use the GitHub protection bypass to publish a real key.
