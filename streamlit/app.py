"""Oura Dashboard - Streamlit app entrypoint."""

import os

import streamlit as st

st.set_page_config(
    page_title="Oura Dashboard",
    page_icon=":material/health_metrics:",
    layout="wide",
    initial_sidebar_state="auto",
)

from components.charts import COMPACT_TOOLBAR  # noqa: E402
from components.sidebar import render_sidebar  # noqa: E402
from components.sleep import READINGS, sleep_timeline  # noqa: E402
from data.providers import get_provider  # noqa: E402

render_sidebar()
st.title("Oura Dashboard")

mode = st.session_state.get("provider_mode", "demo")
timezone = st.session_state["user_timezone"]
if mode == "demo":
    message = "Explore 90 days of synthetic data. No Oura account needed."
    if os.environ.get("OURA_DEMO_ONLY") != "true":
        message += " To use your own data, open Connect your Oura Ring in the sidebar."
    st.caption(message)
else:
    st.caption("Connected to PostgreSQL" if mode == "postgresql" else "Connected to the Oura API")


def page_link(path: str, label: str, icon: str) -> None:
    st.page_link(f"pages/{path}.py", label=label, icon=f":material/{icon}:", query_params={"tz": timezone})


# Keep first visits to a personal installation free of additional data requests.
if mode == "demo":
    provider = get_provider()
    nights = provider.available_nights(st.session_state["start_date"], st.session_state["end_date"])
    if nights and (session := provider.sleep_session(nights[0])):
        timeline = sleep_timeline(session, timezone)
        reading = READINGS["Heart rate"]
        if timeline and (fig := timeline.night_chart(session, reading)):
            st.subheader("When was my heart rate lowest?")
            st.caption(f"Oura day {nights[0]} · {timeline.night_summary(session, reading)}")
            st.plotly_chart(fig, width="stretch", config=COMPACT_TOOLBAR)
            page_link("2_Sleep", "Choose another night or switch to HRV", "bedtime")

st.subheader("Explore your data")
for column, (path, title, icon, detail) in zip(
    st.columns(3),
    [
        ("1_Overview", "Overview", "dashboard", "Compare the last two weeks of sleep, readiness and steps."),
        ("2_Sleep", "Sleep", "bedtime", "Match each heart rate or HRV reading to a sleep phase."),
        ("7_Context", "Context", "event_note", "Open Tags to compare scores with and without a logged habit."),
    ],
):
    with column:
        page_link(path, title, icon)
        st.caption(detail)

for column, (path, title, icon, detail) in zip(
    st.columns(3),
    [
        ("4_Activity", "Activity", "directions_run", "Pair each workout day with the following night."),
        ("3_Readiness", "Readiness", "bolt", "Check which contributors are available for your readiness score."),
        ("5_Body", "Body", "monitor_heart", "Look for a change in the algorithm behind cardiovascular age."),
    ],
):
    with column:
        page_link(path, title, icon)
        st.caption(detail)

with st.container(horizontal=True):
    page_link("6_Heart_Rate", "Heart rate samples", "favorite")
    page_link("8_Ring", "Ring battery and profile", "circle")
