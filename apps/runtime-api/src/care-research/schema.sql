BEGIN;
CREATE SCHEMA IF NOT EXISTS care_research;
REVOKE ALL ON SCHEMA care_research FROM PUBLIC;
GRANT USAGE ON SCHEMA care_research TO organon_app;
CREATE TABLE IF NOT EXISTS care_research.pages (
  requested_url text PRIMARY KEY,
  url text NOT NULL,
  title text NOT NULL,
  text text NOT NULL,
  fetched_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON care_research.pages TO organon_app;
COMMIT;
