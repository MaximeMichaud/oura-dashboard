"""Compare the last seven complete days with the seven before them."""

from datetime import date, timedelta
from typing import NamedTuple

import pandas as pd

from data.periods import difference


class Week(NamedTuple):
    start: date
    end: date


class Average(NamedTuple):
    value: float | None
    days: int


def complete_weeks(today: date) -> tuple[Week, Week]:
    """Return the seven days ending yesterday, then the seven before. Today is still in progress."""
    recent = Week(today - timedelta(days=7), today - timedelta(days=1))
    previous = Week(recent.start - timedelta(days=7), recent.start - timedelta(days=1))
    return recent, previous


def average(frame: pd.DataFrame, column: str, week: Week) -> Average:
    """Average the recorded days and count them. Zero is a reading, a missing day is not."""
    daily = frame.assign(day=pd.to_datetime(frame["day"])).drop_duplicates("day", keep="last")
    in_week = daily["day"].between(pd.Timestamp(week.start), pd.Timestamp(week.end))
    values = pd.to_numeric(daily.loc[in_week, column], errors="coerce").dropna()
    return Average(None if values.empty else float(values.mean()), len(values))


def change(recent: Average, previous: Average, decimals: int) -> str | None:
    """Describe the difference between two averages, or return None if either is missing."""
    delta = difference(recent.value, previous.value, decimals)
    if delta is None:
        return None
    return f"{delta:+,.{decimals}f}" if delta else "No change"


def paired_days(frame: pd.DataFrame, columns: list[str]) -> int:
    """Count the days that have every one of these readings."""
    return int(frame.dropna(subset=columns)["day"].nunique())
