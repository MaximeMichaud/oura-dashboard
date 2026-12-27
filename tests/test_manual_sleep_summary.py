"""Day counts reported by on-demand daily_sleep imports, using fictional measurements only."""

import os
from datetime import date, datetime, timedelta, timezone
from unittest.mock import MagicMock, Mock

import pytest
import requests
from oura_ingest import cli, ingest
from oura_ingest.api_client import OuraClient
from oura_ingest.auth import OAuthError
from oura_ingest.endpoint import simple_endpoint
from oura_ingest.endpoints.sleep import DAILY_SLEEP_ENDPOINT
from sqlalchemy import create_engine, text
from sqlalchemy.exc import OperationalError

TODAY = date(2026, 11, 9)
FIRST_DAY = date(2026, 11, 1)
SLEEP = ("--once", "--endpoint", "daily_sleep")
BACKFILL = (*SLEEP, "--backfill-from", "2026-11-01")


def _night(offset, score=80, **contributors):
    day = (FIRST_DAY + timedelta(days=offset)).isoformat()
    return {"id": f"doc-{offset}", "day": day, "score": score, "contributors": {"deep_sleep": 70, **contributors}}


WEEK = [_night(offset) for offset in range(7)]


def _summaries(caplog):
    return [
        record.getMessage().removeprefix("[daily_sleep] ")
        for record in caplog.records
        if record.getMessage().endswith(" unchanged")
    ]


@pytest.fixture
def run_cli(monkeypatch, tmp_path, caplog):
    """Run the real CLI and pagination against canned API pages, without any network access."""
    monkeypatch.setattr(ingest, "_SENTINEL_PATH", tmp_path / "last-sync")
    monkeypatch.setattr(ingest.cfg, "local_date", lambda: TODAY)
    monkeypatch.setattr(ingest.cfg, "HISTORY_START_DATE", "2026-11-01")
    monkeypatch.setattr(ingest.cfg, "OVERLAP_DAYS", 8)
    monkeypatch.setattr(ingest.cfg, "OURA_CLIENT_ID", "")
    monkeypatch.setattr(ingest.cfg, "validate", lambda: None)
    monkeypatch.setattr(cli.signal, "signal", Mock())
    # Resolve the lazy imports first, so that restoring the patches keeps the real objects.
    cli._load_ingestion_dependencies()
    caplog.set_level("INFO")

    def run(engine, *pages, args=SLEEP, expected_error=False):
        """Import the pages in order. An exception stands for a page that could not be fetched."""
        responses = [
            page
            if isinstance(page, Exception)
            else Mock(json=Mock(return_value={"data": page, "next_token": f"page-{number}"}))
            for number, page in enumerate(pages, start=1)
        ]
        if not isinstance(pages[-1], Exception):
            responses[-1].json.return_value["next_token"] = None
        client = OuraClient(token="test-token", user_timezone="UTC")
        client._get = Mock(side_effect=responses)
        monkeypatch.setattr(cli, "wait_for_db", Mock(return_value=engine))
        monkeypatch.setattr(cli, "OuraClient", Mock(return_value=client))
        monkeypatch.setattr("sys.argv", ["cli", *args])
        caplog.clear()
        if expected_error:
            with pytest.raises(SystemExit) as stopped:
                cli.main()
            assert stopped.value.code == 1
        else:
            cli.main()
        assert client._get.call_count == len(pages)
        return _summaries(caplog)

    return run


@pytest.fixture
def stored(monkeypatch):
    """Replace the daily_sleep reads and writes with a dictionary, for tests without PostgreSQL."""
    days = {}
    clock = iter(range(1_000_000))

    def upsert(engine, table, pk, rows):
        written_at = next(clock)
        for row in rows:
            days[row[pk]] = (written_at, {**row})
        return len(rows)

    monkeypatch.setattr(ingest, "_upsert_batch", upsert)
    monkeypatch.setattr(ingest, "_read_days", lambda engine, ep: dict(days))
    monkeypatch.setattr(ingest, "_get_start_date", lambda *args: "2026-11-01")
    return days


class TestCountDays:
    EARLIER = datetime(2026, 11, 8, tzinfo=timezone.utc)
    LATER = datetime(2026, 11, 9, tzinfo=timezone.utc)

    def test_a_new_write_time_alone_is_not_a_change(self):
        before = {FIRST_DAY: (self.EARLIER, {"score": 80})}
        after = {FIRST_DAY: (self.LATER, {"score": 80})}
        assert ingest._count_days(before, after) == (0, 0, 1)

    def test_days_outside_the_import_are_not_counted(self):
        before = {FIRST_DAY: (self.EARLIER, {"score": 80})}
        after = {**before, TODAY: (self.LATER, {"score": 80})}
        assert ingest._count_days(before, after) == (1, 0, 0)

    @pytest.mark.parametrize(("previous", "current"), [(None, 0), (0, None), (80, 81)])
    def test_missing_values_differ_from_zero(self, previous, current):
        before = {FIRST_DAY: (self.EARLIER, {"score": 80, "contributors_timing": previous})}
        after = {FIRST_DAY: (self.LATER, {"score": 80, "contributors_timing": current})}
        assert ingest._count_days(before, after) == (0, 1, 0)

    def test_empty_import(self):
        assert ingest._count_days({}, {}) == (0, 0, 0)


class TestManualImport:
    @pytest.mark.parametrize("args", [SLEEP, BACKFILL])
    def test_replayed_then_corrected_week(self, run_cli, stored, args, caplog):
        engine = MagicMock()
        assert run_cli(engine, WEEK[:4], WEEK[4:], args=args) == ["Days: 7 added, 0 changed, 0 unchanged"]
        assert run_cli(engine, WEEK, args=args) == ["Days: 0 added, 0 changed, 7 unchanged"]

        corrected = [_night(0, score=93), *WEEK[1:], _night(7, score=97)]
        assert run_cli(engine, corrected[:3], corrected[3:], args=args) == ["Days: 1 added, 1 changed, 6 unchanged"]
        # The regular counter still covers every imported row.
        assert "[daily_sleep] Upserted 8 records" in caplog.text
        assert "93" not in _summaries(caplog)[0] and "97" not in _summaries(caplog)[0]

    def test_a_day_repeated_across_pages_counts_once_with_its_final_values(self, run_cli, stored, monkeypatch):
        monkeypatch.setattr(ingest, "BATCH_SIZE", 2)
        engine = MagicMock()
        run_cli(engine, WEEK)
        pages = [_night(0, score=60), _night(1, score=60)], [_night(0), _night(1, score=61), _night(1, score=62)]
        assert run_cli(engine, *pages) == ["Days: 0 added, 1 changed, 1 unchanged"]

    def test_failed_page_reports_only_the_saved_days(self, run_cli, stored, monkeypatch, caplog):
        monkeypatch.setattr(ingest, "BATCH_SIZE", 2)
        failure = requests.ConnectionError("next page unavailable")
        assert run_cli(MagicMock(), WEEK[:3], failure, expected_error=True) == [
            "Incomplete import, days saved: 3 added, 0 changed, 0 unchanged"
        ]
        assert "[daily_sleep] Sync failed" in caplog.text

    def test_invalid_record_marks_the_summary_as_incomplete(self, run_cli, stored):
        assert run_cli(MagicMock(), [*WEEK[:2], {"score": 80}], expected_error=True) == [
            "Incomplete import, days saved: 2 added, 0 changed, 0 unchanged"
        ]

    def test_failed_backfill_still_exits_with_an_error(self, run_cli, stored, caplog):
        with pytest.raises(SystemExit) as stopped:
            run_cli(MagicMock(), WEEK[:3], requests.ConnectionError("next page unavailable"), args=BACKFILL)
        assert stopped.value.code == 1
        assert _summaries(caplog) == ["Incomplete import, days saved: 3 added, 0 changed, 0 unchanged"]

    def test_authentication_failure_still_stops_the_import(self, stored, caplog):
        client = Mock()
        client.fetch_all.side_effect = OAuthError("invalid_grant")
        caplog.set_level("INFO")
        with pytest.raises(ingest.TokenExpiredError):
            ingest.sync_all(MagicMock(), client, only_endpoint="daily_sleep")
        assert _summaries(caplog) == ["Incomplete import, days saved: 0 added, 0 changed, 0 unchanged"]

    def test_skipped_import_has_no_summary(self, stored, caplog):
        caplog.set_level("INFO")
        with ingest._sync_lock:
            assert not ingest.sync_all(MagicMock(), Mock(), only_endpoint="daily_sleep")
        assert "already in progress" in caplog.text
        assert _summaries(caplog) == []

    @pytest.mark.parametrize("failing_read", [1, 2])
    def test_unreadable_days_never_fail_the_import(self, monkeypatch, tmp_path, caplog, failing_read):
        connections = [MagicMock(), MagicMock()]
        for connection in connections:
            connection.__enter__.return_value.execute.return_value.mappings.return_value.all.return_value = []
        connections[failing_read - 1].__enter__.side_effect = OperationalError(None, None, Exception("read failed"))
        reader = Mock(connect=Mock(side_effect=connections))
        read_days = ingest._read_days
        monkeypatch.setattr(ingest, "_read_days", lambda engine, ep: read_days(reader, ep))
        monkeypatch.setattr(ingest, "sync_endpoint", Mock(return_value=7))
        monkeypatch.setattr(ingest, "_SENTINEL_PATH", tmp_path / "last-sync")
        caplog.set_level("INFO")

        assert ingest.sync_all(MagicMock(), Mock(), only_endpoint="daily_sleep")
        assert "skipping the day summary" in caplog.text
        assert _summaries(caplog) == []

    def test_other_endpoints_are_not_compared(self, monkeypatch, tmp_path):
        endpoints = [simple_endpoint("daily_stress", "day", dict), DAILY_SLEEP_ENDPOINT]
        read = Mock(return_value={})
        monkeypatch.setattr(ingest, "ALL_ENDPOINTS", endpoints)
        monkeypatch.setattr(ingest, "_read_days", read)
        monkeypatch.setattr(ingest, "sync_endpoint", Mock(return_value=0))
        monkeypatch.setattr(ingest, "_SENTINEL_PATH", tmp_path / "last-sync")
        assert ingest.sync_all(MagicMock(), Mock())
        assert [call.args[1] for call in read.call_args_list] == [DAILY_SLEEP_ENDPOINT] * 2


class TestScheduledImport:
    def test_scheduled_sync_reads_and_logs_nothing_more(self, monkeypatch, tmp_path, caplog):
        read = Mock()
        monkeypatch.setattr(ingest, "_read_days", read)
        monkeypatch.setattr(ingest, "sync_endpoint", Mock(return_value=9))
        monkeypatch.setattr(ingest, "_SENTINEL_PATH", tmp_path / "last-sync")
        caplog.set_level("INFO")
        assert ingest.sync_all(MagicMock(), Mock(), only_endpoint="daily_sleep", scheduled=True)
        read.assert_not_called()
        assert _summaries(caplog) == []

    def test_service_marks_its_initial_and_periodic_syncs_as_scheduled(self, monkeypatch):
        sync, schedule, stop = Mock(return_value=True), MagicMock(), Mock()
        stop.is_set.side_effect = [False, True]
        cli._load_ingestion_dependencies()
        for name, value in {"sync_all": sync, "schedule": schedule, "_stop": stop}.items():
            monkeypatch.setattr(cli, name, value)
        monkeypatch.setattr(cli, "wait_for_db", Mock())
        monkeypatch.setattr(cli, "OuraClient", Mock())
        monkeypatch.setattr(cli.signal, "signal", Mock())
        monkeypatch.setattr(cli.cfg, "validate", lambda: None)
        monkeypatch.setattr(cli.cfg, "OURA_CLIENT_ID", "")
        monkeypatch.setattr("sys.argv", ["cli"])

        cli.main()
        periodic_job = schedule.every.return_value.minutes.do.call_args.args[0]
        periodic_job()
        assert [call.kwargs["scheduled"] for call in sync.call_args_list] == [True, True]


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="Set TEST_DATABASE_URL for PostgreSQL tests")
class TestManualImportRealDb:
    """The same imports through the production UPSERT, against a real PostgreSQL."""

    @pytest.fixture
    def engine(self):
        # Shadow the three written tables in a private schema. The public rows, including the
        # daily_sleep cursor, stay untouched, and sleep_primary still resolves for its refresh.
        schema = "test_manual_sleep_summary"
        url = os.environ["TEST_DATABASE_URL"]
        admin = create_engine(url)
        engine = create_engine(url, connect_args={"options": f"-csearch_path={schema},public"})
        try:
            with admin.begin() as conn:
                conn.execute(text(f"DROP SCHEMA IF EXISTS {schema} CASCADE"))
                conn.execute(text(f"CREATE SCHEMA {schema}"))
                for table in ("daily_sleep", "sync_log", "sync_history"):
                    conn.execute(text(f"CREATE TABLE {schema}.{table} (LIKE public.{table} INCLUDING ALL)"))
            yield engine
        finally:
            engine.dispose()
            with admin.begin() as conn:
                conn.execute(text(f"DROP SCHEMA IF EXISTS {schema} CASCADE"))
            admin.dispose()

    @staticmethod
    def _history(engine):
        with engine.connect() as conn:
            rows = conn.execute(text("SELECT status, record_count FROM sync_history ORDER BY id")).all()
        return [tuple(row) for row in rows]

    @pytest.mark.parametrize("args", [SLEEP, BACKFILL])
    def test_replayed_then_corrected_week(self, run_cli, engine, args):
        assert run_cli(engine, WEEK[:4], WEEK[4:], args=args) == ["Days: 7 added, 0 changed, 0 unchanged"]
        with engine.begin() as conn:
            conn.execute(text("UPDATE daily_sleep SET updated_at = '2000-01-01T00:00:00Z'"))
        assert run_cli(engine, WEEK, args=args) == ["Days: 0 added, 0 changed, 7 unchanged"]
        with engine.connect() as conn:
            refreshed = text("SELECT count(*) FROM daily_sleep WHERE updated_at > '2000-01-01T00:00:00Z'")
            assert conn.scalar(refreshed) == 7

        corrected = [_night(0, score=93), *WEEK[1:], _night(7)]
        assert run_cli(engine, corrected[:3], corrected[3:], args=args) == ["Days: 1 added, 1 changed, 6 unchanged"]
        # The stored counters keep covering every imported row.
        assert self._history(engine) == [("success", 7), ("success", 7), ("success", 8)]
        with engine.connect() as conn:
            assert conn.scalar(text("SELECT record_count FROM sync_log WHERE endpoint = 'daily_sleep'")) == 8

    def test_stored_values_are_compared_rather_than_their_api_form(self, run_cli, engine):
        run_cli(engine, [_night(0), _night(1), _night(2, timing=None)])
        replayed = [_night(0, score=80.0), _night(1, deep_sleep=None), _night(2, timing=0)]
        assert run_cli(engine, replayed) == ["Days: 0 added, 2 changed, 1 unchanged"]

    @pytest.mark.parametrize("batch_size", [2, 500])
    def test_a_day_repeated_across_pages_counts_once(self, run_cli, engine, monkeypatch, batch_size):
        # Repeated days span two statements, or share one and reach the row-by-row fallback.
        monkeypatch.setattr(ingest, "BATCH_SIZE", batch_size)
        run_cli(engine, WEEK)
        pages = [_night(0, score=60), _night(1, score=60)], [_night(0), _night(1, score=61), _night(1, score=62)]
        assert run_cli(engine, *pages) == ["Days: 0 added, 1 changed, 1 unchanged"]
        assert self._history(engine)[-1] == ("success", 5)

    def test_rejected_batch_is_left_out_of_the_summary(self, run_cli, engine, monkeypatch, caplog):
        monkeypatch.setattr(ingest, "BATCH_SIZE", 2)
        run_cli(engine, WEEK[:3])
        # A score of 101 breaks a table constraint, which rolls back both rows of its batch.
        pages = [_night(0, score=81), _night(1)], [_night(2, score=82), _night(3, score=101)]
        assert run_cli(engine, *pages, expected_error=True) == [
            "Incomplete import, days saved: 0 added, 1 changed, 1 unchanged"
        ]
        assert self._history(engine) == [("success", 3), ("error", 2)]
        with engine.connect() as conn:
            assert conn.scalars(text("SELECT score FROM daily_sleep ORDER BY day")).all() == [81, 80, 80]
            # Neither PostgreSQL's rejected row nor the full batch of parameters belongs in logs.
            message = conn.scalar(text("SELECT last_error FROM sync_log WHERE endpoint='daily_sleep'"))
            recorded = conn.scalar(text("SELECT error_message FROM sync_history WHERE status='error'"))
            assert message == recorded == "Database write failed (IntegrityError, SQLSTATE 23514)"
            assert message in caplog.text
            assert all(value not in caplog.text for value in ("parameters:", "Failing row", "score=101"))

    def test_interrupted_import_then_retry(self, run_cli, engine, monkeypatch):
        monkeypatch.setattr(ingest, "BATCH_SIZE", 2)
        failure = requests.ConnectionError("next page unavailable")
        assert run_cli(engine, WEEK[:3], failure, expected_error=True) == [
            "Incomplete import, days saved: 3 added, 0 changed, 0 unchanged"
        ]
        assert run_cli(engine, WEEK) == ["Days: 4 added, 0 changed, 3 unchanged"]
