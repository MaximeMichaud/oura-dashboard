"""Sleep phases and intra-night samples on a common time window."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from itertools import groupby
from math import ceil, isfinite
from typing import NamedTuple

import pandas as pd
import plotly.graph_objects as go

from components.charts import horizontal_bar, intranight_chart, line_chart, pie_chart, state_timeline
from components.theme import PURPLE, RED, SLEEP_PHASE_COLORS

_PHASES = {"1": "Deep", "2": "Light", "3": "REM", "4": "Awake"}
_PHASE_LANES = ["Deep", "Light", "REM", "Awake"]  # Bottom to top, as in a hypnogram.
_NEUTRAL = "#888888"  # Readable on light and dark backgrounds, and not a phase color.


class Reading(NamedTuple):
    """A measurement sampled through the night, with the session fields that hold it."""

    title: str
    unit: str
    samples: str
    average: str
    color: str


READINGS = {
    "Heart rate": Reading("Heart Rate", "bpm", "heart_rate", "average_heart_rate", RED),
    "HRV": Reading("HRV", "ms", "hrv", "average_hrv", PURPLE),
}


def sleep_analysis_details(session: dict) -> str:
    """Explain how Oura last updated the selected night when that metadata exists."""
    notes = []
    version = session.get("sleep_algorithm_version")
    if version in {"v1", "v2"}:
        notes.append(f"Sleep algorithm {version}")
    reason = {
        "foreground_sleep_analysis": "In-app analysis",
        "bedtime_edit": "Bedtime edited",
        "background_sleep_analysis": "Background analysis",
        "background_created_foreground_updated": "Background analysis updated in the app",
    }.get(session.get("sleep_analysis_reason"))
    if reason:
        notes.append(reason)
    if session.get("low_battery_alert") is True:
        notes.append("Low battery alert")
    return " · ".join(notes)


def phase_breakdown(phases: dict) -> tuple[go.Figure | None, str | None]:
    """Chart the known minutes of one night and note what is missing. A recorded zero is known."""
    minutes = {name: phases.get(name.lower()) for name in _PHASE_LANES}
    known = {name: float(value) for name, value in minutes.items() if pd.notna(value)}
    if not known:
        return None, "Deep, light, REM and awake durations are all missing for this night."

    names, values = list(known), list(known.values())
    colors = [SLEEP_PHASE_COLORS[name] for name in names]
    missing = [name for name in minutes if name not in known]
    if not missing and sum(values) > 0:
        return pie_chart(names, values, colors=colors, title="Sleep Phases (minutes)", unit="min"), None

    # A donut would turn a partial total into percentages of the night.
    # Plotly only labels a zero bar on the outside, so leave room for the text.
    fig = horizontal_bar(names, values, max_val=max(values) * 1.35 or 1, title="Recorded Sleep Phases (minutes)")
    fig.update_traces(
        marker_color=colors,
        textposition="outside",
        texttemplate="%{x:.0f} min",
        hovertemplate="%{y}: %{x:.1f} min<extra></extra>",
    )
    note = f"Duration missing for this night: {', '.join(missing)}. Percentages need all four phases."
    return fig, note if missing else None


def nights_with_phase_shares(nights: pd.DataFrame) -> pd.Series:
    """Percentages need all four durations and a total above zero."""
    phases = nights[[name.lower() for name in _PHASE_LANES]].apply(pd.to_numeric)
    return phases.sum(axis=1, skipna=False) > 0


def missing_timeline_note(session: dict) -> str:
    """Explain why a night has no curves, even when its summary values are known."""
    note = (
        "The sleep phases or bedtime for this night are missing or incomplete, "
        "so heart rate and HRV can't be placed on a sleep timeline."
    )
    if any(pd.notna(session.get(field)) for field in ("average_hrv", "lowest_heart_rate")):
        note += " Oura reports the summary values above separately."
    return note


def latency_chart(days: pd.DataFrame) -> go.Figure:
    """Make a measured night selectable even when its rolling average is identical."""
    fig = line_chart(
        days,
        "day",
        ["latency_min", "7d_avg"],
        colors=["#7EB2DD", PURPLE],
        title="Sleep Latency Trend",
        y_label="min",
        smooth=False,
        dashed=["7d_avg"],
    )
    nightly, average = fig.data
    nightly.update(name="Time to sleep", zorder=1, cliponaxis=False)
    average.update(name="7-day average", marker_size=4)
    if len(days) <= 90:
        nightly.update(mode="lines+markers", marker_size=6)
    else:
        nightly.update(marker_size=3)
    fig.update_traces(hovertemplate="%{fullData.name} · %{y:.2~f} min<extra></extra>")
    fig.update_layout(hovermode="x unified")
    # Keep the full date when Plotly switches to monthly or yearly ticks.
    fig.update_xaxes(hoverformat="%Y-%m-%d", unifiedhovertitle_text="%{x|%Y-%m-%d}")
    if len(days) > 1:
        pad = pd.Timedelta(hours=12)
        fig.update_xaxes(range=[days["day"].iloc[0] - pad, days["day"].iloc[-1] + pad])
    fig.update_yaxes(rangemode="tozero")
    if days[["latency_min", "7d_avg"]].max().max() == 0:
        fig.update_yaxes(range=[0, 1])
    return fig


def latency_comparison(latency: pd.DataFrame) -> str | None:
    """Compare the median latency of weekend and weekday dates. Zero is a reading, a missing night is not."""
    minutes = pd.to_numeric(latency["latency_min"], errors="coerce")
    weekend = pd.to_datetime(latency["day"]).dt.day_of_week >= 5
    medians, parts = [], []
    for label, group in [("Mon-Fri", minutes[~weekend].dropna()), ("Sat-Sun", minutes[weekend].dropna())]:
        if group.empty:
            parts.append(f"{label} no reading")
            continue
        median = float(group.median())
        # A half-second median is possible when one night is zero and the next is one second.
        medians.append(round(median, 2 if median < 1 else 1))
        parts.append(f"{label} **{medians[-1]:g} min** ({len(group)} night{'s' if len(group) > 1 else ''})")
    if not medians:
        return None
    if len(medians) == 2:
        # Subtract the displayed medians so the difference always matches them.
        difference = round(medians[1] - medians[0], 2)
        direction = "longer" if difference > 0 else "shorter"
        parts.append(f"**{abs(difference):g} min {direction}** on Sat-Sun" if difference else "No difference")
    return "Median latency: " + " · ".join(parts)


def _timestamp(value, timezone) -> pd.Timestamp | None:
    if not isinstance(value, (str, datetime)):
        return None
    stamp = pd.to_datetime(value, format="ISO8601", errors="coerce")
    if pd.isna(stamp):
        return None
    if stamp.tz is None:  # Demo nights use local wall time.
        return stamp.tz_localize(timezone, ambiguous=False, nonexistent="shift_forward")
    return stamp.tz_convert(timezone)


def episode_caption(episode: dict | None, timezone: str) -> str | None:
    """Describe a recent nap separately from the selected main sleep."""
    if not episode or (start := _timestamp(episode.get("bedtime_start"), timezone)) is None:
        return None
    end = _timestamp(episode.get("bedtime_end"), timezone)
    label = "Main sleep" if episode["type"] == "long_sleep" else "Nap"
    finish = f"to {end:%Y-%m-%d %H:%M %Z}" if end is not None and end >= start else "· end unknown"
    return f"Latest in this range · {label} · {start:%Y-%m-%d %H:%M %Z} {finish}"


def sleep_timeline(session: dict, timezone: str) -> SleepTimeline | None:
    """Keep all recorded stages in bed. Match the choice in PostgreSQL sleep_phase_window."""
    bedtime = _timestamp(session.get("bedtime_start"), timezone)
    wake = _timestamp(session.get("bedtime_end"), timezone)
    if bedtime is None or (wake is not None and wake <= bedtime):
        return None

    total = session.get("total_sleep")
    candidates = []
    for field, seconds, label in (("sleep_phase_30_sec", 30, "30 s"), ("sleep_phase_5_min", 300, "5 min")):
        codes = session.get(field)
        if not isinstance(codes, str) or any(code not in _PHASES for code in codes):
            continue
        step = pd.Timedelta(seconds=seconds)
        if wake is not None:
            codes = codes[: ceil((wake - bedtime) / step)]
        if not codes.strip("4"):
            continue

        # Compare only the intervals scored as sleep to the reported time asleep.
        # A partial last bin stops at wake, even if its code indicates sleep.
        stop = bedtime + len(codes) * step
        measured = (len(codes) - codes.count("4")) * seconds
        if wake is not None and stop > wake and codes[-1] != "4":
            measured -= (stop - wake).total_seconds()

        # Allow one five-minute bin for rounding. Prefer a sequence that covers
        # the reported sleep, then the end of the session, then finer stages.
        too_short = pd.notna(total) and measured + 300 < total
        ends_early = wake is not None and stop + pd.Timedelta(minutes=5) < wake
        candidates.append((too_short, ends_early, seconds, label, codes))
    if not candidates:
        return None

    too_short, ends_early, seconds, label, codes = min(candidates)
    step = pd.Timedelta(seconds=seconds)
    start = bedtime
    segments = []
    for code, run in groupby(codes):
        end = start + sum(1 for _ in run) * step
        if wake is not None:
            end = min(end, wake)
        segments.append({"start": start, "end": end, "state": _PHASES[code]})
        start = end
    return SleepTimeline(bedtime, label, pd.DataFrame(segments), too_short or ends_early)


@dataclass
class SleepTimeline:
    bedtime: pd.Timestamp
    resolution: str
    segments: pd.DataFrame
    incomplete: bool

    @property
    def has_outer_awake(self) -> bool:
        phases = self.segments["state"]
        return phases.iloc[0] == "Awake" or phases.iloc[-1] == "Awake"

    def between_sleep_stages(self) -> SleepTimeline:
        """Focus on the first through last sleep stage, preserving awakenings in between."""
        phases = self.segments["state"]
        first = 1 if phases.iloc[0] == "Awake" else 0
        last = -1 if phases.iloc[-1] == "Awake" else None
        return SleepTimeline(
            self.bedtime, self.resolution, self.segments.iloc[first:last].reset_index(drop=True), self.incomplete
        )

    @property
    def start(self):
        return self.segments["start"].iloc[0]

    @property
    def end(self):
        return self.segments["end"].iloc[-1]

    def samples(self, series) -> pd.DataFrame:
        """Recorded samples with their phase, keeping the original index even for missing measurements."""
        if not isinstance(series, dict) or not isinstance(series.get("items"), list):
            return pd.DataFrame()
        interval = series.get("interval", 300)
        if type(interval) not in (int, float) or not isfinite(interval) or interval <= 0:
            return pd.DataFrame()
        origin = _timestamp(series.get("timestamp"), self.bedtime.tz) or self.bedtime
        items = series["items"]
        times = pd.date_range(origin, periods=len(items), freq=pd.Timedelta(seconds=interval))
        # A bad sample still occupies its time slot. Never shift the next reading into an earlier stage.
        values = [x if type(x) in (int, float) and x >= 0 and isfinite(x) else None for x in items]
        frame = pd.DataFrame({"time": times, "value": values})
        frame = frame.loc[(times >= self.start) & (times < self.end)]
        # Segments follow each other without a gap, so the last one to start holds the sample.
        position = pd.DatetimeIndex(self.segments["start"]).searchsorted(pd.DatetimeIndex(frame["time"]), "right") - 1
        return frame.assign(phase=self.segments["state"].to_numpy()[position])

    def sample_table(self, session: dict, reading: Reading) -> pd.DataFrame:
        """Let readers inspect adjacent points that are hard to tap individually."""
        frame = self.samples(session.get(reading.samples))
        return pd.DataFrame(
            {
                "Time": frame["time"].dt.strftime("%H:%M:%S %Z"),
                "Stage": frame["phase"],
                reading.unit: frame["value"],
            }
        )

    @property
    def _clock_changes(self):
        return self.start.utcoffset() != self.end.utcoffset()

    def _plot_times(self, times):
        # Plotly drops UTC offsets. Use a continuous axis when local clocks jump or repeat.
        times = pd.DatetimeIndex(times)
        return times.tz_convert(None) if self._clock_changes else times.tz_localize(None)

    def _clock_axis(self, fig):
        fig.update_xaxes(range=self._plot_times([self.start, self.end]).tolist())
        if self._clock_changes:
            ticks = pd.date_range(self.start, self.end, periods=6)
            fig.update_xaxes(tickvals=self._plot_times(ticks), ticktext=ticks.strftime("%H:%M %Z"))
        return fig

    def phase_chart(self):
        frame = self.segments.assign(
            start=self._plot_times(self.segments["start"]), end=self._plot_times(self.segments["end"])
        )
        fig = state_timeline(frame, SLEEP_PHASE_COLORS, title=f"Sleep Phase Timeline ({self.resolution})")
        for trace in fig.data:
            spans = self.segments.loc[self.segments["state"] == trace.name]
            trace.hovertext = (
                spans["start"].dt.strftime("%H:%M:%S %Z") + " - " + spans["end"].dt.strftime("%H:%M:%S %Z")
            )
            trace.hovertemplate = "%{fullData.name}<br>%{hovertext}<extra></extra>"
        return self._clock_axis(fig)

    def sample_chart(self, series, color, title, unit):
        frame = self.samples(series)
        if frame.empty or not frame["value"].notna().any():
            return None
        plot = frame.assign(time=self._plot_times(frame["time"]))
        fig = intranight_chart(plot, color, title=title, unit=unit)
        fig.update_traces(
            hovertext=frame["time"].dt.strftime("%H:%M:%S %Z"),
            hovertemplate="%{hovertext}<br>%{y} " + unit + "<extra></extra>",
        )
        return self._clock_axis(fig)

    def night_chart(self, session: dict, reading: Reading):
        """One reading above the phase lanes, so a single point gives the time, phase and value."""
        frame = self.samples(session.get(reading.samples))
        if frame.empty or not frame["value"].notna().any():
            return None
        fig = go.Figure(
            go.Scatter(
                x=self._plot_times(frame["time"]),
                y=frame["value"],
                name=reading.title,
                mode="lines+markers",
                connectgaps=False,
                cliponaxis=False,
                line=dict(color=_NEUTRAL, width=1.5),
                marker=dict(color=frame["phase"].map(SLEEP_PHASE_COLORS).tolist(), size=6),
                customdata=frame["phase"].tolist(),
                hovertext=frame["time"].dt.strftime("%H:%M:%S %Z"),
                hovertemplate="<b>%{y} " + reading.unit + "</b><br>%{customdata} · %{hovertext}<extra></extra>",
            )
        )
        for bar in self.phase_chart().data:
            bar.update(y=[bar.name] * len(bar.base), yaxis="y2", width=0.75, marker_line_width=0)
            fig.add_trace(bar)
        fig.update_layout(
            # Colors come from the active Streamlit theme, light or dark.
            title=dict(text=f"{reading.title} ({reading.unit}) by Sleep Phase", font=dict(size=14)),
            height=430,
            margin=dict(t=45, b=40, l=50, r=20),
            showlegend=False,
            barmode="overlay",
            # The nearest point answers a tap anywhere on the curve, and a swipe still scrolls the page.
            hovermode="closest",
            hoverdistance=300,
            dragmode=False,
            xaxis=dict(
                type="date",
                anchor="y2",
                showspikes=True,
                spikemode="across",
                spikesnap="hovered data",
                spikedash="dot",
                spikethickness=1,
                spikecolor=_NEUTRAL,
            ),
            yaxis=dict(domain=[0.34, 1]),
            yaxis2=dict(
                type="category",
                anchor="x",
                domain=[0, 0.27],
                categoryorder="array",
                categoryarray=_PHASE_LANES,
                range=[-0.5, len(_PHASE_LANES) - 0.5],
                showgrid=False,
            ),
        )
        return self._clock_axis(fig)

    def night_summary(self, session: dict, reading: Reading) -> str | None:
        """Say when the extremes were recorded and how many samples are missing."""
        frame = self.samples(session.get(reading.samples))
        if frame.empty or not frame["value"].notna().any():
            return None
        values = frame["value"]

        def extreme(name, value):
            matches = frame.loc[values == value]
            first = matches.iloc[0]
            when = "first at" if len(matches) > 1 else "at"
            return f"{name} {value:g} {reading.unit} {when} {first['time']:%H:%M %Z} ({first['phase']})"

        parts = [
            extreme("Lowest", values.min()),
            f"Mean {values.mean():.0f} {reading.unit}",
            extreme("Highest", values.max()),
        ]
        if missing := int(values.isna().sum()):
            parts.append(f"Gaps: {missing} of {len(values)} samples missing")
        return " · ".join(parts)

    def missing_samples_note(self, session: dict, reading: Reading) -> str:
        """Explain an absent curve without blaming the sync, which this page can't check."""
        note = (
            f"{reading.title}: no valid samples between {self.start:%H:%M %Z} and {self.end:%H:%M %Z}, "
            "so there is no curve for this night."
        )
        average = session.get(reading.average)
        if pd.notna(average):
            note += f" Oura reports the nightly average ({average:.0f} {reading.unit}) separately."
        return note
