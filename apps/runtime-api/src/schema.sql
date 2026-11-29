BEGIN;
CREATE SCHEMA IF NOT EXISTS accounts;
REVOKE ALL ON SCHEMA accounts FROM PUBLIC;
GRANT USAGE ON SCHEMA accounts TO organon_app;
CREATE TABLE IF NOT EXISTS accounts.people (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), issuer text NOT NULL, subject text NOT NULL,
 email text NOT NULL CHECK (email = lower(email)), display_name text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (issuer, subject)
);
ALTER TABLE accounts.people DROP CONSTRAINT IF EXISTS people_email_key;
CREATE INDEX IF NOT EXISTS people_email_lookup ON accounts.people(email);
CREATE TABLE IF NOT EXISTS accounts.sessions (
 id_hash text PRIMARY KEY, person_id uuid NOT NULL REFERENCES accounts.people(id) ON DELETE CASCADE,
 tokens text NOT NULL, reviewer boolean NOT NULL DEFAULT false,
 token_expires_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS accounts.login_attempts (
 id_hash text PRIMARY KEY, verifier text NOT NULL, nonce text NOT NULL, origin text NOT NULL,
 app_id text NOT NULL, purpose text NOT NULL, expires_at timestamptz NOT NULL
);
ALTER TABLE accounts.login_attempts ADD COLUMN IF NOT EXISTS signup_plan text CHECK (signup_plan IN ('care-worker-direct','care-worker-sponsored','independent-assessor','physio-media-studio','assessor-business-workspace','care-home-workspace'));
ALTER TABLE accounts.login_attempts ADD COLUMN IF NOT EXISTS signup_subject text;
CREATE TABLE IF NOT EXISTS accounts.organisations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, kind text NOT NULL CHECK (kind IN ('care-home','assessment-business','care-provider','community')),
 creator_id uuid NOT NULL REFERENCES accounts.people(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS accounts.memberships (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), organisation_id uuid NOT NULL REFERENCES accounts.organisations(id) ON DELETE CASCADE,
 person_id uuid NOT NULL REFERENCES accounts.people(id), role text NOT NULL CHECK (role IN ('owner','administrator','carer','assessor','colleague')),
 arrangement text NOT NULL CHECK (arrangement IN ('employee','self-employed','external','member')),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (organisation_id, person_id)
);
CREATE TABLE IF NOT EXISTS accounts.networks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, purpose text NOT NULL,
 owner_id uuid NOT NULL REFERENCES accounts.people(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS accounts.network_members (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), network_id uuid NOT NULL REFERENCES accounts.networks(id) ON DELETE CASCADE,
 person_id uuid NOT NULL REFERENCES accounts.people(id), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (network_id, person_id)
);
CREATE TABLE IF NOT EXISTS accounts.invitations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind text NOT NULL CHECK (kind IN ('organisation','network','relationship')),
 sender_id uuid NOT NULL REFERENCES accounts.people(id), email text NOT NULL CHECK (email = lower(email)),
 organisation_id uuid REFERENCES accounts.organisations(id) ON DELETE CASCADE, network_id uuid REFERENCES accounts.networks(id) ON DELETE CASCADE,
 role text CHECK (role IN ('administrator','carer','assessor','colleague')), arrangement text CHECK (arrangement IN ('employee','self-employed','external','member')),
 relationship text CHECK (relationship IN ('colleague','internal-assessor','external-assessor','learning-support')), purpose text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','cancelled')),
 expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days', created_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((kind='organisation' AND organisation_id IS NOT NULL AND network_id IS NULL AND role IS NOT NULL AND arrangement IS NOT NULL AND relationship IS NULL)
 OR (kind='network' AND network_id IS NOT NULL AND organisation_id IS NULL AND role IS NULL AND arrangement IS NULL AND relationship IS NULL)
 OR (kind='relationship' AND network_id IS NULL AND role IS NULL AND arrangement IS NULL AND relationship IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS unique_pending_invite ON accounts.invitations
 (sender_id,email,kind,coalesce(organisation_id,'00000000-0000-0000-0000-000000000000'),coalesce(network_id,'00000000-0000-0000-0000-000000000000'),coalesce(relationship,'')) WHERE status='pending';
CREATE TABLE IF NOT EXISTS accounts.relationships (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), initiator_id uuid NOT NULL REFERENCES accounts.people(id), recipient_id uuid NOT NULL REFERENCES accounts.people(id),
 organisation_id uuid REFERENCES accounts.organisations(id), kind text NOT NULL CHECK (kind IN ('colleague','internal-assessor','external-assessor','learning-support')),
 purpose text NOT NULL, invitation_id uuid NOT NULL UNIQUE REFERENCES accounts.invitations(id),
 status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked')), created_at timestamptz NOT NULL DEFAULT now(), CHECK (initiator_id <> recipient_id)
);
CREATE TABLE IF NOT EXISTS accounts.verifications (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), person_id uuid NOT NULL REFERENCES accounts.people(id),
 kind text NOT NULL CHECK (kind IN ('identity','professional-credential')), legal_name text NOT NULL,
 method text NOT NULL CHECK (method IN ('in-person','live-video','issuer-confirmation')), issuer text NOT NULL, reference text NOT NULL,
 status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revoked')),
 evidence_reference text, notes text, reviewed_by uuid REFERENCES accounts.people(id), reviewed_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), CHECK (reviewed_by IS NULL OR reviewed_by <> person_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS unique_pending_check ON accounts.verifications(person_id,kind) WHERE status='pending';
CREATE UNIQUE INDEX IF NOT EXISTS unique_approved_identity ON accounts.verifications(person_id) WHERE kind='identity' AND status='approved';
CREATE TABLE IF NOT EXISTS accounts.access_grants (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), relationship_id uuid NOT NULL REFERENCES accounts.relationships(id),
 owner_id uuid NOT NULL REFERENCES accounts.people(id), recipient_id uuid NOT NULL REFERENCES accounts.people(id),
 permission text NOT NULL CHECK (permission IN ('learning-progress','assessment-evidence')), purpose text NOT NULL,
 expires_at timestamptz NOT NULL, revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), CHECK (owner_id <> recipient_id)
);
CREATE TABLE IF NOT EXISTS accounts.audit_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid REFERENCES accounts.people(id), action text NOT NULL,
 target_id uuid NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS accounts.mail_outbox (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid NOT NULL REFERENCES accounts.people(id), recipient text NOT NULL,
 subject text NOT NULL, body text NOT NULL, delivered_at timestamptz, attempts integer NOT NULL DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS accounts.plan_selections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 person_id uuid REFERENCES accounts.people(id) ON DELETE CASCADE,
 organisation_id uuid REFERENCES accounts.organisations(id) ON DELETE CASCADE,
 sponsor_org_id uuid REFERENCES accounts.organisations(id) ON DELETE CASCADE,
 plan_code text NOT NULL CHECK (plan_code IN ('care-worker-direct','care-worker-sponsored','independent-assessor','care-home-workspace','assessor-business-workspace','physio-media-studio')),
 status text NOT NULL CHECK (status IN ('mock-selected','awaiting-sponsor')),
 payment_state text NOT NULL DEFAULT 'not-connected' CHECK (payment_state='not-connected'),
 selected_by uuid NOT NULL REFERENCES accounts.people(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((person_id IS NOT NULL AND organisation_id IS NULL AND plan_code IN ('care-worker-direct','care-worker-sponsored','independent-assessor','physio-media-studio')) OR
        (person_id IS NULL AND organisation_id IS NOT NULL AND sponsor_org_id IS NULL AND plan_code IN ('care-home-workspace','assessor-business-workspace'))),
 CHECK (sponsor_org_id IS NULL OR plan_code='care-worker-sponsored'),
 CHECK ((plan_code='care-worker-sponsored' AND status IN ('awaiting-sponsor','mock-selected')) OR (plan_code<>'care-worker-sponsored' AND status='mock-selected'))
);
ALTER TABLE accounts.plan_selections ADD COLUMN IF NOT EXISTS sponsor_org_id uuid REFERENCES accounts.organisations(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS unique_person_plan_selection ON accounts.plan_selections(person_id) WHERE person_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS accounts.billing_choices (
 person_id uuid PRIMARY KEY REFERENCES accounts.people(id) ON DELETE CASCADE,
 plan_code text NOT NULL CHECK (plan_code IN ('care-worker-direct','care-worker-sponsored','independent-assessor','physio-media-studio','assessor-business-workspace','care-home-workspace')),
 organisation_id uuid REFERENCES accounts.organisations(id) ON DELETE SET NULL,
 CHECK (organisation_id IS NULL OR plan_code IN ('assessor-business-workspace','care-home-workspace'))
);
CREATE UNIQUE INDEX IF NOT EXISTS unique_organisation_plan_selection ON accounts.plan_selections(organisation_id) WHERE organisation_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS accounts.learning_usage (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 person_id uuid NOT NULL REFERENCES accounts.people(id) ON DELETE CASCADE,
 organisation_id uuid REFERENCES accounts.organisations(id) ON DELETE SET NULL,
 run_id uuid NOT NULL UNIQUE,
 tokens integer NOT NULL CHECK (tokens >= 0),
 estimated boolean NOT NULL DEFAULT false,
 status text NOT NULL DEFAULT 'committed' CHECK (status IN ('reserved','committed','released')),
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS learning_usage_person_time ON accounts.learning_usage(person_id,created_at DESC);
CREATE INDEX IF NOT EXISTS learning_usage_org_time ON accounts.learning_usage(organisation_id,created_at DESC) WHERE organisation_id IS NOT NULL;
CREATE OR REPLACE FUNCTION accounts.actor() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.actor',true),'')::uuid $$;
CREATE OR REPLACE FUNCTION accounts.reviewer() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('app.reviewer',true),'false')='true' $$;
CREATE OR REPLACE FUNCTION accounts.identity_verified(person uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 SELECT EXISTS(SELECT 1 FROM accounts.verifications WHERE person_id=person AND kind='identity' AND status='approved')
$$;
-- Lock approved identity rows during guarded mutations. Revocation waits for
-- these transactions, then its trigger sees and revokes any newly created grants.
CREATE OR REPLACE FUNCTION accounts.require_identity(person uuid) RETURNS boolean LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 BEGIN
 PERFORM id FROM accounts.verifications WHERE person_id=person AND kind='identity' AND status='approved' FOR SHARE;
 RETURN FOUND;
 END $$;
CREATE OR REPLACE FUNCTION accounts.person_org_manager(person uuid, org uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 SELECT EXISTS(SELECT 1 FROM accounts.memberships WHERE person_id=person AND organisation_id=org AND role IN ('owner','administrator'))
$$;
CREATE OR REPLACE FUNCTION accounts.person_org_member(person uuid, org uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 SELECT EXISTS(SELECT 1 FROM accounts.memberships WHERE person_id=person AND organisation_id=org)
$$;
CREATE OR REPLACE FUNCTION accounts.person_network_owner(person uuid, net uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 SELECT EXISTS(SELECT 1 FROM accounts.networks WHERE owner_id=person AND id=net)
$$;
CREATE OR REPLACE FUNCTION accounts.invitation_scope(invite uuid) RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 SELECT coalesce(o.name,n.name) FROM accounts.invitations i LEFT JOIN accounts.organisations o ON o.id=i.organisation_id LEFT JOIN accounts.networks n ON n.id=i.network_id
 WHERE i.id=invite AND (i.sender_id=accounts.actor() OR i.email=(SELECT email FROM accounts.people WHERE id=accounts.actor()))
$$;
-- These narrowly scoped helpers avoid recursive membership policies. Their owner is the migration role, never the application role.
CREATE OR REPLACE FUNCTION accounts.org_manager(org uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 SELECT EXISTS(SELECT 1 FROM accounts.memberships WHERE organisation_id=org AND person_id=accounts.actor() AND role IN ('owner','administrator'))
$$;
CREATE OR REPLACE FUNCTION accounts.org_member(org uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 SELECT EXISTS(SELECT 1 FROM accounts.memberships WHERE organisation_id=org AND person_id=accounts.actor())
$$;
CREATE OR REPLACE FUNCTION accounts.network_member(net uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 SELECT EXISTS(SELECT 1 FROM accounts.network_members WHERE network_id=net AND person_id=accounts.actor())
$$;
CREATE OR REPLACE FUNCTION accounts.network_owner(net uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 SELECT EXISTS(SELECT 1 FROM accounts.networks WHERE id=net AND owner_id=accounts.actor())
$$;
CREATE OR REPLACE FUNCTION accounts.actor_email() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 SELECT email FROM accounts.people WHERE id=accounts.actor()
$$;
CREATE OR REPLACE FUNCTION accounts.visible_person(person uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 SELECT person=accounts.actor() OR accounts.reviewer()
 OR EXISTS(SELECT 1 FROM accounts.memberships a JOIN accounts.memberships b ON a.organisation_id=b.organisation_id WHERE a.person_id=accounts.actor() AND b.person_id=person)
 OR EXISTS(SELECT 1 FROM accounts.network_members a JOIN accounts.network_members b ON a.network_id=b.network_id WHERE a.person_id=accounts.actor() AND b.person_id=person)
 OR EXISTS(SELECT 1 FROM accounts.relationships WHERE (initiator_id=accounts.actor() AND recipient_id=person) OR (recipient_id=accounts.actor() AND initiator_id=person))
 OR EXISTS(SELECT 1 FROM accounts.invitations WHERE sender_id=person AND email=accounts.actor_email())
$$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['people','sessions','login_attempts','organisations','memberships','networks','network_members','invitations','relationships','verifications','access_grants','audit_events','mail_outbox','plan_selections','billing_choices','learning_usage'] LOOP
  EXECUTE format('ALTER TABLE accounts.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('ALTER TABLE accounts.%I FORCE ROW LEVEL SECURITY',t);
 END LOOP;
END $$;
DROP POLICY IF EXISTS person_access ON accounts.people;
CREATE POLICY person_access ON accounts.people USING(accounts.visible_person(id) OR subject=current_setting('app.login_subject',true)) WITH CHECK(subject=current_setting('app.login_subject',true));
DROP POLICY IF EXISTS session_access ON accounts.sessions;
CREATE POLICY session_access ON accounts.sessions USING(id_hash=current_setting('app.session_hash',true)) WITH CHECK(id_hash=current_setting('app.session_hash',true));
DROP POLICY IF EXISTS attempt_access ON accounts.login_attempts;
CREATE POLICY attempt_access ON accounts.login_attempts USING(id_hash=current_setting('app.login_hash',true)) WITH CHECK(id_hash=current_setting('app.login_hash',true));
DROP POLICY IF EXISTS organisation_access ON accounts.organisations;
CREATE POLICY organisation_access ON accounts.organisations USING(creator_id=accounts.actor() OR accounts.org_member(id)) WITH CHECK(creator_id=accounts.actor());
DROP POLICY IF EXISTS membership_access ON accounts.memberships;
CREATE POLICY membership_access ON accounts.memberships USING(person_id=accounts.actor() OR accounts.org_member(organisation_id)) WITH CHECK(accounts.org_manager(organisation_id) OR person_id=accounts.actor());
DROP POLICY IF EXISTS network_access ON accounts.networks;
CREATE POLICY network_access ON accounts.networks USING(owner_id=accounts.actor() OR accounts.network_member(id)) WITH CHECK(owner_id=accounts.actor());
DROP POLICY IF EXISTS network_membership_access ON accounts.network_members;
CREATE POLICY network_membership_access ON accounts.network_members USING(accounts.network_member(network_id) OR accounts.network_owner(network_id) OR person_id=accounts.actor()) WITH CHECK(person_id=accounts.actor() OR accounts.network_owner(network_id));
DROP POLICY IF EXISTS invitation_access ON accounts.invitations;
CREATE POLICY invitation_access ON accounts.invitations USING(sender_id=accounts.actor() OR email=accounts.actor_email()) WITH CHECK(sender_id=accounts.actor() OR email=accounts.actor_email());
DROP POLICY IF EXISTS relationship_access ON accounts.relationships;
CREATE POLICY relationship_access ON accounts.relationships USING(initiator_id=accounts.actor() OR recipient_id=accounts.actor()) WITH CHECK(initiator_id=accounts.actor() OR recipient_id=accounts.actor());
DROP POLICY IF EXISTS verification_access ON accounts.verifications;
CREATE POLICY verification_access ON accounts.verifications USING(person_id=accounts.actor() OR accounts.reviewer()) WITH CHECK(person_id=accounts.actor() OR accounts.reviewer());
DROP POLICY IF EXISTS grant_access ON accounts.access_grants;
CREATE POLICY grant_access ON accounts.access_grants USING(owner_id=accounts.actor() OR recipient_id=accounts.actor()) WITH CHECK(owner_id=accounts.actor() OR recipient_id=accounts.actor());
DROP POLICY IF EXISTS audit_access ON accounts.audit_events;
CREATE POLICY audit_access ON accounts.audit_events USING(actor_id=accounts.actor() OR accounts.reviewer()) WITH CHECK(actor_id=accounts.actor());
DROP POLICY IF EXISTS mail_access ON accounts.mail_outbox;
CREATE POLICY mail_access ON accounts.mail_outbox USING(actor_id=accounts.actor() OR current_setting('app.mail_worker',true)='true') WITH CHECK(actor_id=accounts.actor() OR current_setting('app.mail_worker',true)='true');
DROP POLICY IF EXISTS plan_selection_access ON accounts.plan_selections;
CREATE POLICY plan_selection_access ON accounts.plan_selections
 USING((person_id=accounts.actor()) OR (organisation_id IS NOT NULL AND accounts.org_manager(organisation_id)) OR (sponsor_org_id IS NOT NULL AND accounts.org_manager(sponsor_org_id)) OR EXISTS(SELECT 1 FROM accounts.memberships m WHERE m.person_id=plan_selections.person_id AND accounts.org_manager(m.organisation_id)))
 WITH CHECK((person_id=accounts.actor() AND selected_by=accounts.actor()) OR
            (person_id IS NOT NULL AND sponsor_org_id IS NOT NULL AND accounts.org_manager(sponsor_org_id) AND selected_by=accounts.actor()) OR
            (organisation_id IS NOT NULL AND accounts.org_manager(organisation_id) AND selected_by=accounts.actor()));
DROP POLICY IF EXISTS learning_usage_access ON accounts.learning_usage;
DROP POLICY IF EXISTS billing_choice_access ON accounts.billing_choices;
CREATE POLICY billing_choice_access ON accounts.billing_choices
 USING(person_id=accounts.actor())
 WITH CHECK(person_id=accounts.actor() AND (organisation_id IS NULL OR accounts.org_manager(organisation_id)));
CREATE POLICY learning_usage_access ON accounts.learning_usage
 USING(person_id=accounts.actor() OR (organisation_id IS NOT NULL AND accounts.org_member(organisation_id)))
 WITH CHECK(person_id=accounts.actor() AND (organisation_id IS NULL OR accounts.org_member(organisation_id)));
-- Removing an identity approval immediately cancels sharing permissions, even when
-- those permissions belong to another person. No document images are stored here.
CREATE OR REPLACE FUNCTION accounts.revoke_identity_sharing() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 BEGIN
 IF OLD.kind='identity' AND OLD.status='approved' AND NEW.status='revoked' THEN
   UPDATE accounts.access_grants SET revoked_at=now() WHERE (owner_id=NEW.person_id OR recipient_id=NEW.person_id) AND revoked_at IS NULL;
 END IF;
 RETURN NEW;
 END $$;
DROP TRIGGER IF EXISTS identity_sharing_revocation ON accounts.verifications;
CREATE TRIGGER identity_sharing_revocation AFTER UPDATE ON accounts.verifications FOR EACH ROW EXECUTE FUNCTION accounts.revoke_identity_sharing();
CREATE OR REPLACE FUNCTION accounts.revoke_internal_membership() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 BEGIN
 UPDATE accounts.relationships SET status='revoked' WHERE organisation_id=OLD.organisation_id AND kind='internal-assessor' AND (initiator_id=OLD.person_id OR recipient_id=OLD.person_id);
 UPDATE accounts.access_grants g SET revoked_at=now() FROM accounts.relationships r WHERE r.id=g.relationship_id AND r.status='revoked' AND g.revoked_at IS NULL;
 RETURN OLD;
 END $$;
DROP TRIGGER IF EXISTS membership_relationship_revocation ON accounts.memberships;
CREATE TRIGGER membership_relationship_revocation AFTER DELETE ON accounts.memberships FOR EACH ROW EXECUTE FUNCTION accounts.revoke_internal_membership();
CREATE OR REPLACE FUNCTION accounts.prune_authentication() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,accounts AS $$
 DELETE FROM accounts.sessions WHERE expires_at<now();
 DELETE FROM accounts.login_attempts WHERE expires_at<now();
$$;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA accounts TO organon_app;
REVOKE UPDATE,DELETE ON accounts.audit_events FROM organon_app;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA accounts FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA accounts TO organon_app;
COMMIT;
