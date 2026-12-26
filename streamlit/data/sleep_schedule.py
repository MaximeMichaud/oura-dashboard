"""Place main sleeps on a local clock that stays continuous across midnight."""

from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone
from typing import NamedTuple
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from data.personal import MIN_NIGHTS

DAY_MINUTES = 24 * 60
MIN_GROUP = 2  # Two weekend nights are the most a single week can have.
COLUMNS = ["day", "bedtime", "wake", "middle", "in_bed", "clock", "away", "assumed"]


class Usual(NamedTuple):
    """A median clock time. At least half of the nights are within the margin, in minutes."""

    minutes: int
    margin: int


class WeekendShift(NamedTuple):
    """Median middle of the night in each group, None when the group is too small."""

    weekday: int | None
    weekend: int | None
    weekday_nights: int
    weekend_nights: int

    @property
    def minutes(self) -> int | None:
        # Subtract the displayed medians so the difference always matches them.
        return None if self.weekday is None or self.weekend is None else self.weekend - self.weekday


class _Sleep(NamedTuple):
    day: pd.Timestamp
    begin: datetime
    finish: datetime
    local: bool
    offset: timedelta | None


def _parse(value) -> datetime | None:
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value.strip())
        except ValueError:
            return None
    if not isinstance(value, datetime) or pd.isna(value):
        return None
    return value.to_pydatetime() if isinstance(value, pd.Timestamp) else value


def _recorded_offset(value, begin: datetime) -> timedelta | None:
    """UTC offset kept in a timestamp's own text, when that text describes the same bedtime."""
    stamp = _parse(value)
    # UTC offsets differ by at least 15 minutes, so a mislabeled one moves the instant by that much.
    if stamp is None or stamp.tzinfo is None or abs(stamp - begin) >= timedelta(minutes=15):
        return None
    return stamp.utcoffset()


def _sleeps(records: pd.DataFrame, zone: ZoneInfo) -> list[_Sleep]:
    """Keep the nights that have a plausible start and end, as instants."""
    sleeps = {}
    fields = records.reindex(columns=["day", "bedtime_start", "bedtime_end", "recorded_start"])
    for day, start, end, recorded in fields.itertuples(index=False, name=None):
        begin, finish = _parse(start), _parse(end)
        if pd.isna(day) or begin is None or finish is None:
            continue
        # Text without an offset, as in the demo, is already on the sleeper's clock.
        local = begin.tzinfo is None
        begin, finish = (
            (stamp.replace(tzinfo=zone) if stamp.tzinfo is None else stamp).astimezone(timezone.utc)
            for stamp in (begin, finish)
        )
        if timedelta(0) < finish - begin < timedelta(days=1):
            day = pd.Timestamp(day).normalize()
            sleeps[day] = _Sleep(day, begin, finish, local, _recorded_offset(recorded, begin))
    return [sleeps[day] for day in sorted(sleeps)]


def nightly_schedule(records: pd.DataFrame, timezone_name: str) -> pd.DataFrame:
    """One row per main sleep. Clock times are minutes on a shared scale, where every multiple of 1440 is midnight.

    A night keeps the UTC offset recorded at bedtime. Without a reliable one it uses the selected timezone.
    """
    zone = ZoneInfo(timezone_name)
    sleeps = _sleeps(records, zone)
    # A source that converts everything to UTC looks like a stay in London. Zero only counts as a
    # local offset when the same source also reports others.
    keeps_offsets = any(sleep.offset for sleep in sleeps)
    rows = []
    for day, begin, finish, local, offset in sleeps:
        selected = begin.astimezone(zone).utcoffset()
        if offset == timedelta(0) and not keeps_offsets and selected != offset:
            offset = None
        away = offset is not None and offset != selected
        # The selected timezone also knows about a clock change during the night. A bare offset does not.
        clock = timezone(offset) if away else zone
        midnight = datetime.combine(day, time.min)
        bedtime, wake, middle = (
            (stamp.astimezone(clock).replace(tzinfo=None) - midnight).total_seconds() / 60
            for stamp in (begin, finish, begin + (finish - begin) / 2)
        )
        in_bed = (finish - begin).total_seconds() / 60
        label = str(clock) if away else timezone_name
        rows.append((day, bedtime, wake, middle, in_bed, label, away, offset is None and not local))
    nights = pd.DataFrame(rows, columns=COLUMNS)
    if not nights.empty:
        times = ["bedtime", "wake", "middle"]
        nights[times] = nights[times].add(_whole_days_to_center(nights["middle"].to_numpy()), axis=0)
    return nights


def _whole_days_to_center(middles: np.ndarray) -> np.ndarray:
    """Whole days that bring each night next to the others, so 23:50 and 00:10 are never a day apart."""
    angles = middles * 2 * np.pi / DAY_MINUTES
    center = np.arctan2(np.sin(angles).sum(), np.cos(angles).sum()) * DAY_MINUTES / (2 * np.pi)
    return np.rint((center - middles) / DAY_MINUTES) * DAY_MINUTES


def usual_time(minutes: pd.Series) -> Usual | None:
    """Median and median distance to it. One late night barely moves either."""
    if len(minutes) < MIN_NIGHTS:
        return None
    median = minutes.median()
    return Usual(round(median), round((minutes - median).abs().median()))


def weekend_shift(nights: pd.DataFrame) -> WeekendShift:
    """Compare the middle of the night on Saturday and Sunday dates with the other days."""
    weekend = is_weekend(nights["day"])
    groups = [nights.loc[~weekend, "middle"], nights.loc[weekend, "middle"]]
    medians = [round(group.median()) if len(group) >= MIN_GROUP else None for group in groups]
    return WeekendShift(*medians, *(len(group) for group in groups))


def is_weekend(days: pd.Series) -> pd.Series:
    return pd.to_datetime(days).dt.day_of_week >= 5


def week_starts(days) -> pd.Series:
    """Monday of each day's week, as in the weekly trends."""
    return pd.Series(pd.DatetimeIndex(days)).dt.to_period("W").dt.start_time


def weekly_medians(nights: pd.DataFrame) -> pd.DataFrame:
    """Median bedtime and wake-up for each week that has a night, with the number of nights."""
    weeks = nights.assign(week=week_starts(nights["day"]).to_numpy()).groupby("week", as_index=False)
    return weeks.agg(bedtime=("bedtime", "median"), wake=("wake", "median"), nights=("day", "count"))


def missing_days(nights: pd.DataFrame, start: date, end: date) -> pd.DatetimeIndex:
    """Days without a night. The last day is left out because its night may not have synced yet."""
    return pd.date_range(start, end - timedelta(days=1)).difference(pd.DatetimeIndex(nights["day"]))


def clock_text(minutes: float) -> str:
    whole = round(minutes)
    return f"{whole // 60 % 24:02}:{whole % 60:02}"


def duration_text(minutes: float) -> str:
    hours, rest = divmod(round(minutes), 60)
    return f"{hours} h {rest:02} min" if hours else f"{rest} min"
