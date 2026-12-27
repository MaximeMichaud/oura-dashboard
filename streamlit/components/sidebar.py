"""Shared sidebar - time range picker + timezone + provider status."""

import os
from contextlib import nullcontext
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo, available_timezones

import pandas as pd
from data import DEFAULT_TIMEZONE
from data.providers import open_provider, show_provider_sidebar
from streamlit.runtime.scriptrunner import get_script_run_ctx

import streamlit as st

_DEFAULT_TZ = os.environ.get("USER_TIMEZONE") or DEFAULT_TIMEZONE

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


def local_times(values: pd.Series, timezone: str) -> pd.Series:
    """Keep both the local date and offset visible, even for the repeated hour in autumn."""
    # The demo supplies local wall times without an offset.
    if pd.api.types.is_datetime64_dtype(values):
        return values
    instants = pd.to_datetime(values, format="ISO8601", utc=True, errors="coerce")
    return instants.dt.tz_convert(timezone).astype("str")


def local_calendar_days(values, timezone_name: str) -> pd.Series:
    """Calendar day of each instant in the selected timezone. Missing stays missing."""
    stamps = pd.to_datetime(pd.Series(values), utc=True, format="ISO8601")
    zone = ZoneInfo(timezone_name)

    def one_day(stamp):
        if pd.isna(stamp):
            return None
        return stamp.tz_convert(zone).strftime("%Y-%m-%d")

    return pd.Series([one_day(stamp) for stamp in stamps], index=stamps.index, dtype=object)


def open_page(path: str, label: str, icon: str) -> None:
    """Navigate within the session and carry the time zone through exactly once."""
    # An early click on page_link can arrive before the browser binds tz.
    # Adding tz to the link duplicates it after binding. The server already has the binding.
    if st.button(label, type="tertiary", icon=f":material/{icon}:"):
        # switch_page reruns the server before the new page receives the unbound filters.
        st.session_state["_next_range"] = st.session_state["time_range"]
        st.switch_page(f"pages/{path}.py")


def render_sidebar():
    """Render the shared sidebar on every page."""
    # A narrow column on a desktop needs the same space for the Plotly
    # toolbar as a phone. Keep the normal chart height and all zoom controls.
    st.html(
        """
        <style>
        /* The open sidebar can leave just 430px on a tablet. Size rows by the space
           they have and wrap six cards or four charts into balanced rows. */
        [data-testid="stHorizontalBlock"]:has(> [data-testid="stColumn"]
            :is(.oura-stat, [data-testid="stMetric"], [data-testid="stPlotlyChart"])) {
            container-type: inline-size;
            & > [data-testid="stColumn"] { min-width: min(100%, 8rem); }
            & > [data-testid="stColumn"]:has([data-testid="stMetric"]) { min-width: min(100%, 11rem); }
            & > [data-testid="stColumn"]:has([data-testid="stPlotlyChart"]) { min-width: min(100%, 16rem); }
            @container (width < 67rem) {
                &:has(> :nth-child(2):last-child) > [data-testid="stColumn"] { flex-basis: 0; }
                &:has(> :nth-child(4):last-child) > [data-testid="stColumn"]:has([data-testid="stPlotlyChart"]) {
                    flex-basis: calc(50% - 1rem);
                }
            }
            @container (width < 53rem) {
                &:has(> :nth-child(6)) > [data-testid="stColumn"] { flex-basis: calc(100% / 3 - 1rem); }
            }
            @container (width < 35rem) {
                &:has(> :nth-child(4):last-child) > [data-testid="stColumn"] { flex-basis: calc(50% - 1rem); }
            }
        }
        [data-testid="stVerticalBlock"]:has(> .stElementContainer [data-testid="stPlotlyChart"]) {
            container-type: inline-size;
        }
        @container (max-width: 530px) {
            .stElementContainer:has(> [data-testid="stFullScreenFrame"] .gtitle):has(.modebar) {
                box-sizing: content-box;
                padding-bottom: 32px;
            }
            .js-plotly-plot:has(.gtitle):has(.modebar) {
                box-sizing: content-box;
                padding-top: 32px;
            }
            .js-plotly-plot:has(.gtitle) .modebar-container { transform: translateY(-32px); }
        }
        </style>
        """
    )
    st.sidebar.title("Oura Dashboard")
    st.sidebar.markdown("---")

    provider = open_provider()
    presets = {
        "Last 7 days": 7,
        "Last 30 days": 30,
        "Last 90 days": 90,
        "Last 6 months": 180,
        "Last year": 365,
    }
    files = st.session_state.get("provider_mode") == "export"
    options = [*presets, "Custom dates"]
    if hasattr(provider, "first_recorded_day"):
        options.append("All history")
    # A standalone session has no server time zone unless the operator sets one.
    # A deliberate choice in the widget or its bound URL still takes precedence.
    zone = _DEFAULT_TZ
    if st.session_state.get("provider_mode") in ("api", "export") and not os.environ.get("USER_TIMEZONE"):
        browser_zone = st.context.timezone
        if browser_zone in _TZ_OPTIONS:
            zone = browser_zone
    default_tz_index = _TZ_OPTIONS.index(zone) if zone in _TZ_OPTIONS else 0
    next_range = st.session_state.pop("_next_range", None)

    # With the pages/ router, Streamlit drops page-local bindings on navigation.
    # Scope only the filters to the main script so tz travels with the page URL
    # and restoring it doesn't push a second browser history entry.
    ctx = get_script_run_ctx()
    with ctx.run_with_active_hash(ctx.pages_manager.main_script_hash) if ctx else nullcontext():
        preset = st.sidebar.selectbox(
            "Time Range",
            options,
            index=options.index(next_range) if next_range in options else 1,
            key="time_range",
            help=(
                "Presets end on the last main night in your files. Custom dates and All history include other files."
                if files
                else "Daily charts include the selected number of previous calendar days and today."
            ),
        )
        user_timezone = st.sidebar.selectbox(
            "Timezone", _TZ_OPTIONS, index=default_tz_index, key="tz", bind="query-params"
        )
        today = _today_in_timezone(user_timezone)
        last_day = min(today, provider.last_day) if files else today
        if preset == "Custom dates":
            earliest = date(2000, 1, 1)
            initial_end = min(last_day, st.session_state.get("end_date", last_day))
            initial_start = st.session_state.get("start_date", initial_end - timedelta(days=30))
            dates = st.sidebar.date_input(
                "Start and end dates",
                value=(max(earliest, min(initial_start, initial_end)), initial_end),
                min_value=earliest,
                max_value=last_day,
                format="YYYY-MM-DD",
                key="custom_dates",
                help="Both dates are included. Choose the same day twice to view one day.",
            )
            if len(dates) != 2 or dates[0] > dates[1] or dates[1] > last_day:
                st.sidebar.info("Choose both dates in order to open this period.")
                st.stop()
            start_date, end_date = dates
            if "All history" not in options and (end_date - start_date).days > 365:
                st.sidebar.info("Choose up to a year at a time for a live API connection, or use a local database.")
                st.stop()
        elif preset == "All history":
            end_date = last_day
            start_date = min(provider.first_recorded_day(user_timezone) or end_date, end_date)
        else:
            end_date = min(today, provider.last_night) if files else today
            start_date = end_date - timedelta(days=presets[preset])
    st.session_state["user_timezone"] = user_timezone
    st.session_state["period_end_complete"] = end_date < last_day
    st.session_state["start_date"] = start_date
    st.session_state["end_date"] = end_date

    st.sidebar.markdown("---")

    show_provider_sidebar()
    if st.session_state.get("provider_mode") == "demo":
        # Phones collapse the sidebar, so every page also says it in the main area.
        st.info("Synthetic data for testing. These readings do not come from a ring.", icon=":material/science:")
    elif files:
        st.caption(f"Oura export · Period ending {end_date} · No live sync. Clear files in the sidebar to start over.")
        # Keep incomplete imports visible even when the sidebar is closed on a phone.
        for name, issues in provider.row_issues.items():
            st.warning(
                f"Partial export · {name} · Rows skipped: {issues.skipped} · "
                f"Rows kept with unreadable values left blank: {issues.emptied}. "
                "Counts and comparisons may be incomplete."
            )
    if preset in ("Custom dates", "All history"):
        st.caption(f"Selected dates · {start_date} to {end_date} · {user_timezone}")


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
    open_page("2_Sleep", "Explore sleep", "bedtime")
    st.stop()
