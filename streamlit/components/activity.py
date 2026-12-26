"""Activity page details derived from the range queries the providers already expose."""

import pandas as pd


def _duration_label(seconds) -> str:
    """Keep a missing duration, a recorded zero and a few seconds apart."""
    if pd.isna(seconds):
        return "unavailable"
    minutes = round(seconds / 60)
    if seconds > 0 and minutes == 0:
        return "under 1 min"
    hours, minutes = divmod(minutes, 60)
    if not hours:
        return f"{minutes} min"
    return f"{hours} h {minutes} min" if minutes else f"{hours} h"


def non_wear_caption(activity: dict) -> str | None:
    """Date the activity record and state how long the ring was off."""
    day = activity.get("day")
    if pd.isna(day):
        return None
    return f"Activity on {pd.Timestamp(day):%Y-%m-%d} · Ring not worn: {_duration_label(activity.get('non_wear_time'))}"


def workout_minutes(workouts: pd.DataFrame) -> pd.DataFrame:
    """Total the workout minutes of each day. A workout without both times leaves its day unknown."""
    # API ranges can mix UTC offsets and optional fractions of a second.
    starts, ends = (
        pd.to_datetime(workouts[column], format="ISO8601", utc=True) for column in ("start_datetime", "end_datetime")
    )
    minutes = pd.DataFrame(
        {"day": pd.to_datetime(workouts["day"]), "duration_min": (ends - starts).dt.total_seconds() / 60}
    )
    return minutes.groupby("day", as_index=False)["duration_min"].sum(skipna=False)


def following_nights(workouts: pd.DataFrame, stages: pd.DataFrame, hrv: pd.DataFrame) -> pd.DataFrame:
    """Pair each workout day with the main sleep dated the next day, never with a later one."""
    sleep = stages.reindex(columns=["day", "deep", "light", "rem"])
    # A main sleep always has some sleep in it, so a zero total means the stages are missing.
    hours = sleep[["deep", "light", "rem"]].astype(float).sum(axis=1, skipna=False)
    # Prefer the measured total even if some of the phases were not reported.
    if "total_sleep" in stages:
        hours = (pd.to_numeric(stages["total_sleep"]) / 3600).fillna(hours)
    sleep = pd.DataFrame({"next_day": pd.to_datetime(sleep["day"]), "sleep_h": hours.where(hours > 0)})
    variability = hrv.reindex(columns=["day", "hrv"])
    variability = pd.DataFrame(
        {"next_day": pd.to_datetime(variability["day"]), "hrv_ms": variability["hrv"].astype(float)}
    )
    nights = sleep.merge(variability, on="next_day", how="outer")

    days = workout_minutes(workouts)
    days["next_day"] = days["day"] + pd.Timedelta(days=1)
    pairs = days.merge(nights, on="next_day", how="left").sort_values("day", ascending=False, ignore_index=True)
    recorded = pairs["next_day"].isin(nights["next_day"])
    pairs["night"] = pairs["next_day"].dt.strftime("%Y-%m-%d").where(recorded, "Night unavailable")
    return pairs[["day", "duration_min", "night", "sleep_h", "hrv_ms"]]
