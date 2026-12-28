"""Optional download of a calendar year of main sleeps, whatever period the page shows."""

from __future__ import annotations

from uuid import uuid4

from data.year_report import (
    YearNotes,
    YearPageError,
    daily_coverage,
    load_year,
    recorded_years,
    render_year,
    stage_coverage,
)

import streamlit as st
from components.sidebar import _today_in_timezone

# Send the selected report as data over this session's WebSocket. A Streamlit
# media URL can be prefetched, cached and clicked after the options have changed.
_send_file = st.components.v2.component(
    "sleep_year_file",
    js="""
    export default function({data, parentElement}) {
        if (parentElement.querySelector("a")) return;
        const link = document.createElement("a");
        link.hidden = true;
        link.download = data.name;
        const url = URL.createObjectURL(new Blob([data.report], {type: "text/html;charset=utf-8"}));
        link.href = url;
        parentElement.appendChild(link);
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    """,
)


def _save_button(label: str, *, data: str, file_name: str) -> None:
    if st.button(label, key="sleep_year_save", icon=":material/download:"):
        _send_file(data={"report": data, "name": file_name}, key=f"sleep_year_file_{uuid4().hex}")


def show_sleep_year(provider, timezone: str) -> None:
    """Offer the year as one HTML file. Closed, it makes no provider request."""
    section = st.expander("Your sleep year", key="sleep_year", on_change="rerun")
    if not section.open:
        return
    today = _today_in_timezone(timezone)
    with section:
        st.caption(
            "Explore a calendar year of main nights in one file. It opens in your browser, even offline. "
            "The time range in the sidebar does not change it."
        )
        try:
            years = recorded_years(provider, today)
            if not years:
                if st.session_state.get("provider_mode") == "export":
                    st.info(f"These files have no main night with a measured duration on or before {today}.")
                else:
                    st.info("No main night recorded yet with a duration. Sync your ring in the Oura app.")
                return
            year = st.selectbox("Year", years, key="sleep_year_choice", width=160)
            include_previous = st.toggle("Include previous year", key="sleep_year_previous")
            daily = st.toggle("Include scores and previous-day steps", key="sleep_year_daily")
            stages = st.toggle("Include light and REM sleep", key="sleep_year_stages")
            notes = YearNotes()
            with st.spinner(f"Loading your nights from {year}..."):
                nights = load_year(
                    provider, year, today, timezone, daily=daily, previous=include_previous, stages=stages, notes=notes
                )
            for message in notes.messages():
                st.caption(message)
            if not nights:
                st.info(f"No measured main night in {year}. Choose another year.")
                return
            previous = sum(n["day"] < f"{year}-01-01" for n in nights)
            if include_previous and not previous:
                st.info(f"No measured main night in {year - 1}. The file only includes {year}.")
            _download(year, nights, previous, so_far=year == today.year, daily=daily, stages=stages, notes=notes)
        except YearPageError:
            st.warning("This installation is missing a working sleep year page. Update or rebuild the dashboard.")
        except Exception:
            st.warning("Could not prepare your sleep year. Check the connection, then try again here.")
            st.button("Try again", key="retry_sleep_year")


def _count(nights: int) -> str:
    return f"{nights} main night{'' if nights == 1 else 's'}"


def _download(
    year: int, nights: list[dict], previous: int, *, so_far: bool, daily: bool, stages: bool, notes: YearNotes
) -> None:
    # An unknown source counts as synthetic, so test data never passes for a personal year.
    demo = st.session_state.get("provider_mode") not in {"postgresql", "api", "export"}
    count = f"{_count(len(nights) - previous)} in {year}{' so far' if so_far else ''}"
    plural = scope = included = ""
    extra = ", plus its sleep score, readiness score and the steps of the day before when available" if daily else ""
    sleep_stages = "deep, light and REM sleep" if stages else "deep sleep"
    period = str(year)
    if previous:
        count += f" and {_count(previous)} in {year - 1}"
        plural, scope, included = "s", f" from {year - 1} and {year}", "Both years are in the file. "
        # The page saves its own copies with the same oldest and newest year.
        period = f"{year - 1}-{year}"
    st.markdown(f"**{count}** · {included}Naps are not included.")
    if daily:
        st.caption(f"Nights with daily values · {daily_coverage(nights)}")
    if stages:
        st.caption(f"Nights with stage durations · {stage_coverage(nights)}")
    _save_button(
        f"Download {'demo' if demo else 'your'} sleep year{plural}",
        data=render_year(nights, demo=demo, notes=notes),
        file_name=f"{'oura-demo' if demo else 'oura'}-sleep-year-{period}.html",
    )
    st.caption(
        f"Synthetic data{scope}. The file is marked as a demo."
        if demo
        else f"Contains private health data{scope}. Each night includes sleep duration, {sleep_stages}, "
        f"HRV, lowest heart rate, bedtime and wake-up time{extra}. Keep the file private."
    )
