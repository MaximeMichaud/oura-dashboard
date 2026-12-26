"""Review an Oura daily oxygen average beside the end of that day's main sleep."""

import json
from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

import pandas as pd

import streamlit as st


def export_nights(
    readings: pd.DataFrame, ends: pd.DataFrame, zone: str, *, demo: bool, now: datetime
) -> tuple[str, int]:
    """Return the last seven unambiguous nights and the number of rejected Oura days."""
    local_zone = ZoneInfo(zone)
    averages = {}
    timestamps = {}
    for row in readings.itertuples():
        day = pd.Timestamp(row.day).date()
        value = pd.to_numeric(row.spo2, errors="coerce")
        valid = pd.notna(value) and 0 < value <= 100
        averages.setdefault(day, set()).add(float(value) if valid else None)
    for row in ends.itertuples():
        day = pd.Timestamp(row.day).date()
        if day not in averages:
            continue
        stamp = pd.to_datetime(row.bedtime_end, errors="coerce", format="ISO8601")
        if pd.notna(stamp) and stamp.tzinfo is None and demo:
            # Only the standalone demo makes wall-clock times without offsets.
            stamp = stamp.tz_localize(local_zone, ambiguous="NaT", nonexistent="NaT")
        local = None
        if pd.notna(stamp) and stamp.tzinfo is not None and stamp <= now:
            wall_time = stamp.tz_convert(local_zone)
            if wall_time.date() == day:
                local = wall_time.isoformat(timespec="seconds")
        timestamps.setdefault(day, set()).add(local)

    nights = []
    for day, values in sorted(averages.items()):
        times = timestamps.get(day, set())
        if len(times) == len(values) == 1 and None not in times and None not in values:
            nights.append({"day": day.isoformat(), "sleep_end": next(iter(times)), "spo2_percent": next(iter(values))})

    payload = {
        "schema": "oura-spo2-v1",
        "source": "demo" if demo else "oura",
        "timezone": zone,
        "nights": nights[-7:],
    }
    return json.dumps(payload, indent=2, allow_nan=False), len(averages) - len(nights)


def review_spo2(provider, readings: pd.DataFrame, start: date, end: date) -> None:
    if readings.empty or not st.toggle("Export nightly SpO₂", key="export_spo2"):
        return
    zone = st.session_state.get("user_timezone", "UTC")
    demo = st.session_state.get("provider_mode") not in {"api", "postgresql"}
    try:
        ends = provider.primary_sleep_ends(start, end)
    except Exception:
        st.warning("Could not load sleep times. The oxygen chart is still available.")
        return
    output, skipped = export_nights(readings, ends, zone, demo=demo, now=datetime.now(UTC))
    nights = json.loads(output)["nights"]
    with st.container(border=True):
        st.markdown("**Nightly averages for Apple Shortcuts**")
        st.caption(
            f"Up to seven recent nights in {zone}. Each time marks the end of the main sleep. "
            "The percentage is Oura’s average for the night."
        )
        if skipped:
            st.caption(
                f"Days excluded in this range: {skipped}. Check for missing or conflicting data, "
                "future timestamps or a sleep end outside its Oura day in this time zone."
            )
        if not nights:
            st.info("No matching nights. Try a longer range or the time zone where you slept.")
            return
        st.table(
            [
                {"Oura day": n["day"], "Sleep end": n["sleep_end"][11:], "SpO₂": f"{n['spo2_percent']:g}%"}
                for n in nights
            ],
            hide_index=True,
        )
        if demo:
            st.caption("Synthetic data · Preview only. The shortcut skips Health writes for demo files.")
        else:
            st.caption("This file contains health data. Review the dates and keep it private.")
        st.download_button(
            "Download demo SpO₂ JSON" if demo else "Download SpO₂ JSON",
            data=output,
            file_name="oura-demo-spo2.json" if demo else "oura-spo2.json",
            mime="application/json",
            icon=":material/download:",
            on_click="ignore",
        )
