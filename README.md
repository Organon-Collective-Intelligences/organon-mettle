# organon-mettle
Agent orchestration &amp; Judgement Soul


### Provider environment files and Git

`package.json` contains commands/dependencies, not provider credentials. Runtime `dev`/`start` use Node's environment-file loader for `infra/learning/.env.local` and then `infra/learning/secrets/.env.local`. No extra dotenv dependency or browser-side key import is needed.

The tracked `infra/learning/.env.example` contains blank values only. Run `pnpm learning:prepare` to prepare ignored local files. Set provider model settings in `infra/learning/.env.local` and keys only in `infra/learning/secrets/.env.local`; this directory is ignored and its credential file has mode 0600. `.env`/`.env.*` and the accidental `.nev`/`.nev.*` spelling are ignored too. `pnpm learning:status` reports configuration presence without printing credentials or contacting a provider.

A key that was committed must be revoked/replaced privately. Adding an ignore rule alone does not remove secrets from an existing commit; the rejected commit must be amended before retrying the push. Never use the GitHub protection bypass to publish a real key.
