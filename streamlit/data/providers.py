"""Data provider abstraction - auto-detects PostgreSQL, API, or demo mode."""

from __future__ import annotations

import os
import time
from contextlib import nullcontext

from streamlit.runtime.scriptrunner import get_script_run_ctx

import streamlit as st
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


def get_provider():
    """Auto-detect and return the appropriate data provider.

    Priority: PostgreSQL > API (token) > Demo.
    Cached per session so sidebar interactions don't re-create.
    """
    if "provider" in st.session_state:
        return st.session_state["provider"]

    # In the Compose demo a database failure must not lead to a personal connection.
    demo_only = os.environ.get("OURA_DEMO_ONLY") == "true"
    pg_host = os.environ.get("POSTGRES_HOST")
    if demo_only and (pg_host != "demo-db" or os.environ.get("POSTGRES_DB") != "oura_demo"):
        st.error("Demo mode requires the sample database. Run make demo to start it.")
        st.stop()

    # 1. Try PostgreSQL
    if pg_host:
        try:
            from data.postgres_provider import PostgresProvider

            provider = PostgresProvider()
            provider.test_connection()
            st.session_state["provider"] = provider
            st.session_state["provider_mode"] = "demo" if demo_only else "postgresql"
            return provider
        except Exception:
            if demo_only:
                st.error("The sample database is unavailable. Run make demo and reload this page.")
                st.stop()

    # 2. Check for API token in env or session
    token = os.environ.get("OURA_TOKEN") or st.session_state.get("oura_token")
    if not token:
        token = st.session_state.get("oura_access_token")
    if not token and not st.session_state.get("oauth_env_refresh_failed"):
        # A stale refresh token or a network blip must not crash the app; fall
        # back to demo mode and remember the failure so we don't re-hit it on
        # every rerun.
        try:
            # In database mode, ingestion owns refresh-token rotation and
            # persists replacements. Streamlit may reuse a valid access token,
            # but must not independently consume the single-use refresh token.
            token = get_env_oauth_access_token(allow_refresh=not bool(pg_host))
        except Exception:
            st.session_state["oauth_env_refresh_failed"] = True
            token = None
    if token:
        from data.api_provider import ApiProvider

        provider = ApiProvider(token)
        st.session_state["provider"] = provider
        st.session_state["provider_mode"] = "api"
        return provider

    # 3. Fallback to demo
    from data.demo_provider import DemoProvider

    provider = DemoProvider()
    st.session_state["provider"] = provider
    st.session_state["provider_mode"] = "demo"
    return provider


def reset_provider():
    """Force re-detection (e.g. after token input)."""
    st.session_state.pop("provider", None)
    st.session_state.pop("provider_mode", None)
    st.session_state.pop("oauth_env_refresh_failed", None)


def show_provider_sidebar():
    """Sidebar widget to show current mode and allow token input."""
    mode = st.session_state.get("provider_mode", "demo")

    with st.sidebar:
        if os.environ.get("OURA_DEMO_ONLY") == "true":
            st.caption("Demo · Synthetic data only")
            return
        if mode == "postgresql":
            st.caption("Connected to PostgreSQL")
        else:
            if mode == "api":
                st.caption("Connected via Oura API")
            else:
                st.caption("Demo mode - sample data")
            with st.expander("Connect your Oura Ring", expanded=bool(st.session_state.get("oauth_pending"))):
                token = st.text_input(
                    "Legacy Oura Token",
                    type="password",
                    help="Use this only if you already have an old Oura bearer token.",
                )
                if token and token != st.session_state.get("oura_token"):
                    st.session_state["oura_token"] = token
                    reset_provider()
                    st.rerun()

                st.divider()
                _show_oauth_setup()


def _show_oauth_setup():
    st.caption("OAuth")
    # Like the shared sidebar filters, keep one widget identity across pages.
    # A page-local default can otherwise replace a manually entered ID mid-flow.
    ctx = get_script_run_ctx()
    with ctx.run_with_active_hash(ctx.pages_manager.main_script_hash) if ctx else nullcontext():
        client_id = st.text_input("Client ID", value=os.environ.get("OURA_CLIENT_ID", "")).strip()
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
    st.caption("Open this URL in a new tab and approve access in Oura.")
    st.code(url, language="text")
    st.caption(
        "Copy the full callback URL from the address bar, including code and state, "
        "even if the page fails to load. Paste it below in this session."
    )
    with st.form("oura_oauth", clear_on_submit=True, border=False):
        submitted_client_secret = st.text_input(
            "Client Secret",
            type="password",
            key="oauth_submitted_secret",
            help="Leave blank to use the client secret configured on the server.",
        )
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
