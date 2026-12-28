"""Read-only comparison of stored events with an Oura response, using fictional records only."""

import logging
import os
import time
from datetime import date
from unittest.mock import MagicMock, Mock
from uuid import uuid4

import pytest
import requests
from oura_ingest import auth, cli, ingest, reconcile
from oura_ingest.api_client import OuraClient, RateLimitError
from oura_ingest.auth import OAuthError
from oura_ingest.token_store import PostgresOAuthTokenStore
from sqlalchemy import create_engine, text
from sqlalchemy.exc import OperationalError

TODAY = date(2026, 11, 9)
START = "2026-11-01"
CAVEAT = "Missing means absent from this response, not deleted. Stored records were not changed."


def _event(record_id, day, endpoint="workout"):
    # The free text stands for private content that no output may repeat.
    return {"id": record_id, reconcile.DAY_FIELDS[endpoint]: day, "label": "private-note", "comment": "private-note"}


def _http_error(status):
    response = requests.Response()
    response.status_code = status
    return requests.HTTPError(f"{status} for url: https://example.invalid/?next_token=private-note", response=response)


def _stored(*events):
    """An engine whose lock is free and whose table holds these (id, day) rows."""
    engine = MagicMock()
    guard = engine.connect.return_value.__enter__.return_value
    guard.scalar.return_value = True
    guard.execute.return_value = [(record_id, date.fromisoformat(day)) for record_id, day in events]
    return engine


@pytest.fixture
def check(monkeypatch, tmp_path, capsys, caplog):
    """Run the real CLI and pagination against canned API pages, without any network access."""
    sentinel = tmp_path / "last-sync"
    monkeypatch.setattr(ingest, "_SENTINEL_PATH", sentinel)
    monkeypatch.setattr(ingest.cfg, "local_date", lambda: TODAY)
    monkeypatch.setattr(ingest.cfg, "OURA_CLIENT_ID", "")
    monkeypatch.setattr(ingest.cfg, "validate", lambda: None)
    monkeypatch.setattr(cli.signal, "signal", Mock())
    # Resolve the lazy imports first, so that restoring the patches keeps the real objects.
    cli._load_ingestion_dependencies()
    monkeypatch.setattr(cli, "sync_all", Mock(side_effect=AssertionError("Unexpected import")))
    monkeypatch.setattr(cli, "schedule", Mock(every=Mock(side_effect=AssertionError("Unexpected schedule"))))

    def run(engine, *pages, endpoint="workout", start=START):
        """Return the exit status, printed lines and API parameters. An exception stands for a failed page."""
        responses = [
            page
            if isinstance(page, Exception)
            else Mock(json=Mock(return_value={"data": page, "next_token": f"page-{number}"}))
            for number, page in enumerate(pages, start=1)
        ]
        if responses and not isinstance(pages[-1], Exception):
            responses[-1].json.return_value["next_token"] = None
        client = OuraClient(token="test-token", user_timezone="UTC")
        client._get = Mock(side_effect=responses)
        monkeypatch.setattr(cli, "wait_for_db", Mock(return_value=engine))
        monkeypatch.setattr(cli, "OuraClient", Mock(return_value=client))
        monkeypatch.setattr("sys.argv", ["cli", "--check-missing-from", start, "--endpoint", endpoint])
        capsys.readouterr()
        caplog.clear()
        with pytest.raises(SystemExit) as stopped:
            cli.main()
        printed = capsys.readouterr()
        assert "private-note" not in printed.out + printed.err + caplog.text
        assert "event-" not in printed.out + printed.err + caplog.text
        assert client._get.call_count == len(pages)
        assert not sentinel.exists()
        return stopped.value.code, printed.out.splitlines(), [call.args[1] for call in client._get.call_args_list]

    return run


class TestArguments:
    @pytest.fixture
    def reject(self, monkeypatch, capsys):
        monkeypatch.setattr(ingest.cfg, "local_date", lambda: TODAY)
        for name in ("wait_for_db", "OuraClient", "_run_oauth_setup"):
            monkeypatch.setattr(cli, name, Mock(side_effect=AssertionError("Rejected options must not connect")))

        def run(*args):
            monkeypatch.setattr("sys.argv", ["cli", *args])
            with pytest.raises(SystemExit) as stopped:
                cli.main()
            assert stopped.value.code == 2
            return capsys.readouterr().err

        return run

    @pytest.mark.parametrize(
        "options",
        [
            [],
            ["--endpoint", "sleep_time"],
            ["--endpoint", "daily_sleep"],
            ["--endpoint", "heartrate"],
            ["--endpoint", "unknown"],
            ["--endpoint", "workout", "--endpoint", "session"],
            ["--endpoint", "workout", "--check-missing-from", START],
            ["--endpoint", "workout", "--once"],
            ["--endpoint", "workout", "--once", "--backfill-from", START],
            ["--endpoint", "workout", "--list-endpoints"],
            ["--endpoint", "workout", "--oauth-setup"],
            ["--endpoint", "workout", "--env-file", ".env"],
        ],
    )
    def test_requires_its_own_run_and_one_supported_endpoint(self, reject, options):
        assert "--check-missing-from" in reject("--check-missing-from", START, *options)

    @pytest.mark.parametrize("value", ["", "2026-02-29", "20261101", "2026-11-1", "2026-11-10"])
    def test_rejects_invalid_or_future_dates(self, reject, value):
        assert "--check-missing-from" in reject("--endpoint", "workout", "--check-missing-from", value)


class TestComparison:
    def test_debug_mode_keeps_request_urls_out_of_the_log(self, check, caplog, monkeypatch):
        monkeypatch.setenv("LOG_LEVEL", "DEBUG")
        with caplog.at_level(logging.DEBUG), caplog.at_level(logging.NOTSET, logger="urllib3"):
            assert check(_stored(), [])[0] == 0
            logging.getLogger("urllib3.connectionpool").debug("GET /sleep?next_token=private-token")
            logging.getLogger("oura_ingest").debug("ordinary debug output")
        assert "private-token" not in caplog.text
        assert "ordinary debug output" in caplog.text

    def test_stop_during_final_database_read_prints_no_counts(self, check):
        engine = _stored()

        def interrupt(*args):
            cli._stop.set()
            return [("event-1", TODAY)]

        engine.connect.return_value.__enter__.return_value.execute.side_effect = interrupt
        try:
            status, lines, _ = check(engine, [])
            assert (status, lines) == (1, [])
        finally:
            cli._stop.clear()

    def test_every_stored_event_is_returned_across_pages(self, check):
        engine = _stored(("event-1", START), ("event-2", "2026-11-09"))
        pages = [_event("event-1", START)], [_event("event-2", "2026-11-09"), _event("event-3", "2026-11-09")]
        status, lines, _ = check(engine, *pages)
        assert status == 0
        assert lines == ["workout, 2026-11-01 to 2026-11-09: 2 stored, 0 missing, 0 moved"]

    def test_reports_dates_and_counts_only(self, check):
        engine = _stored(
            ("event-1", "2026-11-03"),
            ("event-2", "2026-11-03"),
            ("event-3", "2026-11-05"),
            ("event-4", "2026-11-07"),
            ("event-5", "2026-11-08"),
        )
        # event-2 is gone, event-3 may have come back as event-6, and event-4 changed date.
        response = [
            _event("event-1", "2026-11-03"),
            _event("event-6", "2026-11-05"),
            _event("event-4", "2026-11-08"),
            _event("event-5", "2026-11-08"),
        ]
        status, lines, _ = check(engine, response)
        # A difference is a result, not a failure.
        assert status == 0
        assert lines == [
            "workout, 2026-11-01 to 2026-11-09: 5 stored, 2 missing, 1 moved",
            "date        stored  returned  missing  moved",
            "2026-11-03       2         1        1      0",
            "2026-11-05       1         1        1      0",
            "2026-11-07       1         0        0      1",
            CAVEAT,
        ]

    @pytest.mark.parametrize("neighbor", ["2026-10-30", "2026-10-31", "2026-11-10", "2026-11-11"])
    @pytest.mark.parametrize("endpoint", reconcile.DAY_FIELDS)
    def test_an_event_moved_just_outside_the_period_is_not_missing(self, check, endpoint, neighbor):
        status, lines, _ = check(
            _stored(("event-1", START)), [_event("event-1", neighbor, endpoint)], endpoint=endpoint
        )
        assert status == 0
        assert lines[0] == f"{endpoint}, 2026-11-01 to 2026-11-09: 1 stored, 0 missing, 1 moved"

    @pytest.mark.parametrize("endpoint", reconcile.DAY_FIELDS)
    def test_requests_extra_days_but_only_examines_the_period(self, check, endpoint):
        engine = _stored()
        status, lines, requested = check(engine, [], endpoint=endpoint)
        assert status == 0
        assert lines == [f"{endpoint}, 2026-11-01 to 2026-11-09: 0 stored, 0 missing, 0 moved"]
        # The client also accounts for the exclusive end date and workouts near midnight.
        workout = endpoint == "workout"
        end = {"sleep": "2026-11-12", "workout": "2026-11-13"}.get(endpoint, "2026-11-11")
        assert requested == [
            {
                "start_date": "2026-10-29" if workout else "2026-10-30",
                "end_date": end,
            }
        ]
        guard = engine.connect.return_value.__enter__.return_value
        assert guard.execute.call_args.args[1] == {"start": date(2026, 11, 1), "end": TODAY}

    def test_an_empty_response_asks_to_check_access(self, check):
        status, lines, _ = check(_stored(("event-1", START)), [])
        assert status == 0
        assert lines[0].endswith("1 stored, 1 missing, 0 moved")
        assert lines[-2].startswith("Oura returned nothing at all")

    def test_sleep_check_compares_identifiers_and_dates_only(self, check):
        # A returned deletion marker still has the same identifier. Import it to change the chart.
        status, lines, _ = check(
            _stored(("event-1", START)),
            [{**_event("event-1", START, "sleep"), "type": "deleted"}],
            endpoint="sleep",
        )
        assert status == 0
        assert lines == ["sleep, 2026-11-01 to 2026-11-09: 1 stored, 0 missing, 0 moved"]


class TestIncompleteCheck:
    def test_rejected_refresh_during_a_manual_check_explains_how_to_wait_for_recovery(self, check, caplog):
        status, lines, _ = check(_stored(("event-1", START)), [], OAuthError("invalid_grant"))
        assert (status, lines) == (1, [])
        assert "invalid_grant" in caplog.text
        assert caplog.text.index("next scheduled sync") < caplog.text.index("make oauth-setup")

    @pytest.mark.parametrize(
        ("failure", "reason"),
        [
            (requests.ConnectionError("private-note"), "ConnectionError"),
            (_http_error(401), "HTTPError 401"),
            (_http_error(403), "HTTPError 403"),
            (RateLimitError(60), "Rate limited, retry after 60s"),
            (OAuthError("OAuth token request failed with HTTP 400"), "OAuth token request failed with HTTP 400"),
            (None, "ValueError"),
        ],
    )
    def test_a_failed_page_prints_no_partial_result(self, check, caplog, failure, reason):
        engine = _stored(("event-1", START), ("event-2", START))
        # None stands for a malformed collection instead of an exception.
        status, lines, _ = check(engine, [_event("event-1", START)], failure or {"message": "private-note"})
        assert (status, lines) == (1, [])
        report = f"[workout] Check incomplete, no result: {reason}"
        if isinstance(failure, OAuthError):
            assert caplog.messages[-2] == report
            assert "next scheduled sync" in caplog.messages[-1]
        else:
            assert caplog.messages[-1] == report
        engine.connect.return_value.__enter__.return_value.execute.assert_not_called()

    @pytest.mark.parametrize("endpoint", reconcile.DAY_FIELDS)
    @pytest.mark.parametrize("damage", ["id", "day"])
    @pytest.mark.parametrize("value", [None, "event-private-note"])
    def test_a_malformed_record_prints_no_partial_result(self, check, endpoint, damage, value):
        if damage == "id" and value:
            value = 12
        record = _event("event-1", START, endpoint)
        record["id" if damage == "id" else reconcile.DAY_FIELDS[endpoint]] = value
        status, lines, _ = check(_stored(("event-1", START)), [record], endpoint=endpoint)
        assert (status, lines) == (1, [])

    def test_a_repeated_page_token_prints_no_partial_result(self, check, monkeypatch):
        page = Mock(json=Mock(return_value={"data": [_event("event-1", START)], "next_token": "again"}))
        monkeypatch.setattr(ingest.cfg, "local_date", lambda: TODAY)
        client = OuraClient(token="test-token", user_timezone="UTC")
        client._get = Mock(return_value=page)
        assert reconcile.check_missing(_stored(("event-1", START)), client, "workout", date(2026, 11, 1)) is False
        assert client._get.call_count == 2

    def test_a_busy_database_is_left_alone(self, check, caplog):
        engine = _stored(("event-1", START))
        engine.connect.return_value.__enter__.return_value.scalar.return_value = False
        assert check(engine) == (1, [], [])
        assert "Another ingestion process" in caplog.text

    def test_losing_the_locked_session_prints_no_result(self, check, caplog):
        engine = _stored()
        lost = OperationalError("SELECT", {"id": "event-1"}, Exception("private-note"))
        engine.connect.return_value.__enter__.return_value.execute.side_effect = lost
        assert check(engine, [])[:2] == (1, [])
        assert caplog.messages[-1].endswith("OperationalError")

    def test_unreadable_oauth_state_fails(self, check, monkeypatch):
        monkeypatch.setattr(cli, "EnvTokenProvider", Mock(side_effect=OAuthError("unreadable")))
        engine = _stored()
        assert check(engine) == (1, [], [])
        engine.connect.assert_not_called()


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="Set TEST_DATABASE_URL for PostgreSQL tests")
class TestRealDb:
    TABLES = (*reconcile.DAY_FIELDS, "sync_log", "sync_history", "oauth_token_state")

    @pytest.fixture
    def engine(self):
        # Shadow every table involved in a private schema, so the public rows stay untouched.
        schema = "test_reconcile"
        url = os.environ["TEST_DATABASE_URL"]
        admin = create_engine(url)
        engine = create_engine(url, connect_args={"options": f"-csearch_path={schema},public"})
        try:
            with admin.begin() as conn:
                conn.execute(text(f"DROP SCHEMA IF EXISTS {schema} CASCADE"))
                conn.execute(text(f"CREATE SCHEMA {schema}"))
                for table in self.TABLES:
                    conn.execute(text(f"CREATE TABLE {schema}.{table} (LIKE public.{table} INCLUDING ALL)"))
            with engine.begin() as conn:
                for endpoint, field in reconcile.DAY_FIELDS.items():
                    conn.execute(
                        text(f"INSERT INTO {endpoint} (id, {field}, updated_at) VALUES (:id, :day, '2000-01-01')"),
                        [
                            {"id": "event-before", "day": "2026-10-31"},
                            {"id": "event-first", "day": START},
                            {"id": "event-moved", "day": "2026-11-04"},
                            {"id": "event-last", "day": "2026-11-09"},
                            {"id": "event-after", "day": "2026-11-10"},
                        ],
                    )
                    conn.execute(
                        text(
                            "INSERT INTO sync_log (endpoint, last_sync_date, updated_at) "
                            "VALUES (:ep, :day, CAST(:day AS date))"
                        ),
                        {"ep": endpoint, "day": "2026-11-02"},
                    )
            yield engine
        finally:
            engine.dispose()
            with admin.begin() as conn:
                conn.execute(text(f"DROP SCHEMA IF EXISTS {schema} CASCADE"))
            admin.dispose()

    def _rows(self, engine):
        with engine.connect() as conn:
            return {table: conn.execute(text(f"SELECT * FROM {table} ORDER BY 1")).all() for table in self.TABLES}

    @pytest.mark.parametrize("endpoint", reconcile.DAY_FIELDS)
    def test_reports_differences_and_changes_nothing(self, check, engine, endpoint):
        before = self._rows(engine)
        status, lines, _ = check(
            engine,
            [_event("event-first", START, endpoint)],
            [_event("event-moved", "2026-11-05", endpoint)],
            endpoint=endpoint,
        )
        assert status == 0
        # The stored events dated just outside the period are absent too, and not examined.
        assert lines == [
            f"{endpoint}, 2026-11-01 to 2026-11-09: 3 stored, 1 missing, 1 moved",
            "date        stored  returned  missing  moved",
            "2026-11-04       1         0        0      1",
            "2026-11-09       1         0        1      0",
            CAVEAT,
        ]
        assert self._rows(engine) == before

    def test_an_interrupted_check_changes_nothing(self, check, engine):
        before = self._rows(engine)
        assert check(engine, [_event("event-first", START)], requests.ConnectionError())[:2] == (1, [])
        assert self._rows(engine) == before

    def test_reissued_sleep_is_visible_without_replacing_either_version(self, check, engine):
        with engine.begin() as conn:
            conn.execute(
                text("""
                INSERT INTO sleep (id, day, type, total_sleep) VALUES
                    ('old', '2026-11-02', 'long_sleep', 25200),
                    ('replacement', '2026-11-02', 'long_sleep', 21600),
                    ('nap', '2026-11-02', 'late_nap', 1800),
                    ('removed', '2026-11-03', 'deleted', 0)
                """)
            )
        before = self._rows(engine)
        status, lines, _ = check(
            engine,
            [{"id": "replacement", "day": "2026-11-02", "type": "long_sleep", "total_sleep_duration": 21600}],
            [
                {"id": "nap", "day": "2026-11-02", "type": "late_nap", "total_sleep_duration": 1800},
                _event("event-first", START, "sleep"),
                _event("event-moved", "2026-11-04", "sleep"),
                _event("event-last", "2026-11-09", "sleep"),
            ],
            endpoint="sleep",
        )
        assert status == 0
        assert lines[0] == "sleep, 2026-11-01 to 2026-11-09: 6 stored, 1 missing, 0 moved"
        assert lines[2] == "2026-11-02       3         2        1      0"
        assert len(lines) == 4
        assert self._rows(engine) == before

    def test_the_session_holding_the_lock_cannot_write(self, engine, monkeypatch):
        attempts = []

        def write(conn, *args):
            with pytest.raises(Exception, match="read-only transaction") as rejected:
                conn.execute(text("DELETE FROM workout"))
            attempts.append(rejected.value)
            return {}

        monkeypatch.setattr(reconcile, "_stored_days", write)
        client = Mock(fetch_all=Mock(return_value=iter(())))
        assert reconcile.check_missing(engine, client, "workout", date(2026, 11, 1)) is True
        assert len(attempts) == 1
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT count(*) FROM workout")) == 5

    def test_excludes_an_import_in_both_directions(self, check, engine):
        skipped = []

        def fetch_during_check(*args):
            skipped.append(ingest.sync_all(engine, Mock(), only_endpoint="workout"))
            return iter(())

        client = Mock(fetch_all=fetch_during_check)
        assert reconcile.check_missing(engine, client, "workout", date(2026, 11, 1)) is True
        assert skipped == [False]

        with engine.connect() as importer:
            assert importer.scalar(text("SELECT pg_try_advisory_lock(hashtext('oura-dashboard.ingestion'))"))
            assert check(engine) == (1, [], [])
            importer.execute(text("SELECT pg_advisory_unlock_all()"))
        # The previous checks released it.
        assert check(engine, [])[0] == 0

    def test_a_lock_lost_during_the_requests_prints_no_result(self, engine, capsys, caplog):
        def lose_the_lock(*args):
            with engine.connect() as conn:
                holders = "SELECT pg_terminate_backend(pid, 5000) FROM pg_locks WHERE locktype = 'advisory' AND granted"
                assert conn.scalars(text(holders)).all() == [True]
            return iter(())

        client = Mock(fetch_all=lose_the_lock)
        assert reconcile.check_missing(engine, client, "workout", date(2026, 11, 1)) is False
        assert capsys.readouterr().out == ""
        assert caplog.messages[-1] == "[workout] Check incomplete, no result: OperationalError"

    def test_a_rotated_oauth_token_is_kept_for_the_importer(self, engine, monkeypatch, capsys):
        app_key = uuid4().hex
        store = PostgresOAuthTokenStore(engine, app_key)
        expired = {"access_token": "old-access", "refresh_token": "old-refresh", "expires_at": 1}
        store.save(expired)
        for name, value in {
            "OURA_TOKEN": "",
            "OURA_CLIENT_ID": "client-id",
            "OURA_CLIENT_SECRET": app_key,
            "OURA_REFRESH_TOKEN": "bootstrap",
            "OURA_ACCESS_TOKEN": "",
            "OURA_ACCESS_TOKEN_EXPIRES_AT": "",
        }.items():
            monkeypatch.setattr(ingest.cfg, name, value)
            monkeypatch.setenv(name, value)
        monkeypatch.setattr(ingest.cfg, "local_date", lambda: TODAY)
        monkeypatch.setattr(cli.signal, "signal", Mock())
        monkeypatch.setattr(cli, "wait_for_db", Mock(return_value=engine))
        cli._load_ingestion_dependencies()
        expires_at = int(time.time()) + 3600
        refresh = Mock(return_value=auth.OAuthToken("new-access", "new-refresh", expires_at))
        monkeypatch.setattr(auth, "refresh_access_token", refresh)
        response = Mock(status_code=200, json=Mock(return_value={"data": []}))
        get = Mock(return_value=response)
        monkeypatch.setattr(requests.Session, "get", get)
        monkeypatch.setattr("sys.argv", ["cli", "--check-missing-from", START, "--endpoint", "session"])
        before = self._rows(engine)

        with pytest.raises(SystemExit) as stopped:
            cli.main()

        assert stopped.value.code == 0
        assert refresh.call_args.kwargs["refresh_token"] == "old-refresh"
        saved = store.load()
        assert (saved["access_token"], saved["refresh_token"]) == ("new-access", "new-refresh")
        assert "-access" not in capsys.readouterr().out
        after = self._rows(engine)
        del before["oauth_token_state"], after["oauth_token_state"]
        assert after == before
