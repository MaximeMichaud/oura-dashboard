"""Sleep dashboard - phases, intra-night HR/HRV, trends, bedtime."""

from datetime import date, timedelta

from components.charts import bar_chart, line_chart, pie_chart, seven_day_trend, stacked_area
from components.metrics import duration_in, stat_card
from components.sleep import sleep_analysis_details, sleep_timeline
from components.theme import BLUE, CYAN, EFFICIENCY_THRESHOLDS, GREEN, PINK, PURPLE, RED, SLEEP_PHASE_COLORS
from data.providers import get_provider

import streamlit as st

st.set_page_config(page_title="Oura - Sleep", layout="wide", page_icon=":material/bedtime:")

from components.sidebar import render_sidebar  # noqa: E402

render_sidebar()

st.title("Sleep")

provider = get_provider()
start = st.session_state.get("start_date", date.today() - timedelta(days=30))
end = st.session_state.get("end_date", date.today())

# -- Night selector in sidebar --
nights = provider.available_nights(start, end)
if not nights:
    st.warning("No sleep data available for this time range.")
    st.stop()

selected_night = st.sidebar.selectbox("Night", nights, key="sleep_night", persist_state="session")

session = provider.sleep_session(selected_night)
if not session:
    st.warning("No sleep data for this night.")
    st.stop()

# -- Row 1: Stats for selected night --
c1, c2, c3, c4, c5, c6 = st.columns(6)

total_h = duration_in(session.get("total_sleep"), 3600)
with c1:
    stat_card("Total Sleep", total_h, unit="h", color=BLUE, fmt=".1f")
with c2:
    stat_card("Efficiency", session.get("efficiency"), unit="%", thresholds=EFFICIENCY_THRESHOLDS)
with c3:
    stat_card("Avg HRV", session.get("average_hrv"), unit=" ms", color=PURPLE, fmt=".0f")
with c4:
    stat_card("Lowest HR", session.get("lowest_heart_rate"), unit=" bpm", color=RED, fmt=".0f")
with c5:
    latency_min = duration_in(session.get("latency"), 60)
    stat_card("Latency", latency_min, unit=" min", color="#7EB2DD", fmt=".0f")
with c6:
    stat_card("Avg Breathing", session.get("average_breath"), unit=" br/min", color=CYAN, fmt=".1f")

st.markdown("---")

# -- Row 2: Phases donut + Phases stacked % --
c1, c2 = st.columns([1, 2])

with c1:
    phases = provider.sleep_phases_pie(selected_night)
    if phases:
        labels = ["Deep", "Light", "REM", "Awake"]
        values = [phases.get(k.lower(), 0) for k in labels]
        colors = [SLEEP_PHASE_COLORS[k] for k in labels]
        fig = pie_chart(labels, values, colors=colors, title="Sleep Phases (minutes)")
        st.plotly_chart(fig, width="stretch")

with c2:
    stacked_df = provider.sleep_phases_stacked(start, end)
    if not stacked_df.empty:
        fig = stacked_area(
            stacked_df,
            "day",
            y_cols=["deep", "light", "rem", "awake"],
            colors=[BLUE, "#7EB2DD", PURPLE, RED],
            title="Sleep Phases Stacked (%)",
            percent=True,
        )
        st.plotly_chart(fig, width="stretch")

# -- Rows 3 and 4: Sleep phases and intra-night HR/HRV --
if details := sleep_analysis_details(session):
    st.caption(details)
timeline = sleep_timeline(session, st.session_state.get("user_timezone", "UTC"))
if timeline is not None:
    st.plotly_chart(timeline.phase_chart(), width="stretch")
    c1, c2 = st.columns(2)
    with c1:
        fig = timeline.sample_chart(session.get("heart_rate"), RED, "Heart Rate During Sleep", "bpm")
        if fig:
            st.plotly_chart(fig, width="stretch")
    with c2:
        fig = timeline.sample_chart(session.get("hrv"), PURPLE, "HRV During Sleep", "ms")
        if fig:
            st.plotly_chart(fig, width="stretch")

st.markdown("---")

# -- Row 5: HRV Trend + Resting HR Trend + Efficiency Trend --
c1, c2, c3 = st.columns(3)

with c1:
    hrv_trend_df = seven_day_trend(provider.sleep_hrv_trend, start, end, "hrv")
    if not hrv_trend_df.empty:
        fig = line_chart(hrv_trend_df, "day", ["hrv", "7d_avg"], colors=[PURPLE, PINK], title="HRV Trend", y_label="ms")
        st.plotly_chart(fig, width="stretch")

with c2:
    hr_trend_df = provider.sleep_resting_hr_trend(start, end)
    if not hr_trend_df.empty:
        fig = line_chart(hr_trend_df, "day", "hr", colors=[RED], title="Resting HR Trend", y_label="bpm")
        st.plotly_chart(fig, width="stretch")

with c3:
    eff_df = provider.sleep_efficiency_trend(start, end)
    if not eff_df.empty:
        fig = line_chart(eff_df, "day", "efficiency", colors=[GREEN], title="Efficiency Trend", y_label="%")
        st.plotly_chart(fig, width="stretch")

# -- Row 6: Sleep Contributors Table --
st.subheader("Sleep Contributors")
contrib_table = provider.sleep_contributors_table(start, end)
if not contrib_table.empty:
    contributor_columns = [column for column in contrib_table.columns if column != "Date"]
    st.dataframe(
        contrib_table,
        column_config={
            column: st.column_config.ProgressColumn(column, min_value=0, max_value=100, format="%d")
            for column in contributor_columns
        },
        width="stretch",
        hide_index=True,
    )

# -- Row 7: Latency + Breathing trends --
c1, c2 = st.columns(2)

with c1:
    lat_df = seven_day_trend(provider.sleep_latency_trend, start, end, "latency_min")
    if not lat_df.empty:
        fig = line_chart(
            lat_df,
            "day",
            ["latency_min", "7d_avg"],
            colors=["#7EB2DD", BLUE],
            title="Sleep Latency Trend",
            y_label="min",
        )
        st.plotly_chart(fig, width="stretch")

with c2:
    breath_df = provider.sleep_breathing_trend(start, end)
    if not breath_df.empty:
        fig = line_chart(
            breath_df, "day", "breath", colors=[CYAN], title="Breathing Rate Trend", y_label="br/min", fill=True
        )
        st.plotly_chart(fig, width="stretch")

# -- Row 8: Optimal Bedtime + Nap Frequency --
c1, c2, c3 = st.columns(3)

with c1:
    bedtime_data = provider.optimal_bedtime(end)
    if bedtime_data:
        bt_start = bedtime_data.get("optimal_bedtime_start")
        bt_end = bedtime_data.get("optimal_bedtime_end")
        if bt_start is not None and bt_end is not None:
            # Convert seconds offset to HH:MM
            def secs_to_time(s):
                if s is None:
                    return "N/A"
                # Handle negative (before midnight) and positive (after midnight)
                total_secs = 86400 + s if s < 0 else s
                hours = (total_secs // 3600) % 24
                minutes = (total_secs % 3600) // 60
                return f"{hours:02d}:{minutes:02d}"

            display = f"{secs_to_time(bt_start)} - {secs_to_time(bt_end)}"
            stat_card("Optimal Bedtime", display, color=BLUE)
        else:
            rec = bedtime_data.get("recommendation", "")
            stat_card("Bedtime", rec.replace("_", " ").title() if rec else "N/A", color=BLUE)

with c2:
    rec = bedtime_data.get("recommendation", "") if bedtime_data else ""
    stat_card("Recommendation", rec.replace("_", " ").title() if rec else "N/A", color=PURPLE)

with c3:
    nap_df = provider.nap_frequency(start, end)
    if not nap_df.empty:
        fig = bar_chart(nap_df, "day", "naps", color="#7EB2DD", title="Nap Frequency")
        st.plotly_chart(fig, width="stretch")
    else:
        st.info("No naps recorded in this period.")
