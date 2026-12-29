-- ═══════════════════════════════════════════════════════════════════════════
--  A database login for the portal that is not the administrator.
--
--  Run as the server administrator, connected to the portal's database, with
--  the new password supplied by psql (never written in a file):
--      psql "...dbname=opal_portal..." -v app_password="$APP_PASSWORD" -f deploy/db-app-login.sql
--
--  The login owns the portal's own tables, because the portal applies its own
--  migrations when it starts. It cannot create logins or databases, change the
--  server, or touch any other database. The administrator keeps full access, so
--  going back = pointing the portal's settings at the old login again.
--  All or nothing, and safe to run again. Rehearsed on a local database only.
-- ═══════════════════════════════════════════════════════════════════════════
\set ON_ERROR_STOP on
BEGIN;
-- Each table is locked for a moment. Stop the portal first; give up rather than hang.
SET LOCAL lock_timeout = '10s';

SELECT NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'opal_app') AS make_login \gset
\if :make_login
CREATE ROLE opal_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD :'app_password';
\else
ALTER ROLE opal_app PASSWORD :'app_password';
\endif

-- The administrator is a member, so it can hand tables over and still use them after.
GRANT opal_app TO CURRENT_USER;
SELECT format('GRANT CONNECT, TEMPORARY ON DATABASE %I TO opal_app', current_database()) \gexec
GRANT USAGE, CREATE ON SCHEMA public TO opal_app;

-- Hand over tables, views, stand-alone sequences, functions and types in the portal's schema.
SELECT format('ALTER %s public.%I OWNER TO opal_app',
              CASE c.relkind WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, c.relname)
  FROM pg_class c
 WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
   AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype IN ('a', 'i', 'e'))
 ORDER BY c.relkind = 'S' \gexec
SELECT format('ALTER ROUTINE %s OWNER TO opal_app', p.oid::regprocedure)
  FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
   AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e') \gexec
SELECT format('ALTER TYPE public.%I OWNER TO opal_app', t.typname)
  FROM pg_type t WHERE t.typnamespace = 'public'::regnamespace AND t.typtype IN ('e', 'd')
   AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_type'::regclass AND d.objid = t.oid AND d.deptype = 'e') \gexec

COMMIT;

-- Every row below should say t.
SELECT 'not an administrator' AS check, NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication) AS ok FROM pg_roles WHERE rolname = 'opal_app'
UNION ALL
SELECT 'owns every portal table', NOT EXISTS (SELECT 1 FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p') AND pg_get_userbyid(relowner) <> 'opal_app');
