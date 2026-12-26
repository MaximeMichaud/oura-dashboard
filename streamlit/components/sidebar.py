"""Shared sidebar - time range picker + timezone + provider status."""

import os
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, available_timezones

import pandas as pd
from data.providers import open_provider, show_provider_sidebar
from streamlit.runtime.scriptrunner import get_script_run_ctx

import streamlit as st

_DEFAULT_TZ = os.environ.get("USER_TIMEZONE", "America/Toronto")

# Common timezones (covers most users without a 400-item dropdown)
_COMMON_TIMEZONES = [
    "America/Toronto",
    "America/New_York",
    "America/Chicago",
    "America/Denver",
    "America/Los_Angeles",
    "America/Vancouver",
    "America/Montreal",
    "America/Halifax",
    "America/Sao_Paulo",
    "America/Mexico_City",
    "Europe/London",
    "Europe/Paris",
    "Europe/Berlin",
    "Europe/Amsterdam",
    "Europe/Rome",
    "Europe/Madrid",
    "Europe/Zurich",
    "Europe/Brussels",
    "Europe/Stockholm",
    "Europe/Helsinki",
    "Europe/Moscow",
    "Asia/Tokyo",
    "Asia/Shanghai",
    "Asia/Hong_Kong",
    "Asia/Seoul",
    "Asia/Kolkata",
    "Asia/Dubai",
    "Asia/Singapore",
    "Australia/Sydney",
    "Australia/Melbourne",
    "Pacific/Auckland",
    "Pacific/Honolulu",
    "UTC",
]

# Build full timezone list once (common first, then all others)
_ALL_ZONES = sorted(available_timezones())
_TZ_OPTIONS = _COMMON_TIMEZONES + [z for z in _ALL_ZONES if z not in _COMMON_TIMEZONES]


def _today_in_timezone(timezone_name: str, now: datetime | None = None):
    """Return the current calendar date in the requested timezone."""
    current = now or datetime.now(timezone.utc)
    return current.astimezone(ZoneInfo(timezone_name)).date()


def local_calendar_days(values, timezone_name: str) -> pd.Series:
    """Calendar day of each instant in the selected timezone. Missing stays missing."""
    stamps = pd.to_datetime(pd.Series(values), utc=True, format="ISO8601")
    zone = ZoneInfo(timezone_name)

    def one_day(stamp):
        if pd.isna(stamp):
            return None
        return stamp.tz_convert(zone).strftime("%Y-%m-%d")

    return pd.Series([one_day(stamp) for stamp in stamps], index=stamps.index, dtype=object)


def render_sidebar():
    """Render the shared sidebar on every page."""
    st.sidebar.title("Oura Dashboard")
    st.sidebar.markdown("---")

    presets = {
        "Last 7 days": 7,
        "Last 30 days": 30,
        "Last 90 days": 90,
        "Last 6 months": 180,
        "Last year": 365,
    }
    files = st.session_state.get("provider_mode") == "export"
    default_tz_index = _TZ_OPTIONS.index(_DEFAULT_TZ) if _DEFAULT_TZ in _TZ_OPTIONS else 0

    # With the pages/ router, Streamlit drops page-local bindings on navigation.
    # Scope only the filters to the main script so tz travels with the page URL
    # and restoring it doesn't push a second browser history entry.
    ctx = get_script_run_ctx()
    with ctx.run_with_active_hash(ctx.pages_manager.main_script_hash) if ctx else nullcontext():
        preset = st.sidebar.selectbox(
            "Time Range",
            list(presets),
            index=1,
            key="time_range",
            help=(
                "The range ends on the last main night in your files, up to today."
                if files
                else "Daily charts include the selected number of previous calendar days and today."
            ),
        )
        user_timezone = st.sidebar.selectbox(
            "Timezone", _TZ_OPTIONS, index=default_tz_index, key="tz", bind="query-params"
        )
    st.session_state["user_timezone"] = user_timezone

    end_date = _today_in_timezone(user_timezone)
    if files:
        end_date = min(end_date, st.session_state["provider"].last_night)
    st.session_state["start_date"] = end_date - timedelta(days=presets[preset])
    st.session_state["end_date"] = end_date

    st.sidebar.markdown("---")

    # Provider detection + status. Without a usable source this stops the page.
    open_provider()
    show_provider_sidebar()
    if st.session_state.get("provider_mode") == "demo":
        # Phones collapse the sidebar, so every page also says it in the main area.
        st.info("Synthetic data for testing. These readings do not come from a ring.", icon=":material/science:")
    elif files:
        st.caption(f"Oura export · Period ending {end_date} · No live sync. Clear files in the sidebar to start over.")


def require_collection(*names: str) -> None:
    """Tell file users which readings this page needs instead of showing an empty dashboard."""
    if st.session_state.get("provider_mode") != "export":
        return
    if names and st.session_state["provider"].collections.intersection(names):
        return
    if names:
        from data.oura_files import FILES

        choices = " or ".join(filename for filename, collection in FILES.items() if collection in names)
        st.info(f"To explore this page, clear files in the sidebar and open {choices} with sleepmodel.csv.")
    else:
        st.info("This page needs a live Oura connection or a synchronized database. Your sleep history is still open.")
    st.page_link("pages/2_Sleep.py", label="Explore sleep", icon=":material/bedtime:")
    st.stop()
