"""Reusable Plotly chart builders matching Grafana panel types."""

from datetime import date, timedelta
from math import ceil

import pandas as pd
import plotly.express as px
import plotly.graph_objects as go
from plotly.subplots import make_subplots

import streamlit as st
from components.theme import get_threshold_color, heart_rate_color, hex_to_rgba

# Leave room for titles when a touch device keeps the Plotly toolbar visible.
COMPACT_TOOLBAR = {
    "modeBarButtonsToRemove": ["toImage", "pan2d", "select2d", "lasso2d", "zoomIn2d", "zoomOut2d", "autoScale2d"],
}

_LAYOUT_DEFAULTS = dict(
    paper_bgcolor="rgba(0,0,0,0)",
    plot_bgcolor="rgba(0,0,0,0)",
    margin=dict(t=40, b=40, l=50, r=20),
    legend=dict(orientation="h", yanchor="bottom", y=1.02, xanchor="right", x=1),
    xaxis=dict(gridcolor="rgba(255,255,255,0.08)"),
    yaxis=dict(gridcolor="rgba(255,255,255,0.08)"),
    height=350,
)


def _apply_defaults(fig, title="", height=None):
    kw = dict(_LAYOUT_DEFAULTS)
    kw["height"] = height or kw["height"]
    if title:
        kw["title"] = dict(text=title, font=dict(size=14))
        if fig.layout.showlegend or len(fig.data) > 1:
            # Narrow charts can wrap each Readiness label onto its own row.
            # Keep the plot height and cap the space for long source lists.
            entries = sum(trace.showlegend is not False for trace in fig.data)
            extra = 22 * min(4, max(2, entries))
            kw["title"].update(y=0.98, yanchor="top", yref="container")
            kw["margin"] = dict(kw["margin"], t=kw["margin"]["t"] + extra)
            kw["height"] += extra
    fig.update_layout(**kw)
    return fig


def _sample_times(fig, timestamps, timezone_name: str):
    """Let Plotly recompute date labels on zoom. Tooltips always show local time."""
    times = pd.DatetimeIndex(timestamps)
    if times.tz is None:  # Demo data already uses local wall time.
        return times, times.strftime("%Y-%m-%d %H:%M")
    local = times.tz_convert(timezone_name)
    wall = local.tz_localize(None)
    utc = times.tz_convert(None)
    offset_changes = (wall - utc).nunique() > 1
    if offset_changes:
        # Plotly ignores offsets. Keep an absolute axis and distinguish both
        # occurrences of the same clock time in the point labels.
        fig.update_xaxes(
            title_text="UTC axis · local time on each point",
            automargin=True,
            nticks=5,
            tickformatstops=[
                dict(dtickrange=[1000, 86_400_000], value="%H:%M\n%b %d, %Y"),
                dict(dtickrange=[86_400_000, "M1"], value="%b %d\n%Y"),
                dict(dtickrange=["M1", None], value="%b\n%Y"),
            ],
        )
    return (utc if offset_changes else wall), local.strftime("%Y-%m-%d %H:%M %Z")


def local_sample_axis(fig, timestamps, timezone_name: str):
    """Label a series of time-stamped sensor readings on the selected clock."""
    x, labels = _sample_times(fig, timestamps, timezone_name)
    fig.update_traces(x=x, hovertext=labels, hovertemplate="%{hovertext}<br>%{y}<extra>%{fullData.name}</extra>")


def heart_rate_chart(series: pd.DataFrame, timezone_name: str):
    """Show only measured points, leaving gaps even for consecutive rows of the same source."""
    fig = go.Figure()
    x, labels = _sample_times(fig, series["timestamp"], timezone_name)
    minutes = series.attrs.get("interval_minutes")
    reading = f"{minutes}-minute average · %{{y:.1f}}" if minutes else "%{y}"
    points = series.assign(x=x, local=labels)
    for source, values in points.groupby("source"):
        fig.add_trace(
            go.Scatter(
                x=values["x"],
                y=values["bpm"],
                name=source,
                mode="markers",
                marker=dict(color=heart_rate_color(source), size=4 if len(values) > 500 else 7, opacity=0.85),
                hovertext=values["local"],
                hovertemplate="%{hovertext}<br>" + reading + " bpm<extra>%{fullData.name}</extra>",
            )
        )
    fig.update_yaxes(title_text="bpm")
    fig.update_layout(showlegend=True)
    return _apply_defaults(fig, "Heart Rate by Source")


def seven_day_trend(fetch, start: date, end: date, column: str) -> pd.DataFrame:
    """Calculate the trailing calendar week before clipping to the selected range."""
    data = fetch(start - timedelta(days=6), end)
    if data.empty:
        return data
    daily = data.assign(day=pd.to_datetime(data["day"])).sort_values("day")
    daily["7d_avg"] = daily.rolling("7D", on="day", min_periods=1)[column].mean()
    return daily.loc[daily["day"].between(pd.Timestamp(start), pd.Timestamp(end))]


def has_readings(frame: pd.DataFrame, *columns: str) -> bool:
    """Only draw a chart if one of its series has a value. A recorded zero counts."""
    return not frame.empty and any(name in frame and frame[name].notna().any() for name in columns)


def daily_grid(frame: pd.DataFrame) -> pd.DataFrame:
    """Leave a gap for each unreported civil day between the first and last records."""
    if frame.empty:
        return frame
    daily = frame.assign(day=pd.to_datetime(frame["day"])).drop_duplicates("day", keep="last")
    return daily.set_index("day").sort_index().asfreq("D").reset_index()


def calendar_ticks(dates: pd.DatetimeIndex, centers: pd.DatetimeIndex | None = None) -> dict:
    """Label a few whole days or weeks at their centers, including the year across New Year."""
    if centers is None:
        centers = dates
    step = ceil(len(dates) / 4)
    visible = slice(step // 2, None, step)
    label = "%b %d" if dates[0].year == dates[-1].year else "%b %d<br>%Y"
    if len(dates) == 1:
        label = "%Y-%m-%d"
    return dict(
        tickmode="array",
        tickvals=centers[visible],
        ticktext=dates[visible].strftime(label).tolist(),
        automargin=True,
    )


def _single_day_axis(fig, df, x):
    """Keep Plotly from labelling a single date in fractions of a second."""
    if x == "day" and len(df) == 1:
        day = pd.Timestamp(df[x].iloc[0])
        half = pd.Timedelta(hours=12)
        fig.update_xaxes(
            type="date",
            range=[day - half, day + half],
            tickmode="array",
            tickvals=[day],
            ticktext=[day.date().isoformat()],
        )
        fig.update_traces(selector={"type": "bar"}, width=half.total_seconds() * 1000)


# -- Line chart --
def line_chart(df, x, y_cols, colors=None, title="", y_label="", fill=False, smooth=True, dashed=None, height=None):
    """Multi-series line chart. dashed: list of column names to draw dashed."""
    fig = go.Figure()
    if x == "day":
        df = daily_grid(df)
        _single_day_axis(fig, df, x)
    dashed = dashed or []
    for i, col in enumerate(y_cols if isinstance(y_cols, list) else [y_cols]):
        color = colors[i] if colors and i < len(colors) else None
        dash = "dash" if col in dashed else "solid"
        gaps = len(df) == 1 or df[col].isna().any()
        fig.add_trace(
            go.Scatter(
                x=df[x],
                y=df[col],
                name=col,
                mode="lines+markers" if gaps else "lines",
                connectgaps=False,
                line=dict(color=color, width=2, dash=dash, shape="spline" if smooth else "linear"),
                fill="tozeroy" if fill and i == 0 and not gaps else None,
                fillcolor=hex_to_rgba(color, 0.13) if fill and color else None,
            )
        )
    if y_label:
        fig.update_yaxes(title_text=y_label)
    return _apply_defaults(fig, title, height)


# -- Dual-axis chart --
def dual_axis_chart(
    df,
    x,
    left_cols,
    right_cols,
    title="",
    left_label="",
    right_label="",
    left_colors=None,
    right_colors=None,
    bar_cols=None,
    height=None,
):
    """Dual Y-axis chart using secondary_y. bar_cols rendered as bars."""
    fig = make_subplots(specs=[[{"secondary_y": True}]])
    if x == "day":
        df = daily_grid(df)
    bar_cols = bar_cols or []
    for i, col in enumerate(left_cols):
        color = left_colors[i] if left_colors and i < len(left_colors) else None
        is_bar = col in bar_cols
        if is_bar:
            fig.add_trace(
                go.Bar(
                    x=df[x],
                    y=df[col],
                    name=col,
                    marker_color=color,
                    opacity=0.6,
                ),
                secondary_y=False,
            )
        else:
            fig.add_trace(
                go.Scatter(
                    x=df[x],
                    y=df[col],
                    name=col,
                    mode="lines+markers" if len(df) == 1 or df[col].isna().any() else "lines",
                    connectgaps=False,
                    line=dict(color=color, width=2, shape="linear"),
                ),
                secondary_y=False,
            )
    for i, col in enumerate(right_cols):
        color = right_colors[i] if right_colors and i < len(right_colors) else None
        is_bar = col in bar_cols
        if is_bar:
            fig.add_trace(
                go.Bar(
                    x=df[x],
                    y=df[col],
                    name=col,
                    marker_color=color,
                    opacity=0.6,
                ),
                secondary_y=True,
            )
        else:
            fig.add_trace(
                go.Scatter(
                    x=df[x],
                    y=df[col],
                    name=col,
                    mode="lines+markers" if len(df) == 1 or df[col].isna().any() else "lines",
                    connectgaps=False,
                    line=dict(color=color, width=2, shape="linear"),
                ),
                secondary_y=True,
            )
    _single_day_axis(fig, df, x)
    fig.update_yaxes(title_text=left_label, secondary_y=False, gridcolor="rgba(255,255,255,0.08)")
    fig.update_yaxes(title_text=right_label, secondary_y=True, gridcolor="rgba(255,255,255,0.04)")
    return _apply_defaults(fig, title, height)


# -- Bar chart --
def bar_chart(df, x, y, color=None, title="", y_label="", thresholds=None, height=None):
    """Simple bar chart with optional per-bar threshold coloring."""
    if thresholds:
        colors = [get_threshold_color(v, thresholds) for v in df[y]]
        fig = go.Figure(go.Bar(x=df[x], y=df[y], marker_color=colors))
    else:
        fig = go.Figure(go.Bar(x=df[x], y=df[y], marker_color=color or "#FF7F0E"))
    if y_label:
        fig.update_yaxes(title_text=y_label)
    _single_day_axis(fig, df, x)
    if x == "week":
        # Plotly puts date ticks on Sundays and switches to sub-second ticks
        # for a single date. Give every Monday a slot, even across gaps.
        starts = pd.to_datetime(df[x])
        mondays = pd.date_range(starts.min(), starts.max(), freq="W-MON")
        fig.update_traces(x=starts.dt.strftime("%Y-%m-%d").tolist())
        fig.update_xaxes(
            type="category",
            categoryorder="array",
            categoryarray=mondays.strftime("%Y-%m-%d").tolist(),
            automargin=True,
            nticks=4,
        )
    if len(df) > 1:
        fig.update_xaxes(tickangle=-45)
    return _apply_defaults(fig, title, height)


# -- Stacked area --
def stacked_area(df, x, y_cols, colors=None, title="", percent=False, height=None, keep_gaps=False):
    """Stacked area chart. percent=True for 0-100% normalization.

    keep_gaps=True (without percent) leaves a missing value out of its band. A Plotly stack group draws it as zero.
    """
    fig = go.Figure()
    if x == "day":
        df = daily_grid(df)
    if keep_gaps or df[y_cols].isna().any().any() or len(df) == 1:
        if percent:
            # A missing phase makes the whole percentage breakdown unknown.
            total = df[y_cols].sum(axis=1, skipna=False)
            df[y_cols] = df[y_cols].div(total.where(total > 0), axis=0) * 100
            fig.update_yaxes(range=[0, 100], ticksuffix="%")
        if x == "day" and len(df) == 1:
            for i, col in enumerate(y_cols):
                color = colors[i] if colors and i < len(colors) else None
                if df[col].notna().any():
                    fig.add_bar(x=df[x], y=df[col], name=col, marker_color=color)
            _single_day_axis(fig, df, x)
            fig.update_layout(barmode="stack")
            return _apply_defaults(fig, title, height)
        _add_stacked_runs(fig, df, x, y_cols, colors)
        return _apply_defaults(fig, title, height)
    groupnorm = "percent" if percent else None
    for i, col in enumerate(y_cols):
        color = colors[i] if colors and i < len(colors) else None
        fig.add_trace(
            go.Scatter(
                x=df[x],
                y=df[col],
                name=col,
                mode="lines",
                line=dict(color=color, width=0),
                stackgroup="one",
                groupnorm=groupnorm,
                fillcolor=color,
            )
        )
    if percent:
        fig.update_yaxes(range=[0, 100], ticksuffix="%")
    return _apply_defaults(fig, title, height)


def _add_stacked_runs(fig, df, x, y_cols, colors):
    """Stack each band by hand, one trace per run of known values.

    Plotly fills straight across a gap, so a band is cut into runs, each filled down to its own base.
    A missing value adds nothing to the bands above it.
    """
    # Keep the selected days on the axis even when every value is missing.
    fig.add_trace(go.Scatter(x=df[x], y=[None] * len(df), mode="lines", showlegend=False, hoverinfo="skip"))
    base = pd.Series(0.0, index=df.index)
    for i, col in enumerate(y_cols):
        color = colors[i] if colors and i < len(colors) else None
        values = pd.to_numeric(df[col], errors="coerce")
        known = values.notna()
        runs = (known != known.shift()).cumsum()[known]
        for n, (_, run) in enumerate(df[known].groupby(runs)):
            rows = run.index
            fig.add_trace(
                go.Scatter(
                    x=run[x], y=base.loc[rows], mode="lines", line=dict(width=0), showlegend=False, hoverinfo="skip"
                )
            )
            fig.add_trace(
                go.Scatter(
                    x=run[x],
                    y=base.loc[rows] + values.loc[rows],
                    customdata=values.loc[rows],
                    hovertemplate="%{x}<br>%{customdata:.2f}",
                    name=col,
                    legendgroup=col,
                    showlegend=n == 0,
                    # A single known day between gaps has no area, so show it as a point.
                    mode="lines" if len(rows) > 1 else "markers",
                    line=dict(color=color, width=0),
                    marker=dict(color=color),
                    fill="tonexty",
                    fillcolor=color,
                )
            )
        base = base + values.fillna(0)


# -- Pie / donut --
def _pie_ink(background: str) -> str:
    """Use the higher contrast of black and white on a six-digit sRGB fill."""

    def linear(start: int) -> float:
        channel = int(background[start : start + 2], 16) / 255
        return channel / 12.92 if channel <= 0.04045 else ((channel + 0.055) / 1.055) ** 2.4

    light = 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5)
    return "#000000" if (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) else "#FFFFFF"


def pie_chart(labels, values, colors=None, title="", hole=0.4, height=None, *, unit=""):
    """Keep amounts in the legend even when the slice is too small for text."""
    if colors is None:
        palette = px.colors.qualitative.D3
        colors = [palette[i % len(palette)] for i in range(len(labels))]
        # Workout and mood names can be long. Keep them in the legend.
        inside = dict(textinfo="percent", insidetextorientation="horizontal")
    else:
        inside = dict(texttemplate="%{customdata}<br>%{percent}")

    def amount(value):
        rounded = f"{value:,.1f}".removesuffix(".0")
        if rounded == "0" and value > 0:
            rounded = "<0.1"
        return f"{rounded} {unit}" if unit else rounded

    fig = go.Figure(
        go.Pie(
            labels=[f"{label} · {amount(v)}" for label, v in zip(labels, values, strict=True)],
            customdata=list(labels),
            values=values,
            hole=hole,
            hovertemplate="%{label} (%{percent})<extra></extra>",
            marker=dict(colors=colors),
            insidetextfont=dict(color=[_pie_ink(color) for color in colors]),
            textposition="inside",
            **inside,
        )
    )
    _apply_defaults(fig, title, height or 300)
    fig.update_layout(
        uniformtext=dict(mode="hide", minsize=12),
        margin=dict(t=40, b=95, l=8, r=8),
        legend=dict(font=dict(size=12), yanchor="top", y=-0.1, xanchor="center", x=0.5),
    )
    return fig


# -- Horizontal bar (bargauge) --
def horizontal_bar(names, values, thresholds=None, max_val=100, fixed_color=None, title="", height=None):
    """Horizontal bars for contributor scores."""
    if thresholds:
        colors = [get_threshold_color(v, thresholds) for v in values]
    else:
        colors = [fixed_color or "#9467BD"] * len(values)
    fig = go.Figure(
        go.Bar(
            y=names,
            x=values,
            orientation="h",
            marker_color=colors,
            text=["" if pd.isna(v) else f"{v:g}" for v in values],
            textposition="auto",
        )
    )
    fig.update_xaxes(range=[0, max_val])
    fig.update_layout(yaxis=dict(autorange="reversed"))
    auto_height = max(200, len(names) * 35 + 60)
    return _apply_defaults(fig, title, height or auto_height)


# -- State timeline (Gantt-style) --
def state_timeline(df, color_map, title="", height=None):
    """Horizontal timeline from DataFrame with columns: start, end, state.
    Used for sleep phases and resilience level timeline."""
    if df.empty:
        st.info("No data available.")
        return None
    fig = px.timeline(
        df,
        x_start="start",
        x_end="end",
        y=pd.Series([""] * len(df)),
        color="state",
        color_discrete_map=color_map,
    )
    fig.update_layout(
        yaxis_visible=False,
        showlegend=True,
        legend_title_text="",
    )
    return _apply_defaults(fig, title, height or 180)


# -- Intra-night chart (HR/HRV) --
def intranight_chart(df, color, title="", unit="bpm", height=None):
    """Line chart for intra-night HR/HRV data with min/mean/max stats."""
    if df.empty:
        st.info(f"No {title.lower()} data available.")
        return None
    vmin, vmean, vmax = df["value"].min(), df["value"].mean(), df["value"].max()
    gaps = df["value"].isna().any()
    stats = f"Min: {vmin:.0f}  |  Mean: {vmean:.0f}  |  Max: {vmax:.0f}"
    fig = go.Figure()
    fig.add_trace(
        go.Scatter(
            x=df["time"],
            y=df["value"],
            mode="lines+markers" if gaps or len(df) == 1 else "lines",
            connectgaps=False,
            line=dict(color=color, width=2, shape="spline"),
            fill=None if gaps or len(df) == 1 else "tozeroy",
            fillcolor=hex_to_rgba(color, 0.13),
            name=title,
        )
    )
    fig.update_yaxes(title_text=unit)
    return _apply_defaults(fig, f"{title}<br><sup>{stats}</sup>", height)
