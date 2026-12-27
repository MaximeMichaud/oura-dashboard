"""Stat cards and gauge components matching Grafana panels."""

import pandas as pd
import plotly.graph_objects as go

import streamlit as st
from components.theme import get_threshold_color, hex_to_rgba


def duration_in(seconds, unit_seconds):
    """Convert a duration in seconds, preserving missing values."""
    return None if pd.isna(seconds) else seconds / unit_seconds


def reading_date(day, end):
    """Date a reading taken before the selected end day. A reading without a caption is from that day."""
    if pd.notna(day) and pd.Timestamp(day).date() != end:
        st.caption(f"Latest measurement: {pd.Timestamp(day):%Y-%m-%d}")


def stat_card(title, value, unit="", color=None, thresholds=None, fmt=None):
    """Render a Grafana-style stat card with optional threshold coloring."""
    if pd.isna(value):
        value, unit = None, ""
    elif thresholds:
        color = get_threshold_color(value, thresholds)
    color = color or "#1F77B4"

    if value is None:
        display = "N/A"
    elif fmt:
        display = f"{value:{fmt}}"
    elif isinstance(value, float):
        display = f"{value:.1f}"
    else:
        display = f"{value:,}" if isinstance(value, int) else str(value)

    st.markdown(
        f"""
    <div class="oura-stat" style="background:color-mix(in srgb, currentColor 5%, transparent); border-radius:8px;
                padding:16px 8px; container-type:inline-size;
                text-align:center; border-left:4px solid {color}; margin-bottom:8px;">
        <div style="font-size:0.8rem; opacity:0.78; margin-bottom:4px;">{title}</div>
        <div style="font-size:clamp(0.95rem, 15cqi, 1.75rem); line-height:2.5rem;
                    font-weight:bold; color:color-mix(in srgb, {color} 45%, currentColor);">{display}{unit}</div>
    </div>
    """,
        unsafe_allow_html=True,
    )


def stat_card_mapped(title, raw_value, mapping):
    """Stat card for enum values (stress summary, resilience level)."""
    if raw_value in mapping:
        label, color = mapping[raw_value]
    else:
        label, color = "N/A", "#888888"

    stat_card(title, label, color=color)


def gauge_chart(value, min_val=0, max_val=100, title="", thresholds=None, unit=""):
    """Plotly gauge indicator matching Grafana gauge panels."""
    if pd.isna(value):
        st.markdown(
            f"""
        <div style="background:rgba(255,255,255,0.05); border-radius:8px; padding:16px 8px; container-type:inline-size;
                    text-align:center; margin-bottom:8px;">
            <div style="font-size:0.8rem; opacity:0.78; margin-bottom:4px;">{title}</div>
            <div style="font-size:clamp(0.95rem, 15cqi, 1.75rem); line-height:2.5rem;
                    font-weight:bold; opacity:.8;">N/A</div>
        </div>
        """,
            unsafe_allow_html=True,
        )
        return

    steps = []
    if thresholds:
        for i, (cutoff, color) in enumerate(thresholds):
            upper = thresholds[i + 1][0] if i + 1 < len(thresholds) else max_val
            steps.append({"range": [cutoff, upper], "color": hex_to_rgba(color, 0.2)})

    bar_color = get_threshold_color(value, thresholds) if thresholds else "#1F77B4"

    fig = go.Figure(
        go.Indicator(
            mode="gauge+number",
            value=value,
            number={"suffix": unit, "font": {"size": 28}},
            gauge={
                "axis": {"range": [min_val, max_val], "tickwidth": 1},
                "bar": {"color": bar_color, "thickness": 0.7},
                "steps": steps,
                "threshold": {
                    "line": {"color": "white", "width": 2},
                    "thickness": 0.8,
                    "value": value,
                },
            },
        )
    )
    fig.update_layout(
        height=200,
        # The outer gauge ticks sit beyond the arc, including the four-digit calorie limit.
        margin={"t": 30, "b": 0, "l": 36, "r": 36},
        paper_bgcolor="rgba(0,0,0,0)",
    )
    st.plotly_chart(fig, width="stretch")
    if title:
        st.markdown(
            f"<p style='text-align:center; opacity:0.78; margin-top:-10px;'>{title}</p>",
            unsafe_allow_html=True,
        )
