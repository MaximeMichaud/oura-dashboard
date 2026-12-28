-- Optional. Adds one view for Home Assistant and a login that can read nothing else.
-- Run it again to update the view, repair the access or change the password.
-- Commands and removal are in docs/home-assistant.md.
\set ON_ERROR_STOP on
\set QUIET on
-- psql reads the password from the process environment without exposing it in argv.
\set password ''
\getenv password HOME_ASSISTANT_DB_PASSWORD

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

SELECT to_regrole('oura_home_assistant') IS NULL AS new_login,
       :'password' <> '' AS set_password,
       (to_regrole('oura_home_assistant') IS NULL OR :'password' <> '')
           AND :'password' !~ '^[A-Za-z0-9._~-]{16,}$' AS unusable_password \gset

-- Other characters would need escaping in the address given to Home Assistant.
\if :unusable_password
DO $$ BEGIN
    RAISE EXCEPTION 'HOME_ASSISTANT_DB_PASSWORD needs at least 16 characters, using only letters, digits and . _ ~ -';
END $$;
\endif

\if :new_login
CREATE ROLE oura_home_assistant;
COMMENT ON ROLE oura_home_assistant IS 'Oura Dashboard Home Assistant reader';
\endif
ALTER ROLE oura_home_assistant WITH
    LOGIN
    NOSUPERUSER
    NOCREATEDB
    NOCREATEROLE
    NOINHERIT
    NOREPLICATION
    NOBYPASSRLS;
\if :set_password
ALTER ROLE oura_home_assistant PASSWORD :'password';
\endif
ALTER ROLE oura_home_assistant SET default_transaction_read_only = on;
-- An unfinished read would make later schema migrations wait.
ALTER ROLE oura_home_assistant SET idle_in_transaction_session_timeout = '1min';

-- A separate schema keeps the view out of the grants given to the dashboards.
CREATE SCHEMA IF NOT EXISTS home_assistant;
COMMENT ON SCHEMA home_assistant IS 'Oura Dashboard Home Assistant view';

-- This reads the sleep table with the same order as Streamlit. A view on sleep_primary would
-- stop the migrations that rebuild it, and sleep_primary is only refreshed after a whole import.
-- Home Assistant users rely on these names and units. Only add columns, at the end.
CREATE OR REPLACE VIEW home_assistant.latest_night AS
SELECT day,
       sleep_score.score AS sleep_score,
       readiness.score AS readiness_score,
       round(night.total_sleep / 3600.0, 2) AS sleep_hours,
       night.average_hrv AS hrv_ms,
       -- Batches can commit before an import succeeds. Check each reading against
       -- its own collection so other imports need not repeat after a correction.
       (SELECT CASE WHEN count(last_success_at) = 3 AND max(last_success_at) <= now()
                    THEN min(last_success_at) END
        FROM public.sync_log
        JOIN (VALUES ('sleep', night.updated_at),
                     ('daily_sleep', sleep_score.updated_at),
                     ('daily_readiness', readiness.updated_at))
             AS reading(collection, written_at) ON collection = endpoint
        WHERE (written_at IS NULL OR written_at <= last_success_at)
          AND last_error IS NULL
          AND coalesce(consecutive_failures, 0) = 0) AS imported_at,
       -- Shows that PostgreSQL still answers. One value per minute limits Home Assistant's history.
       date_trunc('minute', now()) AS checked_at
FROM (SELECT day, total_sleep, average_hrv, updated_at
      FROM public.sleep
      WHERE type = 'long_sleep'
      ORDER BY day DESC, total_sleep DESC NULLS LAST, id
      LIMIT 1) AS night
LEFT JOIN public.daily_sleep AS sleep_score USING (day)
LEFT JOIN public.daily_readiness AS readiness USING (day);

SELECT format('GRANT CONNECT ON DATABASE %I TO oura_home_assistant', current_database())
\gexec
REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM oura_home_assistant;
GRANT USAGE ON SCHEMA home_assistant TO oura_home_assistant;
GRANT SELECT ON home_assistant.latest_night TO oura_home_assistant;

COMMIT;
\echo Home Assistant can read home_assistant.latest_night as oura_home_assistant.
