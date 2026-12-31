import argparse
import getpass
import json
import logging
import os
import secrets
import signal
import sys
import time
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from requests import HTTPError

from .auth import (
    SCOPE_ERROR,
    EnvTokenProvider,
    OAuthError,
    OAuthStoreUnavailable,
    build_authorization_url,
    exchange_authorization_code,
    extract_authorization_code,
    find_env_file,
    update_env_file,
)
from .config import cfg
from .shutdown import StopRequested
from .shutdown import stop_requested as _stop

log = logging.getLogger(__name__)

OAUTH_TIMEOUT_SECONDS = 600

OuraClient = None
wait_for_db = None
ALL_ENDPOINTS = None
TokenExpiredError = None
sync_all = None
schedule = None


def _load_ingestion_dependencies():
    global ALL_ENDPOINTS, OuraClient, TokenExpiredError, schedule, sync_all, wait_for_db

    if OuraClient is None:
        from .api_client import OuraClient as _OuraClient

        OuraClient = _OuraClient
    if wait_for_db is None:
        from .db import wait_for_db as _wait_for_db

        wait_for_db = _wait_for_db
    if ALL_ENDPOINTS is None:
        from .endpoints import ALL_ENDPOINTS as _ALL_ENDPOINTS

        ALL_ENDPOINTS = _ALL_ENDPOINTS
    if TokenExpiredError is None:
        from .ingest import TokenExpiredError as _TokenExpiredError

        TokenExpiredError = _TokenExpiredError
    if sync_all is None:
        from .ingest import sync_all as _sync_all

        sync_all = _sync_all
    if schedule is None:
        import schedule as _schedule

        schedule = _schedule


def _shutdown(signum, frame):
    _stop.set()


def _test_token(access_token: str) -> int:
    _load_ingestion_dependencies()
    today = cfg.local_date()
    start = (today - timedelta(days=7)).isoformat()
    end = today.isoformat()
    return len(list(OuraClient(token=access_token).fetch_all("daily_sleep", start, end)))


def _check_daily_access(access_token: str, scopes: str, result: dict[str, object]) -> str:
    """Keep the saved grant, even when the first sleep request is unsuccessful."""
    if "daily" not in scopes.split():
        note = "Daily access was not requested. Skipped the sleep score check."
        result["note"] = note
        return f"Oura OAuth succeeded. {note}"
    try:
        result["daily_sleep_records"] = _test_token(access_token)
    except Exception as exc:
        status = exc.response.status_code if isinstance(exc, HTTPError) and exc.response is not None else None
        if status in (401, 403):
            advice = (
                "Check the app settings and authorize again."
                if status == 401
                else "Check your Oura membership and the app's daily permission."
            )
            message = f"Authorization saved. Oura refused the sleep score request ({status})."
            result.update(ok=False, error=f"{message} Keep .env. {advice} Then run 'make oauth-setup'.")
            return f"{message} See the terminal for the next step."
        result["warning"] = "tokens saved but API test failed"
        return "Authorization saved. Sleep score access could not be verified. Check the import in the terminal."
    return "Oura OAuth succeeded. You can close this tab."


def _run_oauth_setup(env_file: str | None, host: str, port: int) -> int:
    client_id = os.environ.get("OURA_CLIENT_ID") or input("Oura client ID: ").strip()
    client_secret = os.environ.get("OURA_CLIENT_SECRET") or getpass.getpass("Oura client secret: ").strip()
    # Honour a user-registered redirect URI; only fall back to the local default.
    redirect_uri = os.environ.get("OURA_REDIRECT_URI") or f"http://localhost:{port}/callback"
    redirect = urlsplit(redirect_uri)
    bind_port = redirect.port or port
    scopes = os.environ.get("OURA_OAUTH_SCOPES", cfg.OURA_OAUTH_SCOPES)
    state = secrets.token_urlsafe(24)
    code_verifier = secrets.token_urlsafe(32)
    result: dict[str, object] = {}

    class OAuthCallbackHandler(BaseHTTPRequestHandler):
        def log_message(self, format, *args):
            return

        def do_GET(self):
            if self.path.partition("?")[0] != (redirect.path or "/"):
                self.send_response(404)
                self.end_headers()
                return

            try:
                code = extract_authorization_code(self.path, expected_state=state)
            except OAuthError as exc:
                result.update({"ok": False, "error": str(exc)})
                message = "Oura OAuth failed. You can close this tab."
                if str(exc) == SCOPE_ERROR:
                    message = "Oura returned invalid_scope. Check the requested permissions in the terminal."
                elif str(exc) == "state_mismatch":
                    message = "Oura OAuth failed (state mismatch). You can close this tab."
            else:
                try:
                    token = exchange_authorization_code(
                        client_id=client_id,
                        client_secret=client_secret,
                        code=code,
                        code_verifier=code_verifier,
                        redirect_uri=redirect_uri,
                    )
                    env_path = find_env_file() if env_file is None else Path(env_file)
                    # Persist the freshly issued tokens BEFORE the API smoke test so a
                    # transient test failure never discards a valid, already-consumed grant.
                    update_env_file(
                        env_path,
                        {
                            "OURA_CLIENT_ID": client_id,
                            "OURA_CLIENT_SECRET": client_secret,
                            "OURA_REFRESH_TOKEN": token.refresh_token or "",
                            "OURA_ACCESS_TOKEN": token.access_token,
                            "OURA_ACCESS_TOKEN_EXPIRES_AT": str(token.expires_at or ""),
                            "OURA_REDIRECT_URI": redirect_uri,
                            "OURA_OAUTH_SCOPES": scopes,
                        },
                    )
                    result.update({"ok": True, "env_file": str(env_path)})
                    message = _check_daily_access(token.access_token, scopes, result)
                except Exception as exc:
                    reason = str(exc) if isinstance(exc, OAuthError) else "OAuth token exchange or storage failed"
                    result.update({"ok": False, "error": reason})
                    message = "Oura OAuth token exchange failed. You can close this tab."

            payload = f"<html><body><h1>{message}</h1></body></html>".encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(payload)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            self.wfile.write(payload)

    auth_url = build_authorization_url(client_id, redirect_uri, scopes, state=state, code_verifier=code_verifier)
    try:
        server = HTTPServer((host, bind_port), OAuthCallbackHandler)
    except OSError:
        print(f"ERROR: Cannot start the OAuth callback on port {bind_port}. Check the host and port.", file=sys.stderr)
        return 1

    try:
        print("Open this URL in your browser and approve access:")
        print(auth_url)
        # Show the link before blocking, including when stdout is a pipe.
        print(f"Waiting for OAuth callback on {redirect_uri} ...", flush=True)
        deadline = time.time() + OAUTH_TIMEOUT_SECONDS
        while not result:
            remaining = deadline - time.time()
            if remaining <= 0:
                break
            server.timeout = remaining
            server.handle_request()
    finally:
        server.server_close()

    if not result:
        print("ERROR: OAuth setup timed out.", file=sys.stderr)
        return 1
    if not result.get("ok"):
        print(f"ERROR: {result.get('error')}", file=sys.stderr)
        return 1

    if result.get("warning"):
        print("Authorization saved. Sleep score access could not be verified. Check './oura status' after startup.")
    else:
        print("OAuth setup completed.")
    print(json.dumps(result, sort_keys=True))
    return 0


def _parse_start_date(parser: argparse.ArgumentParser, option: str, values: list[str]) -> date:
    if len(values) != 1:
        parser.error(f"{option} can only be specified once")
    try:
        start = date.fromisoformat(values[0])
        if start.isoformat() != values[0]:
            raise ValueError
    except ValueError:
        parser.error(f"{option} requires a valid date in YYYY-MM-DD format")
    if start > cfg.local_date():
        parser.error(f"{option} cannot be in the future")
    return start


def _parse_backfill(parser: argparse.ArgumentParser, args: argparse.Namespace) -> date:
    if not args.once or not args.endpoint or len(args.endpoint) != 1:
        parser.error("--backfill-from requires --once and exactly one --endpoint")
    if (
        args.list_endpoints
        or args.oauth_setup
        or any(value is not None for value in (args.oauth_host, args.oauth_port, args.env_file))
    ):
        parser.error("--backfill-from cannot be combined with --list-endpoints or OAuth setup options")
    return _parse_start_date(parser, "--backfill-from", args.backfill_from)


def _parse_check(parser: argparse.ArgumentParser, args: argparse.Namespace) -> date:
    from .reconcile import DAY_FIELDS

    if (
        args.once
        or args.list_endpoints
        or args.oauth_setup
        or any(value is not None for value in (args.oauth_host, args.oauth_port, args.env_file))
    ):
        parser.error("--check-missing-from cannot be combined with --once, --list-endpoints or OAuth setup options")
    if not args.endpoint or len(args.endpoint) != 1 or args.endpoint[0] not in DAY_FIELDS:
        parser.error(f"--check-missing-from requires exactly one --endpoint among {', '.join(DAY_FIELDS)}")
    return _parse_start_date(parser, "--check-missing-from", args.check_missing_from)


def main():
    parser = argparse.ArgumentParser(description="Oura ingestion service", allow_abbrev=False)
    parser.add_argument("--endpoint", action="append", help="Sync only this endpoint name")
    parser.add_argument("--once", action="store_true", help="Sync once and exit (no scheduler)")
    parser.add_argument(
        "--backfill-from",
        action="append",
        metavar="YYYY-MM-DD",
        help="Extend a single --once --endpoint sync back to this date, keeping any earlier pending days",
    )
    parser.add_argument(
        "--check-missing-from",
        action="append",
        metavar="YYYY-MM-DD",
        help="Count the stored events of one --endpoint that Oura no longer returns since this date, then exit "
        "without importing or deleting (sleep, workout, session, tag, enhanced_tag)",
    )
    parser.add_argument("--list-endpoints", action="store_true", help="Print available endpoints and exit")
    parser.add_argument("--oauth-setup", action="store_true", help="Run local Oura OAuth setup and update .env")
    parser.add_argument("--oauth-host", help="Local OAuth callback bind host")
    parser.add_argument("--oauth-port", type=int, help="Local OAuth callback port")
    parser.add_argument("--env-file", help="Path to .env file for --oauth-setup")
    args = parser.parse_args()
    backfill_from = _parse_backfill(parser, args) if args.backfill_from else None
    check_from = _parse_check(parser, args) if args.check_missing_from else None
    if args.once and (
        args.list_endpoints
        or args.oauth_setup
        or any(value is not None for value in (args.oauth_host, args.oauth_port, args.env_file))
    ):
        parser.error("--once cannot be combined with --list-endpoints or OAuth setup options")
    if args.endpoint and len(args.endpoint) != 1:
        parser.error("specify --endpoint only once")
    endpoint = args.endpoint[0] if args.endpoint else None

    logging.basicConfig(
        level=os.environ.get("LOG_LEVEL", "INFO").upper(),
        format="%(asctime)s [%(levelname)s] %(name)s - %(message)s",
    )
    # urllib3 debug traces include the entire request URL, including Oura page tokens.
    http_log = logging.getLogger("urllib3")
    if http_log.isEnabledFor(logging.DEBUG):
        http_log.setLevel(logging.INFO)

    if args.list_endpoints:
        _load_ingestion_dependencies()
        for ep in ALL_ENDPOINTS:
            print(ep.name)
        return

    if args.oauth_setup:
        host = args.oauth_host if args.oauth_host is not None else "127.0.0.1"
        port = args.oauth_port if args.oauth_port is not None else 8765
        raise SystemExit(_run_oauth_setup(args.env_file, host, port))

    _load_ingestion_dependencies()

    if endpoint is not None:
        target = next((ep for ep in ALL_ENDPOINTS if ep.name == endpoint), None)
        if target is None:
            detail = " for --backfill-from" if backfill_from is not None else ""
            parser.error(f"unknown --endpoint{detail}: {endpoint!r}")
        if backfill_from is not None and target.query_mode == "none":
            parser.error(f"--backfill-from is not supported for {endpoint} (no date range)")

    signal.signal(signal.SIGTERM, _shutdown)
    signal.signal(signal.SIGINT, _shutdown)

    cfg.validate()

    log.info("Oura ingestion starting")
    # Keep database imports out of the standalone OAuth setup path.
    from sqlalchemy.exc import SQLAlchemyError

    from .db import DatabaseNotReady

    manual = args.once or check_from is not None
    engine = client = None

    def run():
        nonlocal engine, client
        if engine is None:
            engine = wait_for_db()
        if client is None:
            token_store = None
            oauth_client = (cfg.OURA_CLIENT_ID, cfg.OURA_CLIENT_SECRET)
            if all(isinstance(value, str) and value for value in oauth_client):
                from .token_store import PostgresOAuthTokenStore

                token_store = PostgresOAuthTokenStore(engine, cfg.OURA_CLIENT_SECRET)
            client = OuraClient(token_provider=EnvTokenProvider(config=cfg, token_store=token_store))

        if check_from is not None:
            from .reconcile import check_missing

            return check_missing(engine, client, endpoint, check_from)
        if args.once:
            return sync_all(engine, client, only_endpoint=endpoint, backfill_from=backfill_from)
        return sync_all(engine, client, only_endpoint=endpoint, scheduled=True)

    def try_run():
        try:
            return run()
        except StopRequested:
            log.info("Stopped while waiting for PostgreSQL")
        except (SQLAlchemyError, OAuthStoreUnavailable, DatabaseNotReady) as exc:
            # Keep the client, including a pending OAuth save, for the next run.
            # Never print the statement, arguments or connection details.
            retry = "" if manual else " Will retry at the next scheduled sync."
            log.error("Database unavailable (%s).%s", type(exc).__name__, retry)
            return False
        except OAuthError as exc:
            log.critical("Could not initialize persisted OAuth state: %s", exc)
        except TokenExpiredError:
            log.critical("Oura authorization failed. Stopping ingestion.")
        return None

    log.info("Running initial sync...")
    success = try_run()
    if check_from is not None:
        raise SystemExit(0 if success else 1)
    if args.once:
        if not success:
            raise SystemExit(1)
        return
    if success is None:
        return

    interval = cfg.SYNC_INTERVAL_MINUTES
    log.info("Scheduling sync every %d minutes", interval)

    def scheduled_sync():
        if try_run() is None:
            _stop.set()

    schedule.every(interval).minutes.do(scheduled_sync)

    while not _stop.is_set():
        schedule.run_pending()
        _stop.wait(timeout=10)

    log.info("Shutdown complete")


if __name__ == "__main__":
    main()
