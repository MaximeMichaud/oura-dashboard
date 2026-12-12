"""Sleep phases and intra-night samples on a common time window."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from itertools import groupby
from math import ceil, isfinite

import pandas as pd

from components.charts import intranight_chart, state_timeline
from components.theme import SLEEP_PHASE_COLORS

_PHASES = {"1": "Deep", "2": "Light", "3": "REM", "4": "Awake"}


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


def _timestamp(value, timezone) -> pd.Timestamp | None:
    if not isinstance(value, (str, datetime)):
        return None
    stamp = pd.to_datetime(value, format="ISO8601", errors="coerce")
    if pd.isna(stamp):
        return None
    if stamp.tz is None:  # Demo nights use local wall time.
        return stamp.tz_localize(timezone, ambiguous=False, nonexistent="shift_forward")
    return stamp.tz_convert(timezone)


def sleep_timeline(session: dict, timezone: str) -> SleepTimeline | None:
    """Choose the finest usable sequence, trimming only the outer awake periods."""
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
        asleep = codes.strip("4")
        if not asleep:
            continue

        # Allow one five-minute bin for rounding. Prefer a complete alternative
        # when this window is too short to contain the reported sleep.
        too_short = pd.notna(total) and len(asleep) * seconds + 300 < total
        candidates.append((too_short, seconds, label, codes.index(asleep), asleep))
    if not candidates:
        return None

    _, seconds, label, offset, asleep = min(candidates)
    step = pd.Timedelta(seconds=seconds)
    start = bedtime + offset * step
    segments = []
    for code, run in groupby(asleep):
        end = start + sum(1 for _ in run) * step
        if wake is not None:
            end = min(end, wake)
        segments.append({"start": start, "end": end, "state": _PHASES[code]})
        start = end
    return SleepTimeline(bedtime, label, pd.DataFrame(segments))


@dataclass
class SleepTimeline:
    bedtime: pd.Timestamp
    resolution: str
    segments: pd.DataFrame

    @property
    def start(self):
        return self.segments["start"].iloc[0]

    @property
    def end(self):
        return self.segments["end"].iloc[-1]

    def samples(self, series) -> pd.DataFrame:
        """Filter by instant, keeping the original index even for missing measurements."""
        if not isinstance(series, dict) or not isinstance(series.get("items"), list):
            return pd.DataFrame()
        interval = series.get("interval", 300)
        if not isinstance(interval, (float, int)) or not isfinite(interval) or interval <= 0:
            return pd.DataFrame()
        origin = _timestamp(series.get("timestamp"), self.bedtime.tz) or self.bedtime
        items = series["items"]
        times = pd.date_range(origin, periods=len(items), freq=pd.Timedelta(seconds=interval))
        frame = pd.DataFrame({"time": times, "value": pd.to_numeric(items, errors="coerce")})
        return frame.loc[(times >= self.start) & (times < self.end)]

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
