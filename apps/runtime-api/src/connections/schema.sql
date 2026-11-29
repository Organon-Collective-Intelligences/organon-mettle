BEGIN;
CREATE TABLE IF NOT EXISTS accounts.service_connections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES accounts.people(id) ON DELETE CASCADE,
 provider text NOT NULL CHECK(provider IN ('google','microsoft')),
 resource text NOT NULL DEFAULT 'calendar' CHECK(resource IN ('calendar','email')),
 provider_subject text NOT NULL CHECK(length(provider_subject) BETWEEN 1 AND 320),
 account_email text NOT NULL CHECK(length(account_email) BETWEEN 3 AND 320),
 display_name text NOT NULL DEFAULT '',
 scopes text[] NOT NULL DEFAULT '{}',
 tokens_ciphertext text NOT NULL CHECK(length(tokens_ciphertext) BETWEEN 30 AND 32768),
 access_expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE accounts.service_connections ADD COLUMN IF NOT EXISTS resource text NOT NULL DEFAULT 'calendar' CHECK(resource IN ('calendar','email'));
ALTER TABLE accounts.service_connections DROP CONSTRAINT IF EXISTS service_connections_owner_id_provider_key;
CREATE UNIQUE INDEX IF NOT EXISTS service_connections_owner_provider_resource_idx ON accounts.service_connections(owner_id,provider,resource);
CREATE INDEX IF NOT EXISTS service_connections_owner_idx ON accounts.service_connections(owner_id,provider,resource);
CREATE TABLE IF NOT EXISTS accounts.connection_oauth_attempts (
 id_hash text PRIMARY KEY,
 owner_id uuid NOT NULL REFERENCES accounts.people(id) ON DELETE CASCADE,
 session_hash text NOT NULL,
 provider text NOT NULL CHECK(provider IN ('google','microsoft')),
 resource text NOT NULL DEFAULT 'calendar' CHECK(resource IN ('calendar','email')),
 origin text NOT NULL,
 verifier text NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes',
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE accounts.connection_oauth_attempts ADD COLUMN IF NOT EXISTS resource text NOT NULL DEFAULT 'calendar' CHECK(resource IN ('calendar','email'));
CREATE INDEX IF NOT EXISTS connection_oauth_expiry_idx ON accounts.connection_oauth_attempts(expires_at);
CREATE TABLE IF NOT EXISTS accounts.calendar_meeting_proposals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES accounts.people(id) ON DELETE CASCADE,
 provider text NOT NULL CHECK(provider IN ('google','microsoft')),
 payload jsonb NOT NULL,
 payload_hash text NOT NULL CHECK(length(payload_hash)=64),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','executing','completed','failed','cancelled','expired')),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes',
 provider_event_id text,
 meeting_url text,
 created_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS calendar_proposals_owner_idx ON accounts.calendar_meeting_proposals(owner_id,created_at DESC);
CREATE TABLE IF NOT EXISTS accounts.service_connection_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES accounts.people(id) ON DELETE CASCADE,
 connection_id uuid REFERENCES accounts.service_connections(id) ON DELETE SET NULL,
 application_id text NOT NULL CHECK(length(application_id) BETWEEN 1 AND 80),
 agent_id text NOT NULL CHECK(length(agent_id) BETWEEN 1 AND 160),
 agent_version text NOT NULL CHECK(length(agent_version) BETWEEN 1 AND 80),
 run_id text NOT NULL CHECK(length(run_id) BETWEEN 1 AND 160),
 capability text NOT NULL CHECK(length(capability) BETWEEN 1 AND 120),
 outcome text NOT NULL CHECK(outcome IN ('succeeded','failed')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_connection_events_owner_idx ON accounts.service_connection_events(owner_id,created_at DESC);
CREATE TABLE IF NOT EXISTS accounts.email_send_proposals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id uuid NOT NULL REFERENCES accounts.people(id) ON DELETE CASCADE,
 provider text NOT NULL CHECK(provider IN ('google','microsoft')),
 payload jsonb NOT NULL,
 payload_hash text NOT NULL CHECK(length(payload_hash)=64),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','executing','completed','failed','cancelled','expired')),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes',
 provider_message_id text,
 created_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz
);
CREATE INDEX IF NOT EXISTS email_send_proposals_owner_idx ON accounts.email_send_proposals(owner_id,created_at DESC);

ALTER TABLE accounts.service_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts.service_connections FORCE ROW LEVEL SECURITY;
ALTER TABLE accounts.connection_oauth_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts.connection_oauth_attempts FORCE ROW LEVEL SECURITY;
ALTER TABLE accounts.calendar_meeting_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts.calendar_meeting_proposals FORCE ROW LEVEL SECURITY;
ALTER TABLE accounts.service_connection_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts.service_connection_events FORCE ROW LEVEL SECURITY;
ALTER TABLE accounts.email_send_proposals ENABLE ROW LEVEL SECURITY;
ALTER TABLE accounts.email_send_proposals FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS service_connection_owner ON accounts.service_connections;
CREATE POLICY service_connection_owner ON accounts.service_connections
 USING(owner_id=accounts.actor()) WITH CHECK(owner_id=accounts.actor());
DROP POLICY IF EXISTS connection_oauth_owner ON accounts.connection_oauth_attempts;
CREATE POLICY connection_oauth_owner ON accounts.connection_oauth_attempts
 USING(owner_id=accounts.actor() AND id_hash=current_setting('app.login_hash',true))
 WITH CHECK(owner_id=accounts.actor() AND id_hash=current_setting('app.login_hash',true));
DROP POLICY IF EXISTS calendar_proposal_owner ON accounts.calendar_meeting_proposals;
CREATE POLICY calendar_proposal_owner ON accounts.calendar_meeting_proposals
 USING(owner_id=accounts.actor()) WITH CHECK(owner_id=accounts.actor());
DROP POLICY IF EXISTS service_connection_event_owner ON accounts.service_connection_events;
CREATE POLICY service_connection_event_owner ON accounts.service_connection_events
 USING(owner_id=accounts.actor()) WITH CHECK(owner_id=accounts.actor());
DROP POLICY IF EXISTS email_send_proposal_owner ON accounts.email_send_proposals;
CREATE POLICY email_send_proposal_owner ON accounts.email_send_proposals
 USING(owner_id=accounts.actor()) WITH CHECK(owner_id=accounts.actor());

CREATE OR REPLACE FUNCTION accounts.prune_authentication() RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 BEGIN
 DELETE FROM accounts.sessions WHERE expires_at<now();
 DELETE FROM accounts.login_attempts WHERE expires_at<now();
 DELETE FROM accounts.connection_oauth_attempts WHERE expires_at<now();
 UPDATE accounts.calendar_meeting_proposals SET status='expired' WHERE status='pending' AND expires_at<now();
 UPDATE accounts.email_send_proposals SET status='expired' WHERE status='pending' AND expires_at<now();
 DELETE FROM accounts.calendar_meeting_proposals WHERE status<>'executing' AND created_at<now()-interval '30 days';
 DELETE FROM accounts.email_send_proposals WHERE status<>'executing' AND created_at<now()-interval '30 days';
 END $$;

REVOKE ALL ON accounts.service_connections,accounts.connection_oauth_attempts,accounts.calendar_meeting_proposals,accounts.service_connection_events,accounts.email_send_proposals FROM PUBLIC;
GRANT SELECT,INSERT,UPDATE,DELETE ON accounts.service_connections,accounts.connection_oauth_attempts,accounts.calendar_meeting_proposals,accounts.service_connection_events,accounts.email_send_proposals TO organon_app;
REVOKE ALL ON FUNCTION accounts.prune_authentication() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION accounts.prune_authentication() TO organon_app;
COMMIT;
