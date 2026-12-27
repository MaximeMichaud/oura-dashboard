-- Removes what install.sql added. Readings and the dashboards' access stay as they are.
-- It is safe to run more than once. See docs/home-assistant.md.
\set ON_ERROR_STOP on
\set QUIET on

BEGIN;
SET LOCAL client_min_messages = warning;

-- The login is shared by the entire cluster. Leave objects of other installations alone.
DO $$
BEGIN
    IF to_regrole('oura_home_assistant') IS NOT NULL AND
       shobj_description(to_regrole('oura_home_assistant'), 'pg_authid') IS DISTINCT FROM 'Oura Dashboard Home Assistant reader' THEN
        RAISE EXCEPTION 'The login oura_home_assistant is already in use by another application';
    END IF;
    IF to_regnamespace('home_assistant') IS NOT NULL AND
       obj_description(to_regnamespace('home_assistant'), 'pg_namespace') IS DISTINCT FROM 'Oura Dashboard Home Assistant view' THEN
        RAISE EXCEPTION 'The schema home_assistant is already in use by another application';
    END IF;
END $$;

-- Without CASCADE, PostgreSQL refuses and lists any object of your own that depends on these.
DROP VIEW IF EXISTS home_assistant.latest_night;
DROP SCHEMA IF EXISTS home_assistant;

SELECT format('REVOKE ALL PRIVILEGES ON DATABASE %I FROM oura_home_assistant', current_database())
WHERE to_regrole('oura_home_assistant') IS NOT NULL
\gexec

-- Logins belong to the whole server. Another database, such as a restored copy, can still use this one.
DO $$
DECLARE
    remaining text;
BEGIN
    DROP ROLE IF EXISTS oura_home_assistant;
EXCEPTION WHEN dependent_objects_still_exist THEN
    GET STACKED DIAGNOSTICS remaining = PG_EXCEPTION_DETAIL;
    RAISE WARNING 'The view is removed, but the login oura_home_assistant is still used elsewhere'
        USING DETAIL = remaining;
END $$;

COMMIT;
\echo The Home Assistant view is removed from this database.
