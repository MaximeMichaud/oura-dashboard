"""Review an Oura daily oxygen average beside the end of that day's main sleep."""

import json
from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

import pandas as pd

import streamlit as st


def export_nights(
    readings: pd.DataFrame,
    ends: pd.DataFrame,
    zone: str,
    *,
    demo: bool,
    now: datetime,
    include_adjacent: bool = False,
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
            # Join on Oura's date first. A different clock can move the instant
            # across midnight but must never attach it to another night's average.
            delta = (wall_time.date() - day).days
            if delta == 0 or (include_adjacent and abs(delta) == 1):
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
    now = datetime.now(UTC)
    output, skipped = export_nights(readings, ends, zone, demo=demo, now=now, include_adjacent=demo)
    with st.container(border=True, key="oxygen_review"):
        st.markdown("**Nightly averages for Apple Shortcuts**")
        st.caption(
            f"Up to seven recent nights in {zone}. Each time marks the end of the main sleep. "
            "The percentage is Oura’s average for the night."
        )
        if skipped and not demo:
            extra, remaining = export_nights(readings, ends, zone, demo=False, now=now, include_adjacent=True)
            if extra != output and st.checkbox(
                "Include wake times on the previous or next local date",
                key=f"spo2_travel_{zone}_{start}_{end}",
                help="After travel, choose your phone’s time zone and check both dates before using the file.",
            ):
                output, skipped = extra, remaining
        nights = json.loads(output)["nights"]
        if skipped:
            st.caption(
                f"Days excluded in this range: {skipped}. Check for missing averages or sleep times, "
                "future times or a wake date that differs from the Oura day."
            )
        if not nights:
            st.info("No matching nights. Each export needs both a nightly average and a confirmed wake time.")
            return
        shifted = any(n["sleep_end"][:10] != n["day"] for n in nights)
        if shifted:
            st.caption(
                "The wake date in this time zone differs from the Oura day. "
                "Check the local dates and times before using this file."
            )
            # On a narrow screen the full local timestamp can otherwise split an Oura date at a hyphen.
            st.html("<style>.st-key-oxygen_review table tr > :first-child {min-width:6.5em}</style>")
        st.table(
            [
                {
                    "Oura day": n["day"],
                    "Sleep end": n["sleep_end"].replace("T", " ") if shifted else n["sleep_end"][11:],
                    "SpO₂": f"{n['spo2_percent']:g}%",
                }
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
            file_name="oura-demo-spo2.json" if demo else f"oura-spo2-{nights[0]['day']}-to-{nights[-1]['day']}.json",
            mime="application/json",
            icon=":material/download:",
            on_click="ignore",
        )
