"""Overview dashboard - scores, steps, stress, resilience, weekly trends."""

from datetime import date, timedelta

import pandas as pd
from components.charts import (
    bar_chart,
    daily_grid,
    dual_axis_chart,
    has_readings,
    horizontal_bar,
    line_chart,
    stacked_area,
)
from components.comparisons import correlation, inspect_pairs, readiness_pairs
from components.exports import download_daily_csv
from components.icons import page_icon
from components.metrics import gauge_chart, stat_card, stat_card_mapped
from components.periods import review_periods
from components.theme import (
    BLUE,
    CARDIO_AGE_THRESHOLDS,
    CYAN,
    GREEN,
    ORANGE,
    PURPLE,
    RED,
    RESILIENCE_MAP,
    SCORE_THRESHOLDS,
    SPO2_THRESHOLDS,
    STRESS_MAP,
)
from data.providers import get_provider
from data.weekly import average, change, complete_weeks, paired_days

import streamlit as st

st.set_page_config(page_title="Oura - Overview", layout="wide", page_icon=page_icon("dashboard"))

from components.sidebar import render_sidebar  # noqa: E402

render_sidebar()

st.title("Overview")

provider = get_provider()
from_files = st.session_state.get("provider_mode") == "export"
end_complete = st.session_state.get("period_end_complete", False)
start = st.session_state.get("start_date", date.today() - timedelta(days=30))
end = st.session_state.get("end_date", date.today())

if from_files and not provider.collections.intersection({"daily_sleep", "daily_readiness", "daily_activity"}):
    st.caption("Compare time asleep and HRV from sleepmodel.csv. Add daily files to see scores and steps.")
    review_periods(provider, start, end, end_complete=end_complete)
    st.stop()

# -- Row 1: Stat cards --
scores = provider.latest_scores(end)


def _reading_day(key: str, running_total: bool = False) -> None:
    """Date a reading from an earlier day, and flag a total that is still growing today."""
    day = scores.get(f"{key}_day")
    if pd.isna(scores.get(key)) or pd.isna(day):
        return
    day = pd.Timestamp(day).date()
    if day != end or from_files or end_complete:
        st.caption(f"As of {day}", text_alignment="center")
    elif running_total:
        st.caption("So far today", text_alignment="center")


c1, c2, c3, c4, *body_cards = st.columns(4 if from_files else 6)
with c1:
    stat_card("Sleep Score", scores.get("sleep_score"), thresholds=SCORE_THRESHOLDS)
    _reading_day("sleep_score")
with c2:
    stat_card("Readiness", scores.get("readiness_score"), thresholds=SCORE_THRESHOLDS)
    _reading_day("readiness_score")
with c3:
    stat_card("Active Cal", scores.get("active_cal"), unit=" kcal", color=ORANGE)
    _reading_day("active_cal", running_total=True)
with c4:
    stat_card("Steps", scores.get("steps"), color=ORANGE)
    _reading_day("steps", running_total=True)
if body_cards:
    with body_cards[0]:
        stat_card_mapped("Stress", scores.get("stress_summary"), STRESS_MAP)
        _reading_day("stress_summary")
    with body_cards[1]:
        stat_card_mapped("Resilience", scores.get("resilience_level"), RESILIENCE_MAP)
        _reading_day("resilience_level")

# -- Last seven complete days against the seven before --
trend_df = provider.scores_trend(start, end)
recent, previous = complete_weeks(end + timedelta(days=1) if end_complete else end)
if not trend_df.empty and start <= recent.start:
    comparable = start <= previous.start
    st.subheader("Last 7 Complete Days")
    if end_complete:
        exclusion = "Includes the final date of your selection."
    elif from_files and end == provider.last_day:
        exclusion = "The last export day may be partial and is excluded."
    else:
        exclusion = "Today is not included."
    if comparable:
        note = f", compared with {previous.start} to {previous.end}. {exclusion}"
    else:
        note = f". {exclusion} Select Last 30 days or longer to compare with the previous 7 days."
    st.caption(f"{recent.start} to {recent.end}{note}")
    for col, column, title, decimals in zip(
        st.columns(3),
        ("sleep_score", "readiness_score", "steps"),
        ("Avg Sleep Score", "Avg Readiness", "Avg Steps"),
        (1, 1, 0),
    ):
        now = average(trend_df, column, recent)
        coverage = f"Days with data: {now.days} of 7"
        delta = description = None
        if comparable:
            before = average(trend_df, column, previous)
            coverage += f", previously {before.days} of 7"
            delta = change(now, before, decimals)
            if delta:
                description = f"from {before.value:,.{decimals}f}"
        with col:
            st.metric(
                title,
                "N/A" if now.value is None else f"{now.value:,.{decimals}f}",
                delta,
                delta_color="off",
                delta_arrow="off" if delta == "No change" else "auto",
                delta_description=description,
            )
            st.caption(coverage)

# -- Optional: incomplete days and two periods of the selected range --
review_periods(provider, start, end, end_complete=end_complete)

# -- Row 2: Scores & Steps Trend + Sleep Duration Breakdown --
col_left, col_right = st.columns(2)

with col_left:
    if not trend_df.empty:
        fig = dual_axis_chart(
            trend_df,
            "day",
            left_cols=["sleep_score", "readiness_score"],
            right_cols=["steps"],
            left_colors=[BLUE, GREEN],
            right_colors=[ORANGE],
            bar_cols=["steps"],
            left_label="Score",
            right_label="Steps",
            title="Scores & Steps Trend",
        )
        for trace, name in zip(fig.data, ["Sleep", "Readiness", "Steps"]):
            trace.name = name
        st.plotly_chart(fig, width="stretch")
        download_daily_csv(trend_df, "overview", ("day", "sleep_score", "readiness_score", "steps"))

with col_right:
    breakdown_df = provider.sleep_duration_breakdown(start, end)
    if has_readings(breakdown_df, "deep", "light", "rem", "awake"):
        fig = stacked_area(
            breakdown_df,
            "day",
            y_cols=["deep", "light", "rem", "awake"],
            colors=[BLUE, "#7EB2DD", PURPLE, RED],
            title="Sleep Duration Breakdown (hours)",
        )
        st.plotly_chart(fig, width="stretch")

# -- Row 3: Sleep Contributors + Steps 30d + SpO2/Cardio --
c1, c2, *cardio_cards = st.columns(2 if from_files else 3)

with c1:
    contrib_df = provider.sleep_contributors_latest(end)
    if has_readings(contrib_df, *contrib_df.columns):
        row = contrib_df.iloc[0]
        names = list(row.index)
        values = [row[n] for n in names]
        fig = horizontal_bar(names, values, thresholds=SCORE_THRESHOLDS, title="Sleep Contributors")
        st.plotly_chart(fig, width="stretch")

with c2:
    steps_df = provider.steps_30d(end)
    if has_readings(steps_df, "steps"):
        fig = bar_chart(steps_df, "day", "steps", color=ORANGE, title="Steps (30d)")
        st.plotly_chart(fig, width="stretch")

if cardio_cards:
    with cardio_cards[0]:
        stat_card("SpO2", scores.get("spo2"), unit="%", thresholds=SPO2_THRESHOLDS)
        _reading_day("spo2")
        gauge_chart(
            scores.get("cardio_age"),
            min_val=18,
            max_val=100,
            title="Cardiovascular Age",
            thresholds=CARDIO_AGE_THRESHOLDS,
            unit=" yrs",
        )
        _reading_day("cardio_age")

# -- Row 4: SpO2 Trend + HRV vs Readiness --
*oxygen_charts, col_right = st.columns(1 if from_files else 2)

if oxygen_charts:
    with oxygen_charts[0]:
        spo2_df = provider.spo2_trend(start, end)
        if not spo2_df.empty:
            fig = line_chart(
                daily_grid(spo2_df), "day", "spo2", colors=[CYAN], title="SpO2 Trend", y_label="%", smooth=False
            )
            st.plotly_chart(fig, width="stretch")

with col_right:
    hrv_read_df = provider.hrv_vs_readiness(start, end)
    if has_readings(hrv_read_df, "hrv", "readiness"):
        fig = dual_axis_chart(
            hrv_read_df,
            "day",
            left_cols=["hrv"],
            right_cols=["readiness"],
            left_colors=[BLUE],
            right_colors=[GREEN],
            left_label="HRV (ms)",
            right_label="Readiness Score",
            title="HRV vs Next-Day Readiness",
        )
        # Both lines sit on the score date. The chart also inserts missing days.
        hrv_line, score_line = fig.data
        hrv_line.name = "Previous day’s HRV"
        hrv_line.customdata = (pd.DatetimeIndex(hrv_line.x) - timedelta(days=1)).strftime("%Y-%m-%d")
        hrv_line.hovertemplate = "%{customdata} · HRV %{y} ms<br>Readiness date %{x|%Y-%m-%d}<extra></extra>"
        score_line.name = "Readiness"
        score_line.hovertemplate = "%{x|%Y-%m-%d} · Readiness %{y}<extra></extra>"
        fig.update_xaxes(title_text="Readiness date")
        st.plotly_chart(fig, width="stretch")
        st.caption(
            f"{paired_days(hrv_read_df, ['hrv', 'readiness'])} of {(end - start).days + 1} days have a readiness score "
            "and an HRV reading from the day before. "
            f"{correlation(readiness_pairs(hrv_read_df), 'hrv', 'readiness')} "
            "Similar curves do not show that one causes the other."
        )

inspect_pairs(trend_df, hrv_read_df, (end - start).days + 1, filenames=provider.filenames if from_files else None)

# -- Row 5: Sync Status --
sync_df = provider.sync_status()
if not sync_df.empty and "endpoint" in sync_df.columns:
    with st.expander("Sync Status"):
        st.dataframe(sync_df, width="stretch", hide_index=True)

# -- Row 6: Weekly Trends --
st.subheader("Weekly Trends")
weekly_note = "Weeks start on Monday. Faded bars average fewer than 7 days."
if not end_complete:
    excluded_day = "the final day of the selected period" if from_files else "today"
    weekly_note += f" Steps leave out {excluded_day}."
st.caption(weekly_note)
weekly = provider.weekly_trends(start, end, end_complete=end_complete)

w1, w2, w3, w4 = st.columns(4)
for col, key, color, title in [
    (w1, "sleep", BLUE, "Avg Sleep Score"),
    (w2, "readiness", GREEN, "Avg Readiness"),
    (w3, "steps", ORANGE, "Avg Steps"),
    (w4, "hrv", PURPLE, "Avg HRV"),
]:
    with col:
        df = weekly.get(key)
        if df is not None and has_readings(df, "value"):
            fig = bar_chart(df, "week", "value", color=color, title=title)
            # Use Python's rounding on both the card and the tooltip. Plotly
            # would round halfway cases up even when the card rounds down.
            decimals = 0 if key == "steps" else 1
            fig.update_traces(
                customdata=df["days"],
                marker_opacity=[1 if days == 7 else 0.45 for days in df["days"]],
                hovertext=[f"{v:,.{decimals}f}" if pd.notna(v) else "" for v in df["value"]],
                hovertemplate="Week of %{x}<br>%{hovertext}<br>%{customdata} of 7 days<extra></extra>",
            )
            st.plotly_chart(fig, width="stretch")
