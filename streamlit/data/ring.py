"""Ring status derived from the same readings as the battery chart."""

import pandas as pd


def _label(value) -> str | None:
    return None if pd.isna(value) else str(value).strip() or None


def charging_history(battery: pd.DataFrame, times) -> pd.DataFrame:
    """Keep charger presence independent of whether the battery is taking a charge."""

    def flag(value):
        if pd.isna(value):
            return "Unknown"
        return "Yes" if value else "No"

    history = battery.reindex(columns=["level", "charging", "in_charger"]).copy()
    history.insert(0, "Time", times)
    for column in ("charging", "in_charger"):
        history[column] = history[column].map(flag)
    return history.rename(columns={"level": "Battery (%)", "charging": "Charging", "in_charger": "In charger"})


def summarize(battery: pd.DataFrame, configs: pd.DataFrame) -> dict:
    result = {}
    if not configs.empty:
        # Lexical sorting puts e.g. 05:30:00Z after 05:30:00.500Z.
        current = configs.sort_values(
            "set_up_at", key=lambda s: pd.to_datetime(s, format="ISO8601", utc=True), na_position="first"
        ).iloc[-1]
        result.update(
            hardware_type=_label(current.get("hardware_type")), firmware_version=_label(current.get("firmware_version"))
        )
    if not battery.empty:
        latest = battery.iloc[-1]
        result.update(
            latest_level=int(latest["level"]),
            minimum_level=int(battery["level"].min()),
            timestamp=latest["timestamp"],
        )
        for key in ("charging", "in_charger"):
            value = latest.get(key)
            result[key] = None if pd.isna(value) else bool(value)
    return result


def reading_caption(summary: dict, timezone_name: str) -> str:
    stamp = pd.Timestamp(summary["timestamp"])
    if stamp.tz is None:  # Demo timestamps are in local time.
        stamp = stamp.tz_localize(timezone_name, ambiguous=False, nonexistent="shift_forward")
    else:
        stamp = stamp.tz_convert(timezone_name)
    caption = f"Latest battery reading {stamp:%Y-%m-%d %H:%M %Z}"
    if summary["charging"]:
        return caption + " · Charging"
    if summary["in_charger"]:
        return caption + (" · In charger, not charging" if summary["charging"] is False else " · In charger")
    if summary["charging"] is False:
        return caption + " · Not charging"
    return caption
