"""API data provider - calls Oura API v2 directly (for Streamlit Cloud)."""

from __future__ import annotations

import os
import time
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from math import ceil
from threading import Lock
from typing import Any, NamedTuple
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import pandas as pd
import requests

import streamlit as st
from data import daily_export, heart_rate, ring

_HISTORY_START = date(2000, 1, 1)


class InvalidResponse(ValueError):
    """A response cannot be used as a complete Oura collection."""


class RepeatedPage(RuntimeError):
    """Oura returned a page cursor we already followed for this collection."""


class _CachedPage(NamedTuple):
    fetched_at: float
    request_id: int
    records: list[dict]


def _utc_instants(values: pd.Series) -> pd.Series:
    """Normalize ISO 8601 instants with mixed offsets and optional seconds or fractions."""
    return pd.to_datetime(values, format="ISO8601", utc=True)


def _records_on_or_before(records, end: date, predicate=None) -> list[dict]:
    """Keep rows whose day is on or before end. Day text is YYYY-MM-DD."""
    end_iso = end.isoformat()
    chosen = []
    for row in records or []:
        day = row.get("day")
        if not isinstance(day, str) or day > end_iso:
            continue
        if predicate is not None and not predicate(row):
            continue
        chosen.append(row)
    return chosen


def _latest_record(records, end: date, predicate=None) -> dict | None:
    chosen = _records_on_or_before(records, end, predicate)
    if not chosen:
        return None
    return max(chosen, key=lambda row: row["day"])


def _primary_sleep_by_day(records: list[dict]) -> dict[str, dict]:
    """Match PostgreSQL's total_sleep DESC NULLS LAST, id ordering."""

    def rank(row):
        duration = row.get("total_sleep_duration")
        return duration is None, -(duration or 0), row.get("id") or ""

    primary = {}
    for row in records:
        if row.get("type") != "long_sleep":
            continue
        day = row["day"]
        if day not in primary or rank(row) < rank(primary[day]):
            primary[day] = row
    # Do not edit the source documents in the API or file cache.
    for day, row in primary.items():
        if row.get("average_hrv") is not None and heart_rate.nightly_hrv(row["average_hrv"]) is None:
            primary[day] = {**row, "average_hrv": None}
    return primary


def _duration(seconds, unit_seconds: float) -> float | None:
    """Convert a duration without reading a missing value as zero."""
    return None if seconds is None else seconds / unit_seconds


def _positive_spo2(row: dict) -> float | None:
    spo2_pct = row.get("spo2_percentage")
    average = spo2_pct.get("average") if isinstance(spo2_pct, dict) else None
    if isinstance(average, (int, float)) and not isinstance(average, bool) and average > 0:
        return average
    return None


def _number(value) -> float | None:
    """Keep a reported number, zero included."""
    return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None


def _stress_summary(row: dict) -> str | None:
    summary = row.get("day_summary")
    return summary if isinstance(summary, str) and summary.strip() else None


def _latest_value(records, end: date, read) -> tuple[Any, str | None]:
    """Newest value on or before end with its own day. read returns None for a day without one."""
    last = _latest_record(records, end, predicate=lambda row: read(row) is not None)
    return (read(last), last["day"]) if last else (None, None)


def _latest_contributors(records, end: date, fields: dict[str, str]) -> dict:
    """Contributors by display name, all from the newest day that has at least one."""

    def read(row):
        contributors = row.get("contributors") or {}
        values = {name: contributors.get(field) for name, field in fields.items()}
        return values if any(value is not None for value in values.values()) else None

    values, day = _latest_value(records, end, read)
    return {**(values or dict.fromkeys(fields)), "contributors_day": day}


def _retry_after(value: str | None) -> int:
    """Parse delta seconds or an HTTP date, keeping the default for malformed headers."""
    if not value:
        return 60
    try:
        seconds = float(value)
        return int(seconds) if seconds >= 0 else 60
    except (ValueError, OverflowError):
        try:
            delay = parsedate_to_datetime(value) - datetime.now(timezone.utc)
            return max(0, ceil(delay.total_seconds()))
        except (TypeError, ValueError, OverflowError):
            return 60


def _sensor_readings(frame: pd.DataFrame) -> pd.DataFrame:
    """Match the importer's timestamp key. The last version wins, even across offsets and sources."""
    frame["timestamp"] = _utc_instants(frame["timestamp"])
    return frame.drop_duplicates("timestamp", keep="last").sort_values("timestamp")


def _cardio_by_day(records: list[dict]) -> list[dict]:
    """Match ingestion. Keep unambiguous readings and require agreement on the algorithm."""
    days = {}
    for row in records:
        try:
            day = date.fromisoformat(row.get("day")).isoformat()
        except (TypeError, ValueError):
            continue
        fields = days.setdefault(day, {})
        for field in ("vascular_age", "pulse_wave_velocity", "version"):
            values = fields.setdefault(field, set())
            if row.get(field) is not None or field == "version":
                values.add(row.get(field))
    return [
        {"day": day, **{k: next(iter(v)) if len(v) == 1 else None for k, v in fields.items()}}
        for day, fields in days.items()
    ]


def _latest_cardio_reading(records: list[dict], end: date, field: str) -> dict:
    def measured(row):
        value = row.get(field)
        return isinstance(value, (int, float)) and not isinstance(value, bool)

    return _latest_record(records, end, predicate=measured) or {}


class ApiProvider:
    """Fetches data directly from the Oura API v2."""

    BASE_URL = "https://api.ouraring.com/v2/usercollection"
    CACHE_TTL_SECONDS = 300
    MAX_RETRIES = 5
    WAIT_ON_RATE_LIMIT = True

    def __init__(self, token: str):
        self._token = token
        self._headers = {"Authorization": f"Bearer {token}"}
        self._cache: dict[tuple, _CachedPage] = {}
        self._cache_lock = Lock()
        self._request_id = 0
        self._last_heart_rate: tuple[list[dict], pd.DataFrame] | None = None

    @staticmethod
    def _user_timezone() -> ZoneInfo:
        timezone_name = st.session_state.get("user_timezone", os.environ.get("USER_TIMEZONE", "UTC"))
        try:
            return ZoneInfo(timezone_name)
        except (ZoneInfoNotFoundError, TypeError, ValueError):
            return ZoneInfo("UTC")

    def _datetime_range_params(self, start: date | None, end: date | None) -> dict[str, str]:
        user_timezone = self._user_timezone()
        now = datetime.now(timezone.utc)
        local_today = now.astimezone(user_timezone).date()
        params = {}
        if start:
            params["start_datetime"] = heart_rate.local_day_start(start, user_timezone).isoformat()
        if end:
            # A local day ends just before the next one starts. Its 23:59:59.999999
            # is ambiguous when clocks fall back at midnight and would end it an hour early.
            end_datetime = (
                now
                if end == local_today
                else heart_rate.local_day_start(end + timedelta(days=1), user_timezone) - timedelta(microseconds=1)
            )
            params["end_datetime"] = end_datetime.isoformat()
        return params

    def _request(self, url: str, params: dict[str, Any]) -> requests.Response:
        for attempt in range(self.MAX_RETRIES + 1):
            try:
                response = requests.get(url, headers=self._headers, params=params, timeout=30)
            except (requests.ConnectionError, requests.Timeout):
                if attempt == self.MAX_RETRIES:
                    raise
                time.sleep(min(2**attempt, 30))
                continue

            if response.status_code == 429 or response.status_code in {500, 502, 503, 504}:
                if attempt == self.MAX_RETRIES or (response.status_code == 429 and not self.WAIT_ON_RATE_LIMIT):
                    response.raise_for_status()
                if response.status_code == 429:
                    delay = _retry_after(response.headers.get("Retry-After"))
                else:
                    delay = min(2**attempt, 30)
                time.sleep(min(delay, 120))
                continue

            response.raise_for_status()
            return response

        raise RuntimeError("Oura API request retry loop exited unexpectedly")

    def _fetch(
        self,
        endpoint: str,
        start: date | None = None,
        end: date | None = None,
        *,
        query_mode: str = "date",
        response_mode: str = "collection",
    ) -> list[dict]:
        """Fetch all pages from an Oura API endpoint."""
        params: dict[str, Any] = {}
        # These endpoints exclude end_date. Workouts may also cross UTC midnight.
        # The ingestion client has the same contract (test_oura_date_ranges.py).
        clip_days = query_mode == "date" and endpoint in {"sleep", "daily_activity", "workout"}
        # A multi-day tag can begin long before the selection. Request its history even if
        # the API filters on start_day, then discard unrelated entries before caching.
        tag_periods = query_mode == "date" and endpoint == "enhanced_tag"
        if query_mode == "date":
            if start:
                first = min(start, _HISTORY_START) if tag_periods else start
                params["start_date"] = (first - timedelta(days=1) if endpoint == "workout" else first).isoformat()
            if end:
                padding = 2 if endpoint == "workout" else int(clip_days or tag_periods)
                params["end_date"] = (end + timedelta(days=padding)).isoformat()
        elif query_mode == "datetime":
            params = self._datetime_range_params(start, end)
        elif query_mode != "none":
            raise ValueError(f"Unknown query mode: {query_mode}")

        if query_mode == "datetime" and start and end:
            max_range = timedelta(days=30)
            duration = datetime.fromisoformat(params["end_datetime"]) - datetime.fromisoformat(params["start_datetime"])
            if duration > max_range:
                all_chunks = []
                current = start
                while current <= end:
                    chunk_end = min(current + timedelta(days=29), end)
                    chunk_params = self._datetime_range_params(current, chunk_end)
                    chunk_duration = datetime.fromisoformat(chunk_params["end_datetime"]) - datetime.fromisoformat(
                        chunk_params["start_datetime"]
                    )
                    # Thirty local dates can exceed thirty UTC days when daylight saving ends.
                    if chunk_duration > max_range:
                        chunk_end -= timedelta(days=1)
                    all_chunks.extend(
                        self._fetch(endpoint, current, chunk_end, query_mode=query_mode, response_mode=response_mode)
                    )
                    current = chunk_end + timedelta(days=1)
                return all_chunks

        all_data = []
        url = f"{self.BASE_URL}/{endpoint}"
        seen_next_tokens = set()
        while url:
            resp = self._request(url, params)
            body = resp.json()
            if not isinstance(body, dict):
                raise InvalidResponse(f"Invalid response for {endpoint}")
            if response_mode == "single":
                return [body]
            data = body.get("data")
            if not isinstance(data, list) or not all(isinstance(item, dict) for item in data):
                raise InvalidResponse(f"Invalid collection data for {endpoint}")
            next_token = body.get("next_token")
            if next_token is not None and not isinstance(next_token, str):
                raise InvalidResponse(f"Invalid next_token for {endpoint}")
            for row in data:
                if tag_periods:
                    try:
                        first = date.fromisoformat(row.get("start_day"))
                        last = date.fromisoformat(row["end_day"]) if row.get("end_day") else first
                    except (TypeError, ValueError):
                        raise InvalidResponse("Invalid date for enhanced_tag") from None
                    if (start and max(first, last) < start) or (end and first > end):
                        continue
                if clip_days and isinstance(row.get("day"), str):
                    try:
                        day = date.fromisoformat(row["day"])
                    except ValueError:
                        raise InvalidResponse(f"Invalid date for {endpoint}") from None
                    if (start and day < start) or (end and day > end):
                        continue
                all_data.append(row)
            if next_token:
                if next_token in seen_next_tokens:
                    raise RepeatedPage(f"Oura API returned a cyclic next_token for {endpoint}")
                seen_next_tokens.add(next_token)
                params = {"next_token": next_token}
            else:
                url = None
        return all_data

    def _fetch_cached(self, endpoint, start=None, end=None, *, query_mode="date", response_mode="collection"):
        # The provider belongs to one account. Timestamp ranges also depend on
        # the selected timezone, and a new ring sync must expire cached results.
        timezone_key = str(self._user_timezone()) if query_mode == "datetime" else None
        key = (endpoint, start, end, query_mode, response_mode, timezone_key)
        with self._cache_lock:
            # Cards read all daily records through the selected end date.
            # Slice that same response for charts instead of requesting a
            # second, possibly newer version of the same days.
            if (
                query_mode == "date"
                and (endpoint.startswith("daily_") or endpoint == "vO2_max")
                and start
                and start > _HISTORY_START
                and end
            ):
                history = self._cache.get((endpoint, _HISTORY_START, end, query_mode, response_mode, timezone_key))
                if history is not None and time.monotonic() - history.fetched_at < self.CACHE_TTL_SECONDS:
                    first, last = start.isoformat(), end.isoformat()
                    return [r for r in history.records if isinstance(r.get("day"), str) and first <= r["day"] <= last]
            cached = self._cache.get(key)
            if cached is not None and time.monotonic() - cached.fetched_at < self.CACHE_TTL_SECONDS:
                return cached.records
            self._request_id += 1
            request_id = self._request_id

        # Streamlit reruns can overlap. Leave the network call outside the lock
        # and keep a newer response if it has already finished for this key.
        data = self._fetch(endpoint, start, end, query_mode=query_mode, response_mode=response_mode)
        if endpoint in {"sleep", "workout"}:
            # A later page can replace a session or mark it deleted. All views
            # must pick the same version. Keep records without an ID separate.
            latest = {row["id"]: i for i, row in enumerate(data) if row.get("id")}
            data = [row for i, row in enumerate(data) if not row.get("id") or latest[row["id"]] == i]
        with self._cache_lock:
            cached = self._cache.get(key)
            if cached is not None and cached.request_id > request_id:
                return cached.records
            self._cache[key] = _CachedPage(time.monotonic(), request_id, data)
        return data

    def _daily_rows(self, endpoint: str, start: date, end: date) -> list[dict]:
        """Match daily database upserts without mixing fields from different revisions of a day."""
        rows = self._fetch_cached(endpoint, start, end)
        return list({row["day"]: row for row in rows if row.get("day")}.values())

    def latest_scores(self, end_date: date) -> dict:
        """Latest usable daily scores for the stat cards, each with the day it was recorded."""
        result = {}

        for ep, out_key, read in [
            ("daily_sleep", "sleep_score", lambda row: _number(row.get("score"))),
            ("daily_readiness", "readiness_score", lambda row: _number(row.get("score"))),
            ("daily_spo2", "spo2", _positive_spo2),
            ("daily_stress", "stress_summary", _stress_summary),
            ("daily_resilience", "resilience_level", lambda row: row.get("level") or None),
        ]:
            try:
                data = self._daily_rows(ep, _HISTORY_START, end_date)
                result[out_key], result[f"{out_key}_day"] = _latest_value(data, end_date, read)
            except Exception:
                result[out_key] = None

        # The two readings share a history but may come from different days and algorithms.
        try:
            cardio = _cardio_by_day(self._fetch_cached("daily_cardiovascular_age", _HISTORY_START, end_date))
        except Exception:
            cardio = []
        for field, key in [("vascular_age", "cardio_age"), ("pulse_wave_velocity", "pulse_wave_velocity")]:
            reading = _latest_cardio_reading(cardio, end_date, field)
            result[key] = reading.get(field)
            result[f"{key}_day"] = reading.get("day")
            result[f"{key}_algorithm_version"] = reading.get("version")

        # Activity
        try:
            activity = self._daily_rows("daily_activity", _HISTORY_START, end_date)
            for field, key in [("active_calories", "active_cal"), ("steps", "steps")]:
                result[key], result[f"{key}_day"] = _latest_value(
                    activity, end_date, lambda row, field=field: _number(row.get(field))
                )
        except Exception:
            pass

        # VO2 max and its all-time best use the same history. A one-year window hides older bests.
        try:
            vo2_rows = _records_on_or_before(
                self._daily_rows("vO2_max", _HISTORY_START, end_date),
                end_date,
                predicate=lambda row: _number(row.get("vo2_max")) is not None,
            )
            if vo2_rows:
                latest = max(vo2_rows, key=lambda row: row["day"])
                result["vo2_max"], result["vo2_max_day"] = latest["vo2_max"], latest["day"]
                result["vo2_max_pb"] = max(row["vo2_max"] for row in vo2_rows)
        except Exception:
            pass

        return result

    # ------------------------------------------------------------------
    # Trends
    # ------------------------------------------------------------------
    def daily_export(self, start: date, end: date, columns: tuple[str, ...]) -> list[dict]:
        """Read each requested collection once. File sessions offer the four core collections."""
        wanted = set(daily_export.checked_columns(columns))

        def daily(name, *fields):
            if wanted.isdisjoint(fields):
                return {}
            return {row["day"]: row for row in self._daily_rows(name, start, end)}

        sleep = daily("daily_sleep", "sleep_score")
        readiness = daily("daily_readiness", "readiness_score")
        activity = daily("daily_activity", "activity_score", "steps")
        stress = daily("daily_stress", "stress_high_seconds", "recovery_high_seconds")
        oxygen = daily("daily_spo2", "spo2_average_percent")
        nights = {}
        if not wanted.isdisjoint(daily_export.NIGHT_MEASURES):
            nights = _primary_sleep_by_day(self._fetch_cached("sleep", start, end))
        readings = {}
        for day in sleep.keys() | readiness.keys() | activity.keys() | nights.keys() | stress.keys() | oxygen.keys():
            steps = activity.get(day, {})
            night = nights.get(day, {})
            readings[day] = daily_export.measurements(
                sleep_score=sleep.get(day, {}).get("score"),
                readiness_score=readiness.get(day, {}).get("score"),
                activity_score=steps.get("score"),
                steps=steps.get("steps"),
                non_wear=steps.get("non_wear_time"),
                sleep=night.get("total_sleep_duration"),
                deep=night.get("deep_sleep_duration"),
                light=night.get("light_sleep_duration"),
                rem=night.get("rem_sleep_duration"),
                hrv=night.get("average_hrv"),
                low=night.get("lowest_heart_rate"),
                stress=stress.get(day, {}).get("stress_high"),
                recovery=stress.get(day, {}).get("recovery_high"),
                spo2=_positive_spo2(oxygen.get(day, {})),
            )
        return daily_export.calendar(start, end, readings, columns)

    def scores_trend(self, start: date, end: date, *, include_steps: bool = True) -> pd.DataFrame:
        sleep = self._daily_rows("daily_sleep", start, end)
        readiness = self._daily_rows("daily_readiness", start, end)

        sleep_df = pd.DataFrame(sleep, columns=["day", "score"]).rename(columns={"score": "sleep_score"})
        read_df = pd.DataFrame(readiness, columns=["day", "score"]).rename(columns={"score": "readiness_score"})
        df = sleep_df.merge(read_df, on="day", how="outer")
        if include_steps:
            activity = self._daily_rows("daily_activity", start, end)
            df = df.merge(pd.DataFrame(activity, columns=["day", "steps"]), on="day", how="outer")
        df["day"] = pd.to_datetime(df["day"])
        return df.sort_values("day").reset_index(drop=True)

    def sleep_duration_breakdown(self, start: date, end: date) -> pd.DataFrame:
        data = self._fetch_cached("sleep", start, end)
        records = []
        for day, d in _primary_sleep_by_day(data).items():
            records.append(
                {
                    "day": day,
                    "total_sleep": d.get("total_sleep_duration"),
                    "deep": d["deep_sleep_duration"] / 3600.0 if d.get("deep_sleep_duration") is not None else None,
                    "light": d["light_sleep_duration"] / 3600.0 if d.get("light_sleep_duration") is not None else None,
                    "rem": d["rem_sleep_duration"] / 3600.0 if d.get("rem_sleep_duration") is not None else None,
                    "awake": d["awake_time"] / 3600.0 if d.get("awake_time") is not None else None,
                }
            )
        df = pd.DataFrame(records)
        if not df.empty:
            df["day"] = pd.to_datetime(df["day"])
            df = df.sort_values("day")
        return df

    def sleep_contributors_latest(self, end_date: date) -> pd.DataFrame:
        last = _latest_record(self._daily_rows("daily_sleep", _HISTORY_START, end_date), end_date)
        if not last:
            return pd.DataFrame()
        c = last.get("contributors") or {}
        return pd.DataFrame(
            [
                {
                    "Deep Sleep": c.get("deep_sleep"),
                    "Efficiency": c.get("efficiency"),
                    "Latency": c.get("latency"),
                    "REM Sleep": c.get("rem_sleep"),
                    "Restfulness": c.get("restfulness"),
                    "Timing": c.get("timing"),
                    "Total Sleep": c.get("total_sleep"),
                }
            ]
        )

    def steps_30d(self, end_date: date) -> pd.DataFrame:
        start = end_date - timedelta(days=30)
        data = self._daily_rows("daily_activity", start, end_date)
        if not data:
            return pd.DataFrame(columns=["day", "steps"])
        df = pd.DataFrame(data)[["day", "steps"]]
        df["day"] = pd.to_datetime(df["day"])
        return df.sort_values("day")

    def primary_sleep_ends(self, start: date, end: date) -> pd.DataFrame:
        return self._sleep_trend(start, end, "bedtime_end", "bedtime_end")

    def sleep_schedule(self, start: date, end: date) -> pd.DataFrame:
        """Main sleeps with the original text of both times, which keeps the UTC offsets recorded by Oura."""
        primary = _primary_sleep_by_day(self._fetch_cached("sleep", start, end))
        rows = [(day, row.get("bedtime_start"), row.get("bedtime_end")) for day, row in sorted(primary.items())]
        df = pd.DataFrame(rows, columns=["day", "bedtime_start", "bedtime_end"])
        return df.assign(
            day=pd.to_datetime(df["day"]), recorded_start=df["bedtime_start"], recorded_end=df["bedtime_end"]
        )

    def spo2_trend(self, start: date, end: date) -> pd.DataFrame:
        data = self._daily_rows("daily_spo2", start, end)
        records = []
        for d in data:
            spo2_pct = d.get("spo2_percentage", {})
            avg = spo2_pct.get("average") if isinstance(spo2_pct, dict) else None
            # Keep a day without a measurement as a gap, like NULLIF(average, 0) in Postgres.
            records.append({"day": d["day"], "spo2": None if avg == 0 else avg})
        df = pd.DataFrame(records)
        if not df.empty:
            df["day"] = pd.to_datetime(df["day"])
        return df

    def hrv_vs_readiness(self, start: date, end: date) -> pd.DataFrame:
        sleep = self._fetch_cached("sleep", start, end)
        readiness = self._daily_rows("daily_readiness", start, end)
        if any(row["day"] == start.isoformat() for row in readiness):
            # Reuse Overview's cached range and fetch the preceding night separately.
            previous_day = start - timedelta(days=1)
            preceding = self._fetch_cached("sleep", previous_day, previous_day)
            sleep = sleep + [row for row in preceding if row["day"] == previous_day.isoformat()]

        hrv_by_day = {day: s.get("average_hrv") for day, s in _primary_sleep_by_day(sleep).items()}

        records = []
        for r in readiness:
            day = r["day"]
            prev_day = (pd.Timestamp(day) - timedelta(days=1)).strftime("%Y-%m-%d")
            records.append({"day": day, "hrv": hrv_by_day.get(prev_day), "readiness": r.get("score")})

        df = pd.DataFrame(records, columns=["day", "hrv", "readiness"])
        df["day"] = pd.to_datetime(df["day"])
        return df.drop_duplicates("day", keep="last").sort_values("day").reset_index(drop=True)

    def weekly_trends(self, start: date, end: date, *, end_complete: bool = False) -> dict[str, pd.DataFrame]:
        """Weekly averages and counts. Leave unfinished days out of step totals."""

        def by_week(values: dict[str, Any]) -> pd.DataFrame:
            df = pd.DataFrame(list(values.items()), columns=["day", "value"])
            df["value"] = pd.to_numeric(df["value"])
            df["week"] = pd.to_datetime(df["day"]).dt.to_period("W").dt.start_time
            return df.groupby("week")["value"].agg(value="mean", days="count").reset_index()

        sleep = self._daily_rows("daily_sleep", start, end)
        readiness = self._daily_rows("daily_readiness", start, end)
        steps_end = end if end_complete else end - timedelta(days=1)
        activity = _records_on_or_before(self._daily_rows("daily_activity", start, end), steps_end)
        nights = _primary_sleep_by_day(self._fetch_cached("sleep", start, end))
        return {
            "sleep": by_week({row["day"]: row.get("score") for row in sleep}),
            "readiness": by_week({row["day"]: row.get("score") for row in readiness}),
            "steps": by_week({row["day"]: row.get("steps") for row in activity}),
            "hrv": by_week({day: night.get("average_hrv") for day, night in nights.items()}),
        }

    def sync_status(self) -> pd.DataFrame:
        return pd.DataFrame(columns=["endpoint", "last_sync_date", "updated_at", "status"])

    # ------------------------------------------------------------------
    # Sleep page
    # ------------------------------------------------------------------
    def latest_sleep_episode(self, start: date, end: date) -> dict | None:
        records = self._fetch_cached("sleep", start, end)
        episodes = [row for row in records if row.get("type") in ("long_sleep", "late_nap", "sleep")]
        if not episodes:
            return None
        # Compare instants even if the UTC offset changed between episodes.
        stamps = pd.to_datetime(
            [row.get("bedtime_start") for row in episodes], format="ISO8601", utc=True, errors="coerce"
        )
        return episodes[stamps.argmax()] if stamps.notna().any() else None

    def available_nights(self, start: date, end: date, *, measured_only: bool = False) -> list[date]:
        data = self._fetch_cached("sleep", start, end)
        if measured_only:
            # A main night with HRV but no duration still belongs on Sleep.
            days = {
                day
                for day, night in _primary_sleep_by_day(data).items()
                if 1 <= (night.get("total_sleep_duration") or 0) <= 86400
            }
        else:
            days = {d["day"] for d in data if d.get("type") == "long_sleep"}
        return [date.fromisoformat(day) for day in sorted(days, reverse=True)]

    def sleep_session(self, night: date) -> dict | None:
        data = self._fetch_cached("sleep", night, night)
        s = _primary_sleep_by_day(data).get(night.isoformat())
        if s is None:
            return None
        return {
            "total_sleep": s.get("total_sleep_duration"),
            "efficiency": s.get("efficiency"),
            "average_hrv": s.get("average_hrv"),
            "lowest_heart_rate": s.get("lowest_heart_rate"),
            "latency": s.get("latency"),
            "average_breath": s.get("average_breath"),
            "bedtime_start": s.get("bedtime_start"),
            "bedtime_end": s.get("bedtime_end"),
            "deep_sleep": s.get("deep_sleep_duration"),
            "light_sleep": s.get("light_sleep_duration"),
            "rem_sleep": s.get("rem_sleep_duration"),
            "awake_time": s.get("awake_time"),
            "heart_rate": s.get("heart_rate"),
            "hrv": s.get("hrv"),
            "sleep_phase_30_sec": s.get("sleep_phase_30_sec"),
            "sleep_phase_5_min": s.get("sleep_phase_5_min"),
            "sleep_algorithm_version": s.get("sleep_algorithm_version"),
            "sleep_analysis_reason": s.get("sleep_analysis_reason"),
            "low_battery_alert": s.get("low_battery_alert"),
            "average_heart_rate": s.get("average_heart_rate"),
        }

    def sleep_phases_pie(self, night: date) -> dict:
        s = self.sleep_session(night)
        if not s:
            return {}
        return {
            "deep": _duration(s.get("deep_sleep"), 60.0),
            "light": _duration(s.get("light_sleep"), 60.0),
            "rem": _duration(s.get("rem_sleep"), 60.0),
            "awake": _duration(s.get("awake_time"), 60.0),
        }

    def sleep_phases_stacked(self, start: date, end: date) -> pd.DataFrame:
        return self.sleep_duration_breakdown(start, end)

    def _sleep_trend(self, start: date, end: date, field: str, column: str) -> pd.DataFrame:
        primary = _primary_sleep_by_day(self._fetch_cached("sleep", start, end))
        rows = [(day, row.get(field)) for day, row in primary.items()]
        df = pd.DataFrame(rows, columns=["day", column])
        df["day"] = pd.to_datetime(df["day"])
        return df.sort_values("day").reset_index(drop=True)

    def sleep_hrv_trend(self, start: date, end: date) -> pd.DataFrame:
        return self._sleep_trend(start, end, "average_hrv", "hrv")

    def sleep_resting_hr_trend(self, start: date, end: date) -> pd.DataFrame:
        return self._sleep_trend(start, end, "lowest_heart_rate", "hr")

    def sleep_efficiency_trend(self, start: date, end: date) -> pd.DataFrame:
        return self._sleep_trend(start, end, "efficiency", "efficiency")

    def sleep_contributors_table(self, start: date, end: date) -> pd.DataFrame:
        data = self._daily_rows("daily_sleep", start, end)
        records = []
        for d in data:
            c = d.get("contributors") or {}
            records.append(
                {
                    "Date": d["day"],
                    "Score": d.get("score"),
                    "Deep Sleep": c.get("deep_sleep"),
                    "Efficiency": c.get("efficiency"),
                    "Latency": c.get("latency"),
                    "REM Sleep": c.get("rem_sleep"),
                    "Restfulness": c.get("restfulness"),
                    "Timing": c.get("timing"),
                    "Total Sleep": c.get("total_sleep"),
                }
            )
        return pd.DataFrame(records).sort_values("Date", ascending=False) if records else pd.DataFrame()

    def sleep_latency_trend(self, start: date, end: date) -> pd.DataFrame:
        df = self._sleep_trend(start, end, "latency", "latency_min")
        df["latency_min"] = pd.to_numeric(df["latency_min"]) / 60
        return df

    def sleep_breathing_trend(self, start: date, end: date) -> pd.DataFrame:
        return self._sleep_trend(start, end, "average_breath", "breath")

    def optimal_bedtime(self, end_date: date) -> dict:
        last = _latest_record(self._fetch_cached("sleep_time", _HISTORY_START, end_date), end_date)
        if not last:
            return {}
        bt = last.get("optimal_bedtime", {}) or {}
        return {
            "day": last["day"],
            "optimal_bedtime_start": bt.get("start_offset"),
            "optimal_bedtime_end": bt.get("end_offset"),
            "recommendation": last.get("recommendation"),
        }

    def nap_frequency(self, start: date, end: date) -> pd.DataFrame:
        data = self._fetch_cached("sleep", start, end)
        naps = {}
        for d in data:
            if d.get("type") in ("late_nap", "sleep"):
                day = d["day"]
                naps[day] = naps.get(day, 0) + 1
        df = pd.DataFrame(list(naps.items()), columns=["day", "naps"])
        if not df.empty:
            df["day"] = pd.to_datetime(df["day"])
            df = df.sort_values("day")
        return df

    def sleep_episodes(self, start: date, end: date) -> pd.DataFrame:
        """Every episode with its type, rest and deleted ones included. data.sleep_totals decides what counts."""
        fields = ("id", "day", "type", "bedtime_start", "bedtime_end", "total_sleep_duration")
        rows = [tuple(row.get(field) for field in fields) for row in self._fetch_cached("sleep", start, end)]
        return pd.DataFrame(rows, columns=[*fields[:-1], "total_sleep"])

    # ------------------------------------------------------------------
    # Readiness page
    # ------------------------------------------------------------------
    def readiness_latest(self, end_date: date) -> dict:
        """Latest score, temperature deviation and contributors, each with its own day."""
        rows = self._daily_rows("daily_readiness", _HISTORY_START, end_date)
        result = {}
        for key in ("score", "temperature_deviation"):
            result[key], result[f"{key}_day"] = _latest_value(
                rows, end_date, lambda row, key=key: _number(row.get(key))
            )
        return result | _latest_contributors(
            rows,
            end_date,
            {
                "Activity Balance": "activity_balance",
                "Body Temp": "body_temperature",
                "HRV Balance": "hrv_balance",
                "Prev Day Activity": "previous_day_activity",
                "Previous Night": "previous_night",
                "Recovery Index": "recovery_index",
                "Resting HR": "resting_heart_rate",
                "Sleep Balance": "sleep_balance",
                "Sleep Regularity": "sleep_regularity",
            },
        )

    def readiness_trend(self, start: date, end: date) -> pd.DataFrame:
        data = self._daily_rows("daily_readiness", start, end)
        if not data:
            return pd.DataFrame(columns=["day", "score"])
        df = pd.DataFrame(data).reindex(columns=["day", "score"])
        df["day"] = pd.to_datetime(df["day"])
        return df.sort_values("day")

    def readiness_contributors_trend(self, start: date, end: date) -> pd.DataFrame:
        data = self._daily_rows("daily_readiness", start, end)
        records = []
        for d in data:
            c = d.get("contributors") or {}
            records.append(
                {
                    "day": d["day"],
                    "score": d.get("score"),
                    "Activity Balance": c.get("activity_balance"),
                    "Body Temp": c.get("body_temperature"),
                    "Prev Day Activity": c.get("previous_day_activity"),
                    "Previous Night": c.get("previous_night"),
                    "HRV Balance": c.get("hrv_balance"),
                    "Sleep Balance": c.get("sleep_balance"),
                    "Recovery Index": c.get("recovery_index"),
                    "Resting HR": c.get("resting_heart_rate"),
                    "Sleep Regularity": c.get("sleep_regularity"),
                }
            )
        df = pd.DataFrame(records)
        if not df.empty:
            df["day"] = pd.to_datetime(df["day"])
            df = df.sort_values("day")
        return df

    def readiness_temp_trend(self, start: date, end: date) -> pd.DataFrame:
        data = self._daily_rows("daily_readiness", start, end)
        if not data:
            return pd.DataFrame(columns=["day", "temp"])
        df = pd.DataFrame(data, columns=["day", "temperature_deviation"]).rename(
            columns={"temperature_deviation": "temp"}
        )
        df["day"] = pd.to_datetime(df["day"])
        return df.sort_values("day")

    # ------------------------------------------------------------------
    # Activity page
    # ------------------------------------------------------------------
    def activity_latest(self, end_date: date) -> dict:
        rows = self._daily_rows("daily_activity", _HISTORY_START, end_date)
        last = _latest_record(rows, end_date)
        if not last:
            return {}
        # Keep the time breakdown together. Independent cards can have different reporting dates.
        values = {}
        for key in ("active_calories", "total_calories", "steps"):
            values[key], values[key + "_day"] = _latest_value(
                rows, end_date, lambda row, key=key: _number(row.get(key))
            )
        values["score"], values["score_day"] = _latest_value(
            rows, end_date, lambda row: _number(row.get("score")) or None
        )
        distance, values["distance_km_day"] = _latest_value(
            rows, end_date, lambda row: _number(row.get("equivalent_walking_distance"))
        )
        contributors = _latest_contributors(
            rows,
            end_date,
            {
                "Daily Targets": "meet_daily_targets",
                "Move Hourly": "move_every_hour",
                "Recovery Time": "recovery_time",
                "Stay Active": "stay_active",
                "Training Freq": "training_frequency",
                "Training Volume": "training_volume",
            },
        )
        return {
            **values,
            **contributors,
            "day": last["day"],
            "distance_km": None if distance is None else distance / 1000.0,
            "high_h": _duration(last.get("high_activity_time"), 3600.0),
            "medium_h": _duration(last.get("medium_activity_time"), 3600.0),
            "low_h": _duration(last.get("low_activity_time"), 3600.0),
            "sedentary_h": _duration(last.get("sedentary_time"), 3600.0),
            "resting_h": _duration(last.get("resting_time"), 3600.0),
            "non_wear_time": last.get("non_wear_time"),
            "average_met_minutes": last.get("average_met_minutes"),
            "target_calories": last.get("target_calories"),
            "target_meters": last.get("target_meters"),
        }

    def activity_intervals(self, start: date, end: date) -> pd.DataFrame:
        records = self._daily_rows("daily_activity", start, end)
        return pd.DataFrame(
            [(row["day"], row.get("timestamp"), row.get("class_5_min")) for row in records],
            columns=["day", "activity_start", "class_5_min"],
        ).sort_values("day", ascending=False)

    def activity_trend(self, start: date, end: date) -> pd.DataFrame:
        data = self._daily_rows("daily_activity", start, end)
        if not data:
            return pd.DataFrame()
        records = []
        for d in data:
            distance = d.get("equivalent_walking_distance")
            records.append(
                {
                    "day": d["day"],
                    "active_calories": d.get("active_calories"),
                    "total_calories": d.get("total_calories"),
                    "steps": d.get("steps"),
                    "non_wear_time": d.get("non_wear_time"),
                    "score": d.get("score") if d.get("score") else None,
                    "distance_km": None if distance is None else distance / 1000.0,
                    "met": d.get("average_met_minutes"),
                    "target_calories": d.get("target_calories"),
                    "target_meters": d.get("target_meters"),
                }
            )
        df = pd.DataFrame(records)
        df["day"] = pd.to_datetime(df["day"])
        return df.sort_values("day")

    def workouts(self, start: date, end: date) -> pd.DataFrame:
        data = self._fetch_cached("workout", start, end)
        columns = [
            "day",
            "activity",
            "calories",
            "distance",
            "start_datetime",
            "end_datetime",
            "intensity",
            "source",
        ]
        if not data:
            return pd.DataFrame(columns=columns)
        df = pd.DataFrame(data).reindex(columns=columns)
        return df.sort_values("day", ascending=False) if not df.empty else df

    # ------------------------------------------------------------------
    # Body page
    # ------------------------------------------------------------------
    def stress_latest(self, end_date: date) -> dict:
        """Latest durations, each with its own day.

        day_summary stays the newest day's own summary, possibly missing. latest_scores has the last usable one.
        """
        rows = self._daily_rows("daily_stress", _HISTORY_START, end_date)
        result = {"day_summary": _stress_summary(_latest_record(rows, end_date) or {})}
        for key in ("stress_high", "recovery_high"):
            result[key], result[f"{key}_day"] = _latest_value(
                rows, end_date, lambda row, key=key: _number(row.get(key))
            )
        return result

    def stress_trend(self, start: date, end: date) -> pd.DataFrame:
        data = self._daily_rows("daily_stress", start, end)
        records = [
            {
                "day": d["day"],
                "stress_h": _duration(d.get("stress_high"), 3600.0),
                "recovery_h": _duration(d.get("recovery_high"), 3600.0),
            }
            for d in data
        ]
        df = pd.DataFrame(records)
        if not df.empty:
            df["day"] = pd.to_datetime(df["day"])
            df = df.sort_values("day")
        return df

    def resilience_latest(self, end_date: date) -> dict:
        """Latest level and contributors, each with its own day."""
        rows = self._daily_rows("daily_resilience", _HISTORY_START, end_date)
        level, level_day = _latest_value(rows, end_date, lambda row: row.get("level") or None)
        return {"level": level, "level_day": level_day} | _latest_contributors(
            rows,
            end_date,
            {"Sleep Recovery": "sleep_recovery", "Daytime Recovery": "daytime_recovery", "Stress": "stress"},
        )

    def resilience_timeline(self, start: date, end: date) -> pd.DataFrame:
        data = self._daily_rows("daily_resilience", start, end)
        if not data:
            return pd.DataFrame(columns=["day", "level"])
        df = pd.DataFrame(data).reindex(columns=["day", "level"])
        df["day"] = pd.to_datetime(df["day"])
        return df.sort_values("day")

    def cardio_age_trend(self, start: date, end: date) -> pd.DataFrame:
        columns = ["day", "vascular_age", "pulse_wave_velocity", "algorithm_version"]
        data = _cardio_by_day(self._fetch_cached("daily_cardiovascular_age", start, end))
        if not data:
            return pd.DataFrame(columns=columns)
        # Older records may omit pulse_wave_velocity or version entirely.
        df = pd.DataFrame(data).rename(columns={"version": "algorithm_version"}).reindex(columns=columns)
        df["day"] = pd.to_datetime(df["day"])
        return df.sort_values("day")

    def vo2_max_trend(self, start: date, end: date) -> pd.DataFrame:
        data = self._daily_rows("vO2_max", start, end)
        if not data:
            return pd.DataFrame(columns=["day", "vo2_max"])
        df = pd.DataFrame(data)[["day", "vo2_max"]]
        df["day"] = pd.to_datetime(df["day"])
        return df.sort_values("day")

    def spo2_latest(self, end_date: date) -> dict:
        """Latest breathing disturbance index with its own day.

        spo2 stays the newest day's own average, None if unmeasured. latest_scores has the last usable one.
        """
        rows = self._daily_rows("daily_spo2", _HISTORY_START, end_date)
        bdi, bdi_day = _latest_value(rows, end_date, lambda row: _number(row.get("breathing_disturbance_index")))
        return {"spo2": _positive_spo2(_latest_record(rows, end_date) or {}), "bdi": bdi, "bdi_day": bdi_day}

    # ------------------------------------------------------------------
    # Extended API pages
    # ------------------------------------------------------------------
    def _heart_rate_frame(self, start: date, end: date) -> pd.DataFrame:
        """Share a read-only frame across the four heart rate views."""
        data = self._fetch_cached("heartrate", start, end, query_mode="datetime")
        # A fresh fetch always returns a new list. Let the raw cache own expiry
        # and timezone selection, and retain only the most recent frame.
        cached = self._last_heart_rate
        if cached is not None and cached[0] is data:
            return cached[1]
        columns = ["timestamp", "bpm", "source"]
        if data:
            df = _sensor_readings(pd.DataFrame(data)[columns])
        else:
            df = pd.DataFrame(columns=columns)
        self._last_heart_rate = (data, df)
        return df

    def heart_rate_data(self, start: date, end: date) -> heart_rate.HeartRateData:
        # The raw cache may expire while the page is rendering. Read it once.
        frame = self._heart_rate_frame(start, end)
        return heart_rate.HeartRateData(
            heart_rate.summary(frame),
            heart_rate.chart_series(frame, start, end, self._user_timezone()),
            heart_rate.sources(frame),
            heart_rate.daily(frame, self._user_timezone()),
        )

    def heart_rate_summary(self, start: date, end: date) -> dict:
        return heart_rate.summary(self._heart_rate_frame(start, end))

    def heart_rate_series(self, start: date, end: date) -> pd.DataFrame:
        return heart_rate.chart_series(self._heart_rate_frame(start, end), start, end, self._user_timezone())

    def heart_rate_daily(self, start: date, end: date) -> pd.DataFrame:
        return heart_rate.daily(self._heart_rate_frame(start, end), self._user_timezone())

    def heart_rate_sources(self, start: date, end: date) -> pd.DataFrame:
        return heart_rate.sources(self._heart_rate_frame(start, end))

    def sessions(self, start: date, end: date) -> pd.DataFrame:
        columns = ["day", "type", "mood", "start_datetime", "duration_minutes"]
        data = self._fetch_cached("session", start, end)
        if not data:
            return pd.DataFrame(columns=columns)
        df = pd.DataFrame(data)
        starts = _utc_instants(df["start_datetime"])
        ends = _utc_instants(df["end_datetime"])
        df["duration_minutes"] = (ends - starts).dt.total_seconds() / 60
        order = starts.sort_values(ascending=False).index
        return df.reindex(index=order, columns=columns)

    def tags(self, start: date, end: date) -> pd.DataFrame:
        rows = []
        for item in self._fetch_cached("tag", start, end):
            rows.append(
                {
                    "time": item.get("timestamp"),
                    "kind": "Tag",
                    "label": ", ".join(item.get("tags") or []) or item.get("text"),
                    "comment": item.get("text"),
                }
            )
        for item in self._fetch_cached("enhanced_tag", start, end):
            rows.append(
                {
                    "time": item.get("start_time"),
                    "kind": "Enhanced",
                    "label": item.get("custom_name") or item.get("tag_type_code"),
                    "comment": item.get("comment"),
                }
            )
        df = pd.DataFrame(rows, columns=["time", "kind", "label", "comment"])
        if not df.empty:
            df = df.sort_values("time", key=_utc_instants, ascending=False)
        return df

    def tag_mentions(self, start: date, end: date) -> pd.DataFrame:
        """One row per tag name and entry with its Oura days, without comments. Reuses the pages read by tags()."""
        rows = []
        for item in self._fetch_cached("tag", start, end):
            for name in item.get("tags") or [None]:
                rows.append({"name": name, "start_day": item.get("day")})
        for item in self._fetch_cached("enhanced_tag", start, end):
            rows.append(
                {
                    "name": item.get("custom_name"),
                    "code": item.get("tag_type_code"),
                    "start_day": item.get("start_day"),
                    "end_day": item.get("end_day"),
                }
            )
        return pd.DataFrame(rows, columns=["name", "code", "start_day", "end_day"])

    def rest_modes(self, start: date, end: date) -> pd.DataFrame:
        data = self._fetch_cached("rest_mode_period", start, end)
        if not data:
            return pd.DataFrame(columns=["start_day", "end_day", "start_time", "end_time", "episodes"])
        return (
            pd.DataFrame(data)
            .reindex(columns=["start_day", "end_day", "start_time", "end_time", "episodes"])
            .sort_values("start_day", ascending=False)
        )

    def battery_series(self, start: date, end: date) -> pd.DataFrame:
        data = self._fetch_cached("ring_battery_level", start, end, query_mode="datetime")
        if not data:
            return pd.DataFrame(columns=["timestamp", "level", "charging", "in_charger"])
        df = pd.DataFrame(data).reindex(columns=["timestamp", "level", "charging", "in_charger"])
        return _sensor_readings(df)

    def ring_configurations(self) -> pd.DataFrame:
        data = self._fetch_cached("ring_configuration", query_mode="none")
        return pd.DataFrame(data).reindex(
            columns=["color", "design", "firmware_version", "hardware_type", "set_up_at", "size"]
        )

    def personal_profile(self) -> dict:
        data = self._fetch_cached("personal_info", query_mode="none", response_mode="single")
        if not data:
            return {}
        return {k: data[0].get(k) for k in ("age", "weight", "height", "biological_sex")}

    def ring_summary(self, start: date, end: date) -> dict:
        return ring.summarize(self.battery_series(start, end), self.ring_configurations())
