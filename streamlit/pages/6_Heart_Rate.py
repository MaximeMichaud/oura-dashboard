"""Heart rate dashboard."""

from datetime import date, timedelta

from components.charts import heart_rate_chart, line_chart, pie_chart
from components.exports import download_daily_csv
from components.icons import page_icon
from components.metrics import stat_card
from components.theme import BLUE, GREEN, ORANGE, RED, heart_rate_color
from data.providers import get_provider

import streamlit as st

st.set_page_config(page_title="Oura - Heart Rate", layout="wide", page_icon=page_icon("favorite"))

from components.sidebar import render_sidebar, require_collection  # noqa: E402

render_sidebar()
st.title("Heart Rate")
require_collection()

provider = get_provider()
start = st.session_state.get("start_date", date.today() - timedelta(days=30))
end = st.session_state.get("end_date", date.today())

summary, series, sources, daily = provider.heart_rate_data(start, end)
c1, c2, c3, c4 = st.columns(4)
with c1:
    stat_card("Latest", summary.get("latest"), unit=" bpm", color=RED)
with c2:
    stat_card("Average", summary.get("average"), unit=" bpm", color=BLUE, fmt=".1f")
with c3:
    stat_card("Minimum", summary.get("minimum"), unit=" bpm", color=GREEN)
with c4:
    stat_card("Maximum", summary.get("maximum"), unit=" bpm", color=ORANGE)

left, right = st.columns([2, 1])
with left:
    if not series.empty:
        fig = heart_rate_chart(series, st.session_state.get("user_timezone", "UTC"))
        st.plotly_chart(fig, width="stretch")
        if minutes := series.attrs.get("interval_minutes"):
            st.caption(
                f"Each point shows a {minutes}-minute average for one source, at its first sample in that interval. "
                "The cards, daily chart and CSV use all samples."
            )
    else:
        st.info("No heart rate data available.")
with right:
    if not sources.empty:
        fig = pie_chart(
            sources["source"],
            sources["count"],
            colors=[heart_rate_color(s) for s in sources["source"]],
            title="Samples by Source",
        )
        st.plotly_chart(fig, width="stretch")
    else:
        st.info("No source data available.")

if not daily.empty:
    fig = line_chart(
        daily,
        "day",
        ["minimum", "average", "maximum"],
        colors=[GREEN, BLUE, RED],
        title="Daily Range",
        y_label="bpm",
        smooth=False,
    )
    st.plotly_chart(fig, width="stretch")
    download_daily_csv(daily, "heart-rate", ("day", "minimum", "average", "maximum"))
