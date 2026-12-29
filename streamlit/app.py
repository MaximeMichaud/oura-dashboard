"""Oura Dashboard - Streamlit app entrypoint."""

import pandas as pd
from components.icons import page_icon

import streamlit as st

st.set_page_config(
    page_title="Oura Dashboard",
    page_icon=page_icon("health_metrics"),
    layout="wide",
    initial_sidebar_state="auto",
)

from components.daily_export import show_daily_export  # noqa: E402
from components.personal import show_night_history, show_sync  # noqa: E402
from components.sidebar import open_page, render_sidebar  # noqa: E402
from components.year_report import show_sleep_year  # noqa: E402
from data.providers import get_provider, optional_daily_readings  # noqa: E402

render_sidebar()
st.title("Oura Dashboard")

mode = st.session_state.get("provider_mode")
timezone = st.session_state["user_timezone"]
if mode == "postgresql":
    show_sync(get_provider(), timezone)
elif mode == "api":
    st.caption("Connected to the Oura API")


def show_scores() -> None:
    """Look up scores only when asked, within the selected local calendar window."""
    start, today = st.session_state["start_date"], st.session_state["end_date"]
    provider = get_provider()
    missing = "No score" if st.session_state.get("period_end_complete") else "Pending"
    if mode == "export":
        missing = "Not in files"

    def load(fetch):
        try:
            return fetch(start, today)
        except Exception:
            return None

    with optional_daily_readings() as refused:
        scores = load(provider.scores_trend)
        activity = load(provider.activity_trend)
    st.caption(f"Scores for {today} · {timezone}")
    if scores is None or activity is None:
        st.warning("Some scores could not be loaded. Check your connection and try again.")
    for column, (label, data, key, collection) in zip(
        st.columns(3),
        [
            ("Sleep", scores, "sleep_score", "daily_sleep"),
            ("Readiness", scores, "readiness_score", "daily_readiness"),
            ("Activity", activity, "score", "daily_activity"),
        ],
    ):
        if data is None or collection in refused:
            column.metric(label, "Unavailable")
            continue
        daily = data.reindex(columns=["day", key]).dropna()
        days = pd.to_datetime(daily["day"]).dt.date
        daily = daily.assign(day=days)[days.between(start, today)].sort_values("day")
        if daily.empty:
            column.metric(label, missing)
            column.caption("No score in this range")
        elif daily.iloc[-1]["day"] == today:
            column.metric(label, f"{daily.iloc[-1][key]:.0f}")
        else:
            column.metric(label, missing)
            column.caption(f"Last score: {daily.iloc[-1][key]:.0f} on {daily.iloc[-1]['day']}")


def show_connected_pages() -> None:
    score_day = f"on {st.session_state['end_date']}" if st.session_state.get("period_end_complete") else "today"
    if st.toggle(f"Which scores are available {score_day}?", key="check_scores"):
        show_scores()

    for column, (path, title, icon, detail) in zip(
        st.columns(3),
        [
            ("1_Overview", "Overview", "dashboard", "Find missing days, compare two periods and print a report."),
            ("2_Sleep", "Sleep", "bedtime", "Match each heart rate or HRV reading to a sleep phase."),
            ("7_Context", "Context", "event_note", "Open Tags to compare scores with and without a logged habit."),
        ],
    ):
        with column:
            open_page(path, title, icon)
            st.caption(detail)

    for column, (path, title, icon, detail) in zip(
        st.columns(3),
        [
            ("4_Activity", "Activity", "directions_run", "Pair each workout day with the following night."),
            ("3_Readiness", "Readiness", "bolt", "Check which contributors are available for your readiness score."),
            (
                "5_Body",
                "Body",
                "monitor_heart",
                "Find the diamond marking a change in the cardiovascular age algorithm.",
            ),
        ],
    ):
        with column:
            open_page(path, title, icon)
            st.caption(detail)

    with st.container(horizontal=True):
        open_page("6_Heart_Rate", "Heart rate samples", "favorite")
        open_page("8_Ring", "Ring battery and profile", "circle")


show_night_history(get_provider(), st.session_state["start_date"], st.session_state["end_date"])
open_page("2_Sleep", "Explore sleep stages and HRV", "bedtime")
with optional_daily_readings():
    show_sleep_year(get_provider(), timezone)
show_daily_export(get_provider(), timezone)

st.subheader("Explore your data")
# Let both modes finish normally so Streamlit clears the options of a collapsed year panel.
if mode == "export":
    from data.oura_files import FILES

    files = get_provider().collections
    st.caption("Open in this session: " + ", ".join(name for name, collection in FILES.items() if collection in files))
    open_page("1_Overview", "Overview", "dashboard")
    st.caption("Find missing nights or compare two periods from your files.")
    if files.intersection({"daily_sleep", "daily_readiness", "daily_activity"}):
        show_scores()
    else:
        st.caption(
            "For daily scores, open dailysleep.csv, dailyreadiness.csv or dailyactivity.csv with sleepmodel.csv."
        )
    if "daily_readiness" in files:
        open_page("3_Readiness", "Readiness", "bolt")
    if files.intersection({"daily_activity", "workout"}):
        open_page("4_Activity", "Activity", "directions_run")
else:
    show_connected_pages()
