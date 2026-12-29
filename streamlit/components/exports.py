"""Downloads use the same daily measurements as the charts, without refetching."""

import json
import math
from datetime import date
from uuid import uuid4

import pandas as pd
from data.local_exports import daily_csv

import streamlit as st

# Send the selected file as data over this session's WebSocket. A Streamlit
# media URL can be prefetched, cached and clicked after the options have changed.
_send_file = st.components.v2.component(
    "private_file",
    js="""
    export default function({data, parentElement}) {
        if (parentElement.querySelector("a")) return;
        const link = document.createElement("a");
        link.hidden = true;
        link.download = data.name;
        const url = URL.createObjectURL(new Blob([data.report], {type: data.mime}));
        link.href = url;
        parentElement.appendChild(link);
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    """,
)


def private_download(label: str, *, data: str, file_name: str, mime: str, key: str) -> None:
    """Send only the file matching the choices submitted with this click."""
    if st.button(label, key=key, icon=":material/download:"):
        _send_file(
            data={"report": data, "name": file_name, "mime": f"{mime};charset=utf-8"},
            key=f"{key}_file_{uuid4().hex}",
        )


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
