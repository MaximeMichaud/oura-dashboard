"""Select dates and measurements for a private daily CSV without requesting a new ZIP."""

from datetime import timedelta

from data.daily_export import MEASURES, OPTIONAL_MEASURES
from data.local_exports import daily_file
from data.providers import optional_daily_readings

import streamlit as st
from components import sidebar
from components.exports import private_download

_PERIODS = {"Sidebar dates": None, "Previous 7 days": 7, "Previous 30 days": 30}
_ALL_MEASURES = MEASURES | OPTIONAL_MEASURES
_DAILY_LABELS = {
    "daily_sleep": "sleep scores",
    "daily_readiness": "readiness",
    "daily_activity": "activity and steps",
    "daily_stress": "stress and recovery",
    "daily_spo2": "overnight SpO₂",
}


def _preview(rows: list[dict], counts: dict[str, int]) -> None:
    """Keep the value and the number of covered dates legible even on a phone."""
    preview = st.expander("Preview values and coverage", key="daily_preview", on_change="rerun")
    if not preview.open:
        return
    with preview:
        dates = {row["day"]: row for row in reversed(rows)}
        latest = next((day for day, row in dates.items() if any(row[name] is not None for name in counts)), None)
        if st.session_state.get("daily_preview_day") not in dates:
            st.session_state["daily_preview_day"] = latest or next(iter(dates))
        day = st.selectbox("Preview one date", list(dates), key="daily_preview_day", width=195)
        values = dates[day]
        table = ["| Reading | Value | Days |", "| --- | ---: | ---: |"]
        for key, count in counts.items():
            value = values[key] if values[key] is not None else "–"
            table.append(f"| {_ALL_MEASURES[key]} | {value} | {count} |")
        st.markdown("\n".join(table))
        st.caption("“Days” shows how many dates have this reading. The preview doesn’t change the file.")


def show_daily_export(provider, timezone: str) -> None:
    """A closed panel or an empty selection makes no additional requests."""
    if st.session_state.get("provider_mode") not in {"postgresql", "api", "export"}:
        return
    section = st.expander("Choose daily CSV columns", key="daily_export", on_change="rerun")
    if not section.open:
        return
    with section:
        today = sidebar._today_in_timezone(timezone)
        period = st.radio("Dates for this CSV", tuple(_PERIODS), horizontal=True, key="daily_period")
        if days := _PERIODS[period]:
            end = today - timedelta(days=1)
            if st.session_state["provider_mode"] == "export":
                end = min(end, provider.last_day)
            start = end - timedelta(days=days - 1)
        else:
            start, end = st.session_state["start_date"], st.session_state["end_date"]
        length = (end - start).days + 1
        st.markdown(f"**{start} to {end}** · {length} {'day' if length == 1 else 'days'}")
        st.caption("Steps stay on their Oura date. Sleep and heart readings come from the main night. No naps.")
        if st.session_state["provider_mode"] == "export" and end == provider.last_day:
            st.caption(f"The last date in your files is included. Readings for {end} may be incomplete.")
        elif end == today:
            st.caption("Today’s readings may still change.")
        options = MEASURES if st.session_state["provider_mode"] == "export" else _ALL_MEASURES
        columns = tuple(
            st.multiselect(
                "Columns after the date",
                list(options),
                default=["sleep_seconds", "hrv_ms", "steps"],
                format_func=options.get,
                key="daily_columns",
                placeholder="Select one or more measurements",
            )
        )
        if not columns:
            st.info("Choose at least one measurement to prepare a CSV.")
            return
        try:
            with optional_daily_readings() as refused:
                rows = provider.daily_export(start, end, columns)
        except Exception:
            st.warning("Could not load the selected readings. Check the connection and try again.")
            st.button("Try again", key="retry_daily_export")
            return
        if refused:
            missing = ", ".join(_DAILY_LABELS[name] for name in sorted(refused))
            st.warning(f"Oura declined access to {missing}. Those columns are blank.")
        populated = sum(any(row[name] is not None for name in columns) for row in rows)
        coverage = f"{populated} of {len(rows)} dates have at least one selected reading." if length > 1 else ""
        st.caption((coverage + " Gaps stay blank.").strip())
        counts = {name: sum(row[name] is not None for row in rows) for name in columns}
        if absent := [options[name] for name, count in counts.items() if not count]:
            st.warning("No readings in this range for " + ", ".join(absent) + ". The CSV keeps empty cells.")
        _preview(rows, counts)
        private_download(
            "Download daily CSV",
            data=daily_file(rows, columns),
            file_name=f"oura-daily-{start}-{end}.csv",
            mime="text/csv",
            key="daily_save",
        )
        st.caption("Contains private health data. Keep the CSV private.")
