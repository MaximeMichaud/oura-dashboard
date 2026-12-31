"""Home page for a connected ring. All comparisons use the selected history."""

from datetime import date, timedelta

import pandas as pd
import plotly.graph_objects as go
from data.personal import (
    BASELINE_DAYS,
    EXTRA_MEASURES,
    MEASURES,
    MIN_NIGHTS,
    baseline,
    extra_readings,
    group_medians,
    night_calendar,
    rolling_reference,
    workout_groups,
)

import streamlit as st
from components.charts import COMPACT_TOOLBAR, calendar_ticks
from components.exports import download_daily_csv

_UNITS = {"HRV": "ms", "Lowest heart rate": "bpm", "Breathing rate": "br/min", "Temperature deviation": "°C"}
_DECIMALS = {"Breathing rate": 1, "Temperature deviation": 2}


def _value(number, measure: str) -> str:
    if pd.isna(number):
        return "No reading"
    if measure in _UNITS:
        return f"{number:z.{_DECIMALS.get(measure, 0)}f} {_unit(measure)}"
    hours, minutes = divmod(round(number), 60)
    return f"{hours} h {minutes:02} min" if hours else f"{minutes} min"


def _unit(measure: str) -> str:
    return _UNITS.get(measure, "min")


def _latest(nights: pd.DataFrame) -> None:
    st.subheader(f"Latest night · {nights.index[-1]:%b %d, %Y}")
    panels = []
    # The card text is restricted to fixed labels and formatted numbers. A single
    # responsive grid keeps the three readings side by side on a narrow phone.
    for measure, field in MEASURES.items():
        series = nights[field]
        last = series.iloc[-1]
        previous = baseline(series)
        difference = ""
        if len(previous) >= MIN_NIGHTS:
            median = round(previous.median())
            if pd.notna(last):
                delta = round(last) - median
                difference = f"{delta:+d} {_unit(measure)}" if delta else "At median"
            reference = f"Median {_value(median, measure)}"
        else:
            reference = f"Need {MIN_NIGHTS} nights"
        count = f"{len(previous)} prior night" + ("" if len(previous) == 1 else "s")
        panels.append(
            f"<div><dt>{measure}</dt><dd>{_value(last, measure)}</dd>"
            f"<dd>{difference}</dd><dd>{reference}<br>{count}</dd></div>"
        )
    st.html(
        """
        <style>
        /* Reserve the height of the loaded controls so the first click on Your sleep year
           still lands there when the browser replaces the two loading placeholders. */
        .st-key-night_comparison { width: 100%; container-type: inline-size; min-height: 3.75rem; }
        .st-key-night_measure { min-height: 4.25rem; }
        .st-key-night_comparison [role="radio"] {
          padding-inline: clamp(.25rem, (100cqi - 14rem) / 6, 1rem);
        }
        dl.oura-night {
          display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:clamp(5px,1.4vw,16px);
          padding:0 !important; margin:0; font-variant-numeric:tabular-nums;
        }
        .oura-night div {
          --accent:#409ec8; container-type:inline-size; padding:clamp(7px,1.4vw,20px);
          background:linear-gradient(125deg,color-mix(in srgb,var(--accent) 12%,transparent),transparent);
          border:1px solid color-mix(in srgb,var(--accent) 45%,transparent); border-radius:14px;
        }
        .oura-night div:nth-child(2) {--accent:#9c88e5}
        .oura-night div:nth-child(3) {--accent:#33b6a7}
        .oura-night dt {font-size:clamp(.75rem,7cqi,.95rem); font-weight:600}
        .oura-night dd {margin:0; line-height:1.35; overflow-wrap:anywhere}
        .oura-night dd:nth-child(2) {
          margin:.35em 0 .16em; font-size:clamp(.92rem,18cqi,2rem); font-weight:600;
        }
        .oura-night dd:nth-child(3) {
          font-weight:600; font-size:clamp(.72rem,8cqi,.95rem); min-height:1.35em;
          color:color-mix(in srgb, var(--accent) 55%,currentColor);
        }
        .oura-night dd:last-child {margin-top:1em; font-size:clamp(.76rem,7cqi,.875rem); opacity:.82}
        </style>
        """
        + '<dl class="oura-night">'
        + "".join(panels)
        + "</dl>"
    )
    st.caption(
        f"Medians use the {BASELINE_DAYS} days before this night. "
        "HRV is the average heart rate variability during your main sleep."
    )


def _history_chart(
    values: pd.Series,
    measure: str,
    group: pd.Series | None,
    labels: tuple[str, str],
    reference: pd.DataFrame | None = None,
) -> go.Figure:
    """Keep calendar gaps and use marker shape as well as color for the two groups."""
    # Label a sole reading directly, keeping empty dates on both sides of it.
    ticks = values.index
    if values.count() == 1 and (reference is None or reference["median"].reindex(values.index).isna().all()):
        ticks = values.dropna().index
    # Leave room for the end markers on a narrow screen. Keep the first January night
    # identifiable even if all the evenly spaced tick positions fall in December.
    padding = pd.Timedelta(days=max(0.5, len(values) * 0.05))
    axis = calendar_ticks(ticks)
    if axis["tickvals"][-1].year != ticks[-1].year:
        axis["tickvals"] = axis["tickvals"][:-1].append(ticks[-1:])
        axis["ticktext"][-1] = ticks[-1].strftime("%b %d<br>%Y")
    fig = go.Figure()
    scale = 60 if measure == "Time asleep" else 1
    y = values / scale
    fig.add_scatter(
        x=values.index,
        y=y,
        mode="lines",
        line=dict(width=2, color="#729cb9"),
        connectgaps=False,
        hoverinfo="skip",
        showlegend=False,
    )
    if group is None:
        ref = (rolling_reference(values) if reference is None else reference).reindex(values.index)
        # Separate polygons prevent Plotly from filling over breaks in the reference.
        has_range = ref["median"].notna()
        for _, segment in ref[has_range].groupby((~has_range).cumsum()):
            if len(segment) == 1:
                # A one-date polygon has zero width. The ends of this mark stay visible
                # even when the measured value lands exactly on the median.
                fig.add_scatter(
                    x=segment.index,
                    y=segment["median"] / scale,
                    mode="markers",
                    marker=dict(symbol="line-ew", size=12, line=dict(color="#26a999", width=3)),
                    error_y=dict(
                        type="data",
                        symmetric=False,
                        visible=True,
                        array=(segment.upper - segment["median"]) / scale,
                        arrayminus=(segment["median"] - segment.lower) / scale,
                        color="rgba(46,174,157,0.45)",
                        thickness=10,
                        width=0,
                    ),
                    hoverinfo="skip",
                    showlegend=False,
                )
                continue
            fig.add_scatter(
                x=segment.index.append(segment.index[::-1]),
                y=pd.concat([segment.upper, segment.lower.iloc[::-1]]) / scale,
                fill="toself",
                fillcolor="rgba(46,174,157,0.17)",
                mode="lines",
                line=dict(width=0),
                hoverinfo="skip",
                showlegend=False,
            )
        if has_range.any():
            fig.add_scatter(
                x=ref.index,
                y=ref["median"] / scale,
                mode="lines",
                name="Prior median",
                line=dict(color="#26a999", dash="dash", width=1.5),
                showlegend=False,
                text=[_value(v, measure) for v in ref["median"]],
                customdata=ref["count"],
                hovertemplate="%{x|%b %d, %Y}<br>Median <b>%{text}</b> · %{customdata} prior nights<extra></extra>",
                connectgaps=False,
            )
        series = [(values.notna(), measure, "#499cd7", "circle")]
    else:
        series = [
            (group == 1, labels[0], "#349ac7", "circle"),
            (group == 0, labels[1], "#dd8c38", "diamond"),
        ]
    for mask, label, color, symbol in series:
        points = values[mask & values.notna()]
        if points.empty:
            continue
        fig.add_scatter(
            x=points.index,
            y=points / scale,
            mode="markers",
            text=[_value(v, measure) for v in points],
            hovertemplate="%{x|%a, %b %d, %Y}<br><b>%{text}</b><br>" + label + "<extra></extra>",
            marker=dict(color=color, size=8 if len(values) < 100 else 5, symbol=symbol),
            name=label,
            showlegend=False,
        )
    fig.update_layout(
        height=240,
        margin=dict(t=14, b=32, l=5, r=12),
        dragmode=False,
        paper_bgcolor="rgba(0,0,0,0)",
        plot_bgcolor="rgba(0,0,0,0)",
        xaxis=dict(
            type="date",
            fixedrange=True,
            range=[values.index[0] - padding, values.index[-1] + padding],
            **axis,
        ),
        yaxis=dict(
            ticksuffix=" h" if scale == 60 else f" {_unit(measure)}", nticks=5, fixedrange=True, automargin=True
        ),
    )
    return fig


def _group_summary(values: pd.Series, group: pd.Series, labels: tuple[str, str], measure: str) -> str:
    digits = _DECIMALS.get(measure, 0)
    first, other, n, m = group_medians(values, group, digits)
    if first is None:
        return (
            f"{labels[0]} · {n} night{'' if n == 1 else 's'}. {labels[1]} · {m} night{'' if m == 1 else 's'}. "
            f"Each group needs at least {MIN_NIGHTS} nights. Try a longer time range."
        )
    delta = round(first - other, digits)
    gap = f"{delta:+.{digits}f} {_unit(measure)}" if delta else "No difference"
    return (
        f"{labels[0]} **{_value(first, measure)}** ({n} nights) · "
        f"{labels[1]} **{_value(other, measure)}** ({m} nights) · Median difference **{gap}**"
    )


def show_sync(provider, timezone: str) -> None:
    """Distinguish an available database from a working Oura import."""
    try:
        sync = provider.sync_status()
    except Exception:
        st.caption("Connected to PostgreSQL · Import status unavailable")
        return
    if sync.empty:
        st.info(
            "PostgreSQL is connected. No imports have been recorded yet. "
            "On a new installation, [authorize Oura and start the importer]"
            "(https://github.com/MaximeMichaud/oura-dashboard/blob/main/docs/setup.md#authorize-oura). "
            "If the first sync is running, reload this page in a few minutes."
        )
        return
    message = "Connected to PostgreSQL"
    future = sync.status == "Check clock"
    sleep = sync.loc[(sync.endpoint == "sleep") & ~future, "last_success_at"]
    if not sleep.empty and pd.notna(sleep.iloc[0]):
        when = pd.to_datetime(sleep.iloc[0], utc=True).tz_convert(timezone)
        message += f" · Last successful sleep sync {when:%b %d, %Y at %H:%M %Z}"
    st.caption(message)
    issues = int((sync.status != "Fresh").sum())
    if issues:
        reason = (
            "An import is dated in the future. Check the database server's clock."
            if future.any()
            else "An import is delayed, missing or failed."
        )
        st.warning(f"{issues} of {len(sync)} collections need attention. {reason} See Sync Status in Overview.")


def show_night_history(provider, start: date, end: date) -> None:
    """Keep unavailable data separate from a connection error or a short history."""
    history_start = start - timedelta(days=BASELINE_DAYS)
    try:
        sleep = provider.sleep_duration_breakdown(history_start, end)
        hrv = provider.sleep_hrv_trend(history_start, end)
    except Exception:
        st.warning("Could not load your sleep history. Check the connection, then try again here.")
        st.button("Try again", key="retry_sleep_history")
        return
    history, recorded = night_calendar(sleep, hrv, history_start, end)
    nights = history.loc[pd.Timestamp(start) :]
    if recorded.empty or recorded[-1] < pd.Timestamp(start):
        if st.session_state.get("provider_mode") == "export":
            st.info(
                "No main sleep readings in this period. Choose a different date range or open a newer export. "
                "A day can have a sleep score without a detailed night."
            )
        elif st.session_state.get("provider_mode") == "postgresql":
            st.info(
                "No main sleep readings in this period. Check `./oura status` on the Docker host. "
                "If sleep has finished importing, try a longer date range or sync the ring in the Oura app."
            )
        else:
            st.info(
                "No main sleep readings in this period. Sync your ring in the Oura app or choose a longer time range. "
                "A daily score may arrive before the full night."
            )
        return

    latest = recorded[-1]
    _latest(history.loc[:latest])
    with st.container(border=True):
        st.subheader("Sleep patterns")
        left, right = st.columns([2, 1])
        view = left.segmented_control(
            "Compare",
            ["Personal range", "Workouts", "Weekends"],
            default="Personal range",
            required=True,
            key="night_comparison",
        )
        measure = right.selectbox("Measure", [*MEASURES, *EXTRA_MEASURES], key="night_measure")
        if st.session_state.get("provider_mode") == "export":
            files = provider.collections
            if view == "Workouts" and not {"workout", "daily_activity"}.issubset(files):
                st.info("For this comparison, open workout.csv and dailyactivity.csv with sleepmodel.csv.")
                return
            if measure == "Temperature deviation" and "daily_readiness" not in files:
                st.info("For temperature, open dailyreadiness.csv with sleepmodel.csv.")
                return
        # Optional captions change the number of chart elements. Keep them in
        # one slot so switching measures cannot remount a table the user just opened.
        chart_area = st.container()
        if measure in EXTRA_MEASURES:
            method, _, field = EXTRA_MEASURES[measure]
            try:
                readings = getattr(provider, method)(history_start, end)
            except Exception:
                st.warning("Could not load this measure. Check your Oura permissions or select another measure.")
                return
            series = extra_readings(history, readings, measure)
            nights = nights.assign(**{field: series})
            if measure == "Temperature deviation":
                chart_area.caption("Oura's deviation from your baseline in °C, reported in Readiness on the same date.")
        else:
            field = MEASURES[measure]
            series = history[field]
        values = nights[field]
        reference = None
        group = None
        labels = ("", "")
        if view == "Workouts":
            try:
                workouts = provider.workouts(start, end)
                activity = provider.activity_trend(start, end)
            except Exception:
                st.warning("Could not load workouts and daily activity. Check your Oura permissions and try again.")
                return
            group = workout_groups(nights.index, workouts, activity)
            labels = ("After a workout", "No workout logged")
            note = (
                "Each night is paired with the previous Oura day. A day without a workout needs a recorded step "
                "count or activity score and fewer than 24 hours of known non-wear. A missing log does not "
                "establish a rest day."
            )
        elif view == "Weekends":
            group = pd.Series((nights.index.day_of_week >= 5).astype(int), index=nights.index, name="weekend")
            labels = ("Weekend", "Weekday")
            note = "Saturday and Sunday are weekends, using the Oura date assigned to the night."

        if group is None:
            ref = baseline(series.loc[:latest])
            reference = rolling_reference(series)
            if len(ref) >= MIN_NIGHTS:
                summary = (
                    f"Before {latest:%b %d} · Median **{_value(ref.median(), measure)}** "
                    f"across {len(ref)} nights · Middle half **{_value(ref.quantile(0.25), measure)}** "
                    f"to **{_value(ref.quantile(0.75), measure)}**"
                )
            else:
                summary = f"The latest night needs {MIN_NIGHTS} previous readings within {BASELINE_DAYS} days."
            note = (
                f"For each date, the dashed median and shaded middle half use only the preceding {BASELINE_DAYS} days. "
                "A short green bar marks a single date with enough history. "
                f"At least {MIN_NIGHTS} readings are needed. Gaps indicate missing readings."
            )
        else:
            values = values.where(group.notna())
            summary = _group_summary(values, group, labels, measure)
            note += " Differences are descriptive and cannot establish a cause."
        chart_area.markdown(summary)
        if values.notna().any():
            fig = _history_chart(values, measure, group, labels, reference)
            chart_area.plotly_chart(
                fig, width="stretch", config=COMPACT_TOOLBAR, alt=f"{measure} · {summary.replace('**', '')}"
            )
        else:
            chart_area.info("No matching readings in this period.")
        key = f"● {labels[0]} · ◆ {labels[1]} · " if group is not None else ""
        chart_area.caption(f"{key}{values.count()} of {len(values)} day{'' if len(values) == 1 else 's'} included")
        if note:
            chart_area.caption(note)
        # Prepare the CSV on open, after any pending changes to the chart controls.
        section = st.expander("See dates and download readings", key="night_readings_open", on_change="rerun")
        if not section.open:
            return
        with section:
            # The graph needs a full calendar. The table and CLI export only measured nights.
            # A weekend or workout flag alone is not a sleep measurement.
            daily = nights.dropna(how="all").copy()
            if group is not None:
                daily[group.name] = group
                st.caption(f"1 = {labels[0]} · 0 = {labels[1]} · Blank = unknown")
            daily = daily.reset_index()
            daily["day"] = daily.day.dt.date
            # The grid mounts after the expander opens. Keep the button above it so it stays in place.
            download_daily_csv(daily, "nightly-readings", tuple(daily.columns))
            st.dataframe(
                daily.iloc[::-1],
                width="stretch",
                hide_index=True,
                placeholder="-",
                column_config={
                    "day": st.column_config.DateColumn("Date", pinned=True),
                    "sleep_minutes": "Time asleep (min)",
                    "deep_minutes": "Deep sleep (min)",
                    "hrv_ms": "HRV (ms)",
                    "lowest_hr_bpm": "Lowest heart rate (bpm)",
                    "breaths_per_minute": "Breaths per minute",
                    "temperature_deviation_c": "Temperature deviation (°C)",
                    "workout_previous_day": "Workout the day before",
                    "weekend": "Weekend",
                },
            )
