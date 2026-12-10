BEGIN;
CREATE SCHEMA IF NOT EXISTS soul;
REVOKE ALL ON SCHEMA soul FROM PUBLIC;
GRANT USAGE ON SCHEMA soul TO organon_app;
CREATE TABLE IF NOT EXISTS soul.sessions (
 id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES accounts.people(id) ON DELETE CASCADE,
 app_id text NOT NULL CHECK(app_id IN ('care-studio','work-bench','soil-garden','salutigenic-grow','organon-be')),
 request_id uuid NOT NULL, request_hash text NOT NULL, state jsonb NOT NULL, view jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 UNIQUE(owner_id,app_id,request_id), UNIQUE(id,owner_id,app_id)
);
CREATE TABLE IF NOT EXISTS soul.events (
 session_id uuid NOT NULL, owner_id uuid NOT NULL, app_id text NOT NULL, event_id uuid NOT NULL,
 request_hash text NOT NULL, result jsonb NOT NULL, trace jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(session_id,event_id),
 FOREIGN KEY(session_id,owner_id,app_id) REFERENCES soul.sessions(id,owner_id,app_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS soul.ageing_turns (
 owner_id uuid NOT NULL REFERENCES accounts.people(id) ON DELETE CASCADE,
 run_key text NOT NULL,
 request_hash text NOT NULL,
 lease_id uuid NOT NULL,
 expires_at timestamptz NOT NULL,
 PRIMARY KEY(owner_id,run_key)
);
ALTER TABLE soul.ageing_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE soul.ageing_turns FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS owner_access ON soul.ageing_turns;
CREATE POLICY owner_access ON soul.ageing_turns USING(owner_id=accounts.actor()) WITH CHECK(owner_id=accounts.actor());
GRANT SELECT,INSERT,UPDATE,DELETE ON soul.ageing_turns TO organon_app;
ALTER TABLE soul.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE soul.sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE soul.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE soul.events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS owner_access ON soul.sessions;
CREATE POLICY owner_access ON soul.sessions USING(owner_id=accounts.actor()) WITH CHECK(owner_id=accounts.actor());
DROP POLICY IF EXISTS owner_access ON soul.events;
CREATE POLICY owner_access ON soul.events USING(owner_id=accounts.actor()) WITH CHECK(owner_id=accounts.actor());
GRANT SELECT,INSERT,UPDATE,DELETE ON soul.sessions,soul.events TO organon_app;
CREATE OR REPLACE FUNCTION soul.prune_expired() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,soul AS $$ DELETE FROM soul.sessions WHERE expires_at<=now(); DELETE FROM soul.ageing_turns WHERE expires_at<=now() $$;
REVOKE ALL ON FUNCTION soul.prune_expired() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION soul.prune_expired() TO organon_app;
COMMIT;
