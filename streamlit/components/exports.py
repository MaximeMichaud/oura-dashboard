"""Downloads use the same daily measurements as the charts, without refetching."""

import json
import math
from datetime import date

import pandas as pd

import streamlit as st


def daily_csv(frame: pd.DataFrame, columns: tuple[str, ...]) -> bytes:
    """Export only the requested date and numeric measurements, with stable headers."""
    daily = frame.reindex(columns=columns).copy()
    daily["day"] = pd.to_datetime(daily["day"]).dt.date
    daily = daily.dropna(subset=["day"]).sort_values("day", kind="stable").drop_duplicates("day", keep="last")
    for name in columns[1:]:
        daily[name] = pd.to_numeric(daily[name], errors="coerce").convert_dtypes()
    return daily.to_csv(index=False, lineterminator="\n").encode("utf-8")


def _prefix() -> str:
    return "oura-demo" if st.session_state.get("provider_mode") == "demo" else "oura"


def download_daily_csv(frame: pd.DataFrame, name: str, columns: tuple[str, ...]) -> None:
    if frame.empty:
        return
    download_csv(name, daily_csv(frame, columns))


def download_csv(name: str, content: bytes) -> None:
    """Use distinct filenames for public test data and personal downloads."""
    st.download_button(
        f"Download {name.replace('-', ' ')} CSV",
        data=content,
        file_name=f"{_prefix()}-{name}.csv",
        mime="text/csv",
        icon=":material/download:",
        help="Daily values for the selected period. Blank cells indicate missing data.",
        on_click="ignore",
    )


def night_json(night: date, session: dict, daily: pd.DataFrame) -> str:
    """Keep the Oura day score distinct from the primary session. Omit identifiers and free text."""

    def number(value):
        if pd.isna(value) or not math.isfinite(value):
            return None
        return int(value) if float(value).is_integer() else float(value)

    score = None
    if {"Date", "Score"}.issubset(daily.columns):
        scores = daily.loc[pd.to_datetime(daily["Date"]).dt.date == night, "Score"]
        if not scores.empty:
            score = number(scores.iloc[0])
    fields = {
        "total_sleep_seconds": "total_sleep",
        "awake_seconds": "awake_time",
        "deep_seconds": "deep_sleep",
        "light_seconds": "light_sleep",
        "rem_seconds": "rem_sleep",
        "latency_seconds": "latency",
        "efficiency_percent": "efficiency",
        "average_hrv_ms": "average_hrv",
        "lowest_heart_rate_bpm": "lowest_heart_rate",
    }
    return json.dumps(
        {
            "day": night.isoformat(),
            "sleep_score": score,
            "primary_sleep": {key: number(session.get(field)) for key, field in fields.items()},
        },
        allow_nan=False,
        indent=2,
    )


def download_night_json(night: date, session: dict, daily: pd.DataFrame) -> None:
    st.download_button(
        "Download selected night JSON",
        data=night_json(night, session, daily),
        file_name=f"{_prefix()}-night-{night}.json",
        mime="application/json",
        icon=":material/download:",
        help="Daily score and primary sleep summary. Excludes naps, raw samples and identifiers.",
        on_click="ignore",
    )
