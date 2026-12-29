"""PostgreSQL data provider - reads from the existing oura database."""

from __future__ import annotations

import os
from datetime import date, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import pandas as pd
from components.db import get_engine, query_df

import streamlit as st
from data import ring
from data.daily_export import read_daily
from data.heart_rate import HeartRateData, chart_interval, local_day_start, nightly_hrv
from data.periods import read_dates


def _display_timezone() -> str:
    """Sidebar timezone, then USER_TIMEZONE, then UTC. Invalid names fall back to UTC."""
    raw = st.session_state.get("user_timezone") or os.environ.get("USER_TIMEZONE") or "UTC"
    try:
        ZoneInfo(str(raw))
    except (ZoneInfoNotFoundError, TypeError, ValueError):
        return "UTC"
    return str(raw)


_LOCAL_TIMESTAMP_RANGE = "timestamp >= :first_sample AND timestamp < :next_day"


def _sample_bounds(start: date, end: date, display_timezone: str) -> dict:
    # PostgreSQL resolves an ambiguous local midnight to its second occurrence.
    # Give it the same UTC bounds as the API and keep the timestamp index usable.
    zone = ZoneInfo(display_timezone)
    return {
        "first_sample": local_day_start(start, zone),
        "next_day": local_day_start(end + timedelta(days=1), zone),
        "tz": display_timezone,
    }


def _query_samples(sql: str, params: dict) -> pd.DataFrame:
    """Return sample timestamps in UTC, as the API does, whatever the timezone of the database session."""
    frame = query_df(sql, params)
    # pandas leaves plain Python datetimes when the session's UTC offset changes within the range.
    frame["timestamp"] = pd.to_datetime(frame["timestamp"], utc=True)
    return frame


def _cached_read(ttl=300):
    """Share results only across page views of the same database revision."""
    return st.cache_data(
        ttl=ttl,
        show_spinner=False,
        max_entries=32,
        hash_funcs={f"{__name__}.PostgresProvider": lambda provider: provider._revision},
    )


class PostgresProvider:
    """Reads data from PostgreSQL (same DB as Grafana)."""

    _revision = None

    def test_connection(self):
        # This probe already runs on every page. Ingestion commits the sync
        # log per collection, then refreshes sleep_primary in a separate step.
        from sqlalchemy import text

        with get_engine().connect() as conn:
            row = conn.execute(
                text("SELECT (SELECT max(updated_at) FROM sync_log), (SELECT max(updated_at) FROM sleep_primary)")
            ).one()
        self._revision = (*row, st.session_state.get("postgres_refresh"))

    @_cached_read()
    def first_recorded_day(self, timezone_name: str) -> date | None:
        """Find the start of locally stored history without scanning high-frequency samples."""
        result = query_df(
            """
            SELECT LEAST(
                (SELECT min(day) FROM sleep),
                (SELECT min(day) FROM daily_sleep),
                (SELECT min(day) FROM daily_readiness),
                (SELECT min(day) FROM daily_activity),
                (SELECT min(day) FROM daily_spo2),
                (SELECT min(day) FROM daily_stress),
                (SELECT min(day) FROM daily_resilience),
                (SELECT min(day) FROM daily_cardiovascular_age),
                (SELECT min(day) FROM daily_vo2_max),
                (SELECT min(day) FROM workout),
                (SELECT min(day) FROM sleep_time),
                (SELECT min(day) FROM session),
                (SELECT min(day) FROM tag),
                (SELECT min(start_day) FROM enhanced_tag),
                (SELECT min(start_day) FROM rest_mode_period),
                (SELECT (min(timestamp) AT TIME ZONE :tz)::date FROM heartrate),
                (SELECT (min(timestamp) AT TIME ZONE :tz)::date FROM ring_battery_level)
            ) AS first_day
            """,
            {"tz": timezone_name},
        )
        day = result.iloc[0]["first_day"]
        return pd.Timestamp(day).date() if pd.notna(day) else None

    # ------------------------------------------------------------------
    # Latest single values
    # ------------------------------------------------------------------
    @_cached_read()
    def latest_scores(self, end_date: date) -> dict:
        """Latest usable daily scores for the stat cards, each with the day it was recorded."""
        # Reading the optional key from the row also works before the algorithm_version migration.
        sql = """
        SELECT
            sleep.score AS sleep_score,
            sleep.day AS sleep_score_day,
            readiness.score AS readiness_score,
            readiness.day AS readiness_score_day,
            calories.active_calories AS active_cal,
            calories.day AS active_cal_day,
            walking.steps,
            walking.day AS steps_day,
            stress.day_summary AS stress_summary,
            stress.day AS stress_summary_day,
            resilience.level AS resilience_level,
            resilience.day AS resilience_level_day,
            oxygen.spo2_percentage_average AS spo2,
            oxygen.day AS spo2_day,
            age.vascular_age AS cardio_age,
            age.day AS cardio_age_day,
            to_jsonb(age)->>'algorithm_version' AS cardio_age_algorithm_version,
            pwv.pulse_wave_velocity,
            pwv.day AS pulse_wave_velocity_day,
            to_jsonb(pwv)->>'algorithm_version' AS pulse_wave_velocity_algorithm_version,
            vo2.vo2_max,
            vo2.day AS vo2_max_day,
            (SELECT MAX(vo2_max) FROM daily_vo2_max WHERE day <= :end) AS vo2_max_pb
        FROM (SELECT CAST(:end AS date) AS day) AS cutoff
        LEFT JOIN LATERAL (
            SELECT day, score FROM daily_sleep
            WHERE score IS NOT NULL AND day <= cutoff.day ORDER BY day DESC LIMIT 1
        ) AS sleep ON TRUE
        LEFT JOIN LATERAL (
            SELECT day, score FROM daily_readiness
            WHERE score IS NOT NULL AND day <= cutoff.day ORDER BY day DESC LIMIT 1
        ) AS readiness ON TRUE
        LEFT JOIN LATERAL (
            SELECT day, active_calories FROM daily_activity
            WHERE active_calories IS NOT NULL AND day <= cutoff.day ORDER BY day DESC LIMIT 1
        ) AS calories ON TRUE
        LEFT JOIN LATERAL (
            SELECT day, steps FROM daily_activity
            WHERE steps IS NOT NULL AND day <= cutoff.day ORDER BY day DESC LIMIT 1
        ) AS walking ON TRUE
        LEFT JOIN LATERAL (
            SELECT day, day_summary FROM daily_stress
            WHERE day_summary IS NOT NULL AND day_summary <> '' AND day <= cutoff.day ORDER BY day DESC LIMIT 1
        ) AS stress ON TRUE
        LEFT JOIN LATERAL (
            SELECT day, level FROM daily_resilience
            WHERE level IS NOT NULL AND level <> '' AND day <= cutoff.day ORDER BY day DESC LIMIT 1
        ) AS resilience ON TRUE
        LEFT JOIN LATERAL (
            SELECT day, spo2_percentage_average FROM daily_spo2
            WHERE spo2_percentage_average > 0 AND day <= cutoff.day ORDER BY day DESC LIMIT 1
        ) AS oxygen ON TRUE
        LEFT JOIN LATERAL (
            SELECT * FROM daily_cardiovascular_age
            WHERE vascular_age IS NOT NULL AND day <= cutoff.day ORDER BY day DESC LIMIT 1
        ) AS age ON TRUE
        LEFT JOIN LATERAL (
            SELECT * FROM daily_cardiovascular_age
            WHERE pulse_wave_velocity IS NOT NULL AND day <= cutoff.day ORDER BY day DESC LIMIT 1
        ) AS pwv ON TRUE
        LEFT JOIN LATERAL (
            SELECT day, vo2_max FROM daily_vo2_max
            WHERE vo2_max IS NOT NULL AND day <= cutoff.day ORDER BY day DESC LIMIT 1
        ) AS vo2 ON TRUE
        """
        df = query_df(sql, {"end": end_date})
        return df.iloc[0].to_dict() if not df.empty else {}

    # ------------------------------------------------------------------
    # Time-filtered trends
    # ------------------------------------------------------------------
    @_cached_read()
    def daily_export(self, start: date, end: date, columns: tuple[str, ...]) -> list[dict]:
        with get_engine().connect() as connection, connection.connection.cursor() as cursor:
            return read_daily(cursor, start, end, columns)

    @_cached_read()
    def period_readings(self, start: date, end: date) -> list[dict]:
        with get_engine().connect() as connection, connection.connection.cursor() as cursor:
            return read_dates(cursor, start, end)

    @_cached_read()
    def scores_trend(self, start: date, end: date, *, include_steps: bool = True) -> pd.DataFrame:
        steps = ", a.steps" if include_steps else ""
        activity = "FULL OUTER JOIN daily_activity a USING (day)" if include_steps else ""
        return query_df(
            f"""
            SELECT day, s.score AS sleep_score, r.score AS readiness_score{steps}
            FROM daily_sleep s
            FULL OUTER JOIN daily_readiness r USING (day)
            {activity}
            WHERE day >= :start AND day <= :end
            ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def sleep_duration_breakdown(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, total_sleep,
                   deep_sleep / 3600.0 AS deep,
                   light_sleep / 3600.0 AS light,
                   rem_sleep / 3600.0 AS rem,
                   awake_time / 3600.0 AS awake
            FROM sleep_primary
            WHERE day >= :start AND day <= :end
            ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def sleep_contributors_latest(self, end_date: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT contributors_deep_sleep AS "Deep Sleep",
                   contributors_efficiency AS "Efficiency",
                   contributors_latency AS "Latency",
                   contributors_rem_sleep AS "REM Sleep",
                   contributors_restfulness AS "Restfulness",
                   contributors_timing AS "Timing",
                   contributors_total_sleep AS "Total Sleep"
            FROM daily_sleep
            WHERE day <= :end
            ORDER BY day DESC LIMIT 1
        """,
            {"end": end_date},
        )

    @_cached_read()
    def steps_30d(self, end_date: date) -> pd.DataFrame:
        from datetime import timedelta

        start = end_date - timedelta(days=30)
        return query_df(
            """
            SELECT day, steps FROM daily_activity
            WHERE day >= :start AND day <= :end ORDER BY day
        """,
            {"start": start, "end": end_date},
        )

    @_cached_read()
    def primary_sleep_ends(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            "SELECT day, bedtime_end FROM sleep_primary WHERE day BETWEEN :start AND :end ORDER BY day",
            {"start": start, "end": end},
        )

    @_cached_read()
    def sleep_schedule(self, start: date, end: date) -> pd.DataFrame:
        """Main sleeps with the start of their samples, whose text may keep the UTC offset that TIMESTAMPTZ drops."""
        return query_df(
            """
            SELECT day, bedtime_start, bedtime_end,
                   COALESCE(heart_rate->>'timestamp', hrv->>'timestamp') AS recorded_start
            FROM sleep_primary
            WHERE day BETWEEN :start AND :end ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def spo2_trend(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, NULLIF(spo2_percentage_average, 0) AS spo2
            FROM daily_spo2 WHERE day >= :start AND day <= :end ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def hrv_vs_readiness(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT dr.day, CASE WHEN sp.average_hrv > 0 THEN sp.average_hrv END AS hrv, dr.score AS readiness
            FROM daily_readiness dr
            LEFT JOIN sleep_primary sp ON sp.day = dr.day - 1
            WHERE dr.day >= :start AND dr.day <= :end
            ORDER BY dr.day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def weekly_trends(self, start: date, end: date, *, end_complete: bool = False) -> dict[str, pd.DataFrame]:
        """Weekly averages and counts. Leave unfinished days out of step totals."""
        result = {}
        for table, col, alias, until in [
            ("daily_sleep", "score", "sleep", "<="),
            ("daily_readiness", "score", "readiness", "<="),
            ("daily_activity", "steps", "steps", "<=" if end_complete else "<"),
        ]:
            result[alias] = query_df(
                f"""
                SELECT date_trunc('week', day::timestamp) AS week,
                       AVG({col})::float8 AS value, COUNT({col}) AS days
                FROM {table}
                WHERE day >= :start AND day {until} :end
                GROUP BY 1 ORDER BY 1
            """,
                {"start": start, "end": end},
            )
        result["hrv"] = query_df(
            """
            SELECT date_trunc('week', day::timestamp) AS week,
                   (AVG(average_hrv) FILTER (WHERE average_hrv > 0))::float8 AS value,
                   COUNT(*) FILTER (WHERE average_hrv > 0) AS days
            FROM sleep_primary
            WHERE day >= :start AND day <= :end
            GROUP BY 1 ORDER BY 1
        """,
            {"start": start, "end": end},
        )
        return result

    @_cached_read(ttl=60)
    def sync_status(self) -> pd.DataFrame:
        return query_df("""
            SELECT endpoint, last_sync_date, updated_at, last_success_at, last_error, consecutive_failures,
                   CASE
                       WHEN last_success_at > now() THEN 'Check clock'
                       WHEN consecutive_failures > 0 OR last_error IS NOT NULL THEN 'Error'
                       WHEN last_success_at IS NULL THEN 'Never synced'
                       WHEN now() - last_success_at <= interval '2 hours' THEN 'Fresh'
                       ELSE 'Stale'
                   END AS status
            FROM sync_log ORDER BY endpoint
        """)

    # ------------------------------------------------------------------
    # Sleep page
    # ------------------------------------------------------------------
    @_cached_read()
    def latest_sleep_episode(self, start: date, end: date) -> dict | None:
        frame = query_df(
            """
            SELECT type, bedtime_start, bedtime_end FROM sleep
            WHERE day BETWEEN :start AND :end AND bedtime_start IS NOT NULL
              AND type IN ('long_sleep', 'late_nap', 'sleep')
            ORDER BY bedtime_start DESC, id LIMIT 1
            """,
            {"start": start, "end": end},
        )
        return frame.iloc[0].to_dict() if not frame.empty else None

    @_cached_read()
    def available_nights(self, start: date, end: date, *, measured_only: bool = False) -> list[date]:
        if measured_only:
            # Use the same primary night and duration limits as the annual report.
            sql = """
                SELECT day FROM sleep_primary
                WHERE day BETWEEN :start AND :end AND total_sleep BETWEEN 1 AND 86400
                ORDER BY day DESC
            """
        else:
            sql = """
                SELECT DISTINCT day FROM sleep
                WHERE type = 'long_sleep' AND day BETWEEN :start AND :end
                ORDER BY day DESC
            """
        df = query_df(sql, {"start": start, "end": end})
        return df["day"].tolist()

    @_cached_read()
    def sleep_session(self, night: date) -> dict | None:
        df = query_df(
            """
            SELECT * FROM sleep
            WHERE type = 'long_sleep' AND day = :night
            ORDER BY total_sleep DESC NULLS LAST, id LIMIT 1
        """,
            {"night": night},
        )
        if df.empty:
            return None
        session = df.iloc[0].to_dict()
        session["average_hrv"] = nightly_hrv(session.get("average_hrv"))
        return session

    @_cached_read()
    def sleep_phases_pie(self, night: date) -> dict:
        df = query_df(
            """
            SELECT deep_sleep/60.0 AS deep, light_sleep/60.0 AS light,
                   rem_sleep/60.0 AS rem, awake_time/60.0 AS awake
            FROM sleep WHERE type='long_sleep' AND day = :night
            ORDER BY total_sleep DESC NULLS LAST, id LIMIT 1
        """,
            {"night": night},
        )
        return df.iloc[0].to_dict() if not df.empty else {}

    @_cached_read()
    def sleep_phases_stacked(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day,
                   deep_sleep / 3600.0 AS deep,
                   light_sleep / 3600.0 AS light,
                   rem_sleep / 3600.0 AS rem,
                   awake_time / 3600.0 AS awake
            FROM sleep_primary
            WHERE day >= :start AND day <= :end
            ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def sleep_hrv_trend(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, CASE WHEN average_hrv > 0 THEN average_hrv END AS hrv
            FROM sleep_primary
            WHERE day >= :start AND day <= :end
            ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def sleep_resting_hr_trend(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, lowest_heart_rate AS hr
            FROM sleep_primary
            WHERE day >= :start AND day <= :end
            ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def sleep_efficiency_trend(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, efficiency
            FROM sleep_primary
            WHERE day >= :start AND day <= :end
            ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def sleep_contributors_table(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day::text AS "Date", score AS "Score",
                   contributors_deep_sleep AS "Deep Sleep",
                   contributors_efficiency AS "Efficiency",
                   contributors_latency AS "Latency",
                   contributors_rem_sleep AS "REM Sleep",
                   contributors_restfulness AS "Restfulness",
                   contributors_timing AS "Timing",
                   contributors_total_sleep AS "Total Sleep"
            FROM daily_sleep
            WHERE day >= :start AND day <= :end
            ORDER BY day DESC
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def sleep_latency_trend(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, latency / 60.0 AS latency_min
            FROM sleep_primary
            WHERE day >= :start AND day <= :end
            ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def sleep_breathing_trend(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, average_breath AS breath
            FROM sleep_primary
            WHERE day >= :start AND day <= :end
            ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def optimal_bedtime(self, end_date: date) -> dict:
        df = query_df(
            """
            SELECT day, optimal_bedtime_start, optimal_bedtime_end, recommendation
            FROM sleep_time WHERE day <= :end ORDER BY day DESC LIMIT 1
        """,
            {"end": end_date},
        )
        return df.iloc[0].to_dict() if not df.empty else {}

    @_cached_read()
    def nap_frequency(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, count(*) AS naps
            FROM sleep WHERE type IN ('late_nap', 'sleep')
            AND day >= :start AND day <= :end
            GROUP BY day ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def sleep_episodes(self, start: date, end: date) -> pd.DataFrame:
        """Every stored episode with its type, rest and deleted ones included. data.sleep_totals decides what counts."""
        return query_df(
            """
            SELECT id, day, type, bedtime_start, bedtime_end, total_sleep
            FROM sleep
            WHERE day BETWEEN :start AND :end ORDER BY day, bedtime_start, id
        """,
            {"start": start, "end": end},
        )

    # ------------------------------------------------------------------
    # Readiness page
    # ------------------------------------------------------------------
    @_cached_read()
    def readiness_latest(self, end_date: date) -> dict:
        """Latest score, temperature deviation and contributors, each with its own day."""
        df = query_df(
            """
            SELECT scored.score, scored.day AS score_day,
                   temperature.temperature_deviation, temperature.day AS temperature_deviation_day,
                   detail.contributors_activity_balance AS "Activity Balance",
                   detail.contributors_body_temperature AS "Body Temp",
                   detail.contributors_hrv_balance AS "HRV Balance",
                   detail.contributors_previous_day_activity AS "Prev Day Activity",
                   detail.contributors_previous_night AS "Previous Night",
                   detail.contributors_recovery_index AS "Recovery Index",
                   detail.contributors_resting_heart_rate AS "Resting HR",
                   detail.contributors_sleep_balance AS "Sleep Balance",
                   detail.contributors_sleep_regularity AS "Sleep Regularity",
                   detail.day AS contributors_day
            FROM (SELECT CAST(:end AS date) AS day) AS cutoff
            LEFT JOIN LATERAL (
                SELECT day, score FROM daily_readiness
                WHERE score IS NOT NULL AND day <= cutoff.day ORDER BY day DESC LIMIT 1
            ) AS scored ON TRUE
            LEFT JOIN LATERAL (
                SELECT day, temperature_deviation FROM daily_readiness
                WHERE temperature_deviation IS NOT NULL AND day <= cutoff.day ORDER BY day DESC LIMIT 1
            ) AS temperature ON TRUE
            LEFT JOIN LATERAL (
                SELECT * FROM daily_readiness
                WHERE num_nonnulls(
                    contributors_activity_balance, contributors_body_temperature, contributors_hrv_balance,
                    contributors_previous_day_activity, contributors_previous_night, contributors_recovery_index,
                    contributors_resting_heart_rate, contributors_sleep_balance, contributors_sleep_regularity
                ) > 0 AND day <= cutoff.day ORDER BY day DESC LIMIT 1
            ) AS detail ON TRUE
        """,
            {"end": end_date},
        )
        return df.iloc[0].to_dict() if not df.empty else {}

    @_cached_read()
    def readiness_trend(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, score FROM daily_readiness
            WHERE day >= :start AND day <= :end ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def readiness_contributors_trend(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, score,
                   contributors_activity_balance AS "Activity Balance",
                   contributors_body_temperature AS "Body Temp",
                   contributors_previous_day_activity AS "Prev Day Activity",
                   contributors_previous_night AS "Previous Night",
                   contributors_hrv_balance AS "HRV Balance",
                   contributors_sleep_balance AS "Sleep Balance",
                   contributors_recovery_index AS "Recovery Index",
                   contributors_resting_heart_rate AS "Resting HR",
                   contributors_sleep_regularity AS "Sleep Regularity"
            FROM daily_readiness
            WHERE day >= :start AND day <= :end ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def readiness_temp_trend(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, temperature_deviation AS temp
            FROM daily_readiness
            WHERE day >= :start AND day <= :end ORDER BY day
        """,
            {"start": start, "end": end},
        )

    # ------------------------------------------------------------------
    # Activity page
    # ------------------------------------------------------------------
    @_cached_read()
    def activity_latest(self, end_date: date) -> dict:
        df = query_df(
            """
            SELECT latest.day, rating.score, rating.day AS score_day,
                   active.active_calories, active.day AS active_calories_day,
                   total.total_calories, total.day AS total_calories_day,
                   movement.steps, movement.day AS steps_day,
                   distance.equivalent_walking_distance / 1000.0 AS distance_km, distance.day AS distance_km_day,
                   latest.high_activity_time / 3600.0 AS high_h,
                   latest.medium_activity_time / 3600.0 AS medium_h,
                   latest.low_activity_time / 3600.0 AS low_h,
                   latest.sedentary_time / 3600.0 AS sedentary_h,
                   latest.resting_time / 3600.0 AS resting_h,
                   latest.non_wear_time, latest.average_met_minutes, latest.target_calories, latest.target_meters,
                   detail.day AS contributors_day,
                   detail.contributors_meet_daily_targets AS "Daily Targets",
                   detail.contributors_move_every_hour AS "Move Hourly",
                   detail.contributors_recovery_time AS "Recovery Time",
                   detail.contributors_stay_active AS "Stay Active",
                   detail.contributors_training_frequency AS "Training Freq",
                   detail.contributors_training_volume AS "Training Volume"
            FROM (SELECT * FROM daily_activity WHERE day <= :end ORDER BY day DESC LIMIT 1) AS latest
            LEFT JOIN LATERAL (
                SELECT day, score FROM daily_activity WHERE day <= latest.day AND score > 0
                ORDER BY day DESC LIMIT 1
            ) AS rating ON TRUE
            LEFT JOIN LATERAL (
                SELECT day, active_calories FROM daily_activity WHERE day <= latest.day AND active_calories IS NOT NULL
                ORDER BY day DESC LIMIT 1
            ) AS active ON TRUE
            LEFT JOIN LATERAL (
                SELECT day, total_calories FROM daily_activity WHERE day <= latest.day AND total_calories IS NOT NULL
                ORDER BY day DESC LIMIT 1
            ) AS total ON TRUE
            LEFT JOIN LATERAL (
                SELECT day, steps FROM daily_activity WHERE day <= latest.day AND steps IS NOT NULL
                ORDER BY day DESC LIMIT 1
            ) AS movement ON TRUE
            LEFT JOIN LATERAL (
                SELECT day, equivalent_walking_distance FROM daily_activity
                WHERE day <= latest.day AND equivalent_walking_distance IS NOT NULL ORDER BY day DESC LIMIT 1
            ) AS distance ON TRUE
            LEFT JOIN LATERAL (
                SELECT * FROM daily_activity WHERE day <= latest.day AND num_nonnulls(
                    contributors_meet_daily_targets, contributors_move_every_hour, contributors_recovery_time,
                    contributors_stay_active, contributors_training_frequency, contributors_training_volume
                ) > 0 ORDER BY day DESC LIMIT 1
            ) AS detail ON TRUE
        """,
            {"end": end_date},
        )
        return df.iloc[0].to_dict() if not df.empty else {}

    @_cached_read()
    def activity_intervals(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, activity_start, class_5_min FROM daily_activity
            WHERE day BETWEEN :start AND :end ORDER BY day DESC
            """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def activity_trend(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, active_calories, total_calories, steps, non_wear_time,
                   NULLIF(score, 0) AS score,
                   equivalent_walking_distance / 1000.0 AS distance_km,
                   average_met_minutes AS met,
                   target_calories, target_meters
            FROM daily_activity
            WHERE day >= :start AND day <= :end ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def workouts(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, activity, calories, distance,
                   start_datetime, end_datetime, intensity, source
            FROM workout
            WHERE day >= :start AND day <= :end
            ORDER BY day DESC, start_datetime DESC
        """,
            {"start": start, "end": end},
        )

    # ------------------------------------------------------------------
    # Body page
    # ------------------------------------------------------------------
    @_cached_read()
    def stress_latest(self, end_date: date) -> dict:
        """Latest durations, each with its own day.

        day_summary stays the newest day's own summary, possibly missing. latest_scores has the last usable one.
        """
        df = query_df(
            """
            SELECT newest.day_summary,
                   stress.stress_high, stress.day AS stress_high_day,
                   recovery.recovery_high, recovery.day AS recovery_high_day
            FROM (SELECT CAST(:end AS date) AS day) AS cutoff
            LEFT JOIN LATERAL (
                SELECT day_summary FROM daily_stress WHERE day <= cutoff.day ORDER BY day DESC LIMIT 1
            ) AS newest ON TRUE
            LEFT JOIN LATERAL (
                SELECT day, stress_high FROM daily_stress
                WHERE stress_high IS NOT NULL AND day <= cutoff.day ORDER BY day DESC LIMIT 1
            ) AS stress ON TRUE
            LEFT JOIN LATERAL (
                SELECT day, recovery_high FROM daily_stress
                WHERE recovery_high IS NOT NULL AND day <= cutoff.day ORDER BY day DESC LIMIT 1
            ) AS recovery ON TRUE
        """,
            {"end": end_date},
        )
        return df.iloc[0].to_dict() if not df.empty else {}

    @_cached_read()
    def stress_trend(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, stress_high / 3600.0 AS stress_h,
                   recovery_high / 3600.0 AS recovery_h
            FROM daily_stress
            WHERE day >= :start AND day <= :end ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def resilience_latest(self, end_date: date) -> dict:
        """Latest level and contributors, each with its own day."""
        df = query_df(
            """
            SELECT graded.level, graded.day AS level_day,
                   detail.contributors_sleep_recovery AS "Sleep Recovery",
                   detail.contributors_daytime_recovery AS "Daytime Recovery",
                   detail.contributors_stress AS "Stress",
                   detail.day AS contributors_day
            FROM (SELECT CAST(:end AS date) AS day) AS cutoff
            LEFT JOIN LATERAL (
                SELECT day, level FROM daily_resilience
                WHERE level IS NOT NULL AND level <> '' AND day <= cutoff.day ORDER BY day DESC LIMIT 1
            ) AS graded ON TRUE
            LEFT JOIN LATERAL (
                SELECT * FROM daily_resilience
                WHERE num_nonnulls(contributors_sleep_recovery, contributors_daytime_recovery, contributors_stress) > 0
                  AND day <= cutoff.day ORDER BY day DESC LIMIT 1
            ) AS detail ON TRUE
        """,
            {"end": end_date},
        )
        return df.iloc[0].to_dict() if not df.empty else {}

    @_cached_read()
    def resilience_timeline(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, level FROM daily_resilience
            WHERE day >= :start AND day <= :end ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def cardio_age_trend(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, vascular_age, pulse_wave_velocity, to_jsonb(c)->>'algorithm_version' AS algorithm_version
            FROM daily_cardiovascular_age AS c
            WHERE day >= :start AND day <= :end ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def vo2_max_trend(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, vo2_max FROM daily_vo2_max
            WHERE day >= :start AND day <= :end ORDER BY day
        """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def spo2_latest(self, end_date: date) -> dict:
        """Latest breathing disturbance index with its own day.

        spo2 stays the newest day's own average, None if unmeasured. latest_scores has the last usable one.
        """
        df = query_df(
            """
            SELECT newest.spo2, breathing.breathing_disturbance_index AS bdi, breathing.day AS bdi_day
            FROM (SELECT CAST(:end AS date) AS day) AS cutoff
            LEFT JOIN LATERAL (
                SELECT CASE WHEN spo2_percentage_average > 0 THEN spo2_percentage_average END AS spo2
                FROM daily_spo2 WHERE day <= cutoff.day ORDER BY day DESC LIMIT 1
            ) AS newest ON TRUE
            LEFT JOIN LATERAL (
                SELECT day, breathing_disturbance_index FROM daily_spo2
                WHERE breathing_disturbance_index IS NOT NULL AND day <= cutoff.day ORDER BY day DESC LIMIT 1
            ) AS breathing ON TRUE
        """,
            {"end": end_date},
        )
        return df.iloc[0].to_dict() if not df.empty else {}

    # ------------------------------------------------------------------
    # Extended API pages
    # ------------------------------------------------------------------
    def heart_rate_data(self, start: date, end: date) -> HeartRateData:
        zone = _display_timezone()
        sources = self._heart_rate_sources(start, end, zone)
        minutes = chart_interval(start, end, sources["count"].sum())
        return HeartRateData(
            self._heart_rate_summary(start, end, zone),
            self._heart_rate_series(start, end, zone, minutes),
            sources,
            self._heart_rate_daily(start, end, zone),
        )

    def heart_rate_summary(self, start: date, end: date) -> dict:
        return self._heart_rate_summary(start, end, _display_timezone())

    @_cached_read()
    def _heart_rate_summary(self, start: date, end: date, display_timezone: str) -> dict:
        df = query_df(
            f"""
            SELECT (array_agg(bpm ORDER BY timestamp DESC))[1] AS latest,
                   AVG(bpm)::numeric(5,1) AS average, MIN(bpm) AS minimum, MAX(bpm) AS maximum
            FROM heartrate WHERE {_LOCAL_TIMESTAMP_RANGE}
            """,
            _sample_bounds(start, end, display_timezone),
        )
        return df.iloc[0].to_dict() if not df.empty else {}

    def heart_rate_series(self, start: date, end: date) -> pd.DataFrame:
        zone = _display_timezone()
        sources = self._heart_rate_sources(start, end, zone)
        return self._heart_rate_series(start, end, zone, chart_interval(start, end, sources["count"].sum()))

    @_cached_read()
    def _heart_rate_series(self, start: date, end: date, display_timezone: str, minutes: int) -> pd.DataFrame:
        params = _sample_bounds(start, end, display_timezone)
        if not minutes:
            return _query_samples(
                f"SELECT timestamp, bpm, source FROM heartrate WHERE {_LOCAL_TIMESTAMP_RANGE} ORDER BY timestamp",
                params,
            )
        # Match the live chart's local time buckets, keeping repeated hours
        # separate and using the first measurement instead of an invented time.
        frame = _query_samples(
            f"""
            SELECT MIN(timestamp) AS timestamp, AVG(bpm)::numeric(5,1) AS bpm, source
            FROM heartrate WHERE {_LOCAL_TIMESTAMP_RANGE}
            GROUP BY source,
                date_bin(make_interval(mins => :minutes), timestamp AT TIME ZONE :tz, TIMESTAMP '2000-01-01'),
                (timestamp AT TIME ZONE :tz) - (timestamp AT TIME ZONE 'UTC')
            ORDER BY 1
            """,
            {**params, "minutes": minutes},
        )
        frame.attrs["interval_minutes"] = minutes
        return frame

    def heart_rate_daily(self, start: date, end: date) -> pd.DataFrame:
        return self._heart_rate_daily(start, end, _display_timezone())

    @_cached_read()
    def _heart_rate_daily(self, start: date, end: date, display_timezone: str) -> pd.DataFrame:
        return query_df(
            f"""
            SELECT (timestamp AT TIME ZONE :tz)::date AS day, MIN(bpm) AS minimum,
                   AVG(bpm)::numeric(5,1) AS average, MAX(bpm) AS maximum
            FROM heartrate WHERE {_LOCAL_TIMESTAMP_RANGE}
            GROUP BY 1 ORDER BY 1
            """,
            _sample_bounds(start, end, display_timezone),
        )

    def heart_rate_sources(self, start: date, end: date) -> pd.DataFrame:
        return self._heart_rate_sources(start, end, _display_timezone())

    @_cached_read()
    def _heart_rate_sources(self, start: date, end: date, display_timezone: str) -> pd.DataFrame:
        return query_df(
            f"""
            SELECT source, COUNT(*) AS count FROM heartrate
            WHERE {_LOCAL_TIMESTAMP_RANGE} GROUP BY source
            """,
            _sample_bounds(start, end, display_timezone),
        )

    @_cached_read()
    def sessions(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT day, type, mood, start_datetime,
                   EXTRACT(epoch FROM end_datetime - start_datetime) / 60.0 AS duration_minutes
            FROM session WHERE day BETWEEN :start AND :end ORDER BY start_datetime DESC
            """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def tags(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT timestamp AS time, 'Tag' AS kind,
                   COALESCE(
                       NULLIF(
                           (
                               SELECT string_agg(value, ', ' ORDER BY ordinality)
                               FROM jsonb_array_elements_text(tags) WITH ORDINALITY AS item(value, ordinality)
                           ),
                           ''
                       ),
                       text
                   ) AS label,
                   text AS comment
            FROM tag WHERE day BETWEEN :start AND :end
            UNION ALL
            SELECT start_time, 'Enhanced', COALESCE(custom_name, tag_type_code), comment
            FROM enhanced_tag
            WHERE start_day <= :end AND COALESCE(end_day, start_day) >= :start
            ORDER BY time DESC
            """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def tag_mentions(self, start: date, end: date) -> pd.DataFrame:
        """One row per tag name and entry with its Oura days, without comments."""
        return query_df(
            """
            SELECT item.value AS name, NULL AS code, tag.day AS start_day, NULL AS end_day
            FROM tag LEFT JOIN LATERAL jsonb_array_elements_text(tag.tags) AS item(value) ON TRUE
            WHERE tag.day BETWEEN :start AND :end
            UNION ALL
            SELECT custom_name, tag_type_code, start_day, end_day
            FROM enhanced_tag
            WHERE start_day <= :end AND COALESCE(end_day, start_day) >= :start
            """,
            {"start": start, "end": end},
        )

    @_cached_read()
    def rest_modes(self, start: date, end: date) -> pd.DataFrame:
        return query_df(
            """
            SELECT start_day, end_day, start_time, end_time, episodes
            FROM rest_mode_period WHERE start_day <= :end AND COALESCE(end_day, :end) >= :start
            ORDER BY start_day DESC
            """,
            {"start": start, "end": end},
        )

    def battery_series(self, start: date, end: date) -> pd.DataFrame:
        return self._battery_series(start, end, _display_timezone())

    @_cached_read()
    def _battery_series(self, start: date, end: date, display_timezone: str) -> pd.DataFrame:
        return _query_samples(
            f"""
            SELECT timestamp, level, charging, in_charger FROM ring_battery_level
            WHERE {_LOCAL_TIMESTAMP_RANGE} ORDER BY timestamp
            """,
            _sample_bounds(start, end, display_timezone),
        )

    @_cached_read()
    def ring_configurations(self) -> pd.DataFrame:
        return query_df(
            """
            SELECT color, design, firmware_version, hardware_type, set_up_at, size
            FROM ring_configuration ORDER BY set_up_at DESC NULLS LAST
            """
        )

    @_cached_read()
    def personal_profile(self) -> dict:
        df = query_df("SELECT age, weight, height, biological_sex FROM personal_info LIMIT 1")
        return df.iloc[0].to_dict() if not df.empty else {}

    def ring_summary(self, start: date, end: date) -> dict:
        return ring.summarize(self.battery_series(start, end), self.ring_configurations())
