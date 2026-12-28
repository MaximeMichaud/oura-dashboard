"""Calendar days, coverage and comparisons shared by the dashboard, reports and terminal."""

from datetime import date, timedelta
from fractions import Fraction
from math import isfinite
from statistics import fmean

FIELDS = ("sleep_score", "readiness_score", "steps", "sleep_seconds", "hrv_ms")
DAY_COLUMNS = ("day", *FIELDS, "main_session", "off_all_day")


def _number(value, *, positive=False, integer=False):
    try:
        number = float(value)
    except (ValueError, TypeError):
        return None
    if not isfinite(number) or (positive and number <= 0):
        return None
    return int(number) if integer else number


def _day(day, sleep_score, readiness_score, steps, total_sleep, hrv, main_session, non_wear):
    duration = _number(non_wear)
    return {
        "day": day.isoformat(),
        "sleep_score": _number(sleep_score, integer=True),
        "readiness_score": _number(readiness_score, integer=True),
        "steps": _number(steps, integer=True),
        "sleep_seconds": _number(total_sleep, positive=True, integer=True),
        "hrv_ms": _number(hrv, positive=True),
        "main_session": main_session,
        "off_all_day": None if duration is None else duration >= 86400,
    }


def read_dates(cursor, start: date, end: date) -> list[dict]:
    """One statement on the same primary-night view as the Sleep page, retaining empty dates."""
    cursor.execute(
        """
        WITH calendar AS (
            SELECT %s::date + n AS day FROM generate_series(0, %s) AS days(n)
        )
        SELECT c.day, s.score, r.score, a.steps, p.total_sleep, p.average_hrv,
               p.day IS NOT NULL, a.non_wear_time
        FROM calendar c
        LEFT JOIN daily_sleep s USING(day)
        LEFT JOIN daily_readiness r USING(day)
        LEFT JOIN daily_activity a USING(day)
        LEFT JOIN sleep_primary p USING(day)
        ORDER BY c.day
        """,
        (start, (end - start).days),
    )
    return [_day(*row) for row in cursor]


def read_days(provider, start: date, end: date) -> list[dict]:
    """Use the same calendar and units for PostgreSQL, the API, file sessions and test fixtures."""
    if end < start:
        raise ValueError("The last day must follow or equal the first.")
    if hasattr(provider, "period_readings"):
        return provider.period_readings(start, end)

    def records(frame):
        return {str(row["day"])[:10]: row for row in frame.to_dict("records")}

    scores = records(provider.scores_trend(start, end))
    activity = records(provider.activity_trend(start, end))
    sleep = records(provider.sleep_duration_breakdown(start, end))
    variability = records(provider.sleep_hrv_trend(start, end))
    days = []
    for offset in range((end - start).days + 1):
        day = start + timedelta(days=offset)
        key = day.isoformat()
        daily = scores.get(key, {})
        days.append(
            _day(
                day,
                daily.get("sleep_score"),
                daily.get("readiness_score"),
                daily.get("steps"),
                sleep.get(key, {}).get("total_sleep"),
                variability.get(key, {}).get("hrv"),
                key in sleep,
                activity.get(key, {}).get("non_wear_time"),
            )
        )
    return days


def gaps(days: list[dict]) -> list[dict]:
    """Flag 24 hours or more of reported non-wear independently of missing steps."""
    rows = []
    for entry in days:
        missing = [key for key in FIELDS if entry[key] is None]
        if not entry["main_session"]:
            missing.append("main_session")
        if missing or entry["off_all_day"]:
            rows.append({"day": entry["day"], "missing": missing, "off_all_day": entry["off_all_day"]})
    return rows


def difference(recent: float | None, previous: float | None, decimals: int) -> float | None:
    """Subtract the displayed means so differences agree with the numbers on screen."""
    if recent is None or previous is None:
        return None
    return round(round(recent, decimals) - round(previous, decimals), decimals)


def hrv_reading(value: float) -> int | Fraction:
    """Keep reported decimal values exact. Most readings are whole milliseconds."""
    return int(value) if float(value).is_integer() else Fraction(str(value))


def hrv_mean(readings) -> Fraction:
    """Average a nonempty collection of exact readings without rounding a tie like 23/20 ms."""
    return Fraction(sum(readings), len(readings))


def hrv_difference(recent: Fraction | None, previous: Fraction | None) -> float | None:
    """Round the difference once, just like the reference computed from earlier nights."""
    if recent is None or previous is None:
        return None
    return float(round(recent - previous, 1))


def few_readings(readings: int, days: int) -> bool:
    """A small number of readings or sparse coverage can make an average fragile."""
    return 0 < readings < max(7, days / 2)


def compare(first: list[dict], second: list[dict], *, whole_seconds: bool = False) -> dict:
    """Keep fractional sleep seconds for minute formatting and chart positions. JSON uses whole seconds."""

    def span(group):
        return {"start": group[0]["day"], "end": group[-1]["day"], "days": len(group)}

    def stats(group, metric):
        values = [day[metric] for day in group if day[metric] is not None]
        if metric == "hrv_ms" and values:
            return hrv_mean([hrv_reading(v) for v in values]), len(values)
        return (fmean(values) if values else None, len(values))

    def display(mean, metric, precision):
        if mean is None:
            return None
        if metric == "sleep_seconds" and not whole_seconds:
            return mean
        return float(round(mean, precision))

    if not first or not second:
        raise ValueError("Each period needs at least one calendar day.")
    rows = []
    for metric in FIELDS:
        precision = 0 if metric in ("steps", "sleep_seconds") else 1
        before, m = stats(first, metric)
        recent, n = stats(second, metric)
        left, right = display(before, metric, precision), display(recent, metric, precision)
        rows.append(
            {
                "metric": metric,
                "first": left,
                "first_days": m,
                "second": right,
                "second_days": n,
                "change": hrv_difference(recent, before) if metric == "hrv_ms" else difference(right, left, precision),
            }
        )
    return {"first": span(first), "second": span(second), "rows": rows}
