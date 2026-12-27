"""Local sample days, nightly HRV readings and heart rate summaries."""

from datetime import date, datetime, time, timezone
from decimal import ROUND_HALF_UP, Decimal
from math import isfinite
from typing import NamedTuple
from zoneinfo import ZoneInfo

import pandas as pd


def local_day_start(day: date, zone: ZoneInfo) -> datetime:
    """Return the first instant of a local day for heart rate and battery samples."""
    # fold=0 selects the first repeated midnight. For a skipped midnight it
    # maps to the instant the clock jumps forward.
    return datetime.combine(day, time.min, zone).astimezone(timezone.utc)


def _average_bpm(value: float) -> float:
    """Match the daily and overall AVG(bpm)::numeric(5,1) in PostgreSQL."""
    return float(Decimal(str(value)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def nightly_hrv(value: float | None) -> float | None:
    """Use the same positive nightly average as the sleep year and period comparisons."""
    return value if value is not None and isfinite(value) and value > 0 else None


class HeartRateData(NamedTuple):
    summary: dict
    series: pd.DataFrame
    sources: pd.DataFrame
    daily: pd.DataFrame


def chart_interval(start: date, end: date, count: int) -> int:
    """Keep small selections intact. Larger selections use about 5,000 intervals per source at most."""
    if count <= 5000:
        return 0
    # Every step divides a civil day. Group by offset too, so the two copies
    # of a repeated local hour remain separate, even at a repeated midnight.
    minutes = ((end - start).days + 1) * 1440
    return next(
        (step for step in (1, 2, 5, 10, 15, 30, 60, 120, 180, 240, 360, 480, 720) if step * 5000 >= minutes), 1440
    )


def chart_series(frame: pd.DataFrame, start: date, end: date, zone: ZoneInfo) -> pd.DataFrame:
    """Put each local interval's mean at the time of its first actual sample."""
    minutes = chart_interval(start, end, len(frame))
    if not minutes:
        return frame.copy()
    stamps = frame["timestamp"]
    wall = stamps.dt.tz_convert(zone).dt.tz_localize(None)
    result = (
        frame.assign(bucket=wall.dt.floor(f"{minutes}min"), offset=wall - stamps.dt.tz_localize(None))
        .groupby(["bucket", "offset", "source"], as_index=False)
        .agg(timestamp=("timestamp", "min"), bpm=("bpm", "mean"))
        .sort_values("timestamp", ignore_index=True)[["timestamp", "bpm", "source"]]
    )
    result["bpm"] = result["bpm"].map(_average_bpm)
    result.attrs["interval_minutes"] = minutes
    return result


def summary(frame: pd.DataFrame) -> dict:
    if frame.empty:
        return {}
    bpm = frame["bpm"]
    return {
        "latest": int(bpm.iloc[-1]),
        "average": _average_bpm(bpm.mean()),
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
    result = days.groupby("day", as_index=False)["bpm"].agg(minimum="min", average="mean", maximum="max")
    result["average"] = result["average"].map(_average_bpm)
    return result


def sources(frame: pd.DataFrame) -> pd.DataFrame:
    return frame.groupby("source", as_index=False).size().rename(columns={"size": "count"})
