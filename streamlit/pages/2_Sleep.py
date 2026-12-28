"""Sleep dashboard - phases, intra-night HR/HRV, trends, bedtime."""

from datetime import date, timedelta

import pandas as pd
from components.charts import (
    COMPACT_TOOLBAR,
    bar_chart,
    has_readings,
    line_chart,
    seven_day_trend,
    stacked_area,
)
from components.exports import download_daily_csv, download_night_json
from components.icons import page_icon
from components.metrics import duration_in, stat_card
from components.sleep import (
    READINGS,
    episode_caption,
    latency_chart,
    latency_comparison,
    missing_timeline_note,
    nights_with_phase_shares,
    phase_breakdown,
    sleep_analysis_details,
    sleep_timeline,
)
from components.sleep_comparison import compare_devices
from components.sleep_schedule import show_schedule
from components.sleep_totals import show_sleep_totals
from components.theme import BLUE, CYAN, EFFICIENCY_THRESHOLDS, GREEN, PINK, PURPLE, RED
from data.providers import get_provider

import streamlit as st

st.set_page_config(page_title="Oura - Sleep", layout="wide", page_icon=page_icon("bedtime"))

from components.sidebar import open_page, render_sidebar  # noqa: E402

render_sidebar()

st.title("Sleep")

provider = get_provider()
start = st.session_state.get("start_date", date.today() - timedelta(days=30))
end = st.session_state.get("end_date", date.today())


def show_contributors(contrib_table):
    if contrib_table.empty:
        return
    st.subheader("Sleep Contributors")
    score_columns = [column for column in contrib_table.columns if column != "Date"]
    st.dataframe(
        contrib_table,
        column_config={
            # Keep the date in view while the scores scroll sideways on a phone.
            "Date": st.column_config.Column(pinned=True),
            **{
                column: st.column_config.ProgressColumn(column, min_value=0, max_value=100, format="%d")
                for column in score_columns
            },
        },
        width="stretch",
        hide_index=True,
    )
    names = {
        "Date": "day",
        "Score": "score",
        "Deep Sleep": "deep_sleep_score",
        "Efficiency": "efficiency_score",
        "Latency": "latency_score",
        "REM Sleep": "rem_sleep_score",
        "Restfulness": "restfulness_score",
        "Timing": "timing_score",
        "Total Sleep": "total_sleep_score",
    }
    download_daily_csv(contrib_table.rename(columns=names), "sleep", tuple(names.values()))


def show_naps():
    naps = provider.nap_frequency(start, end)
    if not naps.empty:
        st.plotly_chart(bar_chart(naps, "day", "naps", color="#7EB2DD", title="Nap Frequency"), width="stretch")
    else:
        st.info("No naps recorded in this period.")


# Scores can arrive separately from detailed sessions. A nap never substitutes for the main night.
timezone = st.session_state.get("user_timezone", "UTC")
if recent := episode_caption(provider.latest_sleep_episode(start, end), timezone):
    st.caption(recent)
nights = provider.available_nights(start, end)
contrib_table = provider.sleep_contributors_table(start, end)
if not nights:
    if "Score" in contrib_table and contrib_table["Score"].notna().any():
        st.info("Sleep score available without a detailed night. Follow the daily scores in Overview.")
        open_page("1_Overview", "View scores in Overview", "dashboard")
    elif recent:
        st.info("No detailed main sleep available for this time range.")
    else:
        st.info("No sleep data available for this time range.")
    show_contributors(contrib_table)
    show_naps()
    show_sleep_totals(provider, start, end, timezone)
    compare_devices(provider, start, end)
    st.stop()

selected_night = st.sidebar.selectbox("Night", nights, key="sleep_night", persist_state="session")

session = provider.sleep_session(selected_night)
if not session:
    st.warning("No sleep data for this night.")
    show_contributors(contrib_table)
    show_naps()
    show_sleep_totals(provider, start, end, timezone)
    compare_devices(provider, start, end)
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
    latency = session.get("latency")
    if pd.notna(latency) and 0 < latency < 60:
        stat_card("Latency", latency, unit=" s", color="#7EB2DD", fmt="g")
    else:
        minutes = round(float(latency) / 60, 2) if pd.notna(latency) else None
        stat_card("Latency", minutes, unit=" min", color="#7EB2DD", fmt="g")
with c6:
    stat_card("Avg Breathing", session.get("average_breath"), unit=" br/min", color=CYAN, fmt=".1f")

st.markdown("---")

# -- Row 2: Phases donut + Phases stacked % --
c1, c2 = st.columns([1, 2])

with c1:
    fig, note = phase_breakdown(provider.sleep_phases_pie(selected_night))
    if fig:
        st.plotly_chart(fig, width="stretch")
        if note:
            st.caption(note)
    else:
        st.info(note)

with c2:
    stacked_df = provider.sleep_phases_stacked(start, end)
    if not stacked_df.empty:
        complete = nights_with_phase_shares(stacked_df)
        if complete.any():
            fig = stacked_area(
                stacked_df,
                "day",
                y_cols=["deep", "light", "rem", "awake"],
                colors=[BLUE, "#7EB2DD", PURPLE, RED],
                title="Sleep Phases Stacked (%)",
                percent=True,
            )
            st.plotly_chart(fig, width="stretch")
            if not complete.all():
                left_out = (~complete).sum()
                st.caption(f"Nights without the phase durations needed for percentages: {left_out} of {len(complete)}.")
        else:
            st.info("No night in this period has the phase durations needed for percentages.")

# -- Row 3: One reading and the sleep phases on the same clock --
st.subheader("Explore the Night")
if details := sleep_analysis_details(session):
    st.caption(details)
timeline = sleep_timeline(session, timezone)
if timeline is None:
    st.info(missing_timeline_note(session))
else:
    if timeline.incomplete:
        st.caption(
            "The stage recording is incomplete for this night. Only samples within the recorded stages appear below."
        )
    if timeline.has_outer_awake and st.toggle(
        "Hide awake time before and after sleep",
        key="sleep_hide_outer_awake",
        help="Keep awakenings between the first and last sleep stages. Only the exploration charts and samples change.",
    ):
        timeline = timeline.between_sleep_stages()
    st.caption(
        f"Chart times in {timezone} · {timeline.start:%b %d %H:%M %Z} to {timeline.end:%b %d %H:%M %Z}. "
        f"Each sample uses the stage at its timestamp ({timeline.resolution} stages)."
    )
    choice = st.segmented_control(
        "Overnight reading",
        list(READINGS),
        default="Heart rate",
        required=True,
        key="sleep_reading",
        persist_state="session",
    )
    reading = READINGS[choice]
    fig = timeline.night_chart(session, reading)
    if fig:
        summary = timeline.night_summary(session, reading)
        st.plotly_chart(fig, width="stretch", config=COMPACT_TOOLBAR, alt=f"{fig.layout.title.text}. {summary}")
        st.caption(summary)
        note = "Tap or hover for details. Statistics use visible samples."
        if choice == "Heart rate" and pd.notna(session.get("lowest_heart_rate")):
            note += " Oura calculates Lowest HR from 30-second readings. The chart can show a different minimum."
        else:
            note += " Oura reports the nightly summary separately."
        st.caption(note)
        with st.expander("Check individual samples", key="sleep_sample_table", on_change="rerun") as details:
            if details.open:
                st.dataframe(timeline.sample_table(session, reading), hide_index=True, width="stretch")
    else:
        st.info(timeline.missing_samples_note(session, reading))

    # -- Row 4: The same night as separate charts, open when the combined one is missing --
    with st.expander("Separate charts", expanded=fig is None):
        st.plotly_chart(timeline.phase_chart(), width="stretch")
        for column, single in zip(st.columns(2), READINGS.values()):
            chart = timeline.sample_chart(
                session.get(single.samples), single.color, f"{single.title} in Bed", single.unit
            )
            if chart:
                column.plotly_chart(chart, width="stretch")

download_night_json(selected_night, session, contrib_table)
st.markdown("---")

# -- The selected period, starting with when each night began and ended --
show_schedule(provider, start, end, timezone)

# -- Optional views, each loaded once opened. Naps stay out of the main night above --
show_sleep_totals(provider, start, end, timezone)
compare_devices(provider, start, end)

# -- Row 5: HRV Trend + Lowest HR Trend + Efficiency Trend --
c1, c2, c3 = st.columns(3)

with c1:
    hrv_trend_df = seven_day_trend(provider.sleep_hrv_trend, start, end, "hrv")
    if has_readings(hrv_trend_df, "hrv"):
        fig = line_chart(hrv_trend_df, "day", ["hrv", "7d_avg"], colors=[PURPLE, PINK], title="HRV Trend", y_label="ms")
        st.plotly_chart(fig, width="stretch")

with c2:
    hr_trend_df = provider.sleep_resting_hr_trend(start, end)
    if has_readings(hr_trend_df, "hr"):
        fig = line_chart(hr_trend_df, "day", "hr", colors=[RED], title="Lowest HR Trend", y_label="bpm")
        st.plotly_chart(fig, width="stretch")

with c3:
    eff_df = provider.sleep_efficiency_trend(start, end)
    if has_readings(eff_df, "efficiency"):
        fig = line_chart(eff_df, "day", "efficiency", colors=[GREEN], title="Efficiency Trend", y_label="%")
        st.plotly_chart(fig, width="stretch")

# -- Row 6: Sleep Contributors Table --
show_contributors(contrib_table)

# -- Row 7: Latency + Breathing trends --
c1, c2 = st.columns(2)

with c1:
    lat_df = seven_day_trend(provider.sleep_latency_trend, start, end, "latency_min")
    if has_readings(lat_df, "latency_min"):
        days = pd.date_range(start, end, name="day")
        lat_df = lat_df.drop_duplicates("day", keep="last").set_index("day").reindex(days).reset_index()
        st.plotly_chart(latency_chart(lat_df), width="stretch", config=COMPACT_TOOLBAR)
        measured = lat_df["latency_min"].count()
        st.caption(
            f"Time to sleep recorded on {measured} of {len(days)} {'days' if len(days) != 1 else 'day'}"
            f" · {len(days) - measured} without a reading."
        )
        if comparison := latency_comparison(lat_df):
            st.markdown(comparison)
            st.caption("Nights are grouped by their Oura date, as in the Night picker.")
        download_daily_csv(
            lat_df.assign(
                latency_seconds=(lat_df["latency_min"] * 60).round(), latency_minutes=lat_df["latency_min"].round(4)
            ),
            "sleep-latency",
            ("day", "latency_seconds", "latency_minutes"),
        )
    elif not lat_df.empty:
        st.caption("No time to fall asleep was recorded for these nights.")

with c2:
    breath_df = provider.sleep_breathing_trend(start, end)
    if has_readings(breath_df, "breath"):
        fig = line_chart(
            breath_df, "day", "breath", colors=[CYAN], title="Breathing Rate Trend", y_label="br/min", fill=True
        )
        st.plotly_chart(fig, width="stretch")

# -- Row 8: Optimal Bedtime + Nap Frequency --
c1, c2, c3 = st.columns(3)

with c1:
    bedtime_data = provider.optimal_bedtime(end)
    bt_start = bedtime_data.get("optimal_bedtime_start")
    bt_end = bedtime_data.get("optimal_bedtime_end")
    recommendation = (bedtime_data.get("recommendation") or "").replace("_", " ").title()
    has_window = pd.notna(bt_start) and pd.notna(bt_end)
    if has_window:
        # Convert seconds offset to HH:MM
        def secs_to_time(s):
            # Handle negative (before midnight) and positive (after midnight)
            total_secs = int(s) % 86400
            hours = (total_secs // 3600) % 24
            minutes = (total_secs % 3600) // 60
            return f"{hours:02d}:{minutes:02d}"

        display = f"{secs_to_time(bt_start)} - {secs_to_time(bt_end)}"
        stat_card("Optimal Bedtime", display, color=BLUE)
    elif recommendation:
        stat_card("Bedtime", recommendation, color=BLUE)
    elif st.session_state.get("provider_mode") == "export":
        st.info(
            "Bedtime recommendations aren't read from export files. "
            "They need a live Oura connection or a synchronized database."
        )
    else:
        st.info(f"No bedtime recommendation is available up to {end:%Y-%m-%d}.")
    if (has_window or recommendation) and (recommended_on := bedtime_data.get("day")):
        st.caption(f"Oura recommendation for {pd.Timestamp(recommended_on):%Y-%m-%d}.")

with c2:
    if has_window and recommendation:
        stat_card("Recommendation", recommendation, color=PURPLE)

with c3:
    show_naps()
