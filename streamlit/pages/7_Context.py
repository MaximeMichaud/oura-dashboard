"""Sessions, tags, and rest mode dashboard."""

import html
import logging
from datetime import date, timedelta

import pandas as pd
from components.charts import COMPACT_TOOLBAR, bar_chart, line_chart, pie_chart
from components.icons import page_icon
from components.theme import BLUE, GREEN, PURPLE
from data import tag_insights
from data.providers import get_provider

import streamlit as st

st.set_page_config(page_title="Oura - Context", layout="wide", page_icon=page_icon("event_note"))

from components.sidebar import _today_in_timezone, local_times, render_sidebar, require_collection  # noqa: E402

render_sidebar()


def _entry_days(entry: tag_insights.Entry) -> str:
    return str(entry.start) if entry.start == entry.end else f"{entry.start} to {entry.end}"


def _count_days(count: int) -> str:
    return f"{count} day" if count == 1 else f"{count} days"


def _with_unit(value: float, measure: tag_insights.Measure) -> str:
    return f"{value:.{measure.digits}f} {measure.unit}".rstrip()


def _average(value: float | None, days: int, measure: tag_insights.Measure) -> str:
    if value is None:
        text = "N/A"
    elif measure.unit == "min" and value >= 60:
        hours, minutes = divmod(round(value), 60)
        text = f"{hours} h {minutes:02} min"
    else:
        text = _with_unit(value, measure)
    # On a phone, the only line break falls between the average and its number of days.
    return " ".join(part.replace(" ", "\N{NO-BREAK SPACE}") for part in (text, f"({_count_days(days)})"))


def _difference(value: float | None, measure: tag_insights.Measure) -> str:
    if value is None:
        return "N/A"
    sign = "+" if value > 0 else "\N{MINUS SIGN}" if value < 0 else ""
    return sign + _with_unit(abs(value), measure).replace(" ", "\N{NO-BREAK SPACE}")


def _surrounding_scores(scores: pd.DataFrame, name: str, entry: tag_insights.Entry) -> None:
    frame = tag_insights.around(scores, entry)
    # An entry from yesterday cannot have seven days of follow-up yet.
    today = _today_in_timezone(st.session_state.get("user_timezone", "UTC"))
    frame = frame[frame["day"] <= pd.Timestamp(today)]
    columns = list(tag_insights.SCORES.values())
    missing = frame[columns].isna().sum()
    if missing.min() == len(frame):
        st.info("No sleep or readiness score within 7 days of this entry.")
        return

    fig = line_chart(
        frame, "day", columns, colors=[BLUE, GREEN], title="Scores within 7 days of this entry", smooth=False
    )
    fig.update_traces(mode="lines+markers")
    half_day = pd.Timedelta(hours=12)
    left, right = pd.Timestamp(entry.start) - half_day, pd.Timestamp(entry.end) + half_day
    fig.add_vrect(x0=left, x1=right, fillcolor=PURPLE, opacity=0.25, line_width=0, layer="below")
    short_name = name if len(name) <= 24 else f"{name[:23]}…"
    fig.add_annotation(
        x=left + (right - left) / 2,
        y=1,
        yref="paper",
        yanchor="top",
        text=f"{html.escape(short_name)}<br>{_entry_days(entry)}",
        showarrow=False,
    )
    # Keep both sides in view when scores are missing, and leave room for the label above the lines.
    fig.update_xaxes(range=[frame["day"].iloc[0] - half_day, frame["day"].iloc[-1] + half_day], tickformat="%b %d")
    fig.update_yaxes(range=[frame[columns].min().min() - 5, frame[columns].max().max() + 18])
    # Without a fixed font color, the text follows the light or dark theme.
    fig.update_layout(hovermode="x unified", font_color=None)
    st.plotly_chart(fig, width="stretch", config=COMPACT_TOOLBAR)
    if missing.any():
        st.caption(
            "Gaps are days without a score: "
            + ", ".join(f"{_count_days(missing[column])} for {column.lower()}" for column in columns)
            + "."
        )


def _tagged_and_other_days(readings: pd.DataFrame, entries: list[tag_insights.Entry], start: date, end: date) -> None:
    st.markdown("**Averages with and without this tag**")
    choice = st.radio(
        "Readings from",
        ["Same day", "Next day"],
        captions=["Night before the tag", "Night after the tag"],
        horizontal=True,
        key="tag_score_day",
        help="A night and its scores carry the date you wake up, so the night after a tag has the next day's date.",
    )
    lag = 1 if choice == "Next day" else 0
    if lag and start == end:
        st.info("Select at least two days to compare a tag with the following night, or choose Same day.")
        return
    # An untagged, unfinished day can still change groups before midnight.
    today = _today_in_timezone(st.session_state.get("user_timezone", "UTC"))
    awaiting_tag = lag == 0 and end == today and not any(e.start <= today <= e.end for e in entries)
    if awaiting_tag:
        end -= timedelta(days=1)
    results = tag_insights.compare(readings, entries, start, end, lag)

    small = [result for result in results if min(result.tagged_days, result.other_days) < tag_insights.SMALL_GROUP]
    if small:
        rows = "" if len(small) == len(results) else f" for {', '.join(result.measure.name for result in small)}"
        note = f"Few days to compare{rows}. Under {tag_insights.SMALL_GROUP} days, one reading can shift an average."
        if any(result.difference is None for result in small):
            note += f" The difference needs at least {tag_insights.MIN_DAYS} days in each group."
        st.caption(f":material/warning: {note}")

    st.table(
        pd.DataFrame(
            {
                "Measure": result.measure.name,
                "With this tag": _average(result.tagged_mean, result.tagged_days, result.measure),
                "No mention": _average(result.other_mean, result.other_days, result.measure),
                "Difference": _difference(result.difference, result.measure),
            }
            for result in results
        ),
        hide_index=True,
    )
    st.caption(
        "Difference is the average with this tag minus the average without a mention. "
        "Other factors can explain it, so it does not show an effect of the tag. "
        "No mention means that this tag was not logged, not that nothing happened."
    )

    paired = "the next day's scores" if lag else "its own scores"
    nights = len(results) > len(tag_insights.SCORES)
    if nights:
        paired += " and main sleep"
    notes = [f"Each day from {start} to {end - timedelta(days=lag)} is paired with {paired}."]
    if nights:
        notes.append("The main sleep does not include naps.")
    if awaiting_tag:
        notes.append("Today is still in progress and has no mention yet, so it is left out.")
    missing: dict[int, list[str]] = {}
    for result in results:
        if result.missing:
            missing.setdefault(result.missing, []).append(result.measure.name)
    if missing:
        left_out = "; ".join(
            f"{_count_days(days)} for {'every measure' if len(names) == len(results) else ', '.join(names)}"
            for days, names in missing.items()
        )
        notes.append(f"Left out because the reading is missing: {left_out}.")
    st.caption(" ".join(notes))


def _explore_tags(provider, start: date, end: date) -> None:
    try:
        entries, unnamed = tag_insights.named_entries(provider.tag_mentions(start, end), start, end)
        if entries:
            scores = tag_insights.daily_scores(
                provider.scores_trend(*tag_insights.score_range(entries, start, end), include_steps=False),
            )
    except Exception:
        # An optional view must not take the tag table down with it.
        logging.getLogger(__name__).exception("Could not load the scores around tags")
        st.warning("The scores around tags could not be loaded.")
        return

    if entries:
        readings = scores
        try:
            readings = scores.join(tag_insights.main_sleep_readings(provider, start, end), how="outer")
        except Exception:
            logging.getLogger(__name__).exception("Could not load the main sleep around tags")
            st.warning("The sleep measurements could not be loaded. Only the scores are compared.")
        tag_column, entry_column = st.columns(2)
        name = tag_column.selectbox("Tag", list(entries), key="tag_name")
        # Start with a full before/after window when one is available.
        default = next((i for i, item in enumerate(entries[name]) if item.end + tag_insights.WINDOW <= end), 0)
        entry = entry_column.selectbox("Entry", entries[name], index=default, format_func=_entry_days, key="tag_entry")
        _surrounding_scores(scores, name, entry)
        _tagged_and_other_days(readings, entries[name], start, end)
    else:
        st.info("No named tag in the selected range.")
    if unnamed:
        st.caption("Entries without a tag name appear only in the table below.")


st.title("Context")
require_collection()

provider = get_provider()
start = st.session_state.get("start_date", date.today() - timedelta(days=30))
end = st.session_state.get("end_date", date.today())

sessions = provider.sessions(start, end)
tags = provider.tags(start, end)
rest_modes = provider.rest_modes(start, end)
timezone = st.session_state.get("user_timezone", "UTC")


def _show_records(records: pd.DataFrame, *columns: str) -> None:
    # Arrow otherwise gives the entire column the offset of the first row.
    times = {field: local_times(records[field], timezone) for field in columns if field in records}
    st.dataframe(records.assign(**times), width="stretch", hide_index=True)


c1, c2, c3 = st.columns(3)
c1.metric("Sessions", len(sessions))
c2.metric("Tags", len(tags))
c3.metric("Rest Mode Periods", len(rest_modes))

tab_sessions, tab_tags, tab_rest = st.tabs(["Sessions", "Tags", "Rest Mode"])

with tab_sessions:
    if sessions.empty:
        st.info("No sessions in the selected range.")
    else:
        left, right = st.columns(2)
        by_type = sessions.groupby("type", dropna=False).size().reset_index(name="count")
        with left:
            st.plotly_chart(bar_chart(by_type, "type", "count", color=BLUE, title="Sessions by Type"), width="stretch")
        with right:
            mood = sessions.dropna(subset=["mood"]).groupby("mood").size().reset_index(name="count")
            if not mood.empty:
                st.plotly_chart(pie_chart(mood["mood"], mood["count"], title="Mood"), width="stretch")
        _show_records(sessions, "start_datetime")

with tab_tags:
    if tags.empty:
        st.info("No tags in the selected range.")
    else:
        if st.toggle("Explore scores around a tag", key="explore_tags"):
            with st.container(border=True):
                _explore_tags(provider, start, end)
        by_kind = tags.groupby("kind").size().reset_index(name="count")
        st.plotly_chart(bar_chart(by_kind, "kind", "count", color=PURPLE, title="Tags by Format"), width="stretch")
        _show_records(tags, "time")

with tab_rest:
    if rest_modes.empty:
        st.info("No rest mode periods in the selected range.")
    else:
        _show_records(rest_modes, "start_time", "end_time")
