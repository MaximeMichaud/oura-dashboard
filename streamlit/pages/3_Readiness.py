"""Readiness dashboard - score, temperature, contributors."""

from datetime import date, timedelta

import pandas as pd
from components.charts import daily_grid, has_readings, horizontal_bar, line_chart, seven_day_trend
from components.exports import download_daily_csv
from components.icons import page_icon
from components.metrics import gauge_chart, reading_date, stat_card
from components.theme import BLUE, CYAN, DARK_GREEN, GREEN, ORANGE, PURPLE, RED, SCORE_THRESHOLDS
from data.providers import get_provider

import streamlit as st

st.set_page_config(page_title="Oura - Readiness", layout="wide", page_icon=page_icon("bolt"))

from components.sidebar import render_sidebar, require_collection  # noqa: E402

# Nine lines on one chart cannot be told apart, so related contributors share one. Each keeps its color.
CONTRIBUTOR_GROUPS = {
    "Body": {"HRV Balance": PURPLE, "Resting HR": RED, "Recovery Index": CYAN, "Body Temp": ORANGE},
    "Sleep": {"Previous Night": BLUE, "Sleep Balance": CYAN, "Sleep Regularity": ORANGE},
    "Activity": {"Prev Day Activity": ORANGE, "Activity Balance": BLUE},
}

render_sidebar()

st.title("Readiness")
require_collection("daily_readiness")

provider = get_provider()
start = st.session_state.get("start_date", date.today() - timedelta(days=30))
end = st.session_state.get("end_date", date.today())

latest = provider.readiness_latest(end)

# -- Row 1: Score + Temp + 7d Trend --
c1, c2, c3 = st.columns([1, 1, 2])

with c1:
    gauge_chart(latest.get("score"), min_val=0, max_val=100, title="Readiness Score", thresholds=SCORE_THRESHOLDS)
    reading_date(latest.get("score_day"), end)

with c2:
    # "z" drops the minus sign of a small deviation that rounds to zero.
    stat_card("Temperature Deviation", latest.get("temperature_deviation"), unit=" \u00b0C", color=ORANGE, fmt="z.2f")
    reading_date(latest.get("temperature_deviation_day"), end)

with c3:
    # Fixed 7-day window
    trend_7d = provider.readiness_trend(end - timedelta(days=6), end)
    if has_readings(trend_7d, "score"):
        fig = line_chart(trend_7d, "day", "score", colors=[GREEN], title="Score Trend (7d)", fill=True)
        st.plotly_chart(fig, width="stretch")

st.markdown("---")

# -- Row 2: Contributors bar + Contributors trends --
st.caption(
    "Oura provides the score directly. The charts use contributor fields from the API or export. "
    "Since December 2026, the Oura app for Gen3 and newer rings uses a different list."
)
c1, c2 = st.columns([2, 3])

with c1:
    contributor_keys = {
        "Activity Balance": "activity_balance",
        "Body Temp": "body_temperature",
        "HRV Balance": "hrv_balance",
        "Prev Day Activity": "previous_day_activity",
        "Previous Night": "previous_night",
        "Recovery Index": "recovery_index",
        "Resting HR": "resting_heart_rate",
        "Sleep Balance": "sleep_balance",
        "Sleep Regularity": "sleep_regularity",
    }
    names = [k for k in contributor_keys if pd.notna(latest.get(k))]
    values = [latest[k] for k in names]
    if names:
        fig = horizontal_bar(names, values, thresholds=SCORE_THRESHOLDS, title="Contributors (points)")
        st.plotly_chart(fig, width="stretch")
        reading_date(latest.get("contributors_day"), end)
    if all(pd.isna(value) for value in latest.values()):
        st.info("No readiness data available.")
    elif not names:
        st.caption("None of the nine contributor fields have a reading through the selected end date.")
    else:
        missing = ", ".join(key for key in contributor_keys if key not in names)
        status = f"{len(names)} of {len(contributor_keys)} fields reported."
        st.caption(f"{status} No value for {missing}." if missing else status)

with c2:
    contrib_trend = provider.readiness_contributors_trend(start, end)
    if not contrib_trend.empty:
        recorded = {
            group: [name for name in colors if has_readings(contrib_trend, name)]
            for group, colors in CONTRIBUTOR_GROUPS.items()
        }
        choices = [group for group, found in recorded.items() if found]
        if choices:
            group = st.segmented_control(
                "Contributors to chart",
                choices,
                default=choices[0],
                required=True,
                key="readiness_contributors",
                persist_state="session",
                label_visibility="collapsed",
            )
            charted = recorded[group]
            fig = line_chart(
                contrib_trend,
                "day",
                charted,
                colors=[CONTRIBUTOR_GROUPS[group][name] for name in charted],
                title="Readiness Contributor Trends",
                # A single line has no legend to name it.
                y_label="Points" if len(charted) > 1 else f"{charted[0]} (points)",
            )
            st.plotly_chart(fig, width="stretch")
            grouped = [name for colors in CONTRIBUTOR_GROUPS.values() for name in colors]
            absent = [name for name in grouped if not has_readings(contrib_trend, name)]
            if absent:
                st.caption(f"No readings in this period: {', '.join(absent)}.")
        names_in_csv = {label: f"{key}_score" for label, key in contributor_keys.items()}
        download_daily_csv(
            contrib_trend.rename(columns=names_in_csv), "readiness", ("day", "score", *names_in_csv.values())
        )

# -- Row 3: Score Trend with MA + Temperature Trend --
c1, c2 = st.columns(2)

with c1:
    trend_df = seven_day_trend(provider.readiness_trend, start, end, "score")
    if has_readings(trend_df, "score"):
        fig = line_chart(
            trend_df, "day", ["score", "7d_avg"], colors=[GREEN, DARK_GREEN], title="Readiness Score Trend"
        )
        st.plotly_chart(fig, width="stretch")

with c2:
    temp_df = provider.readiness_temp_trend(start, end)
    if has_readings(temp_df, "temp"):
        # The reference also covers days without a record. The temperature keeps its gaps.
        temp_df = daily_grid(temp_df).assign(baseline=0.0)
        fig = line_chart(
            temp_df,
            "day",
            ["temp", "baseline"],
            colors=[ORANGE, "#AAAAAA"],
            dashed=["baseline"],
            title="Temperature Trend",
            y_label="\u00b0C",
        )
        st.plotly_chart(fig, width="stretch")
