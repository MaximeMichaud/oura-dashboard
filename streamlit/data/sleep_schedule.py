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
    """Median midpoint in each group, None for too few nights or no typical time."""

    weekday: int | None
    weekend: int | None
    weekday_nights: int
    weekend_nights: int

    @property
    def varies(self) -> bool:
        return (self.weekday is None and self.weekday_nights >= MIN_GROUP) or (
            self.weekend is None and self.weekend_nights >= MIN_GROUP
        )

    @property
    def minutes(self) -> int | None:
        if self.weekday is None or self.weekend is None:
            return None
        return _clock_delta(self.weekend, self.weekday)


class _Sleep(NamedTuple):
    day: pd.Timestamp
    begin: datetime
    finish: datetime
    local: bool
    offset: timedelta | None
    wake_offset: timedelta | None


def _parse(value) -> datetime | None:
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value.strip())
        except ValueError:
            return None
    if not isinstance(value, datetime) or pd.isna(value):
        return None
    return value.to_pydatetime() if isinstance(value, pd.Timestamp) else value


def _recorded_offset(value, instant: datetime) -> timedelta | None:
    """UTC offset kept in a timestamp's own text, when that text describes the same bedtime or wake-up."""
    stamp = _parse(value)
    # UTC offsets differ by at least 15 minutes, so a mislabeled one moves the instant by that much.
    if stamp is None or stamp.tzinfo is None or abs(stamp - instant) >= timedelta(minutes=15):
        return None
    return stamp.utcoffset()


def _sleeps(records: pd.DataFrame, zone: ZoneInfo) -> list[_Sleep]:
    """Keep the nights that have a plausible start and end, as instants."""
    sleeps = {}
    fields = records.reindex(columns=["day", "bedtime_start", "bedtime_end", "recorded_start", "recorded_end"])
    for day, start, end, *recorded in fields.itertuples(index=False, name=None):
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
            sleeps[day] = _Sleep(day, begin, finish, local, *map(_recorded_offset, recorded, (begin, finish)))
    return [sleeps[day] for day in sorted(sleeps)]


def _local_offset(offset: timedelta | None, selected: timedelta, keeps_offsets: bool) -> timedelta | None:
    """A source that converts everything to UTC looks like a stay in London.

    Zero only counts as a local offset when the same source also reports others, or in a timezone at zero.
    """
    return offset if offset or keeps_offsets or offset == selected else None


def nightly_schedule(records: pd.DataFrame, timezone_name: str, *, keeps_offsets: bool = False) -> pd.DataFrame:
    """One row per main sleep. Clock times are minutes on a shared scale, where every multiple of 1440 is midnight.

    A night keeps the UTC offsets recorded at bedtime and at wake-up, which differ after a flight or a clock
    change. The optional "recorded_end" column has the second one. Without it the wake-up follows the bedtime,
    and without a reliable offset at bedtime the whole night uses the selected timezone.

    Set keeps_offsets when other records of the same source already have an offset other than zero.
    """
    zone = ZoneInfo(timezone_name)
    sleeps = _sleeps(records, zone)
    keeps_offsets = keeps_offsets or any(sleep.offset or sleep.wake_offset for sleep in sleeps)
    rows = []
    for day, begin, finish, local, offset, wake_offset in sleeps:
        selected, wake_selected = (stamp.astimezone(zone).utcoffset() for stamp in (begin, finish))
        offset = _local_offset(offset, selected, keeps_offsets)
        wake_offset = _local_offset(wake_offset, wake_selected, keeps_offsets)
        if wake_offset is None:
            # The selected timezone also knows about a clock change during the night. A bare offset does not.
            wake_offset = wake_selected if offset == selected else offset
        away = offset is not None and (offset, wake_offset) != (selected, wake_selected)
        clocks = (timezone(offset), timezone(wake_offset)) if away else (zone, zone)
        midnight = datetime.combine(day, time.min)
        # Two offsets do not tell when the clock changed, so the middle stays on the bedtime clock. It then
        # remains between the bedtime and the end of the time in bed, even after a flight west.
        bedtime, wake, middle = (
            (stamp.astimezone(clock).replace(tzinfo=None) - midnight).total_seconds() / 60
            for stamp, clock in zip((begin, finish, begin + (finish - begin) / 2), (*clocks, clocks[0]))
        )
        in_bed = (finish - begin).total_seconds() / 60
        label = " then ".join(dict.fromkeys(map(str, clocks)))
        rows.append((day, bedtime, wake, middle, in_bed, label, away, offset is None and not local))
    nights = pd.DataFrame(rows, columns=COLUMNS)
    if not nights.empty:
        times = ["bedtime", "wake", "middle"]
        nights[times] = nights[times].add(_whole_days_to_center(nights["middle"].to_numpy()), axis=0)
    return nights


def _whole_days_to_center(middles: np.ndarray) -> np.ndarray:
    """Cut the clock in its largest empty gap, as in the year viewer."""
    # Cutting opposite the average can split a second shift even when its hours are nearly identical.
    times = np.unique(middles % DAY_MINUTES)
    gaps = np.diff(times, append=times[0] + DAY_MINUTES)
    cuts = (times + gaps / 2) % DAY_MINUTES
    # Break ties at the cut closest to noon, keeping the usual overnight hours together.
    centers = cuts[gaps == gaps.max()] - DAY_MINUTES / 2
    center = centers[np.argmin(abs(centers))]
    return np.rint((center - middles) / DAY_MINUTES) * DAY_MINUTES


def _clock_delta(minutes, center):
    """Shortest difference on the clock, even when two times straddle midnight."""
    return (minutes - center + DAY_MINUTES // 2) % DAY_MINUTES - DAY_MINUTES // 2


def _typical_time(minutes: pd.Series, minimum: int = 1) -> float | None:
    """Match the annual viewer. A median between opposite work shifts can be hours from either."""
    if len(minutes) < minimum:
        return None
    values = minutes.to_numpy()
    center = float(np.median(values))
    close = abs(_clock_delta(values, center)) <= 180
    return center if close.sum() * 5 > len(values) * 3 else None


def usual_time(minutes: pd.Series) -> Usual | None:
    """Measure the margin on the same minute clock as the card and the CSV."""
    center = _typical_time(minutes, MIN_NIGHTS)
    if center is None:
        return None
    displayed = round(center)
    distances = abs(_clock_delta(minutes.round(), displayed))
    return Usual(displayed, round(distances.median()))


def weekend_shift(nights: pd.DataFrame) -> WeekendShift:
    """Compare the middle of the night on Saturday and Sunday dates with the other days."""
    weekend = is_weekend(nights["day"])
    groups = [nights.loc[~weekend, "middle"], nights.loc[weekend, "middle"]]
    medians = (_typical_time(group, MIN_GROUP) for group in groups)
    displayed = [round(center) if center is not None else None for center in medians]
    return WeekendShift(*displayed, *(len(group) for group in groups))


def is_weekend(days: pd.Series) -> pd.Series:
    return pd.to_datetime(days).dt.day_of_week >= 5


def week_starts(days) -> pd.Series:
    """Monday of each day's week, as in the weekly trends."""
    return pd.Series(pd.DatetimeIndex(days)).dt.to_period("W").dt.start_time


def weekly_medians(nights: pd.DataFrame) -> pd.DataFrame:
    """Keep the weekly counts even when the two ends of a bar would not represent the nights."""
    weeks = nights.assign(week=week_starts(nights["day"]).to_numpy()).groupby("week", as_index=False)
    return weeks.agg(
        bedtime=("bedtime", _typical_time),
        wake=("wake", _typical_time),
        in_bed=("in_bed", "median"),
        nights=("day", "count"),
    )


def missing_days(nights: pd.DataFrame, start: date, end: date) -> pd.DatetimeIndex:
    """All dates without times in the inclusive selection, including either boundary."""
    return pd.date_range(start, end).difference(pd.DatetimeIndex(nights["day"]))


def clock_text(minutes: float) -> str:
    whole = round(minutes)
    return f"{whole // 60 % 24:02}:{whole % 60:02}"


def duration_text(minutes: float) -> str:
    hours, rest = divmod(round(minutes), 60)
    return f"{hours} h {rest:02} min" if hours else f"{rest} min"
