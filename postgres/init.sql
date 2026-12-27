-- Oura Dashboard - PostgreSQL Schema
-- All tables are idempotent (IF NOT EXISTS)

BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS sleep (
    id              TEXT PRIMARY KEY,
    day             DATE NOT NULL,
    bedtime_start   TIMESTAMPTZ,
    bedtime_end     TIMESTAMPTZ,
    duration        INTEGER,          -- seconds
    total_sleep     INTEGER,          -- seconds
    awake_time      INTEGER,          -- seconds
    light_sleep     INTEGER,          -- seconds
    deep_sleep      INTEGER,          -- seconds
    rem_sleep       INTEGER,          -- seconds
    restless_periods INTEGER,
    efficiency       INTEGER,         -- percent
    latency         INTEGER,          -- seconds
    type            TEXT,             -- long_sleep, late_nap, rest, sleep
    readiness_score_delta INTEGER,
    average_breath  REAL,
    average_heart_rate REAL,
    average_hrv     REAL,
    lowest_heart_rate INTEGER,
    heart_rate      JSONB,            -- 5-min interval HR
    hrv             JSONB,            -- 5-min interval HRV
    sleep_phase_5_min TEXT,           -- encoded sleep phases string
    movement_30_sec TEXT,             -- 30-sec movement classification (1=no motion, 2=restless, 3=tossing, 4=active)
    sleep_score_delta REAL,
    period          INTEGER,          -- sleep period identifier
    low_battery_alert BOOLEAN,
    updated_at      TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sleep_day ON sleep(day);
CREATE INDEX IF NOT EXISTS idx_sleep_day_type ON sleep(day, type);
-- Replace the old DESC index once to match the primary session ordering.
DO $$ BEGIN
    IF (SELECT indnkeyatts < 4 FROM pg_index WHERE indexrelid = to_regclass('idx_sleep_type_day_total')) THEN
        DROP INDEX idx_sleep_type_day_total;
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_sleep_type_day_total ON sleep(type, day, total_sleep DESC NULLS LAST, id);

ALTER TABLE sleep
    ADD COLUMN IF NOT EXISTS sleep_phase_30_sec TEXT,
    ADD COLUMN IF NOT EXISTS sleep_algorithm_version TEXT,
    ADD COLUMN IF NOT EXISTS sleep_analysis_reason TEXT;

-- Keep awake stages before and after sleep. All three night panels share
-- this half-open time window even when the sampling frequencies differ.
CREATE OR REPLACE FUNCTION sleep_phase_window(bedtime timestamptz, wake timestamptz, fine text, coarse text, sleep_seconds integer)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz, step interval, phases text)
LANGUAGE sql STABLE PARALLEL SAFE AS $$
    WITH timeline AS (
        SELECT seconds * interval '1 second' AS period,
               CASE WHEN wake IS NULL THEN raw
                    ELSE left(raw, ceil(extract(epoch FROM wake - bedtime) / seconds)::int) END AS codes
        FROM (VALUES (fine, 30), (coarse, 300)) AS candidates(raw, seconds)
        WHERE raw ~ '^[1-4]+$' AND bedtime IS NOT NULL AND (wake IS NULL OR wake > bedtime)
    ), windows AS (
        SELECT codes, period, bedtime + length(codes) * period AS stop,
               length(replace(codes, '4', '')) * period AS asleep
        FROM timeline
        WHERE codes ~ '[123]'
    ), coverage AS (
        SELECT codes, period, least(wake, stop) AS last_time,
               asleep - CASE WHEN stop > wake AND right(codes, 1) <> '4'
                             THEN stop - wake ELSE interval '0' END AS measured
        FROM windows
    )
    SELECT bedtime, last_time, period, codes
    FROM coverage
    -- Match Streamlit. Keep both awake ends, counting only sleep towards the reported duration.
    ORDER BY measured + interval '5 minutes' < sleep_seconds * interval '1 second',
             last_time + interval '5 minutes' < wake,
             period
    LIMIT 1;
$$;

-- Oura's HR and HRV samples each carry a start time and interval in seconds.
-- Earlier imports may only have an items array.
CREATE OR REPLACE FUNCTION sleep_samples(series jsonb, bedtime timestamptz, display_zone text)
RETURNS TABLE (sample_time timestamptz, reading double precision)
LANGUAGE sql STABLE PARALLEL SAFE AS $$
    WITH clock AS (
        SELECT CASE
                   WHEN pg_input_is_valid(series->>'timestamp', 'timestamptz') IS NOT TRUE THEN bedtime
                   WHEN series->>'timestamp' ~* '(Z|[T ].*[+-][0-9]{2}(:?[0-9]{2})?)$'
                       THEN (series->>'timestamp')::timestamptz
                   ELSE (series->>'timestamp')::timestamp AT TIME ZONE display_zone
               END AS origin,
               CASE WHEN NOT series ? 'interval' THEN 300
                    WHEN jsonb_typeof(series->'interval') = 'number' AND series->'interval' > '0'::jsonb
                    THEN (series->>'interval')::double precision END AS seconds
    )
    SELECT origin + (item.ordinality - 1) * seconds * interval '1 second',
           CASE WHEN jsonb_typeof(item.value) = 'number' THEN item.value::double precision END
    FROM clock, jsonb_array_elements(
        CASE WHEN jsonb_typeof(series->'items') = 'array' THEN series->'items' END
    ) WITH ORDINALITY AS item;
$$;

CREATE TABLE IF NOT EXISTS daily_sleep (
    day                     DATE PRIMARY KEY,
    score                   INTEGER,
    contributors_deep_sleep INTEGER,
    contributors_efficiency INTEGER,
    contributors_latency    INTEGER,
    contributors_rem_sleep  INTEGER,
    contributors_restfulness INTEGER,
    contributors_timing     INTEGER,
    contributors_total_sleep INTEGER,
    updated_at              TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS daily_readiness (
    day                              DATE PRIMARY KEY,
    score                            INTEGER,
    temperature_deviation            REAL,
    temperature_trend_deviation      REAL,
    contributors_activity_balance    INTEGER,
    contributors_body_temperature    INTEGER,
    contributors_hrv_balance         INTEGER,
    contributors_previous_day_activity INTEGER,
    contributors_previous_night      INTEGER,
    contributors_recovery_index      INTEGER,
    contributors_resting_heart_rate  INTEGER,
    contributors_sleep_balance       INTEGER,
    contributors_sleep_regularity    INTEGER,
    updated_at                       TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS daily_activity (
    day                                  DATE PRIMARY KEY,
    score                                INTEGER,
    active_calories                      INTEGER,
    total_calories                       INTEGER,
    steps                                INTEGER,
    equivalent_walking_distance          INTEGER,  -- meters
    low_activity_time                    INTEGER,  -- seconds
    medium_activity_time                 INTEGER,  -- seconds
    high_activity_time                   INTEGER,  -- seconds
    resting_time                         INTEGER,  -- seconds
    sedentary_time                       INTEGER,  -- seconds
    non_wear_time                        INTEGER,  -- seconds
    average_met_minutes                  REAL,
    high_activity_met_minutes            INTEGER,
    medium_activity_met_minutes          INTEGER,
    low_activity_met_minutes             INTEGER,
    sedentary_met_minutes                INTEGER,
    inactivity_alerts                    INTEGER,
    target_calories                      INTEGER,
    target_meters                        INTEGER,
    meters_to_target                     INTEGER,
    contributors_meet_daily_targets     INTEGER,
    contributors_move_every_hour        INTEGER,
    contributors_recovery_time          INTEGER,
    contributors_stay_active            INTEGER,
    contributors_training_frequency     INTEGER,
    contributors_training_volume        INTEGER,
    updated_at                           TIMESTAMPTZ DEFAULT now()
);

-- Order and timing are optional. Never infer a day of non-wear from missing intervals.
ALTER TABLE daily_activity ADD COLUMN IF NOT EXISTS class_5_min TEXT;
ALTER TABLE daily_activity ADD COLUMN IF NOT EXISTS activity_start TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS daily_spo2 (
    day                         DATE PRIMARY KEY,
    spo2_percentage_average     REAL,
    breathing_disturbance_index REAL,
    updated_at                  TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS daily_stress (
    day                 DATE PRIMARY KEY,
    stress_high         INTEGER,  -- seconds
    recovery_high       INTEGER,  -- seconds
    day_summary         TEXT,     -- restored, normal, stressful
    updated_at          TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS daily_resilience (
    day                         DATE PRIMARY KEY,
    level                       TEXT,     -- limited, adequate, solid, strong, exceptional
    contributors_sleep_recovery REAL,
    contributors_daytime_recovery REAL,
    contributors_stress         REAL,
    updated_at                  TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS daily_cardiovascular_age (
    day                 DATE PRIMARY KEY,
    vascular_age        INTEGER,
    updated_at          TIMESTAMPTZ DEFAULT now()
);
ALTER TABLE daily_cardiovascular_age ADD COLUMN IF NOT EXISTS pulse_wave_velocity REAL; -- m/s
ALTER TABLE daily_cardiovascular_age ADD COLUMN IF NOT EXISTS algorithm_version TEXT;

CREATE TABLE IF NOT EXISTS daily_vo2_max (
    day                 DATE PRIMARY KEY,
    vo2_max             REAL,
    updated_at          TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS workout (
    id              TEXT PRIMARY KEY,
    day             DATE NOT NULL,
    activity        TEXT,
    calories        REAL,
    distance        REAL,             -- meters
    start_datetime  TIMESTAMPTZ,
    end_datetime    TIMESTAMPTZ,
    intensity       TEXT,             -- easy, moderate, hard
    label           TEXT,
    source          TEXT,             -- manual, autodetected, confirmed, workout_heart_rate
    updated_at      TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_workout_day ON workout(day);

CREATE TABLE IF NOT EXISTS sleep_time (
    id                      TEXT PRIMARY KEY,
    day                     DATE NOT NULL,
    optimal_bedtime_start   INTEGER,  -- seconds offset from midnight (negative = before midnight)
    optimal_bedtime_end     INTEGER,  -- seconds offset from midnight
    optimal_bedtime_tz      INTEGER,  -- timezone offset in seconds
    recommendation          TEXT,     -- improve_efficiency, earlier_bedtime, later_bedtime, etc.
    status                  TEXT,     -- not_enough_nights, optimal_found, etc.
    updated_at              TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sleep_time_day ON sleep_time(day);

CREATE TABLE IF NOT EXISTS heartrate (
    timestamp           TIMESTAMPTZ PRIMARY KEY,
    producer_timestamp  BIGINT,
    timestamp_unix      BIGINT,
    bpm                 INTEGER NOT NULL,
    source              TEXT NOT NULL,
    updated_at          TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_heartrate_source_time ON heartrate(source, timestamp DESC);

CREATE TABLE IF NOT EXISTS ring_battery_level (
    timestamp           TIMESTAMPTZ PRIMARY KEY,
    producer_timestamp  BIGINT,
    timestamp_unix      BIGINT,
    charging            BOOLEAN,
    in_charger          BOOLEAN,
    level               INTEGER NOT NULL,
    updated_at          TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ring_battery_time ON ring_battery_level(timestamp DESC);

CREATE TABLE IF NOT EXISTS ring_configuration (
    id                  TEXT PRIMARY KEY,
    color               TEXT,
    design              TEXT,
    firmware_version    TEXT,
    hardware_type       TEXT,
    set_up_at           TIMESTAMPTZ,
    size                INTEGER,
    updated_at          TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS session (
    id                      TEXT PRIMARY KEY,
    day                     DATE NOT NULL,
    start_datetime          TIMESTAMPTZ,
    end_datetime            TIMESTAMPTZ,
    type                    TEXT,
    mood                    TEXT,
    heart_rate              JSONB,
    heart_rate_variability  JSONB,
    motion_count            JSONB,
    updated_at              TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_session_day ON session(day DESC);

CREATE TABLE IF NOT EXISTS tag (
    id          TEXT PRIMARY KEY,
    day         DATE NOT NULL,
    timestamp   TIMESTAMPTZ,
    text        TEXT,
    tags        JSONB,
    updated_at  TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tag_day ON tag(day DESC);

CREATE TABLE IF NOT EXISTS enhanced_tag (
    id              TEXT PRIMARY KEY,
    tag_type_code   TEXT,
    start_time      TIMESTAMPTZ,
    end_time        TIMESTAMPTZ,
    start_day       DATE NOT NULL,
    end_day         DATE,
    comment         TEXT,
    custom_name     TEXT,
    updated_at      TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_enhanced_tag_day ON enhanced_tag(start_day DESC);

CREATE TABLE IF NOT EXISTS rest_mode_period (
    id          TEXT PRIMARY KEY,
    start_day   DATE NOT NULL,
    end_day     DATE,
    start_time  TIMESTAMPTZ,
    end_time    TIMESTAMPTZ,
    episodes    JSONB,
    updated_at  TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_rest_mode_start_day ON rest_mode_period(start_day DESC);

CREATE TABLE IF NOT EXISTS personal_info (
    id              TEXT PRIMARY KEY,
    age             INTEGER,
    weight          REAL,
    height          REAL,
    biological_sex  TEXT,
    updated_at      TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE IF NOT EXISTS oauth_token_state (
    provider            TEXT PRIMARY KEY,
    encrypted_payload   BYTEA NOT NULL,
    updated_at          TIMESTAMPTZ DEFAULT now()
);

DO $$ BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'heartrate' AND column_name = 'producer_timestamp'
          AND data_type = 'timestamp with time zone'
    ) THEN
        ALTER TABLE heartrate ALTER COLUMN producer_timestamp TYPE BIGINT
            USING (EXTRACT(epoch FROM producer_timestamp) * 1000)::BIGINT;
    END IF;
END $$;

DO $$ BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'ring_battery_level' AND column_name = 'producer_timestamp'
          AND data_type = 'timestamp with time zone'
    ) THEN
        ALTER TABLE ring_battery_level ALTER COLUMN producer_timestamp TYPE BIGINT
            USING (EXTRACT(epoch FROM producer_timestamp) * 1000)::BIGINT;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS sync_log (
    endpoint            TEXT PRIMARY KEY,
    last_sync_date      DATE,
    record_count        INTEGER DEFAULT 0,
    updated_at          TIMESTAMPTZ DEFAULT now(),
    last_error          TEXT,
    consecutive_failures INTEGER DEFAULT 0,
    last_success_at     TIMESTAMPTZ
);

-- Sync history: one row per sync attempt for debugging
CREATE TABLE IF NOT EXISTS sync_history (
    id              SERIAL PRIMARY KEY,
    endpoint        TEXT NOT NULL,
    synced_at       TIMESTAMPTZ DEFAULT now(),
    record_count    INTEGER,
    duration_seconds REAL,
    status          TEXT NOT NULL,  -- success, error
    error_message   TEXT
);
CREATE INDEX IF NOT EXISTS idx_sync_history_endpoint_time ON sync_history(endpoint, synced_at DESC);

-- PostgreSQL cannot replace a materialized view's query in place.
DO $$
DECLARE
    restore_grafana_select boolean;
    dependencies text;
BEGIN
    IF pg_get_viewdef(to_regclass('sleep_primary')) ~ 'total_sleep DESC( NULLS LAST)?;$' THEN
        restore_grafana_select := has_table_privilege(to_regrole('oura_grafana'), 'sleep_primary', 'SELECT');
        BEGIN
            DROP MATERIALIZED VIEW sleep_primary;
        EXCEPTION WHEN dependent_objects_still_exist THEN
            GET STACKED DIAGNOSTICS dependencies = PG_EXCEPTION_DETAIL;
            RAISE EXCEPTION 'Cannot upgrade sleep_primary while other objects depend on it'
                USING ERRCODE = SQLSTATE, DETAIL = dependencies,
                      HINT = 'Save the dependent definitions and grants, remove those objects, retry the migration, then recreate them.';
        END;
    END IF;

    CREATE MATERIALIZED VIEW IF NOT EXISTS sleep_primary AS
    SELECT DISTINCT ON (day) *
    FROM sleep
    WHERE type = 'long_sleep'
    ORDER BY day, total_sleep DESC NULLS LAST, id;

    IF restore_grafana_select THEN
        GRANT SELECT ON sleep_primary TO oura_grafana;
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_sleep_primary_day ON sleep_primary(day);

-- CHECK constraints (idempotent via DO block for existing databases)
DO $$ BEGIN
    ALTER TABLE sleep ADD CONSTRAINT chk_sleep_type
        CHECK (type IN ('long_sleep', 'late_nap', 'rest', 'sleep', 'deleted'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    ALTER TABLE sleep ADD CONSTRAINT chk_sleep_efficiency
        CHECK (efficiency BETWEEN 0 AND 100);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    ALTER TABLE daily_sleep ADD CONSTRAINT chk_daily_sleep_score
        CHECK (score BETWEEN 0 AND 100);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    ALTER TABLE daily_readiness ADD CONSTRAINT chk_daily_readiness_score
        CHECK (score BETWEEN 0 AND 100);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    ALTER TABLE daily_activity ADD CONSTRAINT chk_daily_activity_score
        CHECK (score BETWEEN 0 AND 100);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    ALTER TABLE daily_resilience ADD CONSTRAINT chk_resilience_level
        CHECK (level IN ('limited', 'adequate', 'solid', 'strong', 'exceptional'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
    ALTER TABLE daily_stress ADD CONSTRAINT chk_stress_day_summary
        CHECK (day_summary IS NULL OR day_summary IN ('restored', 'normal', 'stressful'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- Add new columns to sync_log for existing databases (idempotent)
DO $$ BEGIN
    ALTER TABLE sync_log ADD COLUMN last_error TEXT;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
    ALTER TABLE sync_log ADD COLUMN consecutive_failures INTEGER DEFAULT 0;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

DO $$ BEGIN
    ALTER TABLE sync_log ADD COLUMN last_success_at TIMESTAMPTZ;
EXCEPTION WHEN duplicate_column THEN NULL;
END $$;

-- Make last_sync_date nullable for existing databases (new sync_log rows may start without a date)
ALTER TABLE sync_log ALTER COLUMN last_sync_date DROP NOT NULL;

COMMIT;
