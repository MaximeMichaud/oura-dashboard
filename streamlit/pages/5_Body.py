"""Body dashboard - SpO2, stress, resilience, cardiovascular age, pulse wave velocity, VO2 Max."""

from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

import pandas as pd
from components.charts import calendar_ticks, daily_grid, horizontal_bar, line_chart, stacked_area, state_timeline
from components.icons import page_icon
from components.metrics import duration_in, gauge_chart, reading_date, stat_card, stat_card_mapped
from components.spo2_export import review_spo2
from components.theme import (
    CARDIO_AGE_THRESHOLDS,
    CYAN,
    GREEN,
    ORANGE,
    PINK,
    PURPLE,
    RED,
    RESILIENCE_MAP,
    RESILIENCE_TIMELINE_COLORS,
    SPO2_THRESHOLDS,
    STRESS_MAP,
    VO2_THRESHOLDS,
)
from data.providers import get_provider

import streamlit as st

st.set_page_config(page_title="Oura - Body", layout="wide", page_icon=page_icon("monitor_heart"))

from components.sidebar import render_sidebar, require_collection  # noqa: E402

render_sidebar()


def _algorithm_version(value) -> str:
    return value if isinstance(value, str) and value in {"v1", "v2"} else "unknown"


def _cardio_details(scores: dict, key: str, end: date) -> None:
    """Show metadata for the card's own reading, even if it predates the chart."""
    if pd.isna(scores.get(key)):
        return
    reading_date(scores.get(f"{key}_day"), end)
    version = _algorithm_version(scores.get(f"{key}_algorithm_version"))
    st.caption(f"Algorithm version: {version}")


def _stress_date(day, end: date) -> None:
    if pd.notna(day) and pd.Timestamp(day).date() == end and not st.session_state.get("period_end_complete", True):
        st.caption("So far today")
    else:
        reading_date(day, end)


def _cardio_trend(history: pd.DataFrame, column: str, name: str, color: str, start: date, end: date) -> None:
    frame = daily_grid(history[history["day"].between(pd.Timestamp(start), pd.Timestamp(end))])
    if column not in frame or frame[column].isna().all():
        st.info(f"No {name.lower()} recorded in this period.")
        return

    # Use the last known version of this measurement before the window as a
    # reference. Never draw that earlier point or use the other metric's version.
    previous = None
    if "algorithm_version" in history:
        prior = history.loc[(history.day < pd.Timestamp(start)) & history[column].notna(), "algorithm_version"]
        known = prior[prior.isin(["v1", "v2"])]
        if not known.empty:
            previous = known.iloc[-1]
    versions = []
    changes = {}
    for index, row in frame.iterrows():
        version = _algorithm_version(row.get("algorithm_version")) if pd.notna(row[column]) else None
        versions.append(version)
        if version in (None, "unknown"):
            continue
        if previous is not None and version != previous:
            changes[index] = f"{row['day']:%Y-%m-%d} ({previous} → {version})"
        previous = version

    age = column == "vascular_age"
    fig = line_chart(
        frame,
        "day",
        column,
        colors=[color],
        title=f"{name} Trend",
        y_label="yrs" if age else "m/s",
        fill=age,
        smooth=False,
    )
    reading = "%{y:.0f} yrs" if age else "%{y:.1f} m/s"
    fig.update_traces(
        mode="lines+markers",
        name=name,
        customdata=versions,
        hovertemplate="%{x|%Y-%m-%d}<br>" + reading + "<br>Algorithm version: %{customdata}<extra></extra>",
    )
    if changes:
        fig.update_traces(
            marker_symbol=["diamond" if i in changes else "circle" for i in frame.index],
            marker_size=[12 if i in changes else 5 for i in frame.index],
        )
    # Keep isolated readings visible and the entire selected period on the axis.
    half_day = pd.Timedelta(hours=12)
    fig.update_xaxes(range=[pd.Timestamp(start) - half_day, pd.Timestamp(end) + half_day])
    st.plotly_chart(fig, width="stretch")
    if changes:
        st.caption("◆ Observed algorithm version changes · " + " · ".join(changes.values()))


st.title("Body")
require_collection()

provider = get_provider()
start = st.session_state.get("start_date", date.today() - timedelta(days=30))
end = st.session_state.get("end_date", date.today())

# ======== SpO2 Section ========
st.subheader("SpO2")
spo2_data = provider.spo2_latest(end)
scores = provider.latest_scores(end)

c1, c2, c3 = st.columns([1, 1, 3])
with c1:
    # The same last usable value as Overview. Oura reports 0 for a night without a measurement.
    stat_card("SpO2 Average", scores.get("spo2"), unit="%", thresholds=SPO2_THRESHOLDS)
    reading_date(scores.get("spo2_day"), end)
with c2:
    stat_card("Breathing Disturbance Index", spo2_data.get("bdi"), unit=" /100", color=CYAN, fmt="g")
    reading_date(spo2_data.get("bdi_day"), end)
with c3:
    spo2_df = provider.spo2_trend(start, end)
    if not spo2_df.empty:
        fig = line_chart(
            daily_grid(spo2_df), "day", "spo2", colors=[CYAN], title="SpO2 Trend", y_label="%", smooth=False
        )
        st.plotly_chart(fig, width="stretch")

review_spo2(provider, spo2_df, start, end)

st.markdown("---")

# ======== Stress Section ========
st.subheader("Stress")
stress_data = provider.stress_latest(end)

c1, c2, c3 = st.columns([1, 1, 3])
with c1:
    stat_card_mapped("Stress Summary", scores.get("stress_summary"), STRESS_MAP)
    reading_date(scores.get("stress_summary_day"), end)
with c2:
    stress_min = duration_in(stress_data.get("stress_high"), 60)
    stat_card("Stress Duration", stress_min, unit=" min", color=RED, fmt=".0f")
    _stress_date(stress_data.get("stress_high_day"), end)

with c3:
    # Stress vs Recovery bargauge, from one day only. A missing duration gets no bar; a zero keeps its row.
    durations = [
        (name, duration_in(stress_data.get(key), 3600), stress_data.get(f"{key}_day"), color)
        for name, key, color in [("Stress", "stress_high", RED), ("Recovery", "recovery_high", GREEN)]
    ]
    compared_day = max((day for _, hours, day, _ in durations if hours is not None), default=None)
    bars = [
        (name, round(hours, 1), color)
        for name, hours, day, color in durations
        if hours is not None and day == compared_day
    ]
    if bars:
        names, values, colors = zip(*bars)
        fig = horizontal_bar(
            list(names), list(values), fixed_color=None, max_val=16, title="Stress vs Recovery (hours)"
        )
        # Override colors manually
        fig.data[0].marker.color = list(colors)
        st.plotly_chart(fig, width="stretch")
        _stress_date(compared_day, end)

# Stress/Recovery trend
stress_trend_df = provider.stress_trend(start, end)
if not stress_trend_df.empty:
    fig = stacked_area(
        daily_grid(stress_trend_df),
        "day",
        y_cols=["stress_h", "recovery_h"],
        colors=[RED, GREEN],
        title="Stress vs Recovery Trend (hours)",
        keep_gaps=True,
    )
    st.plotly_chart(fig, width="stretch")

st.markdown("---")

# ======== Resilience Section ========
st.subheader("Resilience")
res_data = provider.resilience_latest(end)

c1, c2 = st.columns([1, 2])
with c1:
    stat_card_mapped("Resilience Level", res_data.get("level"), RESILIENCE_MAP)
    reading_date(res_data.get("level_day"), end)
    contrib_keys = ["Sleep Recovery", "Daytime Recovery", "Stress"]
    names = [k for k in contrib_keys if pd.notna(res_data.get(k))]
    vals = [round(res_data[k], 1) for k in names]
    if names:
        fig = horizontal_bar(names, vals, fixed_color=PURPLE, max_val=100, title="Resilience Contributors")
        st.plotly_chart(fig, width="stretch")
        reading_date(res_data.get("contributors_day"), end)

with c2:
    # A level describes one civil day. Only merge consecutive measured dates.
    timeline = provider.resilience_timeline(start, end)
    segments = []
    for row in timeline.sort_values("day").dropna(subset=["level"]).itertuples(index=False):
        day = pd.Timestamp(row.day)
        tomorrow = day + pd.Timedelta(days=1)
        if segments and segments[-1]["state"] == row.level and segments[-1]["end"] == day:
            segments[-1]["end"] = tomorrow
        else:
            segments.append({"start": day, "end": tomorrow, "state": row.level})
    if segments:
        fig = state_timeline(pd.DataFrame(segments), RESILIENCE_TIMELINE_COLORS, title="Resilience Level Timeline")
        fig.update_xaxes(range=[pd.Timestamp(start), pd.Timestamp(end + timedelta(days=1))], automargin=True)
        if (end - start).days < 4:
            days = pd.date_range(start, end)
            fig.update_xaxes(**calendar_ticks(days, days + pd.Timedelta(hours=12)))
        st.plotly_chart(fig, width="stretch")


st.markdown("---")

# ======== Cardiovascular Age Section ========
st.subheader("Cardiovascular Age")
# One query serves both the vascular age and the pulse wave velocity charts.
cardio_df = provider.cardio_age_trend(date(2000, 1, 1), end)
cardio_df = cardio_df.assign(day=pd.to_datetime(cardio_df["day"])).sort_values("day")
c1, c2 = st.columns([1, 3])

with c1:
    gauge_chart(
        scores.get("cardio_age"),
        min_val=18,
        max_val=100,
        title="Cardiovascular Age",
        thresholds=CARDIO_AGE_THRESHOLDS,
        unit=" yrs",
    )
    _cardio_details(scores, "cardio_age", end)

with c2:
    _cardio_trend(cardio_df, "vascular_age", "Cardiovascular Age", PURPLE, start, end)

c1, c2 = st.columns([1, 3])

with c1:
    velocity = scores.get("pulse_wave_velocity")
    if pd.notna(velocity):
        # Match the one-decimal Plotly tooltip for half steps such as 7.25.
        velocity = Decimal(str(velocity)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
    stat_card("Pulse Wave Velocity", velocity, unit=" m/s", color=PINK, fmt=".1f")
    _cardio_details(scores, "pulse_wave_velocity", end)

with c2:
    _cardio_trend(cardio_df, "pulse_wave_velocity", "Pulse Wave Velocity", PINK, start, end)

st.markdown("---")

# ======== VO2 Max Section ========
st.subheader("VO2 Max")
c1, c2, c3 = st.columns([1, 1, 3])

with c1:
    stat_card("VO2 Max", scores.get("vo2_max"), thresholds=VO2_THRESHOLDS, unit=" mL/kg/min", fmt=".1f")
    reading_date(scores.get("vo2_max_day"), end)
with c2:
    stat_card("Personal Best", scores.get("vo2_max_pb"), color=ORANGE, unit=" mL/kg/min", fmt=".1f")
with c3:
    vo2_df = provider.vo2_max_trend(start, end)
    if not vo2_df.empty:
        fig = line_chart(vo2_df, "day", "vo2_max", title="VO2 Max Trend", y_label="mL/kg/min", fill=True)
        fig.update_traces(hovertemplate="%{x|%Y-%m-%d}<br>%{y:.1f} mL/kg/min<extra></extra>")
        st.plotly_chart(fig, width="stretch")
