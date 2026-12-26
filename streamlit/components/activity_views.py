"""A calendar of daily steps, and a demo prototype of activity levels in five-minute periods."""

from datetime import date
from itertools import groupby
from typing import NamedTuple

import pandas as pd
import plotly.graph_objects as go

import streamlit as st
from components.charts import COMPACT_TOOLBAR, _apply_defaults, daily_grid
from components.theme import BLUE, LIGHT_BLUE, ORANGE, ORANGE_LIGHT, RED, hex_to_rgba

_NEUTRAL = "#808080"  # Equally readable on the light and dark backgrounds.

# -- Steps calendar --

_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
# Blue and gray stay apart from every orange step, on both backgrounds and for color-blind readers.
_STEP_SCALE = [[0, "#FFA64D"], [1, "#A84300"]]
_LABELED_WEEKS = 6  # Up to about a month, a cell can hold its step count even on a phone.


def steps_calendar(trend: pd.DataFrame, start: date, end: date) -> tuple[go.Figure, str]:
    """Draw one column per week and one row per weekday, with a text summary of the same days.

    The grid covers the selected range, so a day without a record is shown as missing. Days outside it stay empty.
    """
    days = pd.date_range(start, end)
    steps = pd.to_numeric(daily_grid(trend).set_index("day")["steps"]).reindex(days)
    first_monday = days[0] - pd.Timedelta(days=days[0].day_of_week)
    weeks = pd.date_range(first_monday, days[-1], freq="7D")
    fig = go.Figure()

    def add_days(name, selected, describe, label, scale, top=1, **options):
        if selected.empty:
            return
        values, labels, details = ([[empty] * len(weeks) for _ in _WEEKDAYS] for empty in (None, "", ""))
        for day, count in selected.items():
            row, column = day.day_of_week, (day - first_monday).days // 7
            values[row][column] = 0 if pd.isna(count) else count
            labels[row][column] = label(count)
            details[row][column] = f"<b>{describe(count)}</b><br>{_WEEKDAYS[row]} {day:%Y-%m-%d}"
        fig.add_trace(
            go.Heatmap(
                x=weeks.strftime("%Y-%m-%d").tolist(),
                y=_WEEKDAYS,
                z=values,
                zmin=0,
                zmax=top,
                text=labels,
                texttemplate="%{text}",
                hovertext=details,
                hoverinfo="text",
                hoverongaps=False,
                xgap=3 if len(weeks) <= 26 else 1,
                ygap=3 if len(weeks) <= 26 else 1,
                name=name,
                colorscale=scale,
                showscale=False,
                showlegend=True,
                **options,
            )
        )

    walked, still, missing = steps[steps > 0], steps[steps == 0], steps[steps.isna()]
    add_days(
        f"Up to {walked.max():,.0f} steps",
        walked,
        lambda count: f"{count:,.0f} steps",
        lambda count: f"{count:,.0f}" if len(weeks) <= _LABELED_WEEKS else "",
        _STEP_SCALE,
        top=walked.max(),
    )
    add_days("0 steps", still, lambda _: "0 steps recorded", lambda _: "0", [[0, BLUE], [1, BLUE]])
    gray = hex_to_rgba(_NEUTRAL, 0.25)
    # Plotly picks label colors against white, which would hide this one on a dark background.
    add_days(
        "No data", missing, lambda _: "No step data", lambda _: "-", [[0, gray], [1, gray]], textfont_color=_NEUTRAL
    )

    # A single heatmap still has a scale key. Keep it below the title and fullscreen button.
    fig.update_layout(showlegend=True)
    _apply_defaults(fig, "Steps Calendar")
    ticks = weeks[:: -(-len(weeks) // 6)]
    years = [None, *ticks.year[:-1]]
    fig.update_layout(
        dragmode=False,  # A swipe still scrolls the page.
        legend=dict(itemclick=False, itemdoubleclick=False),
        xaxis=dict(
            type="category",
            showgrid=False,
            fixedrange=True,
            tickangle=0,
            tickvals=ticks.strftime("%Y-%m-%d").tolist(),
            ticktext=[
                f"{week:%b} {week.day}" + ("" if week.year == year else f"<br>{week.year}")
                for week, year in zip(ticks, years)
            ],
        ),
        yaxis=dict(
            type="category",
            categoryorder="array",
            categoryarray=_WEEKDAYS,
            autorange="reversed",
            showgrid=False,
            fixedrange=True,
        ),
    )
    summary = (
        f"{days[0]:%Y-%m-%d} to {days[-1]:%Y-%m-%d} · Days with steps: {len(walked)} · "
        f"Days at 0 steps: {len(still)} · Days without data: {len(missing)}"
    )
    return fig, summary


# -- Activity levels in five-minute periods, demo prototype --


class Level(NamedTuple):
    name: str
    color: str


# Codes of the optional class_5_min series in the Oura API, from the most to the least active.
LEVELS = {
    "5": Level("High", RED),
    "4": Level("Medium", ORANGE),
    "3": Level("Low", ORANGE_LIGHT),
    "2": Level("Inactive", "#AEC7E8"),
    "1": Level("Rest", LIGHT_BLUE),
    "0": Level("Ring not worn", _NEUTRAL),
}
UNAVAILABLE = "Data unavailable"
# Made-up sequences: the first two have the same totals, and the last one shows a day without a sequence.
SAMPLE_DAYS = {"Day A": "035552", "Day B": "053525", "Day C": None}


class Block(NamedTuple):
    code: str
    start: int
    minutes: int


def activity_blocks(sequence: str | None) -> list[Block]:
    """Join consecutive periods at the same level. A missing or unreadable sequence has no block."""
    if not isinstance(sequence, str) or set(sequence) - set(LEVELS):
        return []
    blocks, start = [], 0
    for code, run in groupby(sequence):
        minutes = 5 * sum(1 for _ in run)
        blocks.append(Block(code, start, minutes))
        start += minutes
    return blocks


def level_totals(sequence: str | None) -> str:
    """Total the minutes at each level, whatever their order."""
    blocks = activity_blocks(sequence)
    totals = {code: sum(block.minutes for block in blocks if block.code == code) for code in LEVELS}
    return ", ".join(f"{LEVELS[code].name} {minutes} min" for code, minutes in totals.items() if minutes)


def high_activity_summary(sequence: str | None) -> str:
    """Say whether the high activity was continuous, which its total alone cannot show."""
    blocks = activity_blocks(sequence)
    if not blocks:
        return UNAVAILABLE
    high = [block.minutes for block in blocks if block.code == "5"]
    if not high:
        return "No high activity"
    if len(high) == 1:
        return f"{high[0]} min of high activity in a single block"
    return f"{sum(high)} min of high activity in {len(high)} separate blocks, the longest {max(high)} min"


def sequence_chart(sequences: dict[str, str | None]) -> go.Figure:
    """Draw one lane per day. A lane without a sequence says so instead of looking inactive."""
    lanes = {day: activity_blocks(sequence) for day, sequence in sequences.items()}
    length = max((block.start + block.minutes for blocks in lanes.values() for block in blocks), default=30)
    fig = go.Figure()
    for code, level in LEVELS.items():
        found = [(day, block) for day, blocks in lanes.items() for block in blocks if block.code == code]
        if not found:
            continue
        fig.add_trace(
            go.Bar(
                y=[day for day, _ in found],
                x=[block.minutes for _, block in found],
                base=[block.start for _, block in found],
                orientation="h",
                width=0.7,
                name=level.name,
                # Hatching sets the ring being off apart from an inactive period without relying on color.
                marker=dict(color=level.color, line_width=0, pattern_shape="/" if code == "0" else ""),
                # Only the level being compared carries its duration.
                text=[f"{block.minutes} min" if code == "5" else "" for _, block in found],
                textposition="inside",
                insidetextanchor="middle",
                textangle=0,
                hovertext=[
                    f"<b>{level.name}, {block.minutes} min</b><br>"
                    f"{day}, minutes {block.start} to {block.start + block.minutes}"
                    for day, block in found
                ],
                hoverinfo="text",
            )
        )
    for lane, blocks in enumerate(lanes.values()):
        if not blocks:
            fig.add_annotation(x=length / 2, y=lane, text=UNAVAILABLE, showarrow=False)
    _apply_defaults(fig, "Activity Level Every 5 Minutes", height=80 + 50 * len(lanes))
    fig.update_layout(
        barmode="overlay",
        dragmode=False,
        legend=dict(itemclick=False, itemdoubleclick=False),
        xaxis=dict(title="Minutes", range=[0, length], dtick=5, fixedrange=True),
        yaxis=dict(
            type="category",
            categoryorder="array",
            categoryarray=list(lanes),
            # Keep the lanes that have no bar. The first day is on top.
            range=[len(lanes) - 0.5, -0.5],
            showgrid=False,
            fixedrange=True,
        ),
    )
    return fig


def show_sample_sequences() -> None:
    """Test on made-up days whether the order of activity adds something to its totals. Demo only."""
    st.subheader(
        "Same Totals, Different Timing",
        help="Prototype with made-up data, shown only in the demo. Oura estimates one activity level every 5 minutes.",
    )
    st.caption(f"Two made-up half hours with equal totals: {level_totals(SAMPLE_DAYS['Day A'])}. Day C has no data.")
    summaries = {day: high_activity_summary(sequence) for day, sequence in SAMPLE_DAYS.items()}
    st.plotly_chart(
        sequence_chart(SAMPLE_DAYS),
        width="stretch",
        config=COMPACT_TOOLBAR,
        alt=f"Activity Level Every 5 Minutes. {'. '.join(f'{day}: {text}' for day, text in summaries.items())}",
    )
    st.markdown("\n".join(f"- **{day}**: {text}" for day, text in summaries.items()))
    with st.expander("Show each 5-minute period"):
        periods = max(len(sequence or "") for sequence in SAMPLE_DAYS.values())
        table = {"Minutes": [f"{5 * period} to {5 * period + 5}" for period in range(periods)]}
        for day, sequence in SAMPLE_DAYS.items():
            table[day] = [LEVELS[code].name for code in sequence] if sequence else [UNAVAILABLE] * periods
        st.table(pd.DataFrame(table), hide_index=True)
