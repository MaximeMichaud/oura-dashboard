"""Tests for oura_ingest.cli (task 41)."""

import base64
import hashlib
import io
import json
import re
import signal
import threading
from datetime import date
from http.client import HTTPConnection
from http.server import HTTPServer
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlsplit

import pytest


def _callback_server(callback_paths, *, before_wait=None):
    """Return an HTTPServer factory that drives callback requests over localhost."""
    interaction = {
        "bound_address": None,
        "errors": [],
        "responses": [],
        "server": None,
        "thread": None,
    }

    def factory(address, handler_class):
        interaction["bound_address"] = address
        server = HTTPServer(("127.0.0.1", 0), handler_class)
        interaction["server"] = server

        def send_callbacks():
            try:
                for path in callback_paths:
                    connection = HTTPConnection("127.0.0.1", server.server_port, timeout=3)
                    try:
                        connection.request("GET", path)
                        response = connection.getresponse()
                        interaction["responses"].append((response.status, response.read().decode()))
                    finally:
                        connection.close()
            except Exception as exc:
                interaction["errors"].append(exc)

        handle_request = server.handle_request

        def first_request():
            if before_wait is not None:
                before_wait()
            thread = threading.Thread(target=send_callbacks, daemon=True)
            interaction["thread"] = thread
            thread.start()
            server.handle_request = handle_request
            handle_request()

        server.handle_request = first_request
        return server

    return factory, interaction


def _assert_callback_completed(interaction):
    interaction["thread"].join(timeout=3)
    assert not interaction["thread"].is_alive()
    assert interaction["errors"] == []
    assert interaction["server"].socket.fileno() == -1


class TestListEndpoints:
    def test_prints_endpoint_names(self, capsys):
        with patch("sys.argv", ["cli", "--list-endpoints"]):
            from oura_ingest.cli import main

            main()

        captured = capsys.readouterr()
        assert "daily_sleep" in captured.out
        assert "daily_activity" in captured.out
        assert "daily_readiness" in captured.out
        assert "sleep" in captured.out


class TestOAuthSetup:
    def test_oauth_setup_dispatches_to_helper(self):
        with (
            patch(
                "sys.argv",
                ["cli", "--oauth-setup", "--oauth-host", "0.0.0.0", "--oauth-port", "9999", "--env-file", ".env"],
            ),
            patch("oura_ingest.cli._run_oauth_setup", return_value=0) as mock_setup,
        ):
            from oura_ingest.cli import main

            with pytest.raises(SystemExit) as exc:
                main()

        assert exc.value.code == 0
        mock_setup.assert_called_once_with(".env", "0.0.0.0", 9999)

    @pytest.mark.parametrize("path", ["/callback", "/oura/return"])
    def test_callback_exchanges_code_and_persists_tokens(self, tmp_path, monkeypatch, capsys, caplog, path):
        from oura_ingest import cli

        env_file = tmp_path / ".env"
        env_file.write_text("POSTGRES_DB=oura\n")
        monkeypatch.delenv("OURA_CLIENT_ID", raising=False)
        monkeypatch.delenv("OURA_CLIENT_SECRET", raising=False)
        redirect_uri = f"http://localhost:9123{path}"
        monkeypatch.setenv("OURA_REDIRECT_URI", redirect_uri)
        monkeypatch.setenv("OURA_OAUTH_SCOPES", "daily heartrate")

        input_prompt = MagicMock(return_value=" client-id ")
        secret_prompt = MagicMock(return_value=" client-secret ")
        find_env_file = MagicMock(return_value=env_file)
        response = MagicMock(status_code=200)
        response.json.return_value = {
            "access_token": "access-token",
            "refresh_token": "refresh-token",
            "expires_in": 3600,
        }
        send = MagicMock(return_value=response)
        smoke_test = MagicMock(return_value=4)
        paths = ["/not-callback"]

        def authorize():
            # Act like a browser following the actual URL printed by this setup run.
            interaction["output"] = capsys.readouterr().out
            url = next(line for line in interaction["output"].splitlines() if line.startswith("https://"))
            interaction["query"] = parse_qs(urlsplit(url).query)
            state = interaction["query"]["state"][0]
            paths.append(f"{path}?code=grant-code&state={state}")

        server_factory, interaction = _callback_server(paths, before_wait=authorize)
        monkeypatch.setattr("builtins.input", input_prompt)
        monkeypatch.setattr(cli.getpass, "getpass", secret_prompt)
        monkeypatch.setattr(cli, "find_env_file", find_env_file)
        monkeypatch.setattr("oura_ingest.auth.time", MagicMock(time=lambda: 1_699_996_400))
        monkeypatch.setattr("requests.Session.send", send)
        monkeypatch.setattr(cli, "_test_token", smoke_test)
        monkeypatch.setattr(cli, "HTTPServer", server_factory)
        monkeypatch.setattr(cli, "OAUTH_TIMEOUT_SECONDS", 2)

        assert cli._run_oauth_setup(None, "127.0.0.1", 8765) == 0
        _assert_callback_completed(interaction)

        assert interaction["bound_address"] == ("127.0.0.1", 9123)
        assert interaction["responses"][0] == (404, "")
        assert interaction["responses"][1][0] == 200
        assert "Oura OAuth succeeded" in interaction["responses"][1][1]
        send.assert_called_once()
        request = send.call_args.args[0]
        assert request.method == "POST"
        assert request.url == "https://api.ouraring.com/oauth/token"
        assert request.headers["Content-Type"] == "application/x-www-form-urlencoded"
        assert not send.call_args.kwargs["allow_redirects"]
        form = parse_qs(request.body)
        verifier = form.pop("code_verifier")[0]
        assert re.fullmatch(r"[A-Za-z0-9._~-]{43,128}", verifier)
        assert form == {
            "grant_type": ["authorization_code"],
            "client_id": ["client-id"],
            "client_secret": ["client-secret"],
            "code": ["grant-code"],
            "redirect_uri": [redirect_uri],
        }
        query = interaction["query"]
        assert query["redirect_uri"] == [redirect_uri]
        assert query["code_challenge_method"] == ["S256"]
        digest = hashlib.sha256(verifier.encode("ascii")).digest()
        assert query["code_challenge"] == [base64.urlsafe_b64encode(digest).decode().rstrip("=")]
        smoke_test.assert_called_once_with("access-token")
        find_env_file.assert_called_once_with()

        saved_lines = set(env_file.read_text().splitlines())
        assert {
            "POSTGRES_DB=oura",
            "OURA_CLIENT_ID=client-id",
            "OURA_CLIENT_SECRET=client-secret",
            "OURA_REFRESH_TOKEN=refresh-token",
            "OURA_ACCESS_TOKEN=access-token",
            "OURA_ACCESS_TOKEN_EXPIRES_AT=1700000000",
            f"OURA_REDIRECT_URI={redirect_uri}",
            "OURA_OAUTH_SCOPES=daily heartrate",
        } <= saved_lines

        captured = capsys.readouterr()
        output = interaction["output"] + captured.out + captured.err + caplog.text + str(interaction["responses"])
        for private in (verifier, "client-secret", "grant-code", "access-token", "refresh-token"):
            assert private not in output
        assert verifier not in env_file.read_text()
        assert query["state"][0] not in env_file.read_text()
        result = json.loads(captured.out.strip().splitlines()[-1])
        assert result == {
            "daily_sleep_records": 4,
            "env_file": str(env_file),
            "ok": True,
        }

    @pytest.mark.parametrize(
        "scopes, response_code, expected, message",
        [
            ("personal daily", 401, 1, "401"),
            ("daily", 403, 1, "403"),
            ("daily", 503, 0, "could not be verified"),
            ("personal", None, 0, "not requested"),
        ],
    )
    def test_authorization_distinguishes_denial_outage_and_limited_scopes(
        self, tmp_path, monkeypatch, capsys, scopes, response_code, expected, message
    ):
        import requests
        from oura_ingest import cli
        from oura_ingest.auth import OAuthToken

        env_file = tmp_path / "oauth.env"
        for key, value in {"CLIENT_ID": "test-id", "CLIENT_SECRET": "test-secret", "OAUTH_SCOPES": scopes}.items():
            monkeypatch.setenv("OURA_" + key, value)
        monkeypatch.delenv("OURA_REDIRECT_URI", raising=False)
        monkeypatch.setattr(cli.secrets, "token_urlsafe", MagicMock(return_value="test-state"))
        monkeypatch.setattr(
            cli, "exchange_authorization_code", MagicMock(return_value=OAuthToken("saved-access", None, None))
        )
        server, interaction = _callback_server(["/callback?code=grant-code&state=test-state"])
        monkeypatch.setattr(cli, "HTTPServer", server)
        monkeypatch.setattr(cli, "OAUTH_TIMEOUT_SECONDS", 2)
        response = requests.Response()
        response.status_code = response_code
        probe = MagicMock(side_effect=requests.HTTPError("private reply", response=response))
        monkeypatch.setattr(cli, "_test_token", probe)

        code = cli._run_oauth_setup(str(env_file), "127.0.0.1", 8765)
        _assert_callback_completed(interaction)
        terminal = capsys.readouterr()
        output = terminal.out + terminal.err
        browser = interaction["responses"][0][1]
        assert "OURA_ACCESS_TOKEN=saved-access" in env_file.read_text()
        for private in ("saved-access", "private reply", "grant-code", "test-secret"):
            assert private not in output + browser
        assert code == expected
        assert probe.call_count == int(response_code is not None)
        assert message in output and message in browser
        if expected:
            assert "OAuth setup completed" not in output
            assert "OAuth succeeded" not in browser
            assert "Keep .env" in terminal.err and "make oauth-setup" in terminal.err
            assert ("membership" if response_code == 403 else "authorize") in terminal.err
        else:
            assert json.loads(terminal.out.strip().splitlines()[-1])["ok"]

    def test_callback_keeps_saved_tokens_when_smoke_test_fails(self, tmp_path, monkeypatch, capsys):
        from oura_ingest import cli
        from oura_ingest.auth import OAuthToken

        env_file = tmp_path / "oauth.env"
        monkeypatch.setenv("OURA_CLIENT_ID", "client-id")
        monkeypatch.setenv("OURA_CLIENT_SECRET", "client-secret")
        monkeypatch.delenv("OURA_REDIRECT_URI", raising=False)
        monkeypatch.setenv("OURA_OAUTH_SCOPES", "daily")
        monkeypatch.setattr(cli.secrets, "token_urlsafe", MagicMock(return_value="test-state"))
        monkeypatch.setattr(
            cli,
            "exchange_authorization_code",
            MagicMock(return_value=OAuthToken("saved-access", None, None)),
        )

        tested = []

        def failing_smoke_test(access_token):
            tested.append((access_token, env_file.read_text()))
            raise RuntimeError(f"temporary API outage for {access_token}")

        server_factory, interaction = _callback_server(["/callback?code=grant-code&state=test-state"])
        monkeypatch.setattr(cli, "_test_token", failing_smoke_test)
        monkeypatch.setattr(cli, "HTTPServer", server_factory)
        monkeypatch.setattr(cli, "OAUTH_TIMEOUT_SECONDS", 2)

        assert cli._run_oauth_setup(str(env_file), "127.0.0.1", 8765) == 0
        _assert_callback_completed(interaction)

        assert tested == [("saved-access", env_file.read_text())]
        saved_lines = set(env_file.read_text().splitlines())
        assert "OURA_ACCESS_TOKEN=saved-access" in saved_lines
        assert "OURA_REFRESH_TOKEN=" in saved_lines
        assert "OURA_ACCESS_TOKEN_EXPIRES_AT=" in saved_lines
        result = json.loads(capsys.readouterr().out.strip().splitlines()[-1])
        assert result["warning"] == "tokens saved but API test failed"
        assert "daily_sleep_records" not in result

    @pytest.mark.parametrize(
        ("callback_path", "expected_error", "browser_message"),
        [
            ("/callback?error=access_denied&state=test-state", "access_denied", "Oura OAuth failed."),
            (
                "/callback?error=invalid_scope&state=test-state&error_description=private",
                "invalid_scope. Check OURA_OAUTH_SCOPES",
                "Check the requested permissions",
            ),
            (
                "/callback?error=invalid_scope&state=wrong-state",
                "state_mismatch",
                "Oura OAuth failed (state mismatch).",
            ),
            (
                "/callback?error=invalid_scope&error=private&state=test-state",
                "authorization_failed",
                "Oura OAuth failed.",
            ),
            ("/callback?code=grant&state=test-state&error=private", "authorization_failed", "Oura OAuth failed."),
            ("/callback?state=test-state", "missing_code", "Oura OAuth failed."),
            ("/callback?code=grant&code=other&state=test-state", "invalid_code", "Oura OAuth failed."),
            ("/callback?code=grant-code", "state_mismatch", "Oura OAuth failed (state mismatch)."),
            (
                "/callback?code=grant-code&state=test-state&state=other",
                "state_mismatch",
                "Oura OAuth failed (state mismatch).",
            ),
            (
                "/callback?code=grant-code&state=wrong-state",
                "state_mismatch",
                "Oura OAuth failed (state mismatch).",
            ),
        ],
    )
    def test_callback_rejects_oauth_errors(self, callback_path, expected_error, browser_message, monkeypatch, capsys):
        from oura_ingest import cli

        monkeypatch.setenv("OURA_CLIENT_ID", "client-id")
        monkeypatch.setenv("OURA_CLIENT_SECRET", "client-secret")
        monkeypatch.setenv("OURA_OAUTH_SCOPES", "daily")
        monkeypatch.delenv("OURA_REDIRECT_URI", raising=False)
        exchange_code = MagicMock(side_effect=AssertionError("Unexpected token exchange"))
        server_factory, interaction = _callback_server([callback_path])
        monkeypatch.setattr(cli.secrets, "token_urlsafe", MagicMock(return_value="test-state"))
        monkeypatch.setattr(cli, "exchange_authorization_code", exchange_code)
        monkeypatch.setattr(cli, "HTTPServer", server_factory)
        monkeypatch.setattr(cli, "OAUTH_TIMEOUT_SECONDS", 2)

        assert cli._run_oauth_setup("unused.env", "127.0.0.1", 8765) == 1
        _assert_callback_completed(interaction)

        exchange_code.assert_not_called()
        assert interaction["responses"][0][0] == 200
        assert browser_message in interaction["responses"][0][1]
        captured = capsys.readouterr()
        assert f"ERROR: {expected_error}" in captured.err
        assert "private" not in captured.err + captured.out + str(interaction["responses"])

    @pytest.mark.parametrize("transport_failure", [False, True])
    def test_callback_reports_token_exchange_error(self, monkeypatch, capsys, transport_failure):
        from oura_ingest import cli
        from oura_ingest.auth import OAuthError

        monkeypatch.setenv("OURA_CLIENT_ID", "client-id")
        monkeypatch.setenv("OURA_CLIENT_SECRET", "client-secret")
        monkeypatch.setenv("OURA_OAUTH_SCOPES", "daily")
        monkeypatch.delenv("OURA_REDIRECT_URI", raising=False)
        update_env_file = MagicMock()
        server_factory, interaction = _callback_server(["/callback?code=used-code&state=test-state"])
        monkeypatch.setattr(cli.secrets, "token_urlsafe", MagicMock(return_value="test-state"))
        failure = RuntimeError("private transport data") if transport_failure else OAuthError("code rejected")
        monkeypatch.setattr(cli, "exchange_authorization_code", MagicMock(side_effect=failure))
        monkeypatch.setattr(cli, "update_env_file", update_env_file)
        monkeypatch.setattr(cli, "HTTPServer", server_factory)
        monkeypatch.setattr(cli, "OAUTH_TIMEOUT_SECONDS", 2)

        assert cli._run_oauth_setup("unused.env", "127.0.0.1", 8765) == 1
        _assert_callback_completed(interaction)

        update_env_file.assert_not_called()
        assert interaction["responses"][0][0] == 200
        assert "Oura OAuth token exchange failed" in interaction["responses"][0][1]
        expected = "OAuth token exchange or storage failed" if transport_failure else "code rejected"
        assert capsys.readouterr().err.strip() == f"ERROR: {expected}"

    def test_setup_flushes_the_link_to_redirected_output_before_waiting(self, monkeypatch):
        from oura_ingest import cli

        monkeypatch.setenv("OURA_CLIENT_ID", "client-id")
        monkeypatch.setenv("OURA_CLIENT_SECRET", "client-secret")
        monkeypatch.delenv("OURA_REDIRECT_URI", raising=False)
        server = MagicMock()
        monkeypatch.setattr(cli, "HTTPServer", MagicMock(return_value=server))
        pipe = io.BytesIO()

        def wait():
            # A reader at the other end of a pipe cannot see Python's text buffer.
            lines = pipe.getvalue().decode().splitlines()
            assert any(line.startswith("https://") for line in lines)
            assert any("http://localhost:8765/callback" in line for line in lines)
            raise KeyboardInterrupt

        server.handle_request.side_effect = wait
        with io.TextIOWrapper(pipe, encoding="utf-8") as output, patch("sys.stdout", output):
            with pytest.raises(KeyboardInterrupt):
                cli._run_oauth_setup("unused.env", "127.0.0.1", 8765)
        server.server_close.assert_called_once_with()

    def test_setup_does_not_offer_an_unreachable_callback(self, monkeypatch, capsys):
        from oura_ingest import cli

        monkeypatch.setenv("OURA_CLIENT_ID", "client-id")
        monkeypatch.setenv("OURA_CLIENT_SECRET", "client-secret")
        monkeypatch.delenv("OURA_REDIRECT_URI", raising=False)
        monkeypatch.setattr(cli, "HTTPServer", MagicMock(side_effect=OSError("cannot bind")))
        assert cli._run_oauth_setup("unused.env", "127.0.0.1", 8765) == 1
        output = capsys.readouterr()
        assert "https://" not in output.out
        assert "8765" in output.err

    def test_oauth_setup_times_out_and_closes_server(self, monkeypatch, capsys):
        from oura_ingest import cli

        monkeypatch.setenv("OURA_CLIENT_ID", "client-id")
        monkeypatch.setenv("OURA_CLIENT_SECRET", "client-secret")
        monkeypatch.setenv("OURA_OAUTH_SCOPES", "daily")
        monkeypatch.delenv("OURA_REDIRECT_URI", raising=False)
        server = MagicMock()
        server_factory = MagicMock(return_value=server)
        monkeypatch.setattr(cli.secrets, "token_urlsafe", MagicMock(return_value="test-state"))
        monkeypatch.setattr(cli, "HTTPServer", server_factory)
        monkeypatch.setattr(cli.time, "time", MagicMock(side_effect=[100.0, 101.0, 701.0]))

        assert cli._run_oauth_setup("unused.env", "0.0.0.0", 8765) == 1

        bound_address, handler_class = server_factory.call_args.args
        assert bound_address == ("0.0.0.0", 8765)
        assert handler_class.__name__ == "OAuthCallbackHandler"
        assert server.timeout == 599.0
        server.handle_request.assert_called_once_with()
        server.server_close.assert_called_once_with()
        assert "ERROR: OAuth setup timed out." in capsys.readouterr().err


class TestOnceFlag:
    @pytest.mark.parametrize("args", [[], ["--once"], ["--check-missing-from", "2020-01-01", "--endpoint", "tag"]])
    def test_interrupt_while_connecting_never_starts_the_client(self, args, monkeypatch):
        from oura_ingest import cli
        from oura_ingest.shutdown import StopRequested

        monkeypatch.setattr("sys.argv", ["cli", *args])
        monkeypatch.setattr(cli.signal, "signal", MagicMock())
        monkeypatch.setattr(cli.cfg, "validate", MagicMock())
        monkeypatch.setattr(cli, "wait_for_db", MagicMock(side_effect=StopRequested))
        monkeypatch.setattr(cli, "OuraClient", MagicMock())
        if args:
            with pytest.raises(SystemExit) as error:
                cli.main()
            assert error.value.code == 1
        else:
            cli.main()
        cli.OuraClient.assert_not_called()

    def test_exits_after_sync(self):
        mock_engine = MagicMock()
        mock_client = MagicMock()

        with (
            patch("sys.argv", ["cli", "--once"]),
            patch("oura_ingest.cli.wait_for_db", return_value=mock_engine),
            patch("oura_ingest.cli.OuraClient", return_value=mock_client),
            patch("oura_ingest.cli.sync_all") as mock_sync,
            patch("oura_ingest.cli.cfg") as mock_cfg,
        ):
            mock_cfg.validate = MagicMock()
            from oura_ingest.cli import main

            main()

        mock_sync.assert_called_once_with(mock_engine, mock_client, only_endpoint=None, backfill_from=None)

    def test_with_endpoint_filter(self):
        mock_engine = MagicMock()
        mock_client = MagicMock()

        with (
            patch("sys.argv", ["cli", "--once", "--endpoint", "daily_sleep"]),
            patch("oura_ingest.cli.wait_for_db", return_value=mock_engine),
            patch("oura_ingest.cli.OuraClient", return_value=mock_client),
            patch("oura_ingest.cli.sync_all") as mock_sync,
            patch("oura_ingest.cli.cfg") as mock_cfg,
        ):
            mock_cfg.validate = MagicMock()
            from oura_ingest.cli import main

            main()

        mock_sync.assert_called_once_with(mock_engine, mock_client, only_endpoint="daily_sleep", backfill_from=None)


class TestBackfill:
    @pytest.fixture
    def run_cli(self, monkeypatch):
        from oura_ingest import cli, ingest
        from sqlalchemy.engine import Connection

        engine, client = MagicMock(), MagicMock()
        engine.connect.return_value.__enter__.return_value = MagicMock(spec=Connection, invalidated=False, closed=False)
        monkeypatch.setattr(cli.cfg, "local_date", lambda: date(2025, 4, 1))
        monkeypatch.setattr(cli.cfg, "validate", MagicMock())
        monkeypatch.setattr(cli, "wait_for_db", MagicMock(return_value=engine))
        monkeypatch.setattr(cli, "OuraClient", MagicMock(return_value=client))
        monkeypatch.setattr(cli, "_run_oauth_setup", MagicMock(return_value=0))
        monkeypatch.setattr(cli.signal, "signal", MagicMock())
        monkeypatch.setattr(cli, "schedule", MagicMock())
        cli.schedule.every.side_effect = AssertionError("Unexpected scheduled sync")
        monkeypatch.setattr(ingest, "_SENTINEL_PATH", MagicMock())

        def run(*args):
            monkeypatch.setattr("sys.argv", ["cli", *args])
            cli.main()

        return run, engine, client

    @pytest.mark.parametrize(
        "options",
        [
            ["--endpoint", "sleep"],
            ["--once"],
            ["--once", "--endpoint", "unknown"],
            ["--once", "--endpoint", "personal_info"],
            ["--once", "--endpoint", "ring_configuration"],
            ["--once", "--endpoint", "sleep", "--endpoint", "daily_sleep"],
            ["--once", "--endpoint", "sleep", "--backfill-from", "2025-01-01"],
            ["--once", "--endpoint", "sleep", "--list-endpoints"],
            ["--once", "--endpoint", "sleep", "--oauth-setup"],
            ["--once", "--endpoint", "sleep", "--env-file", ".env"],
            ["--once", "--endpoint", "sleep", "--oauth-host", "localhost"],
            ["--once", "--endpoint", "sleep", "--oauth-port", "8765"],
        ],
    )
    def test_rejects_invalid_options_before_connecting(self, run_cli, options, capsys):
        from oura_ingest import cli

        run, _, _ = run_cli
        with pytest.raises(SystemExit) as exc:
            run(*options, "--backfill-from", "2025-02-01")
        assert exc.value.code == 2
        assert "--backfill-from" in capsys.readouterr().err
        cli.cfg.validate.assert_not_called()
        cli.wait_for_db.assert_not_called()
        cli.OuraClient.assert_not_called()
        cli._run_oauth_setup.assert_not_called()

    @pytest.mark.parametrize("value", ["2025-02-29", "20250301", "2025-W08-2", "2025-3-1", "2025-04-02"])
    def test_rejects_invalid_or_future_dates(self, run_cli, value):
        from oura_ingest import cli

        run, _, _ = run_cli
        with pytest.raises(SystemExit) as exc:
            run("--once", "--endpoint", "sleep", "--backfill-from", value)
        assert exc.value.code == 2
        cli.wait_for_db.assert_not_called()
        cli.OuraClient.assert_not_called()

    @pytest.mark.parametrize(
        ("endpoint", "cursor", "requested", "expected", "mode"),
        [
            ("sleep", date(2025, 4, 1), "2024-02-29", "2024-02-29", "date"),
            ("daily_cardiovascular_age", date(2025, 2, 9), "2025-04-01", "2025-02-01", "date"),
            ("sleep", None, "2025-03-01", "2024-06-01", "date"),
            ("heartrate", None, "2024-11-01", "2024-11-01", "datetime"),
            ("ring_battery_level", None, "2025-02-01", "2025-01-01", "datetime"),
            ("rest_mode_period", date(2025, 4, 1), "2025-03-01", "2024-06-01", "date"),
        ],
    )
    def test_only_extends_normal_window(self, run_cli, monkeypatch, endpoint, cursor, requested, expected, mode):
        from oura_ingest import cli

        run, engine, client = run_cli
        monkeypatch.setattr(cli.cfg, "HISTORY_START_DATE", "2024-06-01")
        monkeypatch.setattr(cli.cfg, "OVERLAP_DAYS", 8)
        monkeypatch.setattr(cli.cfg, "TIMESERIES_HISTORY_DAYS", 90)
        conn = engine.connect.return_value.__enter__.return_value
        conn.execute.return_value.fetchone.return_value = (cursor,)
        client.fetch_all.return_value = iter(())

        run("--once", "--endpoint", endpoint, "--backfill-from", requested)

        client.fetch_all.assert_called_once_with(
            endpoint, expected, "2025-04-01", query_mode=mode, response_mode="collection"
        )
        assert cli.cfg.HISTORY_START_DATE == "2024-06-01"
        assert cli.cfg.OVERLAP_DAYS == 8
        assert cli.cfg.TIMESERIES_HISTORY_DAYS == 90
        cli.schedule.every.assert_not_called()

    @pytest.mark.parametrize("failure", ["startup", "auth", "fetch", "lock"])
    @pytest.mark.parametrize("backfill", [[], ["--backfill-from", "2025-01-01"]])
    def test_exits_nonzero_on_failure_or_skipped_run(self, run_cli, monkeypatch, failure, backfill):
        from oura_ingest import cli, ingest
        from oura_ingest.auth import OAuthError

        run, engine, client = run_cli
        engine.connect.return_value.__enter__.return_value.execute.return_value.fetchone.return_value = None
        if failure == "startup":
            cli.OuraClient.side_effect = OAuthError("invalid OAuth state")
        elif failure == "auth":
            client.fetch_all.side_effect = OAuthError("invalid grant")
        elif failure == "fetch":
            client.fetch_all.side_effect = ConnectionError("next page unavailable")
        else:
            monkeypatch.setattr(ingest, "_sync_lock", MagicMock())
            ingest._sync_lock.acquire.return_value = False

        with pytest.raises(SystemExit) as exc:
            run("--once", "--endpoint", "sleep", *backfill)
        assert exc.value.code == 1
        cli.schedule.every.assert_not_called()
        ingest._SENTINEL_PATH.touch.assert_not_called()

    @pytest.mark.parametrize(
        "options",
        [
            ["--endpoint", "slep"],
            ["--endpoint", ""],
            ["--endpoint", "sleep", "--endpoint", "daily_sleep"],
            ["--list-endpoints"],
            ["--oauth-setup"],
            ["--env-file", ".env"],
            ["--oauth-port", "8765"],
            ["--oauth-host", "localhost"],
        ],
    )
    def test_once_rejects_ambiguous_or_unknown_targets_before_connecting(self, run_cli, options):
        from oura_ingest import cli

        run, _, _ = run_cli
        with pytest.raises(SystemExit) as exc:
            run("--once", *options)
        assert exc.value.code == 2
        cli.cfg.validate.assert_not_called()
        cli.wait_for_db.assert_not_called()
        cli.OuraClient.assert_not_called()
        cli._run_oauth_setup.assert_not_called()

    def test_once_succeeds_with_an_empty_page(self, run_cli):
        run, engine, client = run_cli
        engine.connect.return_value.__enter__.return_value.execute.return_value.fetchone.return_value = None
        client.fetch_all.return_value = iter(())
        run("--once", "--endpoint", "sleep")
        client.fetch_all.assert_called_once()


class TestOAuthStartup:
    def test_uses_postgres_store_for_persisted_oauth_state(self):
        from oura_ingest import cli

        engine = MagicMock()
        token_store = MagicMock()
        token_provider = MagicMock()
        client = MagicMock()
        mock_cfg = MagicMock()
        mock_cfg.OURA_CLIENT_ID = "client-id"
        mock_cfg.OURA_CLIENT_SECRET = "client-secret"

        with (
            patch("sys.argv", ["cli", "--once"]),
            patch.object(cli, "_load_ingestion_dependencies"),
            patch.object(cli, "wait_for_db", return_value=engine),
            patch.object(cli, "cfg", mock_cfg),
            patch.object(cli, "EnvTokenProvider", return_value=token_provider) as provider_factory,
            patch.object(cli, "OuraClient", return_value=client) as client_factory,
            patch.object(cli, "sync_all") as mock_sync,
            patch("oura_ingest.token_store.PostgresOAuthTokenStore", return_value=token_store) as store_factory,
            patch.object(cli.signal, "signal"),
        ):
            cli.main()

        mock_cfg.validate.assert_called_once_with()
        store_factory.assert_called_once_with(engine, "client-secret")
        provider_factory.assert_called_once_with(config=mock_cfg, token_store=token_store)
        client_factory.assert_called_once_with(token_provider=token_provider)
        mock_sync.assert_called_once_with(engine, client, only_endpoint=None, backfill_from=None)

    def test_once_fails_when_persisted_oauth_state_cannot_initialize(self):
        from oura_ingest import cli
        from oura_ingest.auth import OAuthError

        engine = MagicMock()
        error = OAuthError("persisted token is unreadable")
        mock_cfg = MagicMock()
        mock_cfg.OURA_CLIENT_ID = ""
        mock_cfg.OURA_CLIENT_SECRET = ""
        logger = MagicMock()

        with (
            patch("sys.argv", ["cli", "--once"]),
            patch.object(cli, "_load_ingestion_dependencies"),
            patch.object(cli, "wait_for_db", return_value=engine),
            patch.object(cli, "cfg", mock_cfg),
            patch.object(cli, "EnvTokenProvider", side_effect=error) as provider_factory,
            patch.object(cli, "OuraClient") as client_factory,
            patch.object(cli, "sync_all") as mock_sync,
            patch.object(cli, "log", logger),
            patch.object(cli.signal, "signal"),
        ):
            with pytest.raises(SystemExit) as stopped:
                cli.main()

        assert stopped.value.code == 1
        provider_factory.assert_called_once_with(config=mock_cfg, token_store=None)
        client_factory.assert_not_called()
        mock_sync.assert_not_called()
        logger.critical.assert_called_once_with("Could not initialize persisted OAuth state: %s", error)


class TestShutdown:
    def test_sets_stop_event(self):
        from oura_ingest.cli import _shutdown, _stop

        _stop.clear()
        try:
            _shutdown(signal.SIGTERM, None)
            assert _stop.is_set()
        finally:
            _stop.clear()


def test_token_smoke_test_uses_local_date():
    from oura_ingest import cli

    client = MagicMock()
    client.fetch_all.return_value = iter(())
    with (
        patch.object(cli, "_load_ingestion_dependencies"),
        patch.object(cli, "OuraClient", return_value=client),
        patch.object(cli, "cfg") as mock_cfg,
    ):
        mock_cfg.local_date.return_value = date(2025, 1, 8)

        assert cli._test_token("access-token") == 0

    client.fetch_all.assert_called_once_with("daily_sleep", "2025-01-01", "2025-01-08")


class TestInitialSyncTokenExpired:
    def test_returns_without_scheduling(self):
        from oura_ingest.cli import main
        from oura_ingest.ingest import TokenExpiredError

        with (
            patch("sys.argv", ["cli"]),
            patch("oura_ingest.cli.wait_for_db", return_value=MagicMock()),
            patch("oura_ingest.cli.OuraClient", return_value=MagicMock()),
            patch("oura_ingest.cli.sync_all", side_effect=TokenExpiredError("bad token")),
            patch("oura_ingest.cli.schedule") as mock_sched,
            patch("oura_ingest.cli.cfg") as mock_cfg,
            patch("signal.signal"),
        ):
            mock_cfg.validate = MagicMock()
            main()  # returns cleanly instead of raising

        # Token expiry on the initial sync must abort before scheduling anything.
        mock_sched.every.assert_not_called()


class TestScheduler:
    def test_sets_up_schedule_and_runs_loop(self, caplog):
        from oura_ingest.cli import main
        from oura_ingest.ingest import TokenExpiredError
        from sqlalchemy.exc import OperationalError

        engine, client = MagicMock(), MagicMock()
        fake_stop = MagicMock()
        # Enter the loop body once, then exit on the second check.
        fake_stop.is_set.side_effect = [False, True]
        captured = []

        with (
            patch("sys.argv", ["cli"]),
            patch("oura_ingest.cli.wait_for_db", return_value=engine),
            patch("oura_ingest.cli.OuraClient", return_value=client),
            patch("oura_ingest.cli.sync_all") as mock_sync,
            patch("oura_ingest.cli.cfg") as mock_cfg,
            patch("oura_ingest.cli._stop", fake_stop),
            patch("oura_ingest.cli.schedule") as mock_sched,
            patch("signal.signal"),
        ):
            mock_cfg.validate = MagicMock()
            mock_cfg.SYNC_INTERVAL_MINUTES = 30
            mock_sched.every.return_value.minutes.do.side_effect = lambda fn: captured.append(fn)

            main()

            # Initial sync ran and the periodic job was wired with the configured interval.
            assert mock_sync.call_count == 1
            mock_sched.every.assert_called_once_with(30)
            mock_sched.run_pending.assert_called_once()
            fake_stop.wait.assert_called_once_with(timeout=10)

            # The scheduled job's happy path triggers another sync.
            assert captured, "scheduler callback was not registered"
            job = captured[0]
            job()
            assert mock_sync.call_count == 2

            # A PostgreSQL restart while acquiring the sync lock can fail
            # before the first endpoint even starts. Keep the next run.
            mock_sync.side_effect = [OperationalError(None, None, Exception("connection refused")), True]
            job()
            fake_stop.set.assert_not_called()
            assert "next scheduled sync" in caplog.text
            job()
            assert mock_sync.call_count == 4

            # The scheduled job stops the scheduler when the token expires mid-run.
            mock_sync.side_effect = TokenExpiredError("expired mid-run")
            job()
            fake_stop.set.assert_called_once()


@pytest.mark.parametrize("mode", ["once", "check", "service"])
@pytest.mark.parametrize("stage", ["read", "startup", "write"])
def test_a_database_failure_does_not_print_query_values_or_cancel_later_imports(
    mode, stage, monkeypatch, caplog, capsys
):
    from oura_ingest import cli, reconcile
    from oura_ingest.auth import OAuthStoreUnavailable
    from oura_ingest.db import DatabaseNotReady
    from sqlalchemy.exc import OperationalError

    args = {"once": ["--once"], "check": ["--endpoint", "workout", "--check-missing-from", "2025-01-01"], "service": []}
    monkeypatch.setattr("sys.argv", ["cli", *args[mode]])
    engine, client = MagicMock(), MagicMock()
    stop = MagicMock()
    stop.is_set.return_value = True
    monkeypatch.setattr(cli.signal, "signal", MagicMock())
    monkeypatch.setattr(cli, "_stop", stop)
    monkeypatch.setattr(cli, "cfg", MagicMock(SYNC_INTERVAL_MINUTES=30))
    monkeypatch.setattr(cli.cfg, "local_date", lambda: date(2026, 12, 28))
    monkeypatch.setattr(cli, "wait_for_db", MagicMock(return_value=engine))
    monkeypatch.setattr(cli, "OuraClient", MagicMock(return_value=client))
    monkeypatch.setattr(cli, "EnvTokenProvider", MagicMock())
    monkeypatch.setattr(cli, "schedule", MagicMock())
    sync = MagicMock(return_value=True)
    monkeypatch.setattr(cli, "sync_all", sync)
    monkeypatch.setattr(reconcile, "check_missing", sync)
    private = "private diagnostic"
    if stage == "startup":
        cli.wait_for_db.side_effect = [DatabaseNotReady(private), engine]
    elif stage == "read":
        cli.EnvTokenProvider.side_effect = [OAuthStoreUnavailable("Could not read persisted OAuth state"), MagicMock()]
    else:
        sync.side_effect = [OperationalError("private statement", {}, Exception(private)), True]

    if mode == "service":
        cli.main()
        job = cli.schedule.every.return_value.minutes.do.call_args.args[0]
        job()
        assert sync.call_count == (2 if stage == "write" else 1)
        stop.set.assert_not_called()
        assert "next scheduled sync" in caplog.text
    else:
        with pytest.raises(SystemExit) as stopped:
            cli.main()
        assert stopped.value.code == 1
        cli.schedule.every.assert_not_called()
    assert any(record.levelname == "ERROR" for record in caplog.records)
    assert "oauth-setup" not in caplog.text
    assert private not in caplog.text
    assert "private statement" not in caplog.text
    assert "Traceback" not in caplog.text
    assert not capsys.readouterr().out
