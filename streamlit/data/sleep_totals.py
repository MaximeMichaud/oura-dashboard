"""Add up the measured sleep of each Oura day, naps included, without counting any minute twice."""

from __future__ import annotations

from collections import defaultdict
from typing import NamedTuple
from zoneinfo import ZoneInfo

import pandas as pd

from data.sleep_schedule import _parse

# Oura's other types are "rest", a detected nap that the wearer rejected, and "deleted".
COUNTED = ("long_sleep", "sleep", "late_nap")
FIELDS = ["id", "day", "type", "bedtime_start", "bedtime_end", "total_sleep"]
COLUMNS = ["day", "main", "other", "total", "episodes", "unmeasured", "overlap"]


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
    An amount is empty when one of its episodes has no measured sleep, because time in bed includes time awake.
    "overlap" is empty when a missing start or end prevents the check.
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
    totals = pd.DataFrame([(day, *_add_up(days[day])) for day in sorted(days)], columns=COLUMNS)
    return totals.astype({"day": "datetime64[ns]", **dict.fromkeys(COLUMNS[1:], "Int64")})


def _episode(row, zone: ZoneInfo) -> _Episode:
    begin, finish = (_instant(value, zone) for value in (row.bedtime_start, row.bedtime_end))
    if begin is None or finish is None or not 0 < finish - begin < 24 * 60 * 60:
        begin = finish = None
    # Oura only confirms an episode with sleep in it, so a zero is a missing measurement.
    asleep = row.total_sleep if row.total_sleep > 0 else None
    return _Episode("" if pd.isna(row.id) else str(row.id), row.type == "long_sleep", asleep, begin, finish)


def _instant(value, zone: ZoneInfo) -> float | None:
    stamp = _parse(value)
    if stamp is None:
        return None
    # Text without an offset, as in the demo, is already on the sleeper's clock.
    return (stamp.replace(tzinfo=zone) if stamp.tzinfo is None else stamp).timestamp()


def _add_up(episodes: list[_Episode]) -> tuple:
    """Values of one day, in the order of COLUMNS."""
    ranked = sorted(episodes, key=lambda episode: (episode.asleep is None, -(episode.asleep or 0), episode.id))
    main = next((episode for episode in ranked if episode.long), None)
    ranked.sort(key=lambda episode: episode is not main)
    counted, main_part, other_parts, shared = [], None, [], 0
    for episode in ranked:
        asleep, overlap, new = _new_sleep(episode, counted)
        counted += new
        shared += overlap
        if episode is main:
            main_part = asleep
        else:
            other_parts.append(asleep)

    unmeasured = other_parts.count(None) + (main is not None and main_part is None)
    main_minutes = None if main_part is None else round(main_part / 60)
    other_minutes = round(sum(other_parts) / 60) if other_parts and None not in other_parts else None
    # Add the displayed minutes so the total always matches its parts.
    total = None if unmeasured else (main_minutes or 0) + (other_minutes or 0)
    unchecked = len(episodes) > 1 and any(episode.begin is None for episode in episodes)
    return main_minutes, other_minutes, total, len(episodes), unmeasured, None if unchecked else round(shared / 60)


def _new_sleep(episode: _Episode, counted: list[tuple]) -> tuple[float | None, float, list[tuple]]:
    """Sleep that an episode surely adds, the time it shares with the counted ones, and the intervals it adds.

    Oura gives one amount of sleep per episode, not where it falls. Taking all the shared time out of it
    can make a day slightly too short, never too long.
    """
    if episode.begin is None:
        return episode.asleep, 0, []
    in_bed = episode.finish - episode.begin
    new = _outside(episode.begin, episode.finish, counted)
    shared = in_bed - sum(finish - begin for begin, finish in new)
    if episode.asleep is None:
        # Nothing is missing when the whole episode is already counted.
        return (None, 0, []) if new else (0, shared, [])
    return max(0, min(episode.asleep, in_bed) - shared) if shared else episode.asleep, shared, new


def _outside(begin: float, finish: float, counted: list[tuple]) -> list[tuple]:
    """Parts of an interval that no counted interval covers."""
    parts = [(begin, finish)]
    for start, end in counted:
        cut = [side for low, high in parts for side in ((low, min(high, start)), (max(low, end), high))]
        parts = [(low, high) for low, high in cut if low < high]
    return parts
