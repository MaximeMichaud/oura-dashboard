"""Put one calendar year of main sleeps into a page that opens offline. This module never loads Streamlit."""

from __future__ import annotations

import json
from base64 import b64encode
from datetime import date
from math import inf
from pathlib import Path

import pandas as pd

from data.local_exports import _number, _read_frame
from data.personal import extra_readings, night_readings
from data.sleep_schedule import DAY_MINUTES, nightly_schedule

TEMPLATE = Path(__file__).parents[1] / "year" / "index.html"
MARKER = "<!--OURA_YEAR_DATA-->"

# Oura delivered no ring before this year. A live connection cannot list its years without reading every night.
FIRST_RING_YEAR = 2015
_HISTORY_START = date(2000, 1, 1)

_COLUMNS = ("day", "total_sleep", "deep", "hrv", "hr", "bedtime_start", "bedtime_end", "recorded_start")
# The same view and columns as the Sleep page, in one statement.
_NIGHTS = """
    SELECT day, total_sleep, deep_sleep / 3600.0 AS deep, average_hrv AS hrv, lowest_heart_rate AS hr,
           bedtime_start, bedtime_end, COALESCE(heart_rate->>'timestamp', hrv->>'timestamp') AS recorded_start
    FROM sleep_primary
    WHERE day >= %(start)s AND day <= %(end)s
    ORDER BY day
"""


class YearPageError(RuntimeError):
    """The page that receives the nights is missing or damaged. The readings are not the cause."""


def recorded_years(provider, today: date) -> list[int]:
    """Years to choose from, newest first. Stored history only offers the years that have a main night."""
    if hasattr(provider, "first_recorded_day"):
        return sorted({night.year for night in provider.available_nights(_HISTORY_START, today)}, reverse=True)
    return list(range(today.year, FIRST_RING_YEAR - 1, -1))


def load_year(provider, year: int, today: date, timezone: str) -> list[dict]:
    """Read a year from the source of the page. The API provider answers all four calls from one download."""
    period = _dates(year, today)
    return year_nights(
        provider.sleep_duration_breakdown(*period),
        provider.sleep_hrv_trend(*period),
        provider.sleep_resting_hr_trend(*period),
        provider.sleep_schedule(*period),
        *period,
        timezone,
    )


def query_year(cursor, year: int | None, today: date, timezone: str) -> tuple[int | None, list[dict]]:
    """Read a year for the terminal, by default the latest one with a measured main night."""
    if year is None:
        cursor.execute("SELECT max(day) FROM sleep_primary WHERE day <= %s AND total_sleep > 0", (today,))
        latest = cursor.fetchone()[0]
        if latest is None:
            return None, []
        year = latest.year
    period = _dates(year, today)
    frame = _read_frame(cursor, _NIGHTS, _COLUMNS, *period)
    return year, year_nights(frame, frame, frame, frame, *period, timezone)


def _dates(year: int, today: date) -> tuple[date, date]:
    return date(year, 1, 1), min(date(year, 12, 31), today)


def year_nights(
    sleep: pd.DataFrame,
    variability: pd.DataFrame,
    heart_rate: pd.DataFrame,
    schedule: pd.DataFrame,
    start: date,
    end: date,
    timezone: str,
) -> list[dict]:
    """One entry per Oura date with measured main sleep, holding only its date and numbers.

    Readings follow the home page and clock times follow the sleep schedule, so a missing or
    impossible value is None. A night without a sleep duration has nothing to draw and is left out.
    """
    history = night_readings(sleep, variability, start, end)
    clock = nightly_schedule(schedule, timezone).set_index("day")[["bedtime", "wake"]]
    nights = pd.DataFrame(
        {
            "sleep": (history["sleep_minutes"] * 60).round(),
            "deep": (history["deep_minutes"] * 60).round(),
            "hrv": history["hrv_ms"],
            "low": extra_readings(history, heart_rate, "Lowest heart rate"),
        }
    ).join((clock.round() % DAY_MINUTES).rename(columns={"bedtime": "bed"}))
    nights = nights.where(nights < inf)
    nights = nights[nights["sleep"] > 0]
    return [
        {"day": day.date().isoformat(), **{name: _number(value) for name, value in zip(nights.columns, values)}}
        for day, *values in nights.itertuples(name=None)
    ]


def render_year(nights: list[dict], *, demo: bool) -> str:
    """Return the whole page. Base64 keeps the data inert, whatever the page does with it."""
    try:
        page = TEMPLATE.read_text(encoding="utf-8")
    except (OSError, UnicodeDecodeError) as error:
        raise YearPageError("The sleep year page is missing or unreadable.") from error
    if page.count(MARKER) != 1:
        raise YearPageError(f"The sleep year page must contain {MARKER} exactly once.")
    payload = {"source": "demo" if demo else "dashboard", "skipped": 0, "nights": nights}
    data = b64encode(json.dumps(payload, allow_nan=False, separators=(",", ":")).encode("utf-8")).decode("ascii")
    return page.replace(MARKER, f'<template id="oura-year-data">{data}</template>')
