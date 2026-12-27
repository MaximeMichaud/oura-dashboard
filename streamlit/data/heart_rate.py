"""Nightly HRV readings and heart rate summaries."""

from math import isfinite
from typing import NamedTuple

import pandas as pd


def nightly_hrv(value: float | None) -> float | None:
    """Use the same positive nightly average as the sleep year and period comparisons."""
    return value if value is not None and isfinite(value) and value > 0 else None


class HeartRateData(NamedTuple):
    summary: dict
    series: pd.DataFrame
    sources: pd.DataFrame
    daily: pd.DataFrame


def summary(frame: pd.DataFrame) -> dict:
    if frame.empty:
        return {}
    bpm = frame["bpm"]
    return {
        "latest": int(bpm.iloc[-1]),
        "average": round(bpm.mean(), 1),
        "minimum": int(bpm.min()),
        "maximum": int(bpm.max()),
    }


def daily(frame: pd.DataFrame, timezone=None) -> pd.DataFrame:
    if frame.empty:
        return pd.DataFrame(columns=["day", "minimum", "average", "maximum"])
    times = frame["timestamp"]
    if timezone is not None:
        times = times.dt.tz_convert(timezone)
    days = frame.assign(day=times.dt.date)
    return days.groupby("day", as_index=False)["bpm"].agg(minimum="min", average="mean", maximum="max")


def sources(frame: pd.DataFrame) -> pd.DataFrame:
    return frame.groupby("source", as_index=False).size().rename(columns={"size": "count"})
