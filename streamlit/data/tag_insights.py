"""Describe scores around tagged days. A tag marks a day and does not explain its score."""

from __future__ import annotations

from datetime import date, timedelta
from typing import NamedTuple

import pandas as pd

WINDOW = timedelta(days=7)
MIN_DAYS = 2  # Below this, a group's average is a single score.
SMALL_GROUP = 5
SCORES = {"sleep_score": "Sleep", "readiness_score": "Readiness"}


class Entry(NamedTuple):
    """Oura days covered by a tag. Both ends are the same day when it has no duration."""

    start: date
    end: date


class Comparison(NamedTuple):
    score: str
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


def daily_scores(scores: pd.DataFrame) -> pd.DataFrame:
    """Index the scores by Oura day, whichever date type the provider returns."""
    frame = scores.reindex(columns=["day", *SCORES])
    frame["day"] = pd.to_datetime(frame["day"])
    frame = frame.dropna(subset=["day"]).drop_duplicates("day", keep="last").set_index("day")
    for column in SCORES:
        frame[column] = pd.to_numeric(frame[column], errors="coerce")
    return frame


def around(scores: pd.DataFrame, entry: Entry) -> pd.DataFrame:
    """Seven days on each side of the entry. A day without a score stays empty."""
    days = pd.date_range(entry.start - WINDOW, entry.end + WINDOW, name="day")
    return scores.reindex(days).rename(columns=SCORES).reset_index()


def compare(scores: pd.DataFrame, entries, start: date, end: date, lag: int = 0) -> list[Comparison]:
    """Average the scores of tagged days and of the other days in the range.

    A lag of one pairs each day with the next day's score, keeping both days inside the range.
    The difference comes from the rounded averages, so it always matches the figures on screen.
    """
    days = pd.date_range(start, end - timedelta(days=lag))
    tagged = days.isin(list(tagged_days(entries, start, end)))
    paired = scores.reindex(days + pd.Timedelta(days=lag))
    result = []
    for column, name in SCORES.items():
        with_tag = paired.loc[tagged, column].dropna()
        others = paired.loc[~tagged, column].dropna()
        tagged_mean = round(with_tag.mean(), 1) if len(with_tag) else None
        other_mean = round(others.mean(), 1) if len(others) else None
        comparable = min(len(with_tag), len(others)) >= MIN_DAYS
        result.append(
            Comparison(
                name,
                tagged_mean,
                len(with_tag),
                other_mean,
                len(others),
                round(tagged_mean - other_mean, 1) if comparable else None,
                len(days) - len(with_tag) - len(others),
            )
        )
    return result
