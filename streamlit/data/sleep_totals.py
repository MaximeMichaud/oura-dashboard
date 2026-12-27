"""Estimate daily sleep with naps, preserving uncertainty when episodes overlap."""

from __future__ import annotations

from bisect import bisect_left, bisect_right
from collections import defaultdict
from math import inf, isfinite
from typing import NamedTuple
from zoneinfo import ZoneInfo

import pandas as pd

from data.sleep_schedule import _parse

# Oura's other types are "rest", a detected nap that the wearer rejected, and "deleted".
COUNTED = ("long_sleep", "sleep", "late_nap")
FIELDS = ["id", "day", "type", "bedtime_start", "bedtime_end", "total_sleep"]
COLUMNS = ["day", "main", "other", "total", "episodes", "unmeasured", "overlap", "cross_day_overlap"]


class _Episode(NamedTuple):
    """Durations and instants in seconds, None when they are missing or impossible."""

    id: str
    long: bool
    asleep: float | None
    begin: float | None
    finish: float | None


def daily_totals(records: pd.DataFrame, timezone_name: str) -> pd.DataFrame:
    """One row per Oura day that has sleep, in whole minutes.

    A day keeps the main sleep shown everywhere else. Its other episodes, short or long, go to "other".
    Unmeasured time outside the measured episodes leaves the total blank. If different Oura days claim
    the same time we cannot allocate it to either day, so only show the individual parts.
    """
    zone = ZoneInfo(timezone_name)
    rows = records.reindex(columns=FIELDS)
    # The last copy of a record wins, as in the import. Read its type afterward, since it may now be deleted.
    rows = rows[rows["id"].isna() | ~rows.duplicated("id", keep="last")]
    rows = rows[rows["type"].isin(COUNTED) & rows["day"].notna()]
    rows = rows.assign(total_sleep=pd.to_numeric(rows["total_sleep"], errors="coerce"))
    days = defaultdict(list)
    for row in rows.itertuples(index=False):
        days[pd.Timestamp(row.day).normalize()].append(_episode(row, zone))
    conflicts = _cross_day_overlaps(days)
    totals = pd.DataFrame([(day, *_add_up(days[day], day in conflicts)) for day in sorted(days)], columns=COLUMNS)
    return totals.astype({"day": "datetime64[ns]", **dict.fromkeys(COLUMNS[1:], "Int64")})


def _episode(row, zone: ZoneInfo) -> _Episode:
    begin, finish = (_instant(value, zone) for value in (row.bedtime_start, row.bedtime_end))
    # A duration of zero does not establish any measured sleep.
    asleep = (
        row.total_sleep if pd.notna(row.total_sleep) and isfinite(row.total_sleep) and row.total_sleep > 0 else None
    )
    if begin is None or finish is None or not 0 < finish - begin <= 86400 or (asleep or 0) > finish - begin:
        begin = finish = None
    return _Episode("" if pd.isna(row.id) else str(row.id), row.type == "long_sleep", asleep, begin, finish)


def _instant(value, zone: ZoneInfo) -> float | None:
    stamp = _parse(value)
    if stamp is None:
        return None
    # Text without an offset, as in the demo, is already on the sleeper's clock.
    return (stamp.replace(tzinfo=zone) if stamp.tzinfo is None else stamp).timestamp()


def _cross_day_overlaps(days) -> set:
    """Sweep known intervals in instant order, including trips and clock changes."""
    windows = sorted(
        (record.begin, record.finish, day)
        for day, records in days.items()
        for record in records
        if record.begin is not None
    )
    conflicts = set()
    latest_end, latest_day = -inf, None
    for begin, end, day in windows:
        if begin < latest_end and day != latest_day:
            conflicts.update((day, latest_day))
        if end > latest_end:
            latest_end, latest_day = end, day
    return conflicts


def _windows(episodes: list[_Episode]) -> tuple[list[tuple], float]:
    """Merge time in bed, counting each additional copy of a shared second."""
    windows = []
    shared = 0
    for begin, end in sorted((ep.begin, ep.finish) for ep in episodes if ep.begin is not None):
        if windows and begin <= windows[-1][1]:
            left, right = windows.pop()
            shared += min(right, end) - begin
            windows.append((left, max(right, end)))
        else:
            windows.append((begin, end))
    return windows, shared


def _minimum_sleep(measured: list[_Episode]) -> float:
    """Least distinct sleep in seconds consistent with the measured durations.

    Process intervals by end time. When one needs more sleep than the earlier
    intervals already account for, place the extra seconds as late as possible.
    This leaves the most overlap available to every later interval. The selected
    blocks are disjoint and store the cumulative duration through their end.
    """
    blocks = []
    total = 0
    timed = (ep for ep in measured if ep.begin is not None)
    for ep in sorted(timed, key=lambda ep: ep.finish):
        index = bisect_left(blocks, (ep.begin,)) - 1
        before = 0
        if index >= 0:
            _, end, cumulative = blocks[index]
            before = cumulative - max(0, end - ep.begin)
        extra = ep.asleep - (total - before)
        if extra <= 0:
            continue
        total += extra
        start = ep.finish - extra
        while blocks and blocks[-1][1] >= start:
            lower, upper, _ = blocks.pop()
            start -= upper - lower
        blocks.append((start, ep.finish, total))
    return total


def _add_up(episodes: list[_Episode], conflict: bool) -> tuple:
    """Keep the reported main night, then derive additional minutes from the combined seconds."""
    main = min(
        (ep for ep in episodes if ep.long),
        key=lambda ep: (ep.asleep is None, -(ep.asleep or 0), ep.id),
        default=None,
    )
    measured = [ep for ep in episodes if ep.asleep is not None]
    covered, _ = _windows(measured)
    missing = 0
    for ep in episodes:
        if ep is main or ep.asleep is not None:
            continue
        # An unmeasured nap wholly inside measured windows adds no new interval.
        if ep.begin is not None:
            index = bisect_right(covered, (ep.begin, inf)) - 1
            if index >= 0 and covered[index][1] >= ep.finish:
                continue
        missing += 1
    unmeasured = missing + (main is not None and main.asleep is None)
    unchecked = len(episodes) > 1 and any(ep.begin is None for ep in episodes)
    overlap = None if unchecked else round(_windows(episodes)[1] / 60)
    seconds = _minimum_sleep(measured) + sum(ep.asleep for ep in measured if ep.begin is None)
    minutes = round(seconds / 60)
    main_minutes = round(main.asleep / 60) if main is not None and main.asleep is not None else None
    other = minutes - (main_minutes or 0) if not missing and len(episodes) > int(main is not None) else None
    total = None if unmeasured or conflict else minutes
    return main_minutes, other, total, len(episodes), unmeasured, overlap, int(conflict)
