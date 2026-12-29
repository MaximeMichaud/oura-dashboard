"""Put one calendar year of main sleeps into a page that opens offline. This module never loads Streamlit."""

from __future__ import annotations

import json
from base64 import b64encode
from dataclasses import dataclass
from datetime import date, timedelta
from math import inf
from pathlib import Path
from zoneinfo import ZoneInfo

import pandas as pd

from data.local_exports import _number, _read_frame
from data.personal import extra_readings, night_readings
from data.sleep_schedule import DAY_MINUTES, _parse, nightly_schedule

TEMPLATE = Path(__file__).parents[1] / "year" / "index.html"
MARKER = "<!--OURA_YEAR_DATA-->"

# Oura delivered no ring before this year. A live connection cannot list its years without reading every night.
FIRST_RING_YEAR = 2015
_HISTORY_START = date(2000, 1, 1)

_COLUMNS = ("day", "total_sleep", "deep", "hrv", "hr", "bedtime_start", "bedtime_end", "recorded_start", "light", "rem")
# The same view and columns as the Sleep page, in one statement.
_NIGHTS = """
    SELECT day, total_sleep, deep_sleep / 3600.0 AS deep, average_hrv AS hrv, lowest_heart_rate AS hr,
           bedtime_start, bedtime_end, COALESCE(heart_rate->>'timestamp', hrv->>'timestamp') AS recorded_start,
           light_sleep / 3600.0 AS light, rem_sleep / 3600.0 AS rem
    FROM sleep_primary
    WHERE day >= %(start)s AND day <= %(end)s
    ORDER BY day
"""

# Only read on request. The page shows these next to the night, so steps are those of the day before it.
_DAILY_LABELS = {"sleepScore": "Sleep scores", "readiness": "Readiness scores", "steps": "Previous-day steps"}
_DAILY_FILES = {"sleepScore": "dailysleep.csv", "readiness": "dailyreadiness.csv", "steps": "dailyactivity.csv"}
_DAILY_COLUMNS = ("day", "sleep_score", "readiness_score", "steps", "non_wear_time")
_DAILY = """
    SELECT day, s.score AS sleep_score, r.score AS readiness_score, a.steps, a.non_wear_time
    FROM daily_sleep s
    FULL OUTER JOIN daily_readiness r USING (day)
    FULL OUTER JOIN daily_activity a USING (day)
    WHERE day >= %(start)s AND day <= %(end)s
    ORDER BY day
"""
_DAY = timedelta(days=1)


class YearPageError(RuntimeError):
    """The page that receives the nights is missing or damaged. The readings are not the cause."""


def recorded_years(provider, today: date) -> list[int]:
    """Offer years that can produce a report, newest first, without scanning a live account."""
    if hasattr(provider, "first_recorded_day"):
        nights = provider.available_nights(_HISTORY_START, today, measured_only=True)
        return sorted({night.year for night in nights}, reverse=True)
    return list(range(today.year, FIRST_RING_YEAR - 1, -1))


@dataclass
class YearNotes:
    """Only counts and flags may leave the dashboard with the report."""

    skipped: int = 0
    assumed: bool = False
    missing: int = 0
    partial_import: bool = False
    daily_files: dict[str, dict[str, str]] | None = None

    def messages(self) -> list[str]:
        result = []
        if self.skipped:
            result.append(f"Main nights excluded because the duration exceeded 24 hours: {self.skipped}.")
        if self.missing:
            result.append(f"Main sleep records without a measured duration: {self.missing}.")
        if self.partial_import:
            result.append("Some of the imported rows were incomplete. The report includes a warning.")
        if self.assumed:
            result.append("Some clock times use the dashboard time zone. Travel may shift the hours shown.")
        return result


def load_year(
    provider,
    year: int,
    today: date,
    timezone: str,
    *,
    daily: bool = False,
    previous: bool = False,
    stages: bool = False,
    notes: YearNotes | None = None,
) -> list[dict]:
    """Each year's four sleep views use one cached API download. Other collections are opt-in."""

    notes = notes if notes is not None else YearNotes()
    issues = getattr(provider, "row_issues", None)
    if issues is not None:
        # Rows with an unreadable date cannot be assigned to a year. Keep a warning
        # without embedding file contents or counts from outside the selected period.
        notes.partial_import = "sleepmodel.csv" in issues
        if daily:
            notes.partial_import |= any(name in issues for name in _DAILY_FILES.values())
            notes.daily_files = {
                key: {"status": "ok" if name in provider.filenames else "absent"} for key, name in _DAILY_FILES.items()
            }

    def read_sleep(start, end):
        if issues is not None:
            notes.skipped += sum(start <= day <= end for day in provider.excessive_durations)
            notes.missing += sum(start <= day <= end for day in provider.missing_durations)
        return (
            provider.sleep_duration_breakdown(start, end),
            provider.sleep_hrv_trend(start, end),
            provider.sleep_resting_hr_trend(start, end),
            provider.sleep_schedule(start, end),
        )

    def read_daily(start, end):
        return provider.scores_trend(start, end), provider.activity_trend(start, end)

    return _report(year, today, timezone, read_sleep, read_daily if daily else None, previous, stages, notes)


def query_year(
    cursor,
    year: int | None,
    today: date,
    timezone: str,
    *,
    daily: bool = False,
    previous: bool = False,
    stages: bool = False,
    notes: YearNotes | None = None,
) -> tuple[int | None, list[dict]]:
    """Read the same report in one transaction, starting with the latest measured year by default."""
    if year is None:
        cursor.execute(
            "SELECT max(day) FROM sleep_primary WHERE day <= %s AND total_sleep BETWEEN 1 AND 86400", (today,)
        )
        latest = cursor.fetchone()[0]
        if latest is None:
            return None, []
        year = latest.year

    def read_sleep(start, end):
        frame = _read_frame(cursor, _NIGHTS, _COLUMNS, start, end)
        return frame, frame, frame, frame

    def read_daily(start, end):
        frame = _read_frame(cursor, _DAILY, _DAILY_COLUMNS, start, end)
        return frame, frame

    return year, _report(year, today, timezone, read_sleep, read_daily if daily else None, previous, stages, notes)


def _report(year, today, timezone, read_sleep, read_daily, previous, stages, notes):
    notes = notes if notes is not None else YearNotes()
    periods = []
    schedules = []
    # Read the selected year first. A missing year never silently becomes the preceding one.
    for selected in (year, year - 1) if previous and year > _HISTORY_START.year else (year,):
        start, end = date(selected, 1, 1), min(date(selected, 12, 31), today)
        sleep, variability, heart_rate, schedule = read_sleep(start, end)
        frame = _measurements(sleep, variability, heart_rate, start, end, stages, notes)
        if frame.empty:
            break
        # Steps on December 31 belong beside the night of January 1.
        daily = read_daily(start - _DAY, end) if read_daily else None
        periods.append((frame, daily))
        if not schedule.empty:
            schedules.append(schedule.loc[pd.to_datetime(schedule["day"]).isin(frame.index)])

    if not periods:
        return []
    # Choose how to interpret UTC offsets once across all measured nights. A trip to London
    # must not change time zone on January 1 just because one year contains only UTC offsets.
    schedule = pd.concat(schedules, ignore_index=True) if schedules else pd.DataFrame()
    clocks = _report_clocks(schedule, timezone)
    result = []
    for frame, daily in reversed(periods):
        times = clocks.reindex(frame.index)
        # Use the recorded minute, as the CSV reader does. A duration cannot outlast its
        # own window. Allow one second of rounding in the timestamps.
        plausible = times["in_bed"].isna() | (times["in_bed"] * 60 + 1 >= frame["sleep"])
        notes.assumed |= bool((times["assumed"].eq(True) & plausible).any())
        minutes = ((times[["bedtime", "wake"]].astype(float) // 1) % DAY_MINUTES).where(plausible)
        nights = frame.join(minutes.rename(columns={"bedtime": "bed"}))
        rows = [
            {"day": day.date().isoformat(), **{name: _number(value) for name, value in zip(nights.columns, values)}}
            for day, *values in nights.itertuples(name=None)
        ]
        result.extend(add_daily(rows, *daily) if daily else rows)
    return result


def _report_clocks(schedule, timezone):
    """A report may show one recorded time even when there is no interval to plot on Sleep."""
    if "recorded_end" not in schedule or not (schedule["bedtime_start"].isna() ^ schedule["bedtime_end"].isna()).any():
        return nightly_schedule(schedule, timezone).set_index("day")

    # These two columns contain the original instants in API and file mode.
    # Never treat a discarded, implausible pair as two independent readings.
    zone = ZoneInfo(timezone)
    moments = [
        (day, _parse(begin), _parse(end))
        for day, begin, end in schedule[["day", "recorded_start", "recorded_end"]].itertuples(index=False, name=None)
        if pd.isna(begin) or pd.isna(end)
    ]
    keeps_offsets = any(stamp and stamp.utcoffset() for _, bed, wake in moments for stamp in (bed, wake))
    paired = nightly_schedule(schedule, timezone, keeps_offsets=keeps_offsets)
    if not keeps_offsets:
        keeps_offsets = any(
            stamp is not None and stamp.utcoffset()
            for field in ("recorded_start", "recorded_end")
            for stamp in map(_parse, schedule.loc[schedule["day"].isin(paired["day"]), field])
        )
    rows = []
    for day, bed, wake in moments:
        stamp = bed or wake
        if stamp is None or stamp.utcoffset() is None:
            continue
        local = stamp.astimezone(zone)
        assumed = not keeps_offsets and local.utcoffset() != stamp.utcoffset()
        if assumed:
            stamp = local
        minute = stamp.hour * 60 + stamp.minute
        rows.append((pd.Timestamp(day), minute if bed else None, minute if wake else None, None, assumed))
    fields = ["day", "bedtime", "wake", "in_bed", "assumed"]
    partial = pd.DataFrame(rows, columns=fields)
    return pd.concat([paired[fields], partial], ignore_index=True).set_index("day")


def _measurements(sleep, variability, heart_rate, start, end, stages, notes):
    """A damaged duration must not make the other nights unreadable in the offline viewer."""
    history = night_readings(sleep, variability, start, end)
    seconds = (history["sleep_minutes"] * 60).round()
    deep = (history["deep_minutes"] * 60).round()
    low = extra_readings(history, heart_rate, "Lowest heart rate")
    nights = pd.DataFrame(
        {
            "sleep": seconds,
            "deep": deep.where(deep <= seconds),
            "hrv": history["hrv_ms"].where(history["hrv_ms"] <= 1000),
            "low": low.where(low <= 300),
        }
    )
    if stages:
        # The Sleep charts use hours. Recover the recorded seconds for this
        # same main sleep, preserving a real zero and leaving unknowns blank.
        by_day = _daily_index(sleep)
        for key in ("light", "rem"):
            hours = _numbers(by_day, key)
            duration = _undisputed((hours.where(hours >= 0) * 3600).round()).reindex(nights.index)
            nights[key] = duration.where(duration <= seconds)
    notes.skipped += int((seconds > 86400).sum())
    return nights.loc[seconds.between(1, 86400)]


def add_daily(nights: list[dict], scores: pd.DataFrame, activity: pd.DataFrame) -> list[dict]:
    """Add both scores of each night's Oura date and the steps of the calendar day before it.

    A value that is missing, impossible or doubtful is None, and a day without a night adds nothing.
    """
    scores = _daily_index(scores)
    activity = _daily_index(activity)
    steps = _whole(activity, "steps", 0)
    unworn = _numbers(activity, "non_wear_time")
    # A whole day without the ring has no steps to count. A zero can also mean that the ring stayed off,
    # so it is only a measurement when the time without the ring is known.
    whole_day = DAY_MINUTES * 60
    steps = steps.where(unworn.between(0, whole_day, inclusive="left") | (steps.gt(0) & ~unworn.ge(whole_day)))
    steps.index += _DAY
    values = pd.DataFrame(
        {
            # Treat a zero score as missing, as in the ZIP viewer.
            "sleepScore": _undisputed(_whole(scores, "sleep_score", 1, 100)),
            "readiness": _undisputed(_whole(scores, "readiness_score", 1, 100)),
            "steps": _undisputed(steps),
        }
    ).reindex(pd.to_datetime([night["day"] for night in nights]))
    return [
        {**night, **{name: _number(value) for name, value in zip(values.columns, row)}}
        for night, row in zip(nights, values.itertuples(index=False, name=None))
    ]


def _daily_index(frame: pd.DataFrame) -> pd.DataFrame:
    if "day" not in frame:
        return pd.DataFrame(index=pd.DatetimeIndex([], name="day"))
    days = pd.to_datetime(frame["day"], errors="coerce").dt.normalize()
    return frame.assign(day=days).dropna(subset=["day"]).set_index("day")


def _undisputed(values: pd.Series) -> pd.Series:
    """Count each valid value once and leave conflicting readings blank, as in the browser."""
    if values.index.is_unique:
        return values
    by_date = values.groupby(level=0)
    return by_date.first().where(by_date.nunique() == 1)


def _numbers(frame: pd.DataFrame, name: str) -> pd.Series:
    """A source without this column has no value for any day."""
    return pd.to_numeric(frame.reindex(columns=[name])[name], errors="coerce").astype(float)


def _whole(frame: pd.DataFrame, name: str, low: int, high: float = inf) -> pd.Series:
    values = _numbers(frame, name)
    return values.where(values.between(low, high) & (values % 1 == 0))


def daily_coverage(nights: list[dict]) -> str:
    """Count the nights that have each daily value, so an absent collection is visible before sharing."""
    return _coverage(nights, _DAILY_LABELS)


def stage_coverage(nights: list[dict]) -> str:
    return _coverage(nights, {"light": "Light sleep", "rem": "REM sleep"})


def _coverage(nights, labels):
    counts = {name: sum(night.get(name) is not None for night in nights) for name in labels}
    return " · ".join(f"{label}: {counts[name]}" for name, label in labels.items())


def empty_viewer() -> str:
    """The shipped viewer only. Both the standalone download and personal reports start here."""
    try:
        page = TEMPLATE.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as error:
        raise YearPageError("The sleep year page is missing or unreadable.") from error
    if page.count(MARKER) != 1:
        raise YearPageError(f"The sleep year page must contain {MARKER} exactly once.")
    if '<template id="oura-year-data">' in page:
        raise YearPageError("The sleep year page already contains a report.")
    return page


def render_year(nights: list[dict], *, demo: bool, notes: YearNotes | None = None) -> str:
    """Return the whole page. Base64 keeps the data inert, whatever the page does with it."""
    page = empty_viewer()
    notes = notes if notes is not None else YearNotes()
    payload = {"source": "demo" if demo else "dashboard", "skipped": notes.skipped + notes.missing, "nights": nights}
    if notes.partial_import:
        payload["partialImport"] = True
    if notes.daily_files:
        payload["daily"] = notes.daily_files
    if notes.assumed:
        payload["assumedClocks"] = True
    data = b64encode(json.dumps(payload, allow_nan=False, separators=(",", ":")).encode("utf-8")).decode("ascii")
    return page.replace(MARKER, f'<template id="oura-year-data">{data}</template>')
