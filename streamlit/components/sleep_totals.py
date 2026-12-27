"""Optional daily sleep with naps, kept apart from the main night and its scores."""

from __future__ import annotations

from datetime import date

import pandas as pd
import plotly.graph_objects as go
from data.sleep_schedule import duration_text
from data.sleep_totals import daily_totals

import streamlit as st
from components.charts import COMPACT_TOOLBAR, calendar_ticks, daily_grid
from components.exports import download_csv
from components.theme import BLUE

_PARTS = {"main": ("Main sleep", BLUE), "other": ("Naps and other sleep", "#D86714")}
_NEUTRAL = "#888888"  # Readable on both themes.
_DAY_MS = 24 * 60 * 60 * 1000
_CSV_COLUMNS = {
    "main": "main_sleep_minutes",
    "other": "other_sleep_minutes",
    "total": "total_sleep_minutes",
    "episodes": "episodes",
    "unmeasured": "unmeasured_episodes",
    "overlap": "overlap_minutes",
    "cross_day_overlap": "cross_day_overlap",
}


def show_sleep_totals(provider, start: date, end: date, timezone: str) -> None:
    """Offer the sleep of each day with naps. Closed, it makes no provider request."""
    section = st.expander("Total sleep with naps", key="sleep_totals", on_change="rerun")
    if not section.open:
        return
    with section:
        try:
            episodes = provider.sleep_episodes(start, end)
        except Exception:
            st.warning("Could not load naps and other sleep. You can still explore the main night.")
            st.button("Try again", key="retry_sleep_totals")
            return
        totals = daily_totals(episodes, timezone)
        if not totals[["main", "other"]].notna().any(axis=None):
            st.info("No measured sleep duration in this period.")
            return
        summary = average_summary(totals)
        st.markdown(summary)
        download_csv("sleep-with-naps", totals_csv(totals))
        st.plotly_chart(
            totals_chart(totals),
            width="stretch",
            config=COMPACT_TOOLBAR,
            alt=f"Daily sleep with naps. {summary.replace('**', '')}",
        )
        if notes := day_notes(totals):
            st.caption(notes)
        st.caption(
            "Time asleep by Oura date, without rest or deleted periods. Sleep scores keep their own rules "
            "and are not added up."
        )


def _days(number: int) -> str:
    return f"{number} day{'' if number == 1 else 's'}"


def average_summary(totals: pd.DataFrame) -> str:
    """Compare both averages over the same days, so a day known only by its nap can't lower one of them."""
    complete = totals.dropna(subset=["main", "total"])
    if complete.empty:
        return "No average, because no day has both a main sleep and a complete total."
    main, total = (duration_text(complete[column].mean()) for column in ("main", "total"))
    return f"Daily average: main sleep **{main}** · with naps **{total}** ({_days(len(complete))})"


def day_notes(totals: pd.DataFrame) -> str:
    """Name what makes some days different, and stay silent about the others."""
    notes = []
    # Over a year on a phone, one empty day is thinner than a pixel.
    if missing := len(daily_grid(totals)) - len(totals):
        notes.append(f"{_days(missing)} without recorded sleep.")
    if short := int((totals["main"].isna() & totals["total"].notna()).sum()):
        notes.append(f"{_days(short)} without a main sleep, left out of the average.")
    if unknown := int((totals["unmeasured"] > 0).sum()):
        notes.append(f"{_days(unknown)} with an unmeasured episode and no total. Faded bars show the measured part.")
    if shared := int((totals["overlap"] > 0).sum()):
        minutes = duration_text(totals["overlap"].sum())
        notes.append(f"{_days(shared)} with overlapping episodes ({minutes} of shared time in bed).")
        if ((totals["overlap"] > 0) & totals["total"].notna()).any():
            notes.append("Totals use the minimum distinct sleep that fits the measurements.")
    conflicts = totals.loc[totals["cross_day_overlap"] == 1, "day"]
    if not conflicts.empty:
        dates = ", ".join(conflicts.head(4).dt.strftime("%Y-%m-%d"))
        if len(conflicts) > 4:
            dates += f" and {len(conflicts) - 4} more"
        notes.append(
            f"{_days(len(conflicts))} with overlapping episodes on different Oura dates ({dates}). "
            "Those totals are blank and left out of both averages."
        )
    if unchecked := int(totals["overlap"].isna().sum()):
        notes.append(
            f"{_days(unchecked)} with missing or inconsistent times. "
            "Overlap cannot be checked, so totals may be too high."
        )
    return " ".join(notes)


def _details(day) -> str:
    """Hover text of one day. A missing amount is named, never shown as zero."""
    if pd.isna(day.episodes):
        return "No recorded sleep"
    lines = [f"<b>{duration_text(day.total)}</b>" if pd.notna(day.total) else "<b>Total unknown</b>"]
    lines += [
        f"{name}: {duration_text(minutes)}"
        for minutes, (name, _) in zip((day.main, day.other), _PARTS.values())
        if pd.notna(minutes)
    ]
    if day.unmeasured:
        lines.append(f"Episodes without a sleep time: {day.unmeasured}")
    if day.cross_day_overlap:
        lines.append("Overlapping episodes on different Oura dates")
    if pd.isna(day.overlap):
        lines.append("Overlap unknown")
    elif day.overlap:
        lines.append(f"Shared time in bed: {duration_text(day.overlap)}")
    return "<br>".join(lines)


def totals_chart(totals: pd.DataFrame) -> go.Figure:
    """Naps and other sleep above the main sleep of the same day. A day without a record keeps its place."""
    days = daily_grid(totals)
    dates = pd.DatetimeIndex(days["day"])
    show_years = dates[0].year != dates[-1].year
    hours = days[list(_PARTS)].astype("Float64") / 60
    top = float(hours.sum(axis=1).max()) * 1.05
    wide = len(days) <= 45
    fig = go.Figure(
        [
            go.Bar(
                x=days["day"],
                base=base,
                y=hours[column].astype(float),
                width=(0.7 if wide else 0.85) * _DAY_MS,
                name=name,
                marker=dict(color=color, opacity=[0.45 if faded else 1 for faded in days["total"].isna()]),
            )
            for (column, (name, color)), base in zip(_PARTS.items(), (0, hours["main"].fillna(0).astype(float)))
        ]
    )
    fig.update_traces(marker_line_width=0, hoverinfo="skip")
    # A clear column over each day answers a tap anywhere above or on a thin bar.
    fig.add_bar(
        x=days["day"],
        y=[top] * len(days),
        width=_DAY_MS,
        name="Details",
        showlegend=False,
        marker=dict(color="rgba(0,0,0,0)", line_width=0),
        hovertext=[f"{day.day:%a, %b %d, %Y}<br>{_details(day)}" for day in days.itertuples()],
        hovertemplate="%{hovertext}<extra></extra>",
        hoverlabel=dict(bgcolor=[_NEUTRAL if pd.isna(total) else BLUE for total in days["total"]]),
    )
    fig.update_layout(
        # Colors come from the active Streamlit theme, light or dark.
        title=dict(text="Daily Sleep With Naps", font=dict(size=14)),
        height=340 if show_years else 320,
        margin=dict(t=40, b=30, l=5, r=10),
        barmode="overlay",
        hovermode="closest",
        dragmode=False,
        legend=dict(
            orientation="h", yanchor="top", y=-0.24 if show_years else -0.12, xanchor="left", x=0, itemclick=False
        ),
        xaxis=dict(type="date", fixedrange=True, showgrid=False, **calendar_ticks(dates)),
        yaxis=dict(range=[0, top], ticksuffix=" h", nticks=6, fixedrange=True, automargin=True),
    )
    return fig


def totals_csv(totals: pd.DataFrame) -> bytes:
    """Keep every day between the first and last records. An empty cell is unknown, not zero."""
    days = daily_grid(totals).rename(columns=_CSV_COLUMNS)
    return days.to_csv(
        index=False, columns=["day", *_CSV_COLUMNS.values()], date_format="%Y-%m-%d", lineterminator="\n"
    ).encode("utf-8")
