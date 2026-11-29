#!/bin/sh
set -eu
psql -v ON_ERROR_STOP=1 --username postgres <<'SQL'
\getenv kcpass KEYCLOAK_DB_PASSWORD
\getenv apppass APP_DB_PASSWORD
\getenv migratepass MIGRATOR_DB_PASSWORD
SELECT format('CREATE ROLE keycloak LOGIN PASSWORD %L', :'kcpass') \gexec
SELECT format('CREATE ROLE organon_migrator LOGIN BYPASSRLS PASSWORD %L', :'migratepass') \gexec
SELECT format('CREATE ROLE organon_app LOGIN PASSWORD %L', :'apppass') \gexec
CREATE DATABASE keycloak OWNER keycloak;
CREATE DATABASE organon OWNER organon_migrator;
SQL
