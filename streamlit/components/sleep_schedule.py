"""Usual bedtime and wake-up, how much they vary, and every night on one clock."""

from __future__ import annotations

from datetime import UTC, date, datetime
from math import ceil, floor

import pandas as pd
import plotly.graph_objects as go
from data.personal import MIN_NIGHTS
from data.sleep_calendar import sleep_calendar, sleep_events
from data.sleep_schedule import (
    MIN_GROUP,
    Usual,
    WeekendShift,
    clock_text,
    duration_text,
    is_weekend,
    missing_days,
    nightly_schedule,
    usual_time,
    week_starts,
    weekend_shift,
    weekly_medians,
)

import streamlit as st
from components.charts import COMPACT_TOOLBAR, calendar_ticks
from components.exports import _prefix, download_csv

# Distinct for color-blind readers on the light and dark themes.
_COLORS = {"Mon-Fri": "#3987e5", "Sat-Sun": "#d95926"}
_NEUTRAL = "#888888"  # Readable on both themes.
_DAY_MS = 24 * 60 * 60 * 1000
_MAX_NIGHT_BARS = 120  # A phone has about 300 pixels for them. Longer periods use one bar per week.
_FULL_WEEK = 4  # Fewer nights than this fade the week.

_STYLE = """
<style>
dl.sleep-schedule {
  display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:clamp(5px,1.4vw,16px);
  padding:0 !important; margin:0; font-variant-numeric:tabular-nums;
}
.sleep-schedule div {
  container-type:inline-size; padding:clamp(8px,1.4vw,18px); border-radius:12px;
  background:color-mix(in srgb,currentColor 5%,transparent);
}
.sleep-schedule dt {font-size:clamp(.78rem,8cqi,.95rem); font-weight:600}
.sleep-schedule dd {margin:0; line-height:1.35; font-size:clamp(.78rem,8cqi,.95rem)}
.sleep-schedule dd:nth-child(2) {margin:.3em 0 .1em; font-size:clamp(1rem,17cqi,2rem); font-weight:600}
</style>
"""


def show_schedule(provider, start: date, end: date, timezone: str) -> None:
    """Describe when main sleeps start and end over the selected period."""
    st.subheader("Sleep Schedule")
    records = provider.sleep_schedule(start, end)
    nights = nightly_schedule(records, timezone)
    if nights.empty:
        st.info("No main sleep in this period has both a bedtime and a wake-up time.")
        return

    bedtime, wake = usual_time(nights["bedtime"]), usual_time(nights["wake"])
    shift = weekend_shift(nights)
    st.html(_cards(bedtime, wake, shift))
    if bedtime and wake:
        st.caption(
            f"Medians of {len(nights)} main sleeps, without naps. At least half of them are within the ± margin."
        )
    summary = middle_summary(shift)
    st.markdown(summary)

    missing = missing_days(nights, start, end)
    usual = f"Usually {clock_text(bedtime.minutes)} to {clock_text(wake.minutes)}. " if bedtime and wake else ""
    st.plotly_chart(
        schedule_chart(nights, missing, bedtime, wake),
        width="stretch",
        config=COMPACT_TOOLBAR,
        alt=f"Bedtime to wake-up for {_count(len(nights), 'night')}. {usual}{summary.replace('**', '')}",
    )
    st.caption(coverage_note(nights, missing))
    st.caption(clock_note(nights, timezone))
    # Keep the daily rows and their downloads out of the initial page load.
    section = st.expander("See every bedtime and wake-up", key="sleep_schedule_nights", on_change="rerun")
    if section.open:
        with section:
            _schedule_downloads(records, nights, missing, timezone)
            _show_table(nights, missing)


def _count(number: int, noun: str) -> str:
    return f"{number} {noun}{'' if number == 1 else 's'}"


# -- Figures --


def _cards(bedtime: Usual | None, wake: Usual | None, shift: WeekendShift) -> str:
    """Three figures side by side, even on a narrow phone. The text only holds fixed labels and numbers."""
    cards = []
    for label, usual in (("Usual bedtime", bedtime), ("Usual wake-up", wake)):
        value = clock_text(usual.minutes) if usual else "N/A"
        cards.append((label, value, f"± {duration_text(usual.margin)}" if usual else f"Needs {MIN_NIGHTS} nights"))
    cards.append(("Weekend shift", *_shift_text(shift)))
    body = "".join(f"<div><dt>{label}</dt><dd>{value}</dd><dd>{note}</dd></div>" for label, value, note in cards)
    return f'{_STYLE}<dl class="sleep-schedule">{body}</dl>'


def _shift_text(shift: WeekendShift) -> tuple[str, str]:
    minutes = shift.minutes
    if minutes is None:
        return "N/A", f"Needs {MIN_GROUP} nights in each group"
    if not minutes:
        return "0 min", "Same on Sat-Sun"
    return f"{'+' if minutes > 0 else '-'}{duration_text(abs(minutes))}", (
        "Later on Sat-Sun" if minutes > 0 else "Earlier on Sat-Sun"
    )


def middle_summary(shift: WeekendShift) -> str:
    """Show both medians behind the weekend shift, with the number of nights in each."""
    parts = []
    for label, middle, nights in (
        ("Mon-Fri", shift.weekday, shift.weekday_nights),
        ("Sat-Sun", shift.weekend, shift.weekend_nights),
    ):
        clock = f"**{clock_text(middle)}** " if middle is not None else ""
        parts.append(f"{label} {clock}({_count(nights, 'night')})")
    return "Middle of the night: " + " · ".join(parts)


# -- What the figures cover --


def coverage_note(nights: pd.DataFrame, missing: pd.DatetimeIndex) -> str:
    """Count the recorded days and explain how the chart shows them."""
    note = f"{len(nights)} of {_count(len(nights) + len(missing), 'day')} have main sleep times. "
    if _by_week(nights, missing):
        return note + (
            "Each bar is a week, from its median bedtime to its median wake-up. "
            f"Faded weeks have fewer than {_FULL_WEEK} nights. Shorter periods show every night."
        )
    if len(missing.intersection(_calendar(nights, missing))):
        note += "Shaded days have none. "
    return note + "Nights use their Oura date, so Friday night counts as Saturday."


def clock_note(nights: pd.DataFrame, timezone: str) -> str:
    """Say which clock the nights use, because a trip can look like a change of habits."""
    away, assumed = nights["away"], nights["assumed"]
    if assumed.all():
        return (
            f"All times use {timezone} because the original UTC offset is not confirmed. "
            "Nights in another timezone appear shifted."
        )
    note = f"Times are local to {timezone}."
    if away.any():
        clocks = nights.loc[away, "clock"].unique()
        offsets = ", ".join(clocks[:3]) + (f" and {len(clocks) - 3} more" if len(clocks) > 3 else "")
        verb = "has" if away.sum() == 1 else "have"
        own = "keeps its" if away.sum() == 1 else "keep their"
        note = (
            f"Times are local to {timezone}, except that {_count(int(away.sum()), 'night')} {verb} another "
            f"UTC offset at bedtime or wake-up ({offsets}) and {own} own local time."
        )
    if assumed.any():
        note += (
            f" The original UTC offset is not confirmed for {_count(int(assumed.sum()), 'night')}, shown in {timezone}."
        )
    return note


# -- Every night --


def _calendar(nights: pd.DataFrame, missing: pd.DatetimeIndex) -> pd.DatetimeIndex:
    """Every day from the first night. Earlier days usually mean there was no ring yet."""
    return pd.date_range(nights["day"].iloc[0], max([nights["day"].iloc[-1], *missing[-1:]]), name="Date")


def _by_week(nights: pd.DataFrame, missing: pd.DatetimeIndex) -> bool:
    return len(_calendar(nights, missing)) > _MAX_NIGHT_BARS


def _clock_axis(starts: pd.Series, ends: pd.Series) -> dict:
    """Fit the recorded hours, day sleep included, with evening at the top and at most seven labels."""
    low = floor((starts.min() - 15) / 60) * 60
    high = ceil((ends.max() + 15) / 60) * 60
    step = next((hours * 60 for hours in (1, 2, 3, 4) if (high - low) / (hours * 60) <= 6), 360)
    ticks = list(range(ceil(low / step) * step, high + 1, step))
    return dict(range=[high, low], tickvals=ticks, ticktext=[clock_text(tick) for tick in ticks])


def _bar_lengths(rows: pd.DataFrame) -> pd.Series:
    """From bedtime to wake-up on the clock. A flight west can end before its bedtime, so show the time in bed."""
    lengths = rows["wake"] - rows["bedtime"]
    return lengths.where(lengths > 0, rows["in_bed"])


def _night_bars(nights: pd.DataFrame, days: pd.DatetimeIndex) -> tuple[list[go.Bar], list[str], list[str]]:
    """Bars for each kind of day, then the details and color of every day."""
    weekend = is_weekend(nights["day"])
    wide = len(days) <= 45
    bars = [
        go.Bar(
            x=group["day"],
            base=group["bedtime"],
            y=_bar_lengths(group),
            width=(0.7 if wide else 0.85) * _DAY_MS,
            name=name,
            marker=dict(color=_COLORS[name], cornerradius=4 if wide else 0),
        )
        for name, group in (("Mon-Fri", nights[~weekend]), ("Sat-Sun", nights[weekend]))
    ]
    text = {
        night.day: f"<b>{clock_text(night.bedtime)} to {clock_text(night.wake)}</b>"
        f"<br>{duration_text(night.in_bed)} in bed<br>{night.clock}"
        for night in nights.itertuples()
    }
    details = [f"{day:%a, %b %d, %Y}<br>{text.get(day, 'No main sleep times')}" for day in days]
    colors = [_COLORS["Sat-Sun" if day.day_of_week >= 5 else "Mon-Fri"] if day in text else _NEUTRAL for day in days]
    return bars, details, colors


def _week_bars(weeks: pd.DataFrame, starts: pd.DatetimeIndex) -> tuple[list[go.Bar], list[str], list[str]]:
    """The same for weekly medians, where one color is enough."""
    color = _COLORS["Mon-Fri"]
    bar = go.Bar(
        x=weeks["week"] + pd.Timedelta(days=3),
        base=weeks["bedtime"],
        y=_bar_lengths(weeks),
        width=5.5 * _DAY_MS,
        name="Weekly median",
        marker=dict(color=color, opacity=[1 if nights >= _FULL_WEEK else 0.45 for nights in weeks["nights"]]),
    )
    text = {
        week.week: f"<b>{clock_text(week.bedtime)} to {clock_text(week.wake)}</b>"
        f"<br>Median of {_count(week.nights, 'night')}"
        for week in weeks.itertuples()
    }
    details = [f"Week of {week:%b %d, %Y}<br>{text.get(week, 'No main sleep times')}" for week in starts]
    return [bar], details, [color if week in text else _NEUTRAL for week in starts]


def schedule_chart(
    nights: pd.DataFrame, missing: pd.DatetimeIndex, bedtime: Usual | None, wake: Usual | None
) -> go.Figure:
    """One floating bar per night, or per week over a long period. A gap keeps its place, shaded, without a bar."""
    slots = _calendar(nights, missing)
    rows, recorded, days = nights, nights["day"], 1
    if _by_week(nights, missing):
        rows, slots, days = weekly_medians(nights), pd.DatetimeIndex(week_starts(slots).unique()), 7
        recorded = rows["week"]
    bars, details, colors = _night_bars(rows, slots) if days == 1 else _week_bars(rows, slots)
    axis = _clock_axis(rows["bedtime"], rows["bedtime"] + _bar_lengths(rows))
    high, low = axis["range"]
    middles = slots + pd.Timedelta(days=days // 2)
    full = dict(base=high, width=days * _DAY_MS)  # From the bottom of the plot to its top.

    gaps = middles[~slots.isin(recorded)]
    if len(gaps):
        shade = dict(color="rgba(136,136,136,0.22)")
        bars.append(go.Bar(x=gaps, y=[low - high] * len(gaps), name="No times", marker=shade, **full))
    fig = go.Figure(bars)
    fig.update_traces(marker_line_width=0, hoverinfo="skip")

    edges = [slots[0] - pd.Timedelta(hours=12), slots[-1] + pd.Timedelta(days=days, hours=-12)]
    for number, usual in enumerate(filter(None, (bedtime, wake))):
        fig.add_scatter(
            x=edges,
            y=[usual.minutes] * 2,
            mode="lines",
            name="Usual",
            showlegend=number == 0,
            line=dict(color=_NEUTRAL, width=1.5, dash="dash"),
            hoverinfo="skip",
        )
    # A clear column over each slot answers a tap anywhere above, on or below a thin bar.
    fig.add_bar(
        x=middles,
        y=[low - high] * len(slots),
        name="Details",
        showlegend=False,
        marker=dict(color="rgba(0,0,0,0)", line_width=0),
        hovertext=details,
        hovertemplate="%{hovertext}<extra></extra>",
        hoverlabel=dict(bgcolor=colors),
        **full,
    )
    # Across New Year the date labels occupy a second line. Keep the key below it.
    show_years = slots[0].year != slots[-1].year
    fig.update_layout(
        # Colors come from the active Streamlit theme, light or dark.
        title=dict(text="Bedtime to Wake-up", font=dict(size=14)),
        height=380 if show_years else 360,
        margin=dict(t=40, b=30, l=5, r=10),
        barmode="overlay",
        hovermode="closest",
        dragmode=False,
        legend=dict(
            orientation="h", yanchor="top", y=-0.24 if show_years else -0.12, xanchor="left", x=0, itemclick=False
        ),
        xaxis=dict(type="date", range=edges, fixedrange=True, showgrid=False, **calendar_ticks(slots, middles)),
        yaxis=dict(**axis, fixedrange=True, automargin=True, zeroline=False),
    )
    return fig


def schedule_csv(nights: pd.DataFrame, missing: pd.DatetimeIndex) -> bytes:
    """Preserve the observed duration even when a clock change separates bedtime and wake-up."""
    records = pd.DataFrame(
        {
            "bedtime": nights["bedtime"].map(clock_text),
            "wake_time": nights["wake"].map(clock_text),
            "midpoint": nights["middle"].map(clock_text),
            "minutes_in_bed": nights["in_bed"].round().astype("Int64"),
            "clock": nights["clock"],
            "clock_assumed": nights["assumed"],
        }
    ).set_index(nights["day"])
    return (
        records.reindex(_calendar(nights, missing))
        .to_csv(index_label="day", date_format="%Y-%m-%d", lineterminator="\n")
        .encode("utf-8")
    )


def _show_table(nights: pd.DataFrame, missing: pd.DatetimeIndex) -> None:
    table = pd.DataFrame(
        {
            "Bedtime": nights["bedtime"].map(clock_text),
            "Wake-up": nights["wake"].map(clock_text),
            "In bed": nights["in_bed"].map(duration_text),
            "Clock": nights["clock"].where(~nights["assumed"], nights["clock"] + " (assumed)"),
        }
    ).set_index(nights["day"])
    table = table.reindex(_calendar(nights, missing)[::-1]).reset_index()
    table["Date"] = table["Date"].dt.strftime("%a %Y-%m-%d")
    st.dataframe(
        table,
        column_config={"Date": st.column_config.Column(pinned=True)},
        hide_index=True,
        placeholder="",
        width="stretch",
    )
    st.caption("An empty row is a day without main sleep times. Clock is the timezone or UTC offset behind each time.")


def _schedule_downloads(records: pd.DataFrame, nights: pd.DataFrame, missing: pd.DatetimeIndex, timezone: str) -> None:
    """Keep the buttons above the table so they stay in place as its rows load."""
    demo = st.session_state.get("provider_mode") == "demo"
    events = sleep_events(records, timezone, demo=demo)
    with st.container(horizontal=True):
        download_csv("sleep-schedule", schedule_csv(nights, missing))
        if events:
            st.download_button(
                "Download sleep calendar ICS",
                data=sleep_calendar(events, demo=demo, exported_at=datetime.now(UTC)),
                file_name=f"{_prefix()}-sleep-calendar.ics",
                mime="text/calendar",
                icon=":material/download:",
                help="Created here from the selected nights. Nothing is sent to a calendar service.",
                on_click="ignore",
            )
    if left_out := len(nights) - len(events):
        st.caption(f"The calendar file leaves out {_count(left_out, 'night')} recorded without a UTC offset.")
    if not events:
        return
    st.caption(
        "The calendar file has one event per main sleep, from bedtime to wake-up, without naps, scores or comments. "
        "Calendar apps use their own timezone, so a night abroad can appear shifted."
    )
    st.caption(
        "Try it in a separate calendar first. Each date keeps the same event ID, but your app decides whether a "
        "second import updates the event or adds another. An online calendar stores your sleep times."
    )
