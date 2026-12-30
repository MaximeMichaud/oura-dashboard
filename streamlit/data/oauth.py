"""Small Oura OAuth helpers for Streamlit direct API mode."""

from __future__ import annotations

import base64
import hashlib
import os
import re
import secrets
import time
from dataclasses import dataclass, field
from urllib.parse import parse_qs, urlencode, urlsplit

import requests

AUTHORIZE_URL = "https://cloud.ouraring.com/oauth/authorize"
TOKEN_URL = "https://api.ouraring.com/oauth/token"
DEFAULT_REDIRECT_URI = "http://localhost:8765/callback"
DEFAULT_SCOPES = "personal daily heartrate tag workout session spo2 ring_configuration stress heart_health"
TOKEN_REFRESH_MARGIN_SECONDS = 300
_SCOPE_ERROR = (
    "Oura returned invalid_scope. Check that your Oura application allows the permissions requested by this dashboard. "
    "Save any changes and choose Authorize in Oura again."
)


@dataclass
class OAuthToken:
    access_token: str
    refresh_token: str | None
    expires_at: int | None
    scope: str | None = None


class OAuthError(Exception):
    """Raised when Oura OAuth fails."""


@dataclass(frozen=True, repr=False)
class PendingAuthorization:
    """One authorization attempt, held only in the initiating Streamlit session."""

    settings: tuple[str, str, str]
    state: str = field(default_factory=lambda: secrets.token_urlsafe(24))
    code_verifier: str = field(default_factory=lambda: secrets.token_urlsafe(32))


def build_authorization_url(client_id: str, redirect_uri: str, scopes: str, *, state: str, code_verifier: str) -> str:
    digest = hashlib.sha256(code_verifier.encode("ascii")).digest()
    params = {
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": scopes,
        "state": state,
        "code_challenge": base64.urlsafe_b64encode(digest).decode("ascii").rstrip("="),
        "code_challenge_method": "S256",
    }
    return f"{AUTHORIZE_URL}?{urlencode(params)}"


def extract_authorization_code(value: str, *, redirect_uri: str, expected_state: str) -> str:
    """Accept only a complete redirect for this session and its registered endpoint."""
    value = value.strip()
    invalid_url = "Paste the full callback URL from the address bar, including code and state."
    # urlsplit silently drops embedded tabs and newlines, and parse_qs accepts broken escapes.
    if not value.isprintable() or "#" in value or re.search(r"%(?![0-9A-Fa-f]{2})", value):
        raise OAuthError(invalid_url)
    try:
        callback = urlsplit(value)
        registered = urlsplit(redirect_uri)
        params = parse_qs(callback.query, keep_blank_values=True, errors="strict")
        fixed = parse_qs(registered.query, keep_blank_values=True, errors="strict")
    except ValueError:
        raise OAuthError(invalid_url) from None
    if (
        callback.scheme not in ("http", "https")
        or not callback.netloc
        or callback.scheme != registered.scheme
        or callback.netloc != registered.netloc
        or callback.path != registered.path
        or any(params.get(key) != values for key, values in fixed.items())
    ):
        raise OAuthError(invalid_url)

    states = params.get("state", [])
    if len(states) != 1 or not secrets.compare_digest(states[0].encode(), expected_state.encode()):
        raise OAuthError("The callback state does not match. Open the authorization URL shown in this session.")
    if params.get("error") == ["invalid_scope"]:
        raise OAuthError(_SCOPE_ERROR)
    if "error" in params:
        raise OAuthError("Oura did not grant access. Open the authorization URL to try again.")
    codes = params.get("code", [])
    if len(codes) != 1 or not codes[0].strip() or not codes[0].isprintable():
        raise OAuthError(invalid_url)
    return codes[0]


def exchange_authorization_code(
    *,
    client_id: str,
    client_secret: str,
    code: str,
    code_verifier: str,
    redirect_uri: str,
) -> OAuthToken:
    return _post_token(
        {
            "grant_type": "authorization_code",
            "client_id": client_id,
            "client_secret": client_secret,
            "code": code,
            "code_verifier": code_verifier,
            "redirect_uri": redirect_uri,
        }
    )


def refresh_access_token(*, client_id: str, client_secret: str, refresh_token: str) -> OAuthToken:
    return _post_token(
        {
            "grant_type": "refresh_token",
            "client_id": client_id,
            "client_secret": client_secret,
            "refresh_token": refresh_token,
        }
    )


def get_env_oauth_access_token(*, allow_refresh: bool = True) -> str | None:
    client_id = os.environ.get("OURA_CLIENT_ID", "")
    client_secret = os.environ.get("OURA_CLIENT_SECRET", "")
    refresh_token = os.environ.get("OURA_REFRESH_TOKEN", "")
    access_token = os.environ.get("OURA_ACCESS_TOKEN", "")
    expires_at_raw = os.environ.get("OURA_ACCESS_TOKEN_EXPIRES_AT", "")

    try:
        expires_at = int(expires_at_raw)
    except (TypeError, ValueError):
        expires_at = 0

    if access_token and expires_at > int(time.time()) + TOKEN_REFRESH_MARGIN_SECONDS:
        return access_token

    if not allow_refresh:
        return None

    if not all((client_id, client_secret, refresh_token)):
        return None

    token = refresh_access_token(client_id=client_id, client_secret=client_secret, refresh_token=refresh_token)
    os.environ["OURA_ACCESS_TOKEN"] = token.access_token
    if token.refresh_token:
        os.environ["OURA_REFRESH_TOKEN"] = token.refresh_token
    if token.expires_at:
        os.environ["OURA_ACCESS_TOKEN_EXPIRES_AT"] = str(token.expires_at)
    return token.access_token


def _post_token(data: dict[str, str]) -> OAuthToken:
    try:
        resp = requests.post(TOKEN_URL, data=data, timeout=30, allow_redirects=False)
    except requests.RequestException:
        raise OAuthError("Could not reach Oura. Please try again.") from None
    if not 200 <= resp.status_code < 300:
        # Use only a known error code. Provider messages may include private details.
        if resp.status_code == 400:
            try:
                error = resp.json()
            except ValueError:
                error = None
            if isinstance(error, dict) and error.get("error") == "invalid_scope":
                raise OAuthError(_SCOPE_ERROR)
        raise OAuthError(f"OAuth token request failed with HTTP {resp.status_code}")

    try:
        body = resp.json()
    except ValueError as exc:
        raise OAuthError(f"OAuth token endpoint returned a non-JSON response (HTTP {resp.status_code})") from exc
    if not isinstance(body, dict):
        raise OAuthError(f"OAuth token endpoint returned an unexpected response (HTTP {resp.status_code})")

    access_token = body.get("access_token")
    if not access_token:
        raise OAuthError("OAuth response did not include an access token")

    expires_at = None
    expires_in = body.get("expires_in")
    if expires_in is not None:
        try:
            expires_at = int(time.time()) + int(expires_in)
        except (TypeError, ValueError):
            expires_at = None

    return OAuthToken(
        access_token=access_token,
        refresh_token=body.get("refresh_token"),
        expires_at=expires_at,
        scope=body.get("scope"),
    )
