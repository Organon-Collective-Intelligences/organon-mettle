BEGIN;
CREATE SCHEMA IF NOT EXISTS learning;
REVOKE ALL ON SCHEMA learning FROM PUBLIC;
GRANT USAGE ON SCHEMA learning TO organon_app;
CREATE TABLE IF NOT EXISTS learning.conversations (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES accounts.people(id) ON DELETE CASCADE,
 app_id text NOT NULL CHECK (app_id IN ('care-studio','salutigenic-grow','work-bench','soil-garden')),
 request_id uuid NOT NULL, request_hash text NOT NULL, state jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '30 days',
 UNIQUE(owner_id,app_id,request_id), UNIQUE(id,owner_id,app_id)
);
CREATE TABLE IF NOT EXISTS learning.runs (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL, app_id text NOT NULL, conversation_id uuid NOT NULL,
 request_id uuid NOT NULL, request_hash text NOT NULL, input_text text NOT NULL,
 status text NOT NULL CHECK(status IN ('running','completed','failed','cancelled','awaiting_human')),
 code text, provider text NOT NULL, model text NOT NULL DEFAULT 'pending', endpoint text,
 provider_request_id text, input_tokens integer, output_tokens integer,
 created_at timestamptz NOT NULL DEFAULT now(), deadline timestamptz NOT NULL DEFAULT now()+interval '35 seconds',
 FOREIGN KEY(conversation_id,owner_id,app_id) REFERENCES learning.conversations(id,owner_id,app_id) ON DELETE CASCADE,
 UNIQUE(conversation_id,request_id)
);
ALTER TABLE learning.runs ADD COLUMN IF NOT EXISTS inference_region text CHECK(inference_region IS NULL OR inference_region='eu');
-- Usage reporting can retain app and outcome metadata without widening access
-- to the private learning conversations or needing the original run to survive.
ALTER TABLE accounts.learning_usage
 ADD COLUMN IF NOT EXISTS app_id text CHECK(app_id IN ('care-studio','salutigenic-grow','work-bench','soil-garden')),
 ADD COLUMN IF NOT EXISTS outcome text CHECK(outcome IN ('completed','awaiting_human'));
UPDATE accounts.learning_usage u
SET app_id=COALESCE(u.app_id,r.app_id),
    outcome=COALESCE(u.outcome,CASE WHEN u.status='committed' AND r.status IN ('completed','awaiting_human') THEN r.status END)
FROM learning.runs r
WHERE r.id=u.run_id AND r.owner_id=u.person_id
  AND (u.app_id IS NULL OR (u.outcome IS NULL AND u.status='committed' AND r.status IN ('completed','awaiting_human')));
CREATE UNIQUE INDEX IF NOT EXISTS one_active_learning_turn ON learning.runs(conversation_id) WHERE status='running';
ALTER TABLE learning.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE learning.conversations FORCE ROW LEVEL SECURITY;
ALTER TABLE learning.runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE learning.runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS owner_access ON learning.conversations;
CREATE POLICY owner_access ON learning.conversations USING(owner_id=accounts.actor()) WITH CHECK(owner_id=accounts.actor());
DROP POLICY IF EXISTS owner_access ON learning.runs;
CREATE POLICY owner_access ON learning.runs USING(owner_id=accounts.actor()) WITH CHECK(owner_id=accounts.actor());
GRANT SELECT,INSERT,UPDATE,DELETE ON learning.conversations,learning.runs TO organon_app;
-- Cleanup has no arguments and can delete only expired learning records.
CREATE OR REPLACE FUNCTION learning.prune_expired() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,learning AS $$ DELETE FROM learning.conversations WHERE expires_at <= now() $$;
REVOKE ALL ON FUNCTION learning.prune_expired() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION learning.prune_expired() TO organon_app;
COMMIT;
