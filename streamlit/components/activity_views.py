"""Daily steps and activity levels in five-minute periods."""

from datetime import date, timedelta
from itertools import groupby
from typing import NamedTuple

import pandas as pd
import plotly.graph_objects as go

import streamlit as st
from components.activity import duration_label
from components.charts import COMPACT_TOOLBAR, _apply_defaults, daily_grid, horizontal_bar, pie_chart
from components.theme import BLUE, LIGHT_BLUE, ORANGE, ORANGE_LIGHT, RED, hex_to_rgba

_NEUTRAL = "#808080"  # Equally readable on the light and dark backgrounds.

_DURATIONS = {
    "High": ("high_h", RED),
    "Medium": ("medium_h", ORANGE),
    "Low": ("low_h", ORANGE_LIGHT),
    "Sedentary": ("sedentary_h", "#AEC7E8"),
    "Rest": ("resting_h", LIGHT_BLUE),
}


def show_activity_breakdown(latest: dict) -> None:
    """Keep measured times when an incomplete day cannot support percentages."""
    if pd.isna(latest.get("day")):
        return
    known = {label: float(latest[key]) for label, (key, _) in _DURATIONS.items() if pd.notna(latest.get(key))}
    missing = [label for label in _DURATIONS if label not in known]
    off = latest.get("non_wear_time")
    if pd.notna(off) and off >= 86400 and not any(known.values()):
        return
    if not known:
        st.caption("No activity durations were reported for this day.")
        return

    names, hours = list(known), list(known.values())
    colors = [_DURATIONS[label][1] for label in names]
    if not missing and sum(hours) > 0:
        fig = pie_chart(names, hours, colors=colors, title="Activity Breakdown (hours)", unit="h")
    else:
        fig = horizontal_bar(names, hours, max_val=max(hours) * 1.55 or 1, title="Recorded Activity Time (hours)")
        fig.update_yaxes(showgrid=False)
        fig.update_traces(
            marker_color=colors,
            text=[duration_label(h * 3600) for h in hours],
            textposition="outside",
            hovertemplate="%{y}: %{text}<extra></extra>",
        )
    st.plotly_chart(fig, width="stretch")
    if missing:
        st.caption(f"Missing durations: {', '.join(missing)}. Percentages need all five durations.")


# -- Steps calendar --

_WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
# Blue and gray stay apart from every orange step, on both backgrounds and for color-blind readers.
_STEP_SCALE = [[0, "#FFA64D"], [1, "#A84300"]]
_LABELED_WEEKS = 6  # Up to about a month, a cell can hold its step count even on a phone.


def calendar_periods(start: date, end: date) -> dict[str, tuple[date, date]]:
    """Offer smaller sections of a long calendar without refetching or filtering the daily CSV."""
    periods = {"Entire range": (start, end)}
    if (end - start).days < 91:
        return periods
    # Keep complete Monday to Sunday columns together, with partial weeks only at the outer edges.
    last = end
    while last >= start:
        first = max(start, last - timedelta(weeks=12, days=last.weekday()))
        periods[f"{first} to {last}"] = (first, last)
        last = first - timedelta(days=1)
    return periods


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


# -- Activity levels in five-minute periods --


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


def _usable_sequence(sequence: str | None) -> bool:
    # Allow extended days during travel, but reject a whole file pasted into a single cell.
    return isinstance(sequence, str) and 0 < len(sequence) <= 2 * 24 * 12 and set(sequence) <= LEVELS.keys()


def activity_blocks(sequence: str | None) -> list[Block]:
    """Join consecutive periods at the same level. A missing or unreadable sequence has no block."""
    if not _usable_sequence(sequence):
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


def _block_time(block: Block, origin: pd.Timestamp | None, day: str) -> str:
    if origin is None:
        return f"minutes {block.start} to {block.start + block.minutes}"
    start = origin + pd.Timedelta(minutes=block.start)
    end = start + pd.Timedelta(minutes=block.minutes)
    # The selected timezone can place even the first sample outside its Oura day.
    if start.year != end.year:
        return f"{start:%Y-%m-%d %H:%M %Z} to {end:%Y-%m-%d %H:%M %Z}"
    if start.date() != end.date():
        return f"{start:%b %d %H:%M %Z} to {end:%b %d %H:%M %Z}"
    times = f"{start:%H:%M %Z} to {end:%H:%M %Z}"
    return times if start.date().isoformat() == day else f"{start:%Y-%m-%d}, {times}"


def sequence_chart(sequences: dict[str, str | None], origins: dict[str, pd.Timestamp] | None = None) -> go.Figure:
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
                name="Ring off" if origins is not None and code == "0" else level.name,
                # Hatching sets the ring being off apart from an inactive period without relying on color.
                marker=dict(color=level.color, line_width=0, pattern_shape="/" if code == "0" else ""),
                # Only the level being compared carries its duration.
                text=[f"{block.minutes} min" if code == "5" else "" for _, block in found],
                textposition="inside",
                insidetextanchor="middle",
                textangle=0,
                hovertext=[
                    f"<b>{level.name}, {block.minutes} min</b><br>"
                    + (f"Oura day {day}<br>" if origins is not None else f"{day}, ")
                    + _block_time(block, (origins or {}).get(day), day)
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
    if origins is not None:
        # Allow for partial days, travel and daylight saving. Keep the actual number of samples.
        spacing = 360 if length > 720 else 180 if length > 240 else 60 if length > 60 else 15
        ticks = list(range(0, length + 1, spacing))
        fig.update_layout(
            uniformtext=dict(minsize=10, mode="hide"),
            font_color=None,
            # The short legend leaves room for two columns even on narrow screens.
            legend=dict(font_size=10, x=0.5, xanchor="center"),
            xaxis=dict(
                title="Time from first interval",
                tickmode="array",
                tickvals=ticks,
                ticktext=[f"{n // 60}h" if n % 60 == 0 else f"{n}m" for n in ticks],
            ),
        )
    return fig


def show_intervals(provider, start: date, end: date, timezone: str) -> None:
    """Load intervals on demand. Neither an older sync nor an empty day is a day of non-wear."""
    section = st.expander("Explore 5-minute activity", key="activity_intervals", on_change="rerun")
    if not section.open:
        return
    with section:
        try:
            rows = provider.activity_intervals(start, end)
        except Exception:
            st.warning("Could not load activity intervals. The daily totals are still available.")
            return
        codes, origins = {}, {}
        for row in rows.itertuples(index=False):
            day = pd.Timestamp(row.day).date()
            if start <= day <= end and _usable_sequence(row.class_5_min):
                codes[day] = row.class_5_min
                origin = pd.to_datetime(row.activity_start, errors="coerce")
                if pd.notna(origin) and origin.tz is not None:
                    origins[day.isoformat()] = origin.tz_convert(timezone)
        if not codes:
            st.info("No 5-minute series in this range. Daily totals alone cannot tell when you moved.")
            return
        dates = sorted(codes, reverse=True)
        selected = st.selectbox("Activity day", dates, key="activity_day")
        first = max(start, selected - timedelta(days=6))
        lanes = {stamp.date().isoformat(): codes.get(stamp.date()) for stamp in pd.date_range(first, selected)}
        sequence = codes[selected]
        summary = high_activity_summary(sequence)
        st.write(f"**{selected}** · {summary}")
        st.plotly_chart(
            sequence_chart(lanes, origins),
            width="stretch",
            config=COMPACT_TOOLBAR,
            alt=f"Activity in 5-minute intervals from {first} to {selected}. {selected}: {summary}.",
        )
        st.caption(
            "Rows follow Oura days. After a trip, the local date of a block can differ from its row. "
            f"Times use {timezone} where a start time is available. Hatched blocks mean the ring was off. "
            "A partial day may have fewer intervals. Five-minute estimates can differ from daily totals."
        )
        origin = origins.get(selected.isoformat())
        table = [
            {
                "Period": _block_time(b, origin, selected.isoformat()),
                "Activity": LEVELS[b.code].name,
                "Minutes": b.minutes,
            }
            for b in activity_blocks(sequence)
        ]
        st.dataframe(
            pd.DataFrame(table),
            width="stretch",
            hide_index=True,
            # Taller rows let Streamlit wrap the date and times on narrow screens.
            row_height=72 if any(len(row["Period"]) > 22 for row in table) else None,
            column_config={
                "Period": st.column_config.TextColumn(width=151),
                "Activity": st.column_config.TextColumn(width=94),
                "Minutes": st.column_config.NumberColumn("Min", width=48, help="Minutes in this block"),
            },
        )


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
