"""Activity dashboard - steps, calories, MET, workouts."""

from datetime import date, timedelta

import pandas as pd
from components.activity import following_nights, non_wear_caption, workout_minutes
from components.activity_views import calendar_periods, show_intervals, show_sample_sequences, steps_calendar
from components.charts import COMPACT_TOOLBAR, bar_chart, has_readings, horizontal_bar, line_chart, pie_chart
from components.exports import download_daily_csv
from components.icons import page_icon
from components.metrics import gauge_chart, reading_date, stat_card
from components.theme import LIGHT_BLUE, ORANGE, RED, SCORE_THRESHOLDS
from data.providers import get_provider

import streamlit as st

st.set_page_config(page_title="Oura - Activity", layout="wide", page_icon=page_icon("directions_run"))

from components.sidebar import _today_in_timezone, local_times, render_sidebar, require_collection  # noqa: E402

render_sidebar()

st.title("Activity")
require_collection("daily_activity", "workout")

provider = get_provider()
start = st.session_state.get("start_date", date.today() - timedelta(days=30))
end = st.session_state.get("end_date", date.today())

latest = provider.activity_latest(end)

# -- Row 1: Stats --
timezone = st.session_state.get("user_timezone", "UTC")
today = _today_in_timezone(timezone)
recorded = end
if pd.notna(latest.get("day")):
    recorded = pd.Timestamp(latest["day"]).date()
    st.caption("So far today" if recorded == today else f"As of {recorded}")
c1, c2, c3, c4 = st.columns(4)
with c1:
    gauge_chart(latest.get("active_calories"), min_val=0, max_val=1500, title="Active Calories", unit=" kcal")
    reading_date(latest.get("active_calories_day"), recorded)
with c2:
    stat_card("Steps", latest.get("steps"), color=ORANGE)
    reading_date(latest.get("steps_day"), recorded)
with c3:
    stat_card("Total Calories", latest.get("total_calories"), unit=" kcal", color=RED)
    reading_date(latest.get("total_calories_day"), recorded)
with c4:
    stat_card("Distance", latest.get("distance_km"), unit=" km", color=ORANGE, fmt=".1f")
    reading_date(latest.get("distance_km_day"), recorded)

st.markdown("---")

# -- Row 2: Steps 30d + Activity Breakdown + MET Trend --
c1, c2, c3 = st.columns(3)

with c1:
    steps_df = provider.steps_30d(end)
    if has_readings(steps_df, "steps"):
        fig = bar_chart(steps_df, "day", "steps", color=ORANGE, title="Steps (30d)")
        st.plotly_chart(fig, width="stretch")

with c2:
    labels = ["High", "Medium", "Low", "Sedentary", "Rest"]
    values = [latest.get(k, 0) or 0 for k in ["high_h", "medium_h", "low_h", "sedentary_h", "resting_h"]]
    if any(v > 0 for v in values):
        fig = pie_chart(
            labels, values, colors=[RED, ORANGE, "#FFBB78", "#AEC7E8", LIGHT_BLUE], title="Activity Breakdown (hours)"
        )
        st.plotly_chart(fig, width="stretch")
    # A day spent without the ring has no breakdown to draw, so the caption stands on its own.
    if non_wear := non_wear_caption(latest):
        st.caption(non_wear, help="Time without the ring counts as neither rest nor sedentary time.")

with c3:
    trend_df = provider.activity_trend(start, end)
    if has_readings(trend_df, "met"):
        fig = line_chart(trend_df, "day", "met", colors=[ORANGE], title="Avg MET Trend", y_label="MET", fill=True)
        st.plotly_chart(fig, width="stretch")

# -- Row 3: Activity Contributors + Activity Score --
c1, c2, c3 = st.columns([2, 1, 2])

with c1:
    contrib_keys = ["Daily Targets", "Move Hourly", "Recovery Time", "Stay Active", "Training Freq", "Training Volume"]
    names = [k for k in contrib_keys if pd.notna(latest.get(k))]
    vals = [latest[k] for k in names]
    if names:
        fig = horizontal_bar(names, vals, thresholds=SCORE_THRESHOLDS, title="Activity Contributors")
        st.plotly_chart(fig, width="stretch")
        reading_date(latest.get("contributors_day"), end)

with c2:
    gauge_chart(latest.get("score"), min_val=0, max_val=100, title="Activity Score", thresholds=SCORE_THRESHOLDS)
    reading_date(latest.get("score_day"), end)

with c3:
    if has_readings(trend_df, "score"):
        fig = line_chart(trend_df, "day", "score", colors=[ORANGE], title="Activity Score Trend")
        st.plotly_chart(fig, width="stretch")

st.markdown("---")

# -- Row 4: Calories + Distance Trends --
c1, c2 = st.columns(2)

with c1:
    if has_readings(trend_df, "active_calories", "total_calories"):
        fig = line_chart(
            trend_df,
            "day",
            ["total_calories", "active_calories"],
            colors=[RED, ORANGE],
            title="Calories Trend",
            y_label="kcal",
        )
        st.plotly_chart(fig, width="stretch")

with c2:
    if has_readings(trend_df, "distance_km"):
        fig = line_chart(trend_df, "day", "distance_km", colors=[ORANGE], title="Walking Distance", y_label="km")
        st.plotly_chart(fig, width="stretch")

# -- Row 5: Calories vs Target + Steps vs Target --
c1, c2 = st.columns(2)

with c1:
    if has_readings(trend_df, "target_calories"):
        fig = line_chart(
            trend_df,
            "day",
            ["active_calories", "target_calories"],
            colors=[ORANGE, "#AAAAAA"],
            dashed=["target_calories"],
            title="Calories vs Target",
            y_label="kcal",
        )
        st.plotly_chart(fig, width="stretch")

with c2:
    if has_readings(trend_df, "steps"):
        view = st.segmented_control(
            "Steps view",
            ["Trend", "Calendar"],
            default="Trend",
            required=True,
            key="steps_view",
            persist_state="session",
            label_visibility="collapsed",
        )
        if view == "Calendar":
            periods = calendar_periods(start, end)
            selected = "Entire range"
            if len(periods) > 1:
                selected = st.selectbox(
                    "Calendar period",
                    list(periods),
                    index=1,
                    help="Show up to 13 weeks at a time. Your other charts and the CSV keep the full selection.",
                )
            first, last = periods[selected]
            fig, summary = steps_calendar(trend_df, first, last)
            st.plotly_chart(fig, width="stretch", config=COMPACT_TOOLBAR, alt=f"Steps Calendar. {summary}")
            st.caption(summary)
            note = "Each column is a week. Tap or hover over a day for details."
            if last == end and not st.session_state.get("period_end_complete"):
                note += " The last day may be incomplete."
            st.caption(note)
        else:
            fig = line_chart(trend_df, "day", "steps", colors=[ORANGE], title="Steps Trend", y_label="steps")
            st.plotly_chart(fig, width="stretch")

download_daily_csv(trend_df, "activity", ("day", "steps", "active_calories", "total_calories", "distance_km", "score"))

if st.session_state.get("provider_mode") == "demo":
    show_sample_sequences()
else:
    show_intervals(provider, start, end, timezone)

# -- Row 6: Workouts --
st.subheader("Workouts")
workout_df = provider.workouts(start, end)

if not workout_df.empty:
    # Workout table
    display_df = workout_df.copy()
    display_df["day"] = pd.to_datetime(display_df["day"]).dt.date
    for field in ("start_datetime", "end_datetime"):
        if field in display_df:
            display_df[field] = local_times(display_df[field], timezone)
    if "activity" in display_df.columns:
        display_df["activity"] = display_df["activity"].str.replace("_", " ").str.title()
    if "distance" in display_df.columns:
        display_df["distance"] = (display_df["distance"] / 1000).round(1)
        display_df = display_df.rename(columns={"distance": "distance_km"})
    st.caption(f"Dates follow Oura. Workout times use {timezone}. Overlapping minutes count once per day.")
    st.dataframe(
        display_df,
        column_config={
            "day": st.column_config.DateColumn("Oura day", format="YYYY-MM-DD", pinned=True),
            "activity": "Activity",
            "start_datetime": "Start",
            "end_datetime": "End",
            "distance_km": "Distance (km)",
            "calories": "Energy (kcal)",
            "intensity": "Intensity",
            "source": "Source",
        },
        width="stretch",
        hide_index=True,
        placeholder="N/A",
    )

    if st.toggle(
        "Compare with the following night",
        help="Shows the main sleep dated the day after each workout day. Sleep data loads only when this is on.",
    ):
        # Shift the whole window by one day to cover every following night with one range.
        nights = (start + timedelta(days=1), min(end + timedelta(days=1), today))
        comparison = following_nights(
            workout_df, provider.sleep_duration_breakdown(*nights), provider.sleep_hrv_trend(*nights)
        )
        comparison.loc[comparison["day"].dt.date >= today, "night"] = "Not yet"
        st.dataframe(
            comparison,
            column_config={
                "day": st.column_config.DateColumn("Workout day", format="YYYY-MM-DD", pinned=True),
                "duration_min": st.column_config.NumberColumn("Exercise", format="%.0f min"),
                "night": st.column_config.TextColumn("Night dated"),
                "sleep_h": st.column_config.NumberColumn(
                    "Sleep", format="%.1f h", help="Main sleep only. Time awake is excluded."
                ),
                "hrv_ms": st.column_config.NumberColumn("Avg HRV", format="%.0f ms"),
            },
            width="stretch",
            hide_index=True,
            placeholder="N/A",
        )
        st.caption("Dates are matched for reference. A difference does not show that the workout caused it.")

    # Workout charts
    c1, c2, c3 = st.columns(3)

    with c1:
        if "calories" in workout_df.columns:
            # A daily total is only known when every workout that day has a reading.
            calories = workout_df.assign(calories=pd.to_numeric(workout_df["calories"], errors="coerce"))
            cal_by_day = calories.groupby("day", as_index=False)["calories"].sum(skipna=False)
            if has_readings(cal_by_day, "calories"):
                fig = bar_chart(cal_by_day, "day", "calories", color=ORANGE, title="Workout Calories")
                st.plotly_chart(fig, width="stretch")
            if cal_by_day["calories"].isna().any():
                st.caption("Workout calories are unavailable on days with a missing calorie reading.")

    with c2:
        if "activity" in workout_df.columns:
            type_counts = workout_df["activity"].str.replace("_", " ").str.title().value_counts()
            fig = pie_chart(type_counts.index.tolist(), type_counts.values.tolist(), title="Workout Types")
            st.plotly_chart(fig, width="stretch")

    with c3:
        if "start_datetime" in workout_df.columns and "end_datetime" in workout_df.columns:
            dur_by_day = workout_minutes(workout_df)
            if has_readings(dur_by_day, "duration_min"):
                fig = bar_chart(dur_by_day, "day", "duration_min", color=ORANGE, title="Workout Duration (min)")
                st.plotly_chart(fig, width="stretch")
            if dur_by_day["duration_min"].isna().any():
                st.caption("Workout duration is unavailable on days with missing or invalid times.")
else:
    st.info("No workout data available for this period.")
