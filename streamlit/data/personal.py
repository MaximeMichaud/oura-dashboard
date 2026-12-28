"""Compare primary nights by Oura date. A gap never shifts the day being compared."""

from datetime import date

import pandas as pd

BASELINE_DAYS = 28
MIN_NIGHTS = 5
MEASURES = {"Time asleep": "sleep_minutes", "Deep sleep": "deep_minutes", "HRV": "hrv_ms"}
EXTRA_MEASURES = {
    "Lowest heart rate": ("sleep_resting_hr_trend", "hr", "lowest_hr_bpm"),
    "Breathing rate": ("sleep_breathing_trend", "breath", "breaths_per_minute"),
    "Temperature deviation": ("readiness_temp_trend", "temp", "temperature_deviation_c"),
}


def _by_day(frame: pd.DataFrame) -> pd.DataFrame:
    if "day" not in frame:
        return pd.DataFrame(index=pd.DatetimeIndex([], name="day"))
    days = pd.to_datetime(frame["day"], errors="coerce").dt.normalize()
    return frame.assign(day=days).dropna(subset=["day"]).drop_duplicates("day", keep="last").set_index("day")


def night_calendar(
    sleep: pd.DataFrame, variability: pd.DataFrame, start: date, end: date
) -> tuple[pd.DataFrame, pd.DatetimeIndex]:
    """Return all calendar dates and the dates with a main sleep, even a partial one."""
    stages = _by_day(sleep).reindex(columns=["total_sleep", "deep"])
    nights = stages.join(_by_day(variability).reindex(columns=["hrv"]), how="outer")
    nights = nights.reindex(pd.date_range(start, end, name="day")).apply(pd.to_numeric, errors="coerce")
    result = pd.DataFrame(index=nights.index)
    result["sleep_minutes"] = nights.total_sleep.where(nights.total_sleep > 0) / 60
    # A zero deep stage is a measurement if the sleep session itself was recorded.
    deep = nights.deep.where(nights.deep >= 0)
    deep = deep.mask(deep.eq(0) & result.sleep_minutes.isna())
    # Recover the recorded whole seconds from the chart's hours before converting to minutes.
    result["deep_minutes"] = (deep * 3600).round() / 60
    result["hrv_ms"] = nights.hrv.where(nights.hrv > 0)
    # The same main sleep may have a pulse or breathing rate but none of these three readings.
    recorded = result.index.isin(stages.index) | result.hrv_ms.notna()
    return result, result.index[recorded]


def night_readings(sleep: pd.DataFrame, variability: pd.DataFrame, start: date, end: date) -> pd.DataFrame:
    """Keep the three export measures through their last recorded date."""
    result, _ = night_calendar(sleep, variability, start, end)
    last = result.last_valid_index()
    return result.loc[:last] if last is not None else result.iloc[:0]


def baseline(values: pd.Series) -> pd.Series:
    """Use only the preceding calendar window, never the night being evaluated."""
    return values.iloc[-BASELINE_DAYS - 1 : -1].dropna()


def rolling_reference(values: pd.Series) -> pd.DataFrame:
    """Each point uses the 28 calendar days before it, including gaps in that window."""
    window = values.rolling(f"{BASELINE_DAYS}D", closed="left", min_periods=MIN_NIGHTS)
    return pd.DataFrame(
        {
            "lower": window.quantile(0.25),
            "median": window.median(),
            "upper": window.quantile(0.75),
            "count": window.count(),
        }
    )


def extra_readings(history: pd.DataFrame, records: pd.DataFrame, measure: str) -> pd.Series:
    """Only pair the same Oura date. A zero temperature deviation is meaningful."""
    _, field, column = EXTRA_MEASURES[measure]
    raw = _by_day(records).reindex(index=history.index, columns=[field])[field]
    values = pd.to_numeric(raw, errors="coerce")
    # Temperature comes from Readiness. Pulse and breathing already come from main sleep.
    if field == "temp":
        return values.where(history.notna().any(axis=1)).rename(column)
    return values.where(values > 0).rename(column)


def workout_groups(nights: pd.DatetimeIndex, workouts: pd.DataFrame, activity: pd.DataFrame) -> pd.Series:
    """Classify a night from the previous Oura day, if that day is in the selected range.

    A recorded workout is sufficient. Without a workout, require evidence of activity
    coverage before counting the date as a day with no workout logged.
    """
    group = pd.Series(pd.NA, index=nights, dtype="Int64", name="workout_previous_day")
    previous = nights - pd.Timedelta(days=1)
    daily = _by_day(activity).reindex(columns=["steps", "score", "non_wear_time"])
    off_all_day = pd.to_numeric(daily.non_wear_time, errors="coerce").ge(24 * 3600).fillna(False)
    covered = daily[["steps", "score"]].notna().any(axis=1) & ~off_all_day
    group.loc[previous.isin(covered[covered].index)] = 0
    group.loc[previous.isin(_by_day(workouts).index)] = 1
    return group.where(previous.isin(nights))


def group_medians(values: pd.Series, group: pd.Series, digits: int = 0) -> tuple[float | None, float | None, int, int]:
    """Do not show medians or a gap for undersized groups."""
    first = values[group == 1].dropna()
    other = values[group == 0].dropna()
    if min(len(first), len(other)) < MIN_NIGHTS:
        return None, None, len(first), len(other)
    return round(first.median(), digits), round(other.median(), digits), len(first), len(other)
