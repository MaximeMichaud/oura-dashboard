"""Describe readings around tagged days. A tag marks a day and does not explain its readings."""

from __future__ import annotations

from datetime import date, timedelta
from typing import NamedTuple

import pandas as pd

WINDOW = timedelta(days=7)
MIN_DAYS = 2  # Below this, a group's average is a single reading.
SMALL_GROUP = 5
SCORES = {"sleep_score": "Sleep", "readiness_score": "Readiness"}


class Measure(NamedTuple):
    """A row of the comparison. The digits are those shown on screen."""

    name: str
    unit: str = ""
    digits: int = 1


MEASURES = {
    "sleep_score": Measure("Sleep score"),
    "readiness_score": Measure("Readiness score"),
    "hrv_ms": Measure("HRV", "ms"),
    "lowest_hr_bpm": Measure("Lowest heart rate", "bpm"),
    "sleep_minutes": Measure("Time asleep", "min", digits=0),
    "latency_minutes": Measure("Sleep latency", "min", digits=0),
}


class Entry(NamedTuple):
    """Oura days covered by a tag. Both ends are the same day when it has no duration."""

    start: date
    end: date


class Comparison(NamedTuple):
    measure: Measure
    tagged_mean: float | None
    tagged_days: int
    other_mean: float | None
    other_days: int
    difference: float | None
    missing: int


def _tag_name(name, code) -> str | None:
    """Prefer the custom name, like the tags table. A bare "custom" code does not identify a tag."""
    for value in (name, None if code == "custom" else code):
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def named_entries(mentions: pd.DataFrame, start: date, end: date) -> tuple[dict[str, list[Entry]], bool]:
    """Group the entries touching the range by exact tag name.

    Names come most used first, entries newest first. The flag reports entries that carry no tag name.
    """
    starts = pd.to_datetime(mentions["start_day"], errors="coerce")
    ends = pd.to_datetime(mentions["end_day"], errors="coerce").fillna(starts)
    groups: dict[str, set[Entry]] = {}
    unnamed = False
    for name, code, first, last in zip(mentions["name"], mentions["code"], starts, ends):
        if pd.isna(first):
            continue
        entry = Entry(first.date(), max(first, last).date())
        if entry.start > end or entry.end < start:
            continue
        label = _tag_name(name, code)
        if label is None:
            unnamed = True
        else:
            groups.setdefault(label, set()).add(entry)
    order = sorted(groups, key=lambda label: (-len(tagged_days(groups[label], start, end)), label.casefold(), label))
    return {label: sorted(groups[label], reverse=True) for label in order}, unnamed


def tagged_days(entries, start: date, end: date) -> set[pd.Timestamp]:
    """Days of the range covered by at least one entry, each counted once."""
    return {day for entry in entries for day in pd.date_range(max(entry.start, start), min(entry.end, end))}


def score_range(entries: dict[str, list[Entry]], start: date, end: date) -> tuple[date, date]:
    """Range that serves the comparison and the window around every entry with a single read."""
    every = [entry for group in entries.values() for entry in group]
    first = min([start, *(entry.start for entry in every)])
    last = max([end, *(entry.end for entry in every)])
    # Do not request days to come. One more day covers timezones ahead of the server.
    return first - WINDOW, min(last + WINDOW, max(end, date.today() + timedelta(days=1)))


def _by_day(records: pd.DataFrame, columns) -> pd.DataFrame:
    """Index the columns by Oura day, whichever date type the provider returns."""
    frame = records.reindex(columns=["day", *columns])
    frame["day"] = pd.to_datetime(frame["day"])
    frame = frame.dropna(subset=["day"]).drop_duplicates("day", keep="last").set_index("day")
    for column in columns:
        frame[column] = pd.to_numeric(frame[column], errors="coerce")
    return frame


def daily_scores(scores: pd.DataFrame) -> pd.DataFrame:
    return _by_day(scores, SCORES)


def main_sleep_readings(provider, start: date, end: date) -> pd.DataFrame:
    """Read the main sleep dated each day, in displayed units.

    The four calls share one range, so the Oura API receives a single sleep request.
    """
    reads = {
        "hrv_ms": (provider.sleep_hrv_trend, "hrv"),
        "lowest_hr_bpm": (provider.sleep_resting_hr_trend, "hr"),
        "sleep_minutes": (provider.sleep_duration_breakdown, "total_sleep"),
        "latency_minutes": (provider.sleep_latency_trend, "latency_min"),
    }
    nights = pd.DataFrame({name: _by_day(read(start, end), [column])[column] for name, (read, column) in reads.items()})
    nights["sleep_minutes"] /= 60  # Providers return the total in seconds.
    # Falling asleep at once is a reading. Elsewhere, zero means that nothing was measured.
    measured = nights.gt(0)
    measured["latency_minutes"] = nights["latency_minutes"].ge(0)
    return nights.where(measured)


def around(scores: pd.DataFrame, entry: Entry) -> pd.DataFrame:
    """Seven days on each side of the entry. A day without a score stays empty."""
    days = pd.date_range(entry.start - WINDOW, entry.end + WINDOW, name="day")
    return scores.reindex(days).rename(columns=SCORES).reset_index()


def compare(readings: pd.DataFrame, entries, start: date, end: date, lag: int = 0) -> list[Comparison]:
    """Average each reading over the tagged days and over the other days in the range.

    A lag of one pairs each day with the next day's readings, keeping both days inside the range.
    Each measure counts its own days, since a night can have a duration without HRV.
    The difference comes from the rounded averages, so it always matches the figures on screen.
    """
    days = pd.date_range(start, end - timedelta(days=lag))
    tagged = days.isin(list(tagged_days(entries, start, end)))
    paired = readings.reindex(days + pd.Timedelta(days=lag))
    result = []
    for column in readings:
        measure = MEASURES[column]
        with_tag = paired.loc[tagged, column].dropna()
        others = paired.loc[~tagged, column].dropna()
        tagged_mean = round(with_tag.mean(), measure.digits) if len(with_tag) else None
        other_mean = round(others.mean(), measure.digits) if len(others) else None
        comparable = min(len(with_tag), len(others)) >= MIN_DAYS
        result.append(
            Comparison(
                measure,
                tagged_mean,
                len(with_tag),
                other_mean,
                len(others),
                round(tagged_mean - other_mean, measure.digits) if comparable else None,
                len(days) - len(with_tag) - len(others),
            )
        )
    return result
