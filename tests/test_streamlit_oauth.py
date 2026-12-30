import base64
import hashlib
import os
import re
import time
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.parse import parse_qs, urlsplit

import pytest
import requests
from data.oauth import (
    AUTHORIZE_URL,
    DEFAULT_REDIRECT_URI,
    DEFAULT_SCOPES,
    TOKEN_URL,
    OAuthError,
    build_authorization_url,
    extract_authorization_code,
    get_env_oauth_access_token,
)
from streamlit.testing.v1 import AppTest


def test_setup_guide_matches_requested_permissions(monkeypatch):
    from oura_ingest.config import Config

    monkeypatch.delenv("OURA_OAUTH_SCOPES", raising=False)
    root = Path(__file__).resolve().parents[1]
    requested = Config().OURA_OAUTH_SCOPES
    assert requested == DEFAULT_SCOPES
    assert f"OURA_OAUTH_SCOPES={requested}" in (root / ".env.example").read_text().splitlines()
    assert f"```text\n{requested}\n```" in (root / "docs/setup.md").read_text()


def test_authorization_url_uses_public_oura_endpoint():
    # Public test vector from RFC 7636, Appendix B.
    verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"  # pragma: allowlist secret
    challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"  # pragma: allowlist secret
    url = build_authorization_url("client-id", DEFAULT_REDIRECT_URI, "daily", state="known", code_verifier=verifier)

    assert url.startswith("https://cloud.ouraring.com/oauth/authorize?")
    assert parse_qs(urlsplit(url).query) == {
        "client_id": ["client-id"],
        "redirect_uri": [DEFAULT_REDIRECT_URI],
        "response_type": ["code"],
        "scope": ["daily"],
        "state": ["known"],
        "code_challenge": [challenge],
        "code_challenge_method": ["S256"],
    }


def test_callback_preserves_registered_query_and_decodes_code():
    redirect = "https://example.test/oura/return?tenant=demo"
    callback = f" {redirect}&scope=daily&code=abc%2B123&state=known "
    assert extract_authorization_code(callback, redirect_uri=redirect, expected_state="known") == "abc+123"
    with pytest.raises(OAuthError):
        extract_authorization_code(
            callback.replace("tenant=demo", "tenant=other"), redirect_uri=redirect, expected_state="known"
        )


@pytest.mark.parametrize(
    "callback",
    [
        "private-code",
        "/callback?code=private-code&state=known",
        "http://[broken/callback?code=private-code&state=known",
        "https://localhost:8765/callback?code=private-code&state=known",
        "http://localhost:8765@example.test/callback?code=private-code&state=known",
        "http://other:8765/callback?code=private-code&state=known",
        "http://localhost:8766/callback?code=private-code&state=known",
        "http://localhost:8765/other?code=private-code&state=known",
        f"{DEFAULT_REDIRECT_URI}?code=private-code&state=known#token",
        f"{DEFAULT_REDIRECT_URI}?code=private-code&state=kno\twn",
        f"{DEFAULT_REDIRECT_URI}?code=private-code%ZZ&state=known",
        f"{DEFAULT_REDIRECT_URI}?code=private-code%00&state=known",
        f"{DEFAULT_REDIRECT_URI}?code=%FF&state=known",
        f"{DEFAULT_REDIRECT_URI}?code=private-code",
        f"{DEFAULT_REDIRECT_URI}?code=private-code&state=wrong",
        f"{DEFAULT_REDIRECT_URI}?code=private-code&state=%C3%A9",
        f"{DEFAULT_REDIRECT_URI}?code=private-code&state=known&state=",
        f"{DEFAULT_REDIRECT_URI}?state=known",
        f"{DEFAULT_REDIRECT_URI}?code=%20&state=known",
        f"{DEFAULT_REDIRECT_URI}?code=private-code&code=&state=known",
        f"{DEFAULT_REDIRECT_URI}?error=access_denied&error_description=private-code&state=known",
        f"{DEFAULT_REDIRECT_URI}?code=private-code&state=known&error=",
    ],
)
def test_invalid_callback_is_rejected_without_echoing_input(callback):
    with pytest.raises(OAuthError) as error:
        extract_authorization_code(callback, redirect_uri=DEFAULT_REDIRECT_URI, expected_state="known")
    assert "private-code" not in str(error.value)


@pytest.fixture
def token_http(monkeypatch):
    for name in ("POSTGRES_HOST", "OURA_TOKEN", "OURA_ACCESS_TOKEN", "OURA_REFRESH_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("OURA_CLIENT_ID", "demo-client")
    monkeypatch.setenv("OURA_CLIENT_SECRET", "server-secret")
    monkeypatch.setenv("OURA_REDIRECT_URI", DEFAULT_REDIRECT_URI)
    monkeypatch.setenv("OURA_OAUTH_SCOPES", "daily workout")
    response = Mock(status_code=200)
    response.json.return_value = {"access_token": "demo-access", "refresh_token": "demo-refresh", "expires_in": 3600}
    # A successful connection immediately reads the home page. Keep token and collection responses distinct.
    collection = Mock(status_code=200)
    collection.json.return_value = {"data": [], "next_token": None}

    def reply(request, **kwargs):
        if request.method == "GET" and request.url.startswith("https://api.ouraring.com/v2/usercollection/"):
            return collection
        assert request.url == "https://api.ouraring.com/oauth/token"
        return response

    send = Mock(return_value=response, side_effect=reply)
    monkeypatch.setattr("requests.Session.send", send)
    return send


def _start_app():
    app = AppTest.from_file(str(Path(__file__).parents[1] / "streamlit/app.py"), default_timeout=15)
    app.query_params["tz"] = "Asia/Tokyo"
    app.run()
    assert not app.exception
    return app


def _input(app, label):
    # The form fills the page before a connection and moves to the sidebar afterwards.
    return next(widget for widget in app.text_input if widget.label == label)


def _authorization_urls(app):
    return [code.value for code in app.code if code.value.startswith(AUTHORIZE_URL)]


def _authorization(app):
    assert not app.exception
    (url,) = _authorization_urls(app)
    assert [link.proto.url for link in app.get("link_button") if link.proto.label == "Authorize in Oura"] == [url]
    return parse_qs(urlsplit(url).query)


def _token_calls(send):
    """Leave out the data requests that a page makes as soon as the session is connected."""
    return [call for call in send.call_args_list if call.args[0].url == TOKEN_URL]


def _submit(app, callback):
    _input(app, "Callback URL").input(callback)
    next(button for button in app.button if button.label == "Connect with OAuth").click().run()
    assert not app.exception


def test_manual_oauth_survives_navigation_then_consumes_the_original_verifier(token_http, caplog):
    app = _start_app()
    _input(app, "Client ID").input("manual-client").run()
    original = _authorization(app)
    assert original["client_id"] == ["manual-client"]
    for page in ("pages/7_Context.py", "pages/8_Ring.py", "app.py"):
        app.switch_page(page).run()
        assert _authorization(app) == original
        assert app.query_params == {"tz": "Asia/Tokyo"}

    _input(app, "Client Secret").input("manual-secret")
    callback = f"{DEFAULT_REDIRECT_URI}?code=private-code&state={original['state'][0]}"
    _submit(app, callback)
    assert not app.error
    (call,) = _token_calls(token_http)
    request = call.args[0]
    assert request.url == "https://api.ouraring.com/oauth/token"
    assert request.method == "POST"
    assert request.headers["Content-Type"] == "application/x-www-form-urlencoded"
    assert not call.kwargs["allow_redirects"]
    form = parse_qs(request.body)
    verifier = form.pop("code_verifier")[0]
    assert re.fullmatch(r"[A-Za-z0-9._~-]{43,128}", verifier)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    assert original["code_challenge"] == [base64.urlsafe_b64encode(digest).decode().rstrip("=")]
    assert form == {
        "client_id": ["manual-client"],
        "client_secret": ["manual-secret"],
        "grant_type": ["authorization_code"],
        "code": ["private-code"],
        "redirect_uri": [DEFAULT_REDIRECT_URI],
    }
    assert app.session_state["provider_mode"] == "api"
    assert app.main.title[0].value == "Oura Dashboard"
    assert {box.label for box in app.sidebar.text_input} >= {"Client ID", "Client Secret", "Callback URL"}
    assert app.session_state["oura_access_token"] == "demo-access"
    assert app.session_state["oura_refresh_token"] == "demo-refresh"
    assert app.session_state["oura_access_token_expires_at"] > int(time.time())
    assert _input(app, "Client Secret").value == ""
    assert _input(app, "Callback URL").value == ""
    assert "OURA_ACCESS_TOKEN" not in os.environ
    assert "OURA_REFRESH_TOKEN" not in os.environ
    assert app.query_params == {"tz": "Asia/Tokyo"}
    fresh = _authorization(app)
    for key in ("state", "code_challenge"):
        assert fresh[key] != original[key]
    for private in (verifier, "manual-secret", "private-code", "demo-access", "demo-refresh"):
        assert private not in str(original) + str(fresh) + caplog.text

    _submit(app, callback)
    assert app.error
    assert len(_token_calls(token_http)) == 1
    assert _authorization(app) == fresh


def test_manual_oauth_isolated_by_session_and_bound_to_settings(token_http, monkeypatch):
    app = _start_app()
    other = _start_app()
    first = _authorization(app)
    second = _authorization(other)
    assert first["state"] != second["state"]
    assert first["code_challenge"] != second["code_challenge"]
    callback = f"{DEFAULT_REDIRECT_URI}?code=private-code&state={first['state'][0]}"
    for invalid in ("private-code", callback, f"{DEFAULT_REDIRECT_URI}?error=access_denied&state={second['state'][0]}"):
        _submit(other, invalid)
        assert other.error and "private-code" not in other.error[0].value
        assert _authorization(other) == second

    _input(app, "Client ID").input("new-client").run()
    # A remounted input starts with the default sent to the browser, even if
    # the server already has a value and leaves the one-shot set flag off.
    assert _input(app, "Client ID").proto.default == "new-client"
    changed = _authorization(app)
    _submit(app, callback)
    assert app.error
    assert changed["state"] != first["state"]
    assert changed["code_challenge"] != first["code_challenge"]
    for setting, value in (("OURA_OAUTH_SCOPES", "daily"), ("OURA_REDIRECT_URI", "https://example.test/return")):
        monkeypatch.setenv(setting, value)
        app.run()
        current = _authorization(app)
        assert current["state"] != changed["state"]
        assert current["code_challenge"] != changed["code_challenge"]
        changed = current

    _input(app, "Client ID").input("").run()
    assert not _authorization_urls(app)
    _input(app, "Client ID").input("new-client").run()
    assert _authorization(app)["state"] != changed["state"]
    token_http.assert_not_called()


def test_manual_oauth_requires_a_client_secret_and_keeps_the_pending_attempt(token_http, monkeypatch):
    monkeypatch.delenv("OURA_CLIENT_ID")
    monkeypatch.delenv("OURA_CLIENT_SECRET")
    app = _start_app()
    assert not _authorization_urls(app)
    _input(app, "Client ID").input("manual-client").run()
    first = _authorization(app)
    callback = f"{DEFAULT_REDIRECT_URI}?code=private-code&state={first['state'][0]}"
    _submit(app, callback)
    assert "client secret" in app.error[0].value
    assert _authorization(app) == first
    token_http.assert_not_called()

    _input(app, "Client Secret").input("manual-secret")
    _submit(app, callback)
    assert not app.error
    assert len(_token_calls(token_http)) == 1
    assert _authorization(app)["state"] != first["state"]


@pytest.mark.parametrize(
    "failure", [307, 400, "timeout", "bad-request", "invalid-json", "invalid-body", "missing-token"]
)
def test_manual_oauth_does_not_display_private_exchange_errors(token_http, failure, caplog):
    app = _start_app()
    original = _authorization(app)
    if failure == "timeout":
        token_http.side_effect = requests.Timeout("private transport details")
    elif failure == "bad-request":
        token_http.return_value.status_code = 400
        token_http.return_value.json.side_effect = ValueError("private response details")
    elif failure == "invalid-json":
        token_http.return_value.json.side_effect = ValueError("private response details")
    elif failure == "invalid-body":
        token_http.return_value.json.return_value = ["private response details"]
    elif failure == "missing-token":
        token_http.return_value.json.return_value = {"error": "private response details"}
    else:
        token_http.return_value.status_code = failure
        token_http.return_value.json.return_value = {"error_description": "private server details"}

    _submit(app, f"{DEFAULT_REDIRECT_URI}?code=private-code&state={original['state'][0]}")
    token_http.assert_called_once()
    assert app.error and "private" not in app.error[0].value + caplog.text
    assert _authorization(app) == original
    assert "oura_access_token" not in app.session_state


@pytest.mark.parametrize(
    "query",
    [
        "state=other&error=invalid_scope",
        "state=known&error=invalid_scope&error=private",
        "state=known&error=private&error_description=invalid_scope",
    ],
)
def test_scope_hint_requires_a_matching_callback_and_an_unambiguous_error_code(query):
    with pytest.raises(OAuthError) as error:
        extract_authorization_code(
            f"{DEFAULT_REDIRECT_URI}?{query}", redirect_uri=DEFAULT_REDIRECT_URI, expected_state="known"
        )
    assert "invalid_scope" not in str(error.value)
    assert "private" not in str(error.value)


@pytest.mark.parametrize("during_exchange", [False, True])
def test_scope_mismatch_tells_the_user_what_to_check_without_displaying_provider_details(token_http, during_exchange):
    app = _start_app()
    original = _authorization(app)
    callback = f"{DEFAULT_REDIRECT_URI}?state={original['state'][0]}"
    if during_exchange:
        token_http.return_value.status_code = 400
        token_http.return_value.json.return_value = {"error": "invalid_scope", "error_description": "private details"}
        callback += "&code=private-code"
    else:
        callback += "&error=invalid_scope&error_description=private"
    _submit(app, callback)
    assert token_http.call_count == int(during_exchange)
    message = app.error[0].value
    assert "invalid_scope" in message and "Oura application" in message and "permissions" in message
    assert "private" not in message
    assert _authorization(app) == original
    assert "oura_access_token" not in app.session_state


def test_valid_cached_access_token_does_not_require_refresh(monkeypatch):
    monkeypatch.setenv("OURA_ACCESS_TOKEN", "cached-access")
    monkeypatch.setenv("OURA_ACCESS_TOKEN_EXPIRES_AT", str(int(time.time()) + 3600))

    with patch("data.oauth.refresh_access_token") as refresh:
        assert get_env_oauth_access_token(allow_refresh=False) == "cached-access"

    refresh.assert_not_called()


@pytest.mark.parametrize("expires_at", ["1", "invalid"])
def test_refresh_can_be_disabled_for_database_mode(monkeypatch, expires_at):
    monkeypatch.setenv("OURA_CLIENT_ID", "client-id")
    monkeypatch.setenv("OURA_CLIENT_SECRET", "client-secret")
    monkeypatch.setenv("OURA_REFRESH_TOKEN", "single-use-refresh")
    monkeypatch.setenv("OURA_ACCESS_TOKEN_EXPIRES_AT", expires_at)

    with patch("data.oauth.refresh_access_token") as refresh:
        assert get_env_oauth_access_token(allow_refresh=False) is None

    refresh.assert_not_called()


def test_api_mode_still_rotates_refresh_tokens_without_pkce(token_http, monkeypatch):
    monkeypatch.setenv("OURA_ACCESS_TOKEN", "expired")
    monkeypatch.setenv("OURA_ACCESS_TOKEN_EXPIRES_AT", "1")
    monkeypatch.setenv("OURA_REFRESH_TOKEN", "single-use")

    assert get_env_oauth_access_token() == "demo-access"
    assert os.environ["OURA_REFRESH_TOKEN"] == "demo-refresh"
    assert get_env_oauth_access_token() == "demo-access"
    token_http.assert_called_once()
    assert parse_qs(token_http.call_args.args[0].body) == {
        "grant_type": ["refresh_token"],
        "refresh_token": ["single-use"],
        "client_id": ["demo-client"],
        "client_secret": ["server-secret"],
    }


def test_refresh_without_replacement_keeps_existing_credentials(token_http, monkeypatch):
    monkeypatch.setenv("OURA_ACCESS_TOKEN", "expired")
    monkeypatch.setenv("OURA_ACCESS_TOKEN_EXPIRES_AT", "1")
    monkeypatch.setenv("OURA_REFRESH_TOKEN", "existing-refresh")
    token_http.return_value.json.return_value = {"access_token": "demo-access", "expires_in": "unknown"}
    assert get_env_oauth_access_token() == "demo-access"
    assert os.environ["OURA_REFRESH_TOKEN"] == "existing-refresh"
    assert os.environ["OURA_ACCESS_TOKEN_EXPIRES_AT"] == "1"
