"""Inspect the dates and measurements behind next-day comparisons."""

import pandas as pd
import plotly.graph_objects as go

import streamlit as st
from components.theme import LIGHT_BLUE


def steps_and_sleep(trend: pd.DataFrame) -> pd.DataFrame:
    """Only join consecutive calendar dates in the selected range."""
    days = trend.reindex(columns=["day", "steps", "sleep_score"]).drop_duplicates("day", keep="last")
    days["day"] = pd.to_datetime(days["day"])
    previous = days[["day", "steps"]].assign(day=days["day"] + pd.Timedelta(days=1))
    return days[["day", "sleep_score"]].merge(previous, on="day").dropna().sort_values("day")


def readiness_pairs(hrv: pd.DataFrame) -> pd.DataFrame:
    """Use the same complete days in the caption, scatter plot and detail table."""
    return hrv.reindex(columns=["day", "hrv", "readiness"]).drop_duplicates("day", keep="last").dropna()


def correlation(pairs: pd.DataFrame, x: str, y: str) -> str:
    if len(pairs) < 5:
        return "Pearson correlation is hidden below 5 complete pairs."
    if pairs[x].nunique() < 2 or pairs[y].nunique() < 2:
        return "Pearson correlation is undefined because one measurement is constant."
    r = pairs[x].corr(pairs[y])
    shown = f"{r:+.2f}" if round(float(r), 2) else "0.00"
    return f"Pearson r = {shown}."


def inspect_pairs(
    trend: pd.DataFrame, hrv: pd.DataFrame, days_in_range: int, *, filenames: frozenset[str] | None = None
) -> None:
    """Both tables are already on the page. Opening this view adds no provider reads."""
    if trend.empty and hrv.empty:
        return
    section = st.expander("Compare next-day scores", key="next_day_scores", on_change="rerun")
    if not section.open:
        return
    with section:
        options = ["Steps and next-day sleep", "HRV and next-day readiness"]
        choice = st.radio("Compare", options, horizontal=True, label_visibility="collapsed")
        if choice == options[0]:
            needed = ("dailyactivity.csv", "dailysleep.csv")
            pairs = steps_and_sleep(trend)
            coverage = f"{days_in_range - 1} possible. Both dates must be inside the selected period."
            x, y, x_label, y_label = "steps", "sleep_score", "Steps", "Sleep score"
        else:
            # Providers already align HRV to the next day's readiness, including the first score in the window.
            needed = ("dailyreadiness.csv",)
            pairs = readiness_pairs(hrv)
            coverage = f"{days_in_range} possible. The first score can use HRV from the day before the range."
            x, y, x_label, y_label = "hrv", "readiness", "HRV (ms)", "Readiness score"
        if pairs.empty:
            missing = [name for name in needed if filenames is not None and name not in filenames]
            if missing:
                st.info("Include " + " and ".join(missing) + " with sleepmodel.csv from the same Oura export.")
            elif x == "steps" and days_in_range == 1:
                st.info("Select at least two consecutive days to compare steps with the following day's sleep score.")
            else:
                st.info("No consecutive days with both measurements. Try a wider time range.")
            return
        days = pd.to_datetime(pairs["day"])
        dates = pd.DataFrame(
            {
                "Measurement date": (days - pd.Timedelta(days=1)).dt.strftime("%Y-%m-%d"),
                x_label: pairs[x],
                "Score date": days.dt.strftime("%Y-%m-%d"),
                y_label: pairs[y],
            }
        )
        value = "%{x:.0f}" if x == "steps" else "%{x}"
        fig = go.Figure(
            go.Scatter(
                x=pairs[x],
                y=pairs[y],
                mode="markers",
                marker=dict(color=LIGHT_BLUE, size=9, opacity=0.85),
                customdata=dates[["Measurement date", "Score date"]].to_numpy(),
                hovertemplate=(
                    f"%{{customdata[0]}} · {x_label} {value}<br>%{{customdata[1]}} · {y_label} %{{y}}<extra></extra>"
                ),
            )
        )
        fig.update_layout(xaxis_title=x_label, yaxis_title=y_label, height=355, margin=dict(t=45, b=45))
        st.plotly_chart(fig, width="stretch")
        noun = "pair" if len(pairs) == 1 else "pairs"
        st.caption(
            f"{len(pairs)} complete {noun}. {coverage} {correlation(pairs, x, y)} "
            "A few unusual days can change the result. An association does not establish cause."
        )
        st.dataframe(dates, hide_index=True, height="auto")
