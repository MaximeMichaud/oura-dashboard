"""Connect to PostgreSQL or Oura, open a personal export, or opt into test data."""

from __future__ import annotations

import os
import time
from contextlib import contextmanager, nullcontext
from contextvars import ContextVar
from math import ceil
from pathlib import Path

import requests
from streamlit.runtime.scriptrunner import get_script_run_ctx

import streamlit as st
from data.api_provider import ApiProvider, InvalidResponse, RepeatedPage, _retry_after
from data.oauth import (
    DEFAULT_REDIRECT_URI,
    DEFAULT_SCOPES,
    OAuthError,
    PendingAuthorization,
    build_authorization_url,
    exchange_authorization_code,
    extract_authorization_code,
    get_env_oauth_access_token,
)
from data.oura_files import MAX_MIB, ExportError, ExportProvider, picker_limit_mb

APPLICATIONS_URL = "https://developer.ouraring.com/"
PREVIOUS_APPLICATIONS_URL = "https://cloud.ouraring.com/oauth/applications"
DOCS_URL = "https://github.com/MaximeMichaud/oura-dashboard/blob/main/docs"

_REJECTED = "Oura refused this connection. The token may be invalid, expired or revoked. Try again or reconnect below."
_NOT_RENEWED = (
    "The Oura authorization configured on the server has expired and could not be renewed. "
    "Try again or reconnect below."
)

# Oura does not document which scope opens each collection, so the notice names the readings instead.
_READINGS = {
    "sleep": "sleep sessions",
    "daily_sleep": "sleep scores",
    "sleep_time": "bedtime recommendations",
    "daily_readiness": "readiness",
    "daily_activity": "daily activity",
    "workout": "workouts",
    "daily_spo2": "SpO2",
    "daily_stress": "stress",
    "daily_resilience": "resilience",
    "daily_cardiovascular_age": "cardiovascular age",
    "vO2_max": "VO2 max",
    "heartrate": "heart rate",
    "session": "sessions",
    "tag": "tags",
    "enhanced_tag": "tags",
    "rest_mode_period": "rest mode",
    "ring_battery_level": "ring battery",
    "ring_configuration": "ring configuration",
    "personal_info": "profile",
}


class AccessRefused(Exception):
    """Oura accepted the token but not this collection. Carries nothing from the response."""


_DAILY = frozenset({"daily_sleep", "daily_readiness", "daily_activity", "daily_stress", "daily_spo2"})
_optional_daily: ContextVar[set[str] | None] = ContextVar("optional_daily", default=None)


@contextmanager
def optional_daily_readings():
    """Keep independent scores available during this read and report the refused collections."""
    refused: set[str] = set()
    token = _optional_daily.set(refused)
    try:
        yield refused
    finally:
        _optional_daily.reset(token)


class _ApiConnection(ApiProvider):
    """Handle connection and permission issues within the current Streamlit session."""

    # One short retry for a temporary failure. Never hold the page open while rate limited.
    MAX_RETRIES = 1
    WAIT_ON_RATE_LIMIT = False

    def __init__(self, token: str):
        super().__init__(token)
        self._refused: dict[str, float] = {}
        self._retry_at = 0.0
        self._answered: set[str] = set()
        self._start_notice(None)

    def refreshed(self):
        """Use a fresh cache even if an older request is still finishing in another rerun."""
        fresh = _ApiConnection(self._token)
        fresh._retry_at = self._retry_at
        return fresh

    def _request(self, url, params):
        if self._notice is not None and time.monotonic() < self._retry_at:
            self._rate_limit()
        try:
            return super()._request(url, params)
        except requests.HTTPError as exc:
            status = exc.response.status_code if exc.response is not None else None
            if status == 401:
                reset_provider()
                st.session_state["oura_connection_error"] = _REJECTED
                st.rerun()
            if status == 429 and self._notice is not None:
                self._retry_at = time.monotonic() + _retry_after(exc.response.headers.get("Retry-After"))
                self._rate_limit()
            raise

    def _rate_limit(self):
        seconds = max(0, ceil(self._retry_at - time.monotonic()))
        wait = f" in {seconds} second{'s' if seconds != 1 else ''}" if seconds else ""
        self._notice.warning(f"Oura has paused requests for this connection. Try again{wait}.")
        self._notice.button("Try again", key="retry_oura")
        st.stop()

    def _stop_incomplete(self, endpoint, error):
        # An unfinished collection must not reach a chart or a download as an empty list.
        # Stop before requests for further collections can multiply the wait.
        status = (
            error.response.status_code if isinstance(error, requests.HTTPError) and error.response is not None else None
        )
        if self._notice is None or (status == 404 and _on_home_page()):
            # The home page already handles an absent endpoint independently in each section.
            raise error
        if isinstance(error, (requests.Timeout, requests.ConnectionError)):
            reason = "Could not reach Oura."
        elif status and status >= 500:
            reason = "Oura is temporarily unavailable."
        else:
            reason = "Oura did not return a complete response."
        label = _READINGS.get(endpoint, "these readings")
        self._notice.error(f"{reason} Try again in this tab to load {label} without reconnecting.")
        self._notice.button("Try again", key="retry_oura")
        st.stop()

    def _fetch_cached(self, endpoint, *args, **kwargs):
        """Read a refused collection as empty, below a notice that says so.

        The refusal lasts as long as a cached reading, so reruns repeat the notice without a new request.
        """
        refused_at = self._refused.get(endpoint)
        if refused_at is None or time.monotonic() - refused_at >= self.CACHE_TTL_SECONDS:
            try:
                records = super()._fetch_cached(endpoint, *args, **kwargs)
            except requests.HTTPError as exc:
                if exc.response is None or exc.response.status_code != 403:
                    self._stop_incomplete(endpoint, exc)
                self._refused[endpoint] = time.monotonic()
                self._answered.discard(endpoint)
            except (requests.RequestException, InvalidResponse, RepeatedPage) as exc:
                self._stop_incomplete(endpoint, exc)
            else:
                self._refused.pop(endpoint, None)
                self._answered.add(endpoint)
                self._show_notice()
                return records
        self._refused_here.add(endpoint)
        self._show_notice()
        optional = _optional_daily.get()
        if optional is not None and endpoint in _DAILY:
            optional.add(endpoint)
            return []
        # Each section of the home page reports its own failure. An empty answer would be worse there:
        # without the workouts, every night would count as a night with no workout logged.
        if self._notice is None or _on_home_page():
            raise AccessRefused(f"Oura refused access to {_READINGS.get(endpoint, endpoint)}")
        return []

    def _start_notice(self, notice):
        """Start a page run with the place reserved for its notice."""
        self._notice = notice
        self._notice_text = None
        self._shown = None
        self._refused_here: set[str] = set()

    def _show_notice(self):
        """Keep the notice current while the page loads. The first refusal may precede a successful request."""
        if self._notice is None or not self._refused_here:
            return
        any_access = bool(self._answered)
        shown = (frozenset(self._refused_here), any_access)
        if shown == self._shown:
            return
        if self._notice_text is None:
            self._notice_text = self._notice.empty()
            self._notice.button("Check access again", key="retry_access", on_click=reset_provider)
        show = self._notice_text.warning if any_access else self._notice_text.error
        show(_refusal_message(*shown), icon=":material/lock:")
        self._shown = shown


def _refusal_message(endpoints: frozenset[str], any_access: bool) -> str:
    names = list(dict.fromkeys(name for endpoint, name in _READINGS.items() if endpoint in endpoints))
    names += sorted(endpoints - _READINGS.keys())
    listed = " and ".join(filter(None, [", ".join(names[:-1]), names[-1]]))
    meaning = "N/A, zero or an empty section there means no access, not that nothing was recorded."
    if any_access:
        refusal = f"Oura refused access to **{listed}**. {meaning} Other readings are not affected."
        cause = "This connection is probably missing a permission."
    else:
        refusal = f"Oura accepted this connection but refused everything requested so far: **{listed}**. {meaning}"
        cause = "First check in the Oura app that your membership is active. If it is, a permission is missing."

    scopes = os.environ.get("OURA_OAUTH_SCOPES", DEFAULT_SCOPES)
    if set(DEFAULT_SCOPES.split()) <= set(scopes.split()):
        step = f"Allow these scopes in your Oura application: `{scopes}`."
    else:
        step = (
            f"OURA_OAUTH_SCOPES limits this server to `{scopes}`. "
            "Add the scopes you need to it and to your Oura application."
        )
    return (
        f"{refusal}\n\n{cause} {step} Then authorize it again under **Connect your Oura Ring** in the sidebar. "
        f"[Scopes and setup]({DOCS_URL}/setup.md#authorize-oura)"
    )


def _on_home_page() -> bool:
    ctx = get_script_run_ctx()
    page = ctx.pages_manager.get_pages().get(ctx.page_script_hash, {}) if ctx else {}
    return Path(page.get("script_path", "")).name == "app.py"


def get_provider():
    """Return this session's data source, or stop the page and explain what is missing.

    A configured database is the only source: an outage never switches to the API.
    Synthetic data requires one of the two test modes, which ignore every credential.
    """
    if "provider" in st.session_state:
        return st.session_state["provider"]

    if os.environ.get("OURA_DEMO_ONLY") == "true":
        # The Compose demo must never read another database.
        if os.environ.get("POSTGRES_HOST") != "demo-db" or os.environ.get("POSTGRES_DB") != "oura_demo":
            _stop_unavailable("Demo mode requires the sample database. Run make demo to start it.")
            return None
        return _connect_database("demo", "The sample database is unavailable. Run make demo, then try again.")

    if os.environ.get("OURA_SAMPLE_DATA") == "true":
        from data.demo_provider import DemoProvider

        return _use_provider(DemoProvider(), "demo")

    if os.environ.get("POSTGRES_HOST"):
        # Ingestion owns the single-use refresh token in this mode, so never fall through to the API.
        return _connect_database(
            "postgresql",
            "The dashboard could not connect to its PostgreSQL database, so no readings are shown. "
            "Check that the database is running and that the POSTGRES settings are correct, then try again.",
        )

    if token := _find_api_token():
        return _use_provider(_ApiConnection(token), "api")
    _show_connection_screen()
    st.stop()


def open_provider():
    """Start a page. Retest a database already in use so an outage never reaches the page's queries."""
    if hasattr(st.session_state.get("provider"), "test_connection"):
        reset_provider()
    return get_provider()


def reset_provider():
    """Force re-detection (e.g. after token input)."""
    st.session_state.pop("provider", None)
    st.session_state.pop("provider_mode", None)
    st.session_state.pop("oura_connection_error", None)


def _use_provider(provider, mode: str):
    st.session_state["provider"] = provider
    st.session_state["provider_mode"] = mode
    return provider


def _connect_database(mode: str, unavailable: str):
    try:
        from data.postgres_provider import PostgresProvider

        provider = PostgresProvider()
        provider.test_connection()
    except Exception:
        # The driver's message can contain the host, the user and the database name.
        _stop_unavailable(unavailable)
    else:
        return _use_provider(provider, mode)


def _stop_unavailable(message: str):
    # The error page has no sidebar widgets. Restore the range when the connection returns.
    if "time_range" in st.session_state:
        st.session_state["_next_range"] = st.session_state["time_range"]
    with st.container(width=720):
        st.title("Database unavailable")
        st.error(message)
        st.button("Try again", key="retry_connection", on_click=reset_provider)
        st.markdown(f"[Troubleshoot the database connection]({DOCS_URL}/operations.md#troubleshooting)")
    st.stop()


def _find_api_token() -> str | None:
    # After a failure, wait for the user instead of sending the same credentials on every rerun.
    if "oura_connection_error" in st.session_state:
        return None
    # A connection made in this session replaces a server token that Oura may have rejected.
    token = (
        st.session_state.get("oura_token") or st.session_state.get("oura_access_token") or os.environ.get("OURA_TOKEN")
    )
    if token:
        return token
    try:
        token = get_env_oauth_access_token()
    except Exception:
        token = None
    if not token and (os.environ.get("OURA_ACCESS_TOKEN") or os.environ.get("OURA_REFRESH_TOKEN")):
        st.session_state["oura_connection_error"] = _NOT_RENEWED
    return token


def _forget_session_tokens():
    for key in ("oura_token", "oura_access_token", "oura_refresh_token", "oura_access_token_expires_at"):
        st.session_state.pop(key, None)


def shared_across_pages():
    """Keep one identity on every page, like the sidebar filters.

    A container needs it as much as the widget inside. On navigation the browser drops
    a page-local container with all its content, including a client ID typed mid-flow.
    """
    ctx = get_script_run_ctx()
    return ctx.run_with_active_hash(ctx.pages_manager.main_script_hash) if ctx else nullcontext()


def _refresh_readings():
    if st.session_state.get("provider_mode") == "api":
        _use_provider(st.session_state["provider"].refreshed(), "api")
    else:
        # Only this session should bypass results from the same database revision.
        st.session_state["postgres_refresh"] = time.monotonic_ns()


def show_provider_sidebar():
    """Show the current source and, for the Oura API, a way to change the connection."""
    mode = st.session_state.get("provider_mode")
    provider = st.session_state.get("provider")
    if isinstance(provider, _ApiConnection):
        # Phones collapse the sidebar, so a refusal appears above the page title.
        provider._start_notice(st.container())

    with st.sidebar:
        if mode == "demo":
            st.caption("Demo · Synthetic data only")
        elif mode == "postgresql":
            st.caption("Connected to PostgreSQL")
        elif mode == "export":
            unit = "main night" if provider.nights == 1 else "main nights"
            st.caption(f"Oura export · {provider.nights} {unit} · {provider.first_night} to {provider.last_night}")
            if provider.measured_nights < provider.nights:
                st.caption(
                    f"Time asleep is available for {provider.measured_nights} of {provider.nights} {unit}. "
                    "Only these nights can appear in Your sleep year."
                )
            if st.button("Clear files", help="End this file session and remove its readings."):
                # Streamlit marks orphaned downloads on one run and releases them on the next.
                # Finish both passes before leaving the user on the connection screen.
                st.session_state.clear()
                st.rerun()
        else:
            if mode == "api":
                st.caption("Connected via Oura API")
            with shared_across_pages():
                section = st.expander("Connect your Oura Ring")
            with section:
                _show_legacy_token()
                st.divider()
                st.caption("OAuth")
                _show_oauth_setup()
        if mode in ("api", "postgresql"):
            help_text = (
                "Read from Oura again in this session. Results are normally reused for up to five minutes."
                if mode == "api"
                else "Read the database again. This does not start an import from Oura."
            )
            st.button("Refresh readings", on_click=_refresh_readings, help=help_text, icon=":material/refresh:")


def _show_connection_screen():
    """First visit without any configuration, or a connection that Oura refused."""
    with shared_across_pages():
        screen = st.container(width=720, key="oura_connect")
    with screen:
        st.title("Connect your Oura Ring")
        if error := st.session_state.get("oura_connection_error"):
            st.error(error)
            st.button("Try again", key="retry_connection", on_click=reset_provider)
            _show_live_form()
        else:
            # The HTML component loads asynchronously. Render the static styles
            # with the instructions so the submit button stays under the pointer.
            st.markdown(
                """
                <style>
                .st-key-oura_connect :is(h1, p) { font-family: system-ui, sans-serif; }
                @media (max-width: 40rem) {
                    [data-testid="stMainBlockContainer"]:has(.st-key-oura_connect) { padding-top: 4.25rem; }
                    .st-key-oura_connect h1 { font-size: 1.5rem; padding-top: .25rem; }
                }
                /* Keep the inactive panel inert and out of the flow, but at its real
                   width. Otherwise the file chips rewrap during the next click. */
                .st-key-connection_source { position: relative; }
                .st-key-connection_source [role="tab"] {
                    min-width: 0;
                    min-height: 2.5rem;
                    height: auto;
                }
                .st-key-connection_source [role="tab"] p {
                    white-space: normal;
                    text-wrap: balance;
                    overflow-wrap: anywhere;
                }
                .st-key-connection_source [data-testid="stTabPanel"][data-st-inactive] {
                    display: block;
                    position: absolute;
                    inset-inline: 0;
                    height: 0;
                    overflow: hidden;
                    visibility: hidden;
                }
                /* Streamlit can still report zero width on the first render.
                   Lay out the five supported files at the actual picker width
                   so a delayed resize cannot move Submit during a click. */
                .st-key-oura_connect [data-testid="stFileUploader"] { container: oura-picker / inline-size; }
                @container oura-picker (min-width: 23rem) {
                    .st-key-oura_connect [data-testid="stFileChips"] {
                        flex-flow: row wrap;
                        align-items: center;
                        max-height: 17rem;
                        overflow-y: auto;
                    }
                    .st-key-oura_connect [data-testid="stFileChips"] > div { display: contents; }
                    .st-key-oura_connect [data-testid="stFileChips"] > div > div,
                    .st-key-oura_connect .stFileChip { width: fit-content; }
                }
                </style>

                Exports need no API setup.
                """,
                unsafe_allow_html=True,
            )
            # Switch locally. A rerun for the previous tab can undo a quick return
            # to the file picker. Use the same page-independent identity as the client ID.
            with shared_across_pages():
                live, files = st.tabs(["Live connection", "Open an Oura export (beta)"], key="connection_source")
            with files:
                _show_export_form()
            with live:
                _show_live_form()
        st.markdown(
            "Reloading this page ends the session. "
            f"[Set up automatic sync and local storage]({DOCS_URL}/setup.md#guided-setup)."
        )


def _show_live_form():
    st.subheader("1. Register an Oura application")
    st.write("Sign in with your Oura account. Create or open an application and add this redirect URI.")
    st.code(os.environ.get("OURA_REDIRECT_URI", DEFAULT_REDIRECT_URI), language="text")
    st.caption(f"Scopes to select: {os.environ.get('OURA_OAUTH_SCOPES', DEFAULT_SCOPES)}")
    st.link_button("Open Oura developer portal", APPLICATIONS_URL, icon=":material/open_in_new:")
    st.markdown(
        "If you registered your application on Oura Cloud, "
        f"[edit it in the previous portal]({PREVIOUS_APPLICATIONS_URL})."
    )

    st.subheader("2. Authorize this dashboard")
    _show_oauth_setup()

    with st.expander("Use an existing OAuth access token"):
        st.caption("For a short session only. The token will not refresh. Never enter a refresh token here.")
        _show_legacy_token()


def _show_export_form():
    """Only the standalone connection screen accepts a file instead of credentials."""
    with st.expander("Open a ZIP on this device", key="local_zip", on_change="rerun") as section:
        if section.open:
            from data.year_report import YearPageError, empty_viewer

            st.write(
                "Download the empty viewer and open the HTML file in a browser. "
                "Choose your Oura ZIP there. It stays on this device, even when you use a remote dashboard."
            )
            try:
                page = empty_viewer()
            except YearPageError:
                st.warning("The offline viewer is unavailable. You can still open the CSVs below.")
            else:
                st.download_button(
                    "Download offline viewer",
                    data=page,
                    file_name="oura-sleep-viewer.html",
                    mime="text/html",
                    icon=":material/download:",
                    on_click="ignore",
                )

    st.write(
        "**For this dashboard**, unzip your [Oura export](https://membership.ouraring.com/). "
        "Choose **sleepmodel.csv** or **sleep.csv** in App Data."
    )
    st.caption(
        "This server receives the CSVs when you select them. Use a server you trust. "
        f"Readings stay in memory for this session. Select up to {MAX_MIB} MiB in total."
    )
    with st.form("personal_export", clear_on_submit=True, border=False):
        uploads = st.file_uploader(
            "Oura CSV files",
            type="csv",
            accept_multiple_files=True,
            max_upload_size=picker_limit_mb(MAX_MIB),
            key="oura_files",
            help=(
                "Keep any dates in the names. You can also select dailysleep.csv, dailyreadiness.csv, "
                "dailyactivity.csv and workout.csv from the same export. Activity needs day and either steps or score. "
                f"The picker rounds up per file. The combined limit is {MAX_MIB * 1024**2:,} bytes."
            ),
        )
        if not st.form_submit_button("Open selected CSVs"):
            return
    if not uploads:
        st.error("Choose sleepmodel.csv or sleep.csv. For a ZIP, expand **Open a ZIP on this device** above.")
        return
    ctx = get_script_run_ctx()
    try:
        if sum(upload.size for upload in uploads) > MAX_MIB * 1024**2:
            raise ExportError(f"Select at most {MAX_MIB} MiB in total.")
        provider = ExportProvider((upload.name, upload.getvalue()) for upload in uploads)
    except ExportError as error:
        st.error(str(error))
        return
    finally:
        for upload in uploads:
            ctx.uploaded_file_mgr.remove_file(session_id=ctx.session_id, file_id=upload.file_id)
    _forget_session_tokens()
    st.session_state.pop("oauth_pending", None)
    _use_provider(provider, "export")
    st.rerun()


def _show_legacy_token():
    st.text_input(
        "OAuth access token",
        type="password",
        key="oura_legacy_token",
        on_change=_use_legacy_token,
        help="Use a valid Oura OAuth access token. For a new connection, register the application above.",
    )


def _use_legacy_token():
    token = st.session_state["oura_legacy_token"].strip()
    st.session_state["oura_legacy_token"] = ""
    if token:
        _forget_session_tokens()
        st.session_state["oura_token"] = token
        reset_provider()


def _show_oauth_setup():
    # WebKit can remount this field on a page change. Its default must match
    # the client in the authorization link even when Streamlit sends no update.
    default_client = st.session_state.get("oauth_client_id", os.environ.get("OURA_CLIENT_ID", ""))
    with shared_across_pages():
        client_id = st.text_input("Client ID", value=default_client, key="oauth_client_id").strip()
    if not client_id:
        st.session_state.pop("oauth_pending", None)
        st.caption("Enter your Oura application's client ID to generate an authorization URL.")
        return

    redirect_uri = os.environ.get("OURA_REDIRECT_URI", DEFAULT_REDIRECT_URI)
    scopes = os.environ.get("OURA_OAUTH_SCOPES", DEFAULT_SCOPES)
    settings = (client_id, redirect_uri, scopes)
    pending = st.session_state.get("oauth_pending")
    if pending is None or pending.settings != settings:
        pending = PendingAuthorization(settings)
        st.session_state["oauth_pending"] = pending
        # A new attempt must not inherit the previous form's server-side values.
        st.session_state["oauth_submitted_secret"] = ""
        st.session_state["oauth_callback"] = ""

    url = build_authorization_url(*settings, state=pending.state, code_verifier=pending.code_verifier)
    st.link_button("Authorize in Oura", url, icon=":material/open_in_new:")
    st.caption("Or open this URL in a new tab and approve access in Oura.")
    st.code(url, language="text")
    st.caption(
        "After approval, copy the full callback URL from the address bar, including code and state, "
        "even if the page fails to load. Paste it below in this session."
    )
    with st.form("oura_oauth", clear_on_submit=True, border=False):
        submitted_client_secret = st.text_input(
            "Client Secret",
            type="password",
            key="oauth_submitted_secret",
            help="Leave blank to use the client secret configured on the server.",
        )
        st.caption("Your server uses the secret once to finish the connection. It is then cleared, never saved.")
        callback = st.text_input("Callback URL", type="password", key="oauth_callback", autocomplete="off")
        submitted = st.form_submit_button("Connect with OAuth")
    if not submitted:
        return

    client_secret = submitted_client_secret or os.environ.get("OURA_CLIENT_SECRET", "")
    if not client_secret:
        st.error("A client secret is required.")
        return
    try:
        code = extract_authorization_code(callback, redirect_uri=redirect_uri, expected_state=pending.state)
        oauth_token = exchange_authorization_code(
            client_id=client_id,
            client_secret=client_secret,
            code=code,
            code_verifier=pending.code_verifier,
            redirect_uri=redirect_uri,
        )
    except OAuthError as exc:
        st.error(str(exc))
        return

    st.session_state.pop("oauth_pending")
    _forget_session_tokens()
    st.session_state["oura_access_token"] = oauth_token.access_token
    if oauth_token.refresh_token:
        st.session_state["oura_refresh_token"] = oauth_token.refresh_token
    if oauth_token.expires_at:
        st.session_state["oura_access_token_expires_at"] = oauth_token.expires_at
        expires_in_days = max(0, int((oauth_token.expires_at - time.time()) / 86400))
        st.success(f"Connected. Access token expires in about {expires_in_days} days.")
    else:
        st.success("Connected.")
    reset_provider()
    st.rerun()
