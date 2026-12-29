"""One row per Oura date for the terminal and the interactive CSV picker."""

from datetime import date, timedelta
from math import isfinite

# Same names and units as the numeric columns in the offline daily spreadsheet.
MEASURES = {
    "sleep_score": "Sleep score",
    "readiness_score": "Readiness score",
    "activity_score": "Activity score",
    "steps": "Steps",
    "sleep_seconds": "Time asleep (s)",
    "deep_seconds": "Deep sleep (s)",
    "light_seconds": "Light sleep (s)",
    "rem_seconds": "REM sleep (s)",
    "hrv_ms": "Average HRV (ms)",
    "lowest_hr_bpm": "Lowest heart rate (bpm)",
}

# Read all four collections from one snapshot. Never put a column name from the request into SQL.
_DAILY = """
    SELECT day, s.score, r.score, a.score, a.steps, a.non_wear_time,
           p.total_sleep, p.deep_sleep, p.light_sleep, p.rem_sleep,
           p.average_hrv, p.lowest_heart_rate
    FROM daily_sleep s
    FULL OUTER JOIN daily_readiness r USING (day)
    FULL OUTER JOIN daily_activity a USING (day)
    FULL OUTER JOIN sleep_primary p USING (day)
    WHERE day >= %(start)s AND day <= %(end)s
    ORDER BY day
"""


def checked_columns(columns: tuple[str, ...] | None = None) -> tuple[str, ...]:
    """Keep the chosen order. The date always comes first."""
    if columns is None:
        return tuple(MEASURES)
    if not columns or len(set(columns)) != len(columns) or any(name not in MEASURES for name in columns):
        raise ValueError("Choose one or more distinct measurements. The date is automatic. Use " + ", ".join(MEASURES))
    return columns


def _number(value, low, high, *, whole=False):
    if value is None or isinstance(value, (str, bool)):
        return None
    number = float(value)
    if not isfinite(number) or not low <= number <= high or (whole and not number.is_integer()):
        return None
    return int(number) if number.is_integer() else number


def measurements(sleep_score, readiness_score, activity_score, steps, non_wear, sleep, deep, light, rem, hrv, low):
    """Keep steps on the activity date. Nightly measures require a measured main sleep."""
    duration = _number(sleep, 1, 86400, whole=True)
    steps = _number(steps, 0, 2**53 - 1, whole=True)
    unworn = _number(non_wear, 0, float("inf"))
    if (unworn is not None and unworn >= 86400) or (steps == 0 and unworn is None):
        steps = None
    return {
        "sleep_score": _number(sleep_score, 1, 100, whole=True),
        "readiness_score": _number(readiness_score, 1, 100, whole=True),
        "activity_score": _number(activity_score, 1, 100, whole=True),
        "steps": steps,
        "sleep_seconds": duration,
        "deep_seconds": _number(deep, 0, duration, whole=True) if duration else None,
        "light_seconds": _number(light, 0, duration, whole=True) if duration else None,
        "rem_seconds": _number(rem, 0, duration, whole=True) if duration else None,
        "hrv_ms": _number(hrv, 0.01, 1000) if duration else None,
        "lowest_hr_bpm": _number(low, 1, 300) if duration else None,
    }


def calendar(start: date, end: date, by_day: dict[str, dict], columns: tuple[str, ...]) -> list[dict]:
    """Never drop dates, including when every chosen cell on a date is blank."""
    rows = []
    for offset in range((end - start).days + 1):
        day = (start + timedelta(days=offset)).isoformat()
        values = by_day.get(day, {})
        rows.append({"day": day, **{name: values.get(name) for name in columns}})
    return rows


def read_daily(cursor, start: date, end: date, columns: tuple[str, ...]) -> list[dict]:
    cursor.execute(_DAILY, {"start": start, "end": end})
    by_day = {day.isoformat(): measurements(*values) for day, *values in cursor.fetchall()}
    return calendar(start, end, by_day, columns)
