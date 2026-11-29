BEGIN;
CREATE TABLE IF NOT EXISTS accounts.ai_provider_credentials (
 id uuid NOT NULL UNIQUE,
 owner_id uuid NOT NULL REFERENCES accounts.people(id) ON DELETE CASCADE,
 provider text NOT NULL CHECK(provider IN ('openai','mistral-eu')),
 model text NOT NULL CHECK(length(model) BETWEEN 1 AND 160),
 secret_ciphertext text NOT NULL CHECK(length(secret_ciphertext) BETWEEN 30 AND 16384),
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,provider)
);
ALTER TABLE accounts.ai_provider_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts.ai_provider_credentials FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS personal_provider_access ON accounts.ai_provider_credentials;
CREATE POLICY personal_provider_access ON accounts.ai_provider_credentials
 USING(owner_id=accounts.actor()) WITH CHECK(owner_id=accounts.actor());
REVOKE ALL ON accounts.ai_provider_credentials FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON accounts.ai_provider_credentials TO organon_app;
COMMIT;
