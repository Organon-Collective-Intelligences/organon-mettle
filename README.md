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

The planner distinguishes a missing match, missing input, missing grants, and missing approval. Any blocker withholds execution of the proposed plan. Mettle checks permissions, approvals, and inputs before execution and verifies them again in the existing executor. A dependent step is skipped if its required earlier result is unavailable. The Stage 8 entry point is available to trusted hosts, with the browser event and experience wiring following the Layer 1 integration.

### Provider environment files and Git

`package.json` contains commands/dependencies, not provider credentials. Runtime `dev`/`start` use Node's environment-file loader for `infra/learning/.env.local` and then `infra/learning/secrets/.env.local`. No extra dotenv dependency or browser-side key import is needed.

The tracked `infra/learning/.env.example` contains blank values only. Run `pnpm learning:prepare` to prepare ignored local files. Set provider model settings in `infra/learning/.env.local` and keys only in `infra/learning/secrets/.env.local`; this directory is ignored and its credential file has mode 0600. `.env`/`.env.*` and the accidental `.nev`/`.nev.*` spelling are ignored too. `pnpm learning:status` reports configuration presence without printing credentials or contacting a provider.

A key that was committed must be revoked/replaced privately. Adding an ignore rule alone does not remove secrets from an existing commit; the rejected commit must be amended before retrying the push. Never use the GitHub protection bypass to publish a real key.
