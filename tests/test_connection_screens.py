"""A page shows recorded data, a connection screen or labeled test data. It never invents readings."""

import time
from datetime import date
from pathlib import Path
from unittest.mock import Mock
from uuid import uuid4

import pytest
from data import demo_provider
from data.oauth import DEFAULT_REDIRECT_URI, OAuthError, OAuthToken
from requests import Response
from streamlit.runtime.memory_uploaded_file_manager import MemoryUploadedFileManager
from streamlit.testing.v1 import AppTest

ROOT = Path(__file__).parents[1] / "streamlit"
PAGES = ["app.py", *(f"pages/{page.name}" for page in sorted((ROOT / "pages").glob("*.py")))]
CREDENTIALS = {
    "OURA_TOKEN": "private-legacy",
    "OURA_CLIENT_ID": "private-client",
    "OURA_CLIENT_SECRET": uuid4().hex,
    "OURA_REFRESH_TOKEN": "private-refresh",
    "OURA_ACCESS_TOKEN": "private-access",
}
SETTINGS = (
    *CREDENTIALS,
    "OURA_ACCESS_TOKEN_EXPIRES_AT",
    "OURA_REDIRECT_URI",
    "OURA_OAUTH_SCOPES",
    "OURA_DEMO_ONLY",
    "OURA_SAMPLE_DATA",
    "POSTGRES_HOST",
    "POSTGRES_DB",
)
OPEN_PAGE = """
import streamlit as st
from components.sidebar import render_sidebar

render_sidebar()
st.title("Page")
"""
# Pages catch Exception around some requests. The connection screen must appear anyway.
READ_DATA = f"""{OPEN_PAGE}
from data.providers import get_provider

try:
    get_provider()._request("https://api.ouraring.com/v2/usercollection/sleep", {{}})
except Exception as error:
    st.write(f"The page handled {{type(error).__name__}}")
"""


@pytest.fixture(autouse=True)
def network(monkeypatch):
    """Start without configuration and fail on any request that a test does not expect."""
    for name in SETTINGS:
        monkeypatch.delenv(name, raising=False)
    send = Mock(side_effect=AssertionError("unexpected network request"))
    monkeypatch.setattr("requests.Session.send", send)
    return send


@pytest.fixture
def refresh(monkeypatch):
    refresh = Mock(side_effect=AssertionError("unexpected token refresh"))
    monkeypatch.setattr("data.oauth.refresh_access_token", refresh)
    return refresh


@pytest.fixture
def database(monkeypatch):
    connect = Mock()
    monkeypatch.setattr("data.postgres_provider.PostgresProvider.test_connection", connect)
    return connect


def _set(monkeypatch, **values):
    for name, value in values.items():
        monkeypatch.setenv(name, value)


def _titles(app):
    assert not app.exception
    return [title.value for title in app.main.title]


def _fields(app):
    return {box.label: box for box in app.text_input}


def _content(app):
    """Everything sent to the main area, including help texts and widget values."""
    content = "\n".join(str(element.proto) for element in app.main)
    assert _titles(app)[0] in content
    return content


def _button(app, label):
    return next(button for button in app.button if button.label == label)


@pytest.mark.parametrize("available", [True, False])
def test_offline_viewer_is_prepared_only_on_request_and_leaves_csv_picker_ready(monkeypatch, network, available):
    from data import year_report

    viewer = Mock(return_value="<html></html>")
    if not available:
        viewer.side_effect = year_report.YearPageError("missing")
    monkeypatch.setattr(year_report, "empty_viewer", viewer)
    page = AppTest.from_string("from data.providers import _show_export_form\n_show_export_form()")
    page.run()
    assert not page.exception
    viewer.assert_not_called()
    page.session_state["local_zip"] = True
    page.run()
    assert not page.exception and page.file_uploader
    viewer.assert_called_once_with()
    assert bool(page.get("download_button")) == available
    if not available:
        assert "still open the CSVs" in page.warning[0].value
    network.assert_not_called()


@pytest.mark.parametrize("case", ["valid", "unsupported", "too large", "missing sleep", "empty"])
def test_export_form_releases_every_upload_and_only_switches_on_success(monkeypatch, network, case):
    """Exercise Streamlit's upload manager, including files after the first rejected one."""
    from data import providers

    removed = []
    remove = MemoryUploadedFileManager.remove_file

    def track_removal(manager, session_id, file_id):
        files = manager.get_files(session_id, [file_id])
        remove(manager, session_id, file_id)
        assert not manager.get_files(session_id, [file_id])
        removed.extend(file.name for file in files)

    monkeypatch.setattr(MemoryUploadedFileManager, "remove_file", track_removal)
    monkeypatch.setattr(providers, "MAX_MIB", 1)
    page = AppTest.from_string("""
import streamlit as st
from data.providers import _show_export_form

if "provider" not in st.session_state:
    _show_export_form()
""").run()
    keys = ("oura_token", "oura_access_token", "oura_refresh_token", "oura_access_token_expires_at", "oauth_pending")
    for key in keys:
        page.session_state[key] = "previous"
    files = {
        "dailysleep.csv": b"day;score\n2026-11-02;82\n",
        "sleepmodel.csv": b"day;type;total_sleep_duration\n2026-11-02;long_sleep;25200\n",
    }
    if case == "unsupported":
        files = {"unrecognized.csv": b"private contents", **files}
    elif case == "missing sleep":
        files.pop("sleepmodel.csv")
    elif case == "empty":
        files.clear()
    elif case == "too large":
        # Each file fits the widget's individual limit. Together they exceed it.
        files = {name: data + b"\n" * (512 * 1024) for name, data in files.items()}
    for name, data in files.items():
        page.file_uploader[0].upload(name, data, "text/csv")
    _button(page, "Open selected CSVs").click().run()
    assert not page.exception
    assert sorted(removed) == sorted(files)
    network.assert_not_called()
    if case == "valid":
        assert not page.error and not page.file_uploader
        assert page.session_state["provider_mode"] == "export"
        provider = page.session_state["provider"]
        day = date(2026, 11, 2)
        assert provider.sleep_session(day)["total_sleep"] == 25200
        assert provider.scores_trend(day, day).sleep_score.tolist() == [82]
        assert all(key not in page.session_state for key in keys)
    else:
        expected = {
            "unsupported": "supported CSV files",
            "too large": "at most 1 MiB in total",
            "missing sleep": "Include sleepmodel.csv",
            "empty": "Open a ZIP on this device",
        }
        assert expected[case] in page.error[0].value
        assert "private contents" not in page.error[0].value
        assert "provider" not in page.session_state and "provider_mode" not in page.session_state
        assert all(page.session_state[key] == "previous" for key in keys)


def _reply(network, status, **body):
    response = Response()
    response.status_code = status
    response.url = "https://api.ouraring.com/private-url"
    response.json = lambda: body
    network.side_effect = None
    network.return_value = response


def _tokens_sent(network):
    return [call.args[0].headers["Authorization"].removeprefix("Bearer ") for call in network.call_args_list]


@pytest.mark.parametrize("setting", [None, "false", ""])
@pytest.mark.parametrize("path", PAGES)
def test_every_page_asks_for_a_connection_without_creating_data(monkeypatch, network, path, setting):
    if setting is not None:
        _set(monkeypatch, OURA_SAMPLE_DATA=setting, OURA_DEMO_ONLY=setting)
    monkeypatch.setattr(demo_provider.DemoProvider, "__init__", Mock(side_effect=AssertionError("invented data")))
    app = AppTest.from_file(str(ROOT / path), default_timeout=20).run()

    assert _titles(app) == ["Connect your Oura Ring"]
    assert "provider" not in app.session_state and "provider_mode" not in app.session_state
    assert not (app.metric or app.dataframe or app.get("plotly_chart") or app.error or app.info)
    assert [code.value for code in app.main.code] == [DEFAULT_REDIRECT_URI]
    assert [link.proto.url for link in app.get("link_button")] == ["https://developer.ouraring.com/"]
    assert any("https://cloud.ouraring.com/oauth/applications" in item.value for item in app.main.markdown)
    assert set(_fields(app)) == {"Client ID", "OAuth access token"} and not app.sidebar.text_input
    assert "docs/setup.md#guided-setup" in app.main.markdown[-1].value
    network.assert_not_called()


def test_live_custom_dates_allow_a_year_without_querying_an_unbounded_history(monkeypatch, network):
    _set(monkeypatch, OURA_TOKEN="test")
    app = AppTest.from_string(OPEN_PAGE, default_timeout=15).run()
    ranges = app.sidebar.selectbox(key="time_range")
    assert "All history" not in ranges.options
    ranges.select("Custom dates").run()
    app.sidebar.date_input[0].set_value((date(2019, 1, 1), date(2022, 1, 1))).run()
    assert "up to a year" in app.sidebar.info[0].value
    assert not app.main.title and not app.exception
    app.sidebar.date_input[0].set_value((date(2020, 1, 1), date(2020, 12, 31))).run()
    assert app.session_state["start_date"] == date(2020, 1, 1)
    assert app.session_state["end_date"] == date(2020, 12, 31)
    assert _titles(app) == ["Page"]
    network.assert_not_called()


def test_the_connection_screen_uses_the_registered_redirect_and_scopes(monkeypatch):
    _set(monkeypatch, OURA_REDIRECT_URI="https://example.test/return", OURA_OAUTH_SCOPES="daily workout")
    app = AppTest.from_file(str(ROOT / "app.py"), default_timeout=20).run()
    assert app.main.code[0].value == "https://example.test/return"
    assert any("daily workout" in caption.value for caption in app.main.caption)


@pytest.mark.parametrize("path", PAGES)
def test_sample_mode_labels_every_page_and_ignores_personal_settings(monkeypatch, network, refresh, database, path):
    _set(monkeypatch, OURA_SAMPLE_DATA="true", POSTGRES_HOST="personal-db", **CREDENTIALS)
    app = AppTest.from_file(str(ROOT / path), default_timeout=20)
    app.session_state["oura_access_token"] = "private-session"
    app.run()

    assert not app.exception
    assert isinstance(app.session_state["provider"], demo_provider.DemoProvider)
    assert app.session_state["provider_mode"] == "demo"
    assert app.main.info[0].value.startswith("Synthetic data for testing.")
    assert "Synthetic data only" in app.sidebar.caption[0].value
    assert not {"Client ID", "Client Secret", "Callback URL", "OAuth access token"} & set(_fields(app))
    for source in (network, refresh, database):
        source.assert_not_called()


def test_compose_demo_is_labeled_and_offers_a_retry_without_oauth(monkeypatch, network, refresh, database):
    _set(monkeypatch, OURA_DEMO_ONLY="true", POSTGRES_HOST="demo-db", POSTGRES_DB="oura_demo", **CREDENTIALS)
    database.side_effect = RuntimeError("offline")
    app = AppTest.from_string(OPEN_PAGE).run()
    assert _titles(app) == ["Database unavailable"] and "sample database" in app.error[0].value

    database.side_effect = None
    _button(app, "Try again").click().run()
    assert _titles(app) == ["Page"] and app.session_state["provider_mode"] == "demo"
    assert app.main.info[0].value.startswith("Synthetic data for testing.")
    assert not app.text_input
    network.assert_not_called()
    refresh.assert_not_called()


def test_compose_demo_refuses_any_other_database(monkeypatch, database):
    _set(monkeypatch, OURA_DEMO_ONLY="true", POSTGRES_HOST="postgres", POSTGRES_DB="oura")
    app = AppTest.from_string(OPEN_PAGE).run()
    assert _titles(app) == ["Database unavailable"] and "sample database" in app.error[0].value
    database.assert_not_called()


@pytest.mark.parametrize("started", [False, True], ids=["first visit", "open session"])
def test_database_outage_never_switches_source_and_recovers(monkeypatch, network, refresh, database, started):
    in_an_hour = str(int(time.time()) + 3600)
    _set(monkeypatch, POSTGRES_HOST="private-host", OURA_ACCESS_TOKEN_EXPIRES_AT=in_an_hour, **CREDENTIALS)
    app = AppTest.from_string(OPEN_PAGE)
    if started:
        app.run()
        assert app.session_state["provider_mode"] == "postgresql"

    database.side_effect = RuntimeError("private-host refused private-user")
    app.run()
    for _ in range(2):
        assert _titles(app) == ["Database unavailable"]
        assert "docs/operations.md#troubleshooting" in app.main.markdown[-1].value
        assert "PostgreSQL" in app.error[0].value and "private" not in _content(app)
        assert "provider" not in app.session_state and not app.text_input
        _button(app, "Try again").click().run()

    database.side_effect = None
    _button(app, "Try again").click().run()
    assert _titles(app) == ["Page"] and not app.error and not app.info
    assert app.session_state["provider_mode"] == "postgresql"
    network.assert_not_called()
    refresh.assert_not_called()


@pytest.mark.parametrize(
    ("shortcut", "title", "period"),
    [
        ("Explore sleep stages and HRV", "Sleep", "Last 7 days"),
        ("Overview", "Overview", "Last 90 days"),
        ("Activity", "Activity", "Custom dates"),
        (None, "Sleep", "Last 7 days"),
    ],
)
def test_retry_opens_the_requested_page_with_its_filters(monkeypatch, network, shortcut, title, period):
    _set(monkeypatch, POSTGRES_HOST="test-db", USER_TIMEZONE="UTC")
    probe = Mock()

    class TestDatabase(demo_provider.DemoProvider):
        test_connection = probe

        def sync_status(self):
            return super().sync_status().iloc[:0]

    monkeypatch.setattr("data.postgres_provider.PostgresProvider", TestDatabase)
    app = AppTest.from_file(str(ROOT / "app.py"), default_timeout=20).run()
    app.sidebar.selectbox(key="tz").select("Asia/Tokyo").run()
    app.sidebar.selectbox(key="time_range").select(period).run()
    if period == "Custom dates":
        app.sidebar.date_input(key="custom_dates").set_value((date(2025, 12, 29), date(2026, 1, 3))).run()
    assert _titles(app) == ["Oura Dashboard"]
    dates = app.session_state["start_date"], app.session_state["end_date"]

    probe.side_effect = OSError("offline")
    if shortcut is None:
        app.switch_page("pages/2_Sleep.py").run()
    else:
        _button(app, shortcut).click().run()
    assert _titles(app) == ["Database unavailable"]
    # The browser discards the unmounted selectbox. AppTest can keep its value.
    if "time_range" in app.session_state:
        del app.session_state["time_range"]
    _button(app, "Try again").click().run()
    assert _titles(app) == ["Database unavailable"]

    probe.side_effect = None
    _button(app, "Try again").click().run()
    assert _titles(app) == [title]
    assert app.sidebar.selectbox(key="tz").value == "Asia/Tokyo"
    assert app.sidebar.selectbox(key="time_range").value == period
    assert (app.session_state["start_date"], app.session_state["end_date"]) == dates
    assert app.session_state["provider_mode"] == "postgresql"
    network.assert_not_called()


@pytest.mark.parametrize("reconnect", ["oauth", "legacy"])
def test_rejected_token_asks_to_reconnect_and_the_new_connection_wins(monkeypatch, network, reconnect):
    _set(
        monkeypatch,
        OURA_TOKEN="private-old",
        OURA_CLIENT_ID="client",
        OURA_CLIENT_SECRET=CREDENTIALS["OURA_CLIENT_SECRET"],
    )
    _reply(network, 401, detail="private detail")
    app = AppTest.from_string(READ_DATA).run()

    assert _titles(app) == ["Connect your Oura Ring"]
    assert "refused" in app.error[0].value and "private" not in _content(app)
    app.run()
    assert _tokens_sent(network) == ["private-old"], "a rerun must not resend a rejected token"
    _button(app, "Try again").click().run()
    assert _tokens_sent(network) == ["private-old"] * 2
    assert _titles(app) == ["Connect your Oura Ring"]

    network.reset_mock()
    _reply(network, 200, data=[])
    if reconnect == "legacy":
        _fields(app)["OAuth access token"].input(" private-new ").run()
        assert _fields(app)["OAuth access token"].value == ""
    else:
        exchange = Mock(return_value=OAuthToken("private-new", None, None))
        monkeypatch.setattr("data.providers.exchange_authorization_code", exchange)
        state = app.session_state["oauth_pending"].state
        _fields(app)["Callback URL"].input(f"{DEFAULT_REDIRECT_URI}?code=known&state={state}")
        _button(app, "Connect with OAuth").click().run()
        exchange.assert_called_once()
    assert _titles(app) == ["Page"] and not app.error
    assert app.session_state["provider_mode"] == "api"
    app.run()
    assert set(_tokens_sent(network)) == {"private-new"}


def test_other_api_errors_stay_on_the_page(monkeypatch, network):
    _set(monkeypatch, OURA_TOKEN="private-token")
    _reply(network, 403)
    app = AppTest.from_string(READ_DATA).run()
    assert _titles(app) == ["Page"] and app.session_state["provider_mode"] == "api"
    assert app.main.markdown[0].value == "The page handled HTTPError"


def test_failed_server_refresh_is_explained_and_retried_only_on_request(monkeypatch, refresh):
    # The rotation also writes to the environment. monkeypatch restores every variable set here.
    _set(monkeypatch, **{**CREDENTIALS, "OURA_TOKEN": "", "OURA_ACCESS_TOKEN_EXPIRES_AT": "1"})
    refresh.side_effect = OAuthError("private response")
    app = AppTest.from_string(OPEN_PAGE).run()
    app.run()
    refresh.assert_called_once()
    assert _titles(app) == ["Connect your Oura Ring"]
    assert "could not be renewed" in app.error[0].value
    assert _fields(app)["Client ID"].value == CREDENTIALS["OURA_CLIENT_ID"]
    for private in ("private response", CREDENTIALS["OURA_CLIENT_SECRET"], "private-refresh", "private-access"):
        assert private not in _content(app)

    refresh.side_effect = None
    refresh.return_value = OAuthToken("private-new", "private-next", int(time.time()) + 3600)
    _button(app, "Try again").click().run()
    assert refresh.call_count == 2
    assert _titles(app) == ["Page"] and app.session_state["provider_mode"] == "api"


@pytest.mark.parametrize("name", ["OURA_TOKEN", "OURA_ACCESS_TOKEN"])
def test_existing_server_connections_need_no_new_approval(monkeypatch, network, refresh, name):
    _set(monkeypatch, **{name: "private-token", "OURA_ACCESS_TOKEN_EXPIRES_AT": str(int(time.time()) + 3600)})
    _reply(network, 200, data=[])
    app = AppTest.from_string(READ_DATA).run()
    assert _titles(app) == ["Page"] and not app.info
    assert "Connected via Oura API" in [caption.value for caption in app.sidebar.caption]
    assert _tokens_sent(network) == ["private-token"]
    refresh.assert_not_called()
