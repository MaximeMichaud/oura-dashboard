"""Tests for oura_ingest.ingest (tasks 21, 23, 25, 27)."""

import os
from datetime import date, timedelta
from unittest.mock import ANY, MagicMock, Mock, patch

import pytest
import requests
from oura_ingest.auth import OAuthError
from oura_ingest.ingest import _validate_ident


def _engine_with_begin():
    """A MagicMock engine whose .begin() acts as a context manager yielding a conn."""
    engine = MagicMock()
    conn = MagicMock()
    engine.begin.return_value.__enter__ = Mock(return_value=conn)
    engine.begin.return_value.__exit__ = Mock(return_value=False)
    return engine, conn


# --- Task 21: _validate_ident tests ---


class TestValidateIdent:
    def test_valid_simple(self):
        assert _validate_ident("daily_sleep") == "daily_sleep"

    def test_valid_with_numbers(self):
        assert _validate_ident("sleep2") == "sleep2"

    def test_valid_underscore_prefix(self):
        assert _validate_ident("_private") == "_private"

    def test_invalid_space(self):
        with pytest.raises(ValueError, match="Invalid SQL identifier"):
            _validate_ident("daily sleep")

    def test_invalid_semicolon(self):
        with pytest.raises(ValueError):
            _validate_ident("daily_sleep; DROP TABLE sleep;--")

    def test_invalid_dash(self):
        with pytest.raises(ValueError):
            _validate_ident("daily-sleep")

    def test_invalid_uppercase(self):
        with pytest.raises(ValueError):
            _validate_ident("Daily_Sleep")

    def test_sql_injection(self):
        with pytest.raises(ValueError):
            _validate_ident("'; DROP TABLE users; --")

    def test_empty_string(self):
        with pytest.raises(ValueError):
            _validate_ident("")

    def test_starts_with_number(self):
        with pytest.raises(ValueError):
            _validate_ident("2table")


# --- Task 23: _get_start_date tests ---


class TestGetStartDate:
    def test_no_sync_log_row(self):
        """When no sync_log entry exists, return HISTORY_START_DATE."""
        engine = MagicMock()
        conn = MagicMock()
        engine.connect.return_value.__enter__ = Mock(return_value=conn)
        engine.connect.return_value.__exit__ = Mock(return_value=False)
        conn.execute.return_value.fetchone.return_value = None

        env_backup = os.environ.copy()
        os.environ["HISTORY_START_DATE"] = "2021-06-01"
        try:
            from oura_ingest.config import Config

            with patch("oura_ingest.ingest.cfg", Config()):
                from oura_ingest.ingest import _get_start_date

                result = _get_start_date(engine, "daily_sleep")
                assert result == "2021-06-01"
        finally:
            os.environ.clear()
            os.environ.update(env_backup)

    def test_with_sync_log_row(self):
        """When sync_log has a row, return last_sync_date - OVERLAP_DAYS."""
        engine = MagicMock()
        conn = MagicMock()
        engine.connect.return_value.__enter__ = Mock(return_value=conn)
        engine.connect.return_value.__exit__ = Mock(return_value=False)
        last_sync = date(2025, 1, 15)
        conn.execute.return_value.fetchone.return_value = (last_sync,)

        env_backup = os.environ.copy()
        os.environ["OVERLAP_DAYS"] = "3"
        try:
            from oura_ingest.config import Config

            with patch("oura_ingest.ingest.cfg", Config()):
                from oura_ingest.ingest import _get_start_date

                result = _get_start_date(engine, "daily_sleep")
                expected = (last_sync - timedelta(days=3)).isoformat()
                assert result == expected
        finally:
            os.environ.clear()
            os.environ.update(env_backup)

    def test_with_null_last_sync_date(self):
        """When sync_log row exists but last_sync_date is NULL, use HISTORY_START_DATE."""
        engine = MagicMock()
        conn = MagicMock()
        engine.connect.return_value.__enter__ = Mock(return_value=conn)
        engine.connect.return_value.__exit__ = Mock(return_value=False)
        conn.execute.return_value.fetchone.return_value = (None,)

        env_backup = os.environ.copy()
        os.environ["HISTORY_START_DATE"] = "2022-01-01"
        try:
            from oura_ingest.config import Config

            with patch("oura_ingest.ingest.cfg", Config()):
                from oura_ingest.ingest import _get_start_date

                result = _get_start_date(engine, "daily_sleep")
                assert result == "2022-01-01"
        finally:
            os.environ.clear()
            os.environ.update(env_backup)

    def test_always_full_sync_ignores_sync_log(self):
        engine = MagicMock()

        from oura_ingest.ingest import _get_start_date

        result = _get_start_date(engine, "rest_mode_period", always_full_sync=True)

        assert result == "2020-01-01"
        engine.connect.assert_not_called()


# --- Task 25: sync_endpoint transform error handling ---


class TestSyncEndpointTransformErrors:
    def test_combined_days_survive_a_bad_document_without_advancing_the_cursor(self):
        from oura_ingest.endpoints.cardiovascular import DAILY_CARDIOVASCULAR_AGE_ENDPOINT as ep
        from oura_ingest.ingest import TransformError, sync_endpoint

        client = Mock()
        client.fetch_all.return_value = iter(
            [
                {"day": "2026-10-01", "vascular_age": 42, "pulse_wave_velocity": 6.2},
                {"vascular_age": 39},  # Missing day.
                {"day": None, "vascular_age": 39},
                {"day": "2026-02-30", "vascular_age": 39},
                {"day": "2026-10-02", "vascular_age": 41, "version": "v1"},
                {"day": "2026-10-01", "vascular_age": 42, "pulse_wave_velocity": 6.7},
            ]
        )
        with (
            patch("oura_ingest.ingest._get_start_date", return_value="2026-10-01"),
            patch("oura_ingest.ingest._upsert_batch", return_value=2) as upsert,
            patch("oura_ingest.ingest._update_sync_log") as cursor,
            pytest.raises(TransformError) as caught,
        ):
            sync_endpoint(Mock(), client, ep)
        assert caught.value.failed_count == 3
        assert caught.value.record_count == 2
        assert upsert.call_args.args[3] == [
            {"day": "2026-10-01", "vascular_age": 42, "pulse_wave_velocity": None, "algorithm_version": None},
            {"day": "2026-10-02", "vascular_age": 41, "pulse_wave_velocity": None, "algorithm_version": "v1"},
        ]
        cursor.assert_not_called()

    def test_combined_days_are_not_written_when_an_unread_page_may_contain_conflicts(self):
        from oura_ingest.endpoints.cardiovascular import DAILY_CARDIOVASCULAR_AGE_ENDPOINT as ep
        from oura_ingest.ingest import sync_endpoint

        def interrupted():
            yield {"day": "2026-10-01", "vascular_age": 42}
            raise requests.ConnectionError("next page unavailable")

        client = Mock()
        client.fetch_all.return_value = interrupted()
        with (
            patch("oura_ingest.ingest._get_start_date", return_value="2026-10-01"),
            patch("oura_ingest.ingest._upsert_batch") as upsert,
            patch("oura_ingest.ingest._update_sync_log") as cursor,
            pytest.raises(requests.ConnectionError),
        ):
            sync_endpoint(Mock(), client, ep)
        upsert.assert_not_called()
        cursor.assert_not_called()

    def test_processes_good_records_then_fails_without_advancing_cursor(self, caplog):
        """Good records are committed, but any bad transform fails the endpoint."""
        from oura_ingest.endpoint import Endpoint
        from oura_ingest.ingest import TransformError, sync_endpoint

        call_count = 0

        def transform(rec):
            nonlocal call_count
            call_count += 1
            if rec.get("bad"):
                raise ValueError("bad record")
            return {"day": rec["day"], "score": rec.get("score", 0)}

        ep = Endpoint(
            name="test_ep",
            api_path="test_ep",
            table="test_ep",
            pk="day",
            transform=transform,
        )

        records = [
            {"day": "2025-01-01", "score": 85},
            {"day": "2025-01-02", "bad": True},
            {"day": "2025-01-03", "score": 90},
        ]

        mock_client = MagicMock()
        mock_client.fetch_all.return_value = iter(records)

        mock_engine = MagicMock()
        conn = MagicMock()
        mock_engine.connect.return_value.__enter__ = Mock(return_value=conn)
        mock_engine.connect.return_value.__exit__ = Mock(return_value=False)
        conn.execute.return_value.fetchone.return_value = None

        with (
            patch("oura_ingest.ingest._upsert_batch", return_value=2) as mock_upsert,
            patch("oura_ingest.ingest._update_sync_log") as mock_sync_log,
            patch("oura_ingest.ingest._record_sync_history") as mock_history,
            caplog.at_level("WARNING"),
        ):
            with pytest.raises(TransformError) as exc_info:
                sync_endpoint(mock_engine, mock_client, ep)

        # _upsert_batch called with 2 good records (bad one skipped)
        assert mock_upsert.call_count == 1
        upsert_rows = mock_upsert.call_args[0][3]
        assert len(upsert_rows) == 2
        assert upsert_rows[0]["day"] == "2025-01-01"
        assert upsert_rows[1]["day"] == "2025-01-03"
        assert exc_info.value.failed_count == 1
        assert exc_info.value.record_count == 2

        # transform was called 3 times
        assert call_count == 3

        # Warning logged for bad record
        assert any("Transform error" in r.message for r in caplog.records)
        mock_sync_log.assert_not_called()
        mock_history.assert_not_called()


def test_full_sync_does_not_report_an_incremental_gap(caplog):
    from oura_ingest.endpoint import Endpoint
    from oura_ingest.ingest import sync_endpoint

    ep = Endpoint(
        name="full_sync",
        api_path="full_sync",
        table="full_sync",
        pk="id",
        transform=lambda record: record,
        always_full_sync=True,
    )
    engine = MagicMock()
    client = MagicMock()
    client.fetch_all.return_value = iter(())

    with (
        patch("oura_ingest.ingest._upsert_batch"),
        patch("oura_ingest.ingest._update_sync_log"),
        patch("oura_ingest.ingest._record_sync_history"),
    ):
        sync_endpoint(engine, client, ep)

    assert "Sync gap" not in caplog.text


@pytest.mark.parametrize("overlap", [0, 3, 8, 14])
@pytest.mark.parametrize("elapsed", [None, 0, 3, 4, 12])
def test_gap_warning_counts_only_days_since_a_success(monkeypatch, caplog, elapsed, overlap):
    from oura_ingest import ingest
    from oura_ingest.endpoints.sleep import DAILY_SLEEP_ENDPOINT

    today = date(2027, 1, 1)
    last = today - timedelta(days=elapsed) if elapsed is not None else None
    engine = MagicMock()
    conn = engine.connect.return_value.__enter__.return_value
    conn.execute.return_value.fetchone.return_value = (last,)
    client = Mock()
    client.fetch_all.return_value = iter(())
    monkeypatch.setattr(ingest.cfg, "local_date", lambda: today)
    monkeypatch.setattr(ingest.cfg, "OVERLAP_DAYS", overlap)
    monkeypatch.setattr(ingest.cfg, "HISTORY_START_DATE", "2020-01-01")
    # A long manual backfill is not evidence of a long interruption either.
    ingest.sync_endpoint(engine, client, DAILY_SLEEP_ENDPOINT, backfill_from=date(2025, 1, 1))
    warnings = [message for message in caplog.messages if "Sync gap" in message]
    expected = [f"[daily_sleep] Sync gap: {elapsed} days behind"] if elapsed and elapsed > 3 else []
    assert warnings == expected
    assert client.fetch_all.call_args.args[1:3] == ("2025-01-01" if last else "2020-01-01", "2027-01-01")


def test_sync_endpoint_uses_local_date_for_window_and_cursor():
    from oura_ingest.endpoint import Endpoint
    from oura_ingest.ingest import sync_endpoint

    ep = Endpoint(
        name="local_window",
        api_path="local_window",
        table="local_window",
        pk="day",
        transform=lambda record: record,
        initial_history_days=7,
    )
    engine = MagicMock()
    conn = MagicMock()
    engine.connect.return_value.__enter__ = Mock(return_value=conn)
    engine.connect.return_value.__exit__ = Mock(return_value=False)
    conn.execute.return_value.fetchone.return_value = None
    client = MagicMock()
    client.fetch_all.return_value = iter(())

    with (
        patch("oura_ingest.ingest.cfg") as mock_cfg,
        patch("oura_ingest.ingest._update_sync_log") as mock_sync_log,
        patch("oura_ingest.ingest._record_sync_history"),
    ):
        mock_cfg.local_date.return_value = date(2025, 1, 8)
        mock_cfg.HISTORY_START_DATE = "2020-01-01"
        mock_cfg.OVERLAP_DAYS = 8

        sync_endpoint(engine, client, ep)

    client.fetch_all.assert_called_once_with(
        "local_window",
        "2025-01-01",
        "2025-01-08",
        query_mode="date",
        response_mode="collection",
    )
    mock_sync_log.assert_called_once_with(
        engine.begin.return_value.__enter__.return_value, "local_window", 0, date(2025, 1, 8)
    )


def test_sync_endpoint_uses_configured_timeseries_history_window():
    from oura_ingest.endpoint import Endpoint
    from oura_ingest.ingest import sync_endpoint

    ep = Endpoint(
        name="heartrate",
        api_path="heartrate",
        table="heartrate",
        pk="timestamp",
        transform=lambda record: record,
        initial_history_days=-1,
        query_mode="datetime",
    )
    engine = MagicMock()
    conn = MagicMock()
    engine.connect.return_value.__enter__ = Mock(return_value=conn)
    engine.connect.return_value.__exit__ = Mock(return_value=False)
    conn.execute.return_value.fetchone.return_value = None
    client = MagicMock()
    client.fetch_all.return_value = iter(())

    with (
        patch("oura_ingest.ingest.cfg") as mock_cfg,
        patch("oura_ingest.ingest._update_sync_log"),
        patch("oura_ingest.ingest._record_sync_history"),
    ):
        mock_cfg.local_date.return_value = date(2025, 4, 1)
        mock_cfg.HISTORY_START_DATE = "2020-01-01"
        mock_cfg.OVERLAP_DAYS = 8
        mock_cfg.TIMESERIES_HISTORY_DAYS = 90

        sync_endpoint(engine, client, ep)

    client.fetch_all.assert_called_once_with(
        "heartrate",
        "2025-01-01",
        "2025-04-01",
        query_mode="datetime",
        response_mode="collection",
    )


# --- Task 27: sync_log and sync_history tests ---


class TestUpdateSyncLog:
    def test_successful_sync_writes_sync_log(self):
        """_update_sync_log executes an UPSERT with correct params."""
        from oura_ingest.ingest import _update_sync_log

        conn = MagicMock()
        _update_sync_log(conn, "daily_sleep", 42, date(2025, 1, 16))

        conn.execute.assert_called_once()
        params = conn.execute.call_args[0][1]
        assert params["ep"] == "daily_sleep"
        assert params["c"] == 42
        assert params["d"] == "2025-01-16"

    def test_sync_log_clears_error_fields(self):
        """The SQL should set last_error=NULL and consecutive_failures=0."""
        from oura_ingest.ingest import _update_sync_log

        conn = MagicMock()
        _update_sync_log(conn, "daily_sleep", 10)

        sql_str = str(conn.execute.call_args[0][0])
        assert "last_error" in sql_str
        assert "consecutive_failures" in sql_str


class TestRecordSyncFailure:
    def test_failure_records_error(self):
        """_record_sync_failure writes error message to sync_log."""
        from oura_ingest.ingest import _record_sync_failure

        engine = MagicMock()
        conn = MagicMock()
        engine.begin.return_value.__enter__ = Mock(return_value=conn)
        engine.begin.return_value.__exit__ = Mock(return_value=False)

        _record_sync_failure(engine, "daily_sleep", "Connection refused", 3)

        conn.execute.assert_called_once()
        params = conn.execute.call_args[0][1]
        assert params["ep"] == "daily_sleep"
        assert params["err"] == "Connection refused"
        assert params["cnt"] == 3


class TestRecordSyncHistory:
    def test_history_row_created(self):
        """_record_sync_history inserts a new row with correct params."""
        from oura_ingest.ingest import _record_sync_history

        conn = MagicMock()
        _record_sync_history(conn, "daily_sleep", 50, 3.5, "success")

        conn.execute.assert_called_once()
        params = conn.execute.call_args[0][1]
        assert params["ep"] == "daily_sleep"
        assert params["cnt"] == 50
        assert params["dur"] == 3.5
        assert params["status"] == "success"
        assert params["err"] is None

    def test_history_with_error(self):
        """_record_sync_history stores error message when provided."""
        from oura_ingest.ingest import _record_sync_history

        conn = MagicMock()
        _record_sync_history(conn, "daily_sleep", 0, 1.0, "error", "timeout")

        params = conn.execute.call_args[0][1]
        assert params["status"] == "error"
        assert params["err"] == "timeout"


class TestSyncOverlapGuard:
    def test_skips_if_lock_held(self, caplog):
        """sync_all should skip if another sync is in progress."""
        from oura_ingest.ingest import _sync_lock, sync_all

        engine = MagicMock()
        client = MagicMock()

        # Acquire the lock to simulate an in-progress sync
        _sync_lock.acquire()
        try:
            with caplog.at_level("WARNING"):
                sync_all(engine, client)

            assert any("already in progress" in r.message for r in caplog.records)
        finally:
            _sync_lock.release()


# --- _upsert_batch: SQL generation and row normalisation ---


class TestUpsertBatch:
    def test_empty_rows_returns_zero(self):
        from oura_ingest.ingest import _upsert_batch

        engine, _ = _engine_with_begin()
        assert _upsert_batch(engine, "daily_sleep", "day", []) == 0
        engine.begin.assert_not_called()

    def test_only_pk_column_is_a_noop(self):
        # Nothing to UPDATE if every column is the PK -> no SQL executed.
        from oura_ingest.ingest import _upsert_batch

        engine, _ = _engine_with_begin()
        assert _upsert_batch(engine, "daily_sleep", "day", [{"day": "2025-01-01"}]) == 0
        engine.begin.assert_not_called()

    def test_builds_upsert_sql_and_returns_count(self):
        from oura_ingest.ingest import _upsert_batch

        engine, conn = _engine_with_begin()
        rows = [{"day": "2025-01-01", "score": 85}, {"day": "2025-01-02", "score": 90}]
        assert _upsert_batch(engine, "daily_sleep", "day", rows) == 2

        conn.exec_driver_sql.assert_called_once()
        sql = conn.exec_driver_sql.call_args.args[0]
        assert "INSERT INTO daily_sleep (day, score)" in sql
        assert "VALUES (%s, %s), (%s, %s)" in sql
        assert conn.exec_driver_sql.call_args.args[1] == ("2025-01-01", 85, "2025-01-02", 90)
        assert "ON CONFLICT (day) DO UPDATE SET" in sql
        assert "score = EXCLUDED.score" in sql
        assert "updated_at = now()" in sql
        # The PK must never appear in the UPDATE SET clause.
        assert "day = EXCLUDED.day" not in sql

    def test_normalizes_missing_keys_across_rows(self):
        from oura_ingest.ingest import _upsert_batch

        engine, conn = _engine_with_begin()
        rows = [{"day": "d1", "score": 85}, {"day": "d2", "rmssd": 40}]
        _upsert_batch(engine, "t", "day", rows)

        passed = conn.exec_driver_sql.call_args.args[1]
        # Every row carries the full column union; absent values are filled with None.
        assert passed == ("d1", None, 85, "d2", 40, None)  # day, rmssd, score

    @pytest.mark.parametrize(
        ("key", "first", "second"),
        [
            ("id", "a", "a"),
            ("day", "2026-12-31", "2026-12-31"),
            ("timestamp", "2027-01-01T01:20:00Z", "2026-12-31T20:20:00-05:00"),
            ("timestamp", "2027-01-01 01:20:00 UTC", "2027-01-01T01:20:00Z"),
        ],
    )
    def test_repeated_keys_never_send_the_rejected_multirow_statement(self, key, first, second):
        from oura_ingest.ingest import _upsert_batch

        engine, conn = _engine_with_begin()
        rows = [{key: first, "value": 1}, {key: second, "value": 2}]
        assert _upsert_batch(engine, "events", key, rows) == 2
        conn.exec_driver_sql.assert_called_once()
        sql, parameters = conn.exec_driver_sql.call_args.args
        assert "VALUES (%s, %s) ON CONFLICT" in sql
        assert parameters == [(first, 1), (second, 2)]

    def test_repeated_wall_time_on_a_clock_change_still_uses_one_bulk_statement(self):
        from oura_ingest.ingest import _upsert_batch

        engine, conn = _engine_with_begin()
        rows = [
            {"timestamp": "2026-11-01T01:00:00-04:00", "value": 1},
            {"timestamp": "2026-11-01T01:00:00-05:00", "value": 2},
        ]
        assert _upsert_batch(engine, "events", "timestamp", rows) == 2
        assert "VALUES (%s, %s), (%s, %s)" in conn.exec_driver_sql.call_args.args[0]

    def test_columns_sorted_deterministically(self):
        from oura_ingest.ingest import _upsert_batch

        engine, conn = _engine_with_begin()
        _upsert_batch(engine, "t", "day", [{"day": "d", "zeta": 1, "alpha": 2}])
        sql = conn.exec_driver_sql.call_args.args[0]
        assert sql.index("alpha") < sql.index("day") < sql.index("zeta")

    def test_invalid_table_identifier_raises(self):
        from oura_ingest.ingest import _upsert_batch

        engine, _ = _engine_with_begin()
        with pytest.raises(ValueError, match="Invalid SQL identifier"):
            _upsert_batch(engine, "bad table", "day", [{"day": "d", "x": 1}])

    def test_invalid_pk_identifier_raises(self):
        from oura_ingest.ingest import _upsert_batch

        engine, _ = _engine_with_begin()
        with pytest.raises(ValueError, match="Invalid SQL identifier"):
            _upsert_batch(engine, "t", "bad key", [{"day": "d", "score": 1}])

    def test_invalid_column_identifier_raises(self):
        from oura_ingest.ingest import _upsert_batch

        engine, _ = _engine_with_begin()
        with pytest.raises(ValueError, match="Invalid SQL identifier"):
            _upsert_batch(engine, "t", "day", [{"day": "d", "evil; DROP": 1}])


# --- _upsert: batch splitting ---


class TestUpsertBatching:
    """_upsert is not currently wired into sync_endpoint (which calls _upsert_batch
    directly), but its BATCH_SIZE splitting contract is covered here."""

    def test_empty_returns_zero(self):
        from oura_ingest.ingest import _upsert

        assert _upsert(MagicMock(), "t", "day", []) == 0

    def test_splits_into_batches_of_batch_size(self):
        from oura_ingest import ingest

        rows = [{"day": f"d{i}", "score": i} for i in range(ingest.BATCH_SIZE + 1)]
        with patch.object(ingest, "_upsert_batch", side_effect=lambda e, t, p, b: len(b)) as mock_batch:
            total = ingest._upsert(MagicMock(), "t", "day", rows)

        assert total == ingest.BATCH_SIZE + 1
        # BATCH_SIZE + 1 rows split into a full batch plus a remainder of one.
        sizes = [len(call.args[3]) for call in mock_batch.call_args_list]
        assert sizes == [ingest.BATCH_SIZE, 1]


# --- sync_all: orchestration, error handling, post-sync steps ---


class TestSyncAll:
    @staticmethod
    def _engine():
        from sqlalchemy.engine import Connection

        engine = MagicMock()
        engine.connect.return_value.__enter__.return_value = MagicMock(spec=Connection, invalidated=False, closed=False)
        return engine

    @staticmethod
    def _endpoint(name="ep_a"):
        from oura_ingest.endpoint import simple_endpoint

        return simple_endpoint(name, "day", lambda r: r)

    def test_unknown_endpoint_logs_and_returns(self, caplog):
        from oura_ingest import ingest

        engine, client = self._engine(), MagicMock()
        with (
            patch.object(ingest, "ALL_ENDPOINTS", [self._endpoint("ep_a")]),
            patch.object(ingest, "sync_endpoint") as mock_sync,
            patch.object(ingest, "_SENTINEL_PATH"),
            caplog.at_level("ERROR"),
        ):
            ingest.sync_all(engine, client, only_endpoint="does_not_exist")

        mock_sync.assert_not_called()
        assert any("Unknown endpoint" in r.message for r in caplog.records)

    def test_happy_path_filters_endpoint_refreshes_view_and_touches_sentinel(self):
        from oura_ingest import ingest

        engine, client = self._engine(), MagicMock()
        ep_a, ep_b = self._endpoint("ep_a"), self._endpoint("ep_b")
        with (
            patch.object(ingest, "ALL_ENDPOINTS", [ep_a, ep_b]),
            patch.object(ingest, "sync_endpoint", return_value=7) as mock_sync,
            patch.object(ingest, "_SENTINEL_PATH") as sentinel,
        ):
            ingest.sync_all(engine, client, only_endpoint="ep_b")

        # Only the filtered endpoint is synced.
        mock_sync.assert_called_once()
        assert mock_sync.call_args[0][2] is ep_b

        # The materialized view is refreshed concurrently after the sync.
        refresh_conn = engine.connect.return_value.__enter__.return_value
        sql_texts = [str(c.args[0]) for c in refresh_conn.execute.call_args_list]
        assert any("REFRESH MATERIALIZED VIEW CONCURRENTLY sleep_primary" in s for s in sql_texts)

        # The healthcheck sentinel is written.
        sentinel.touch.assert_called_once()

    @pytest.mark.parametrize(
        "failure",
        [requests.HTTPError(response=Mock(status_code=401)), OAuthError("invalid_grant")],
        ids=["http-401", "oauth-refresh"],
    )
    @pytest.mark.parametrize("scheduled", [False, True])
    def test_auth_failure_records_the_attempt_before_stopping_all_endpoints(self, failure, caplog, scheduled):
        from oura_ingest import ingest
        from oura_ingest.ingest import TokenExpiredError

        engine, client = self._engine(), MagicMock()
        first, second = self._endpoint("ep_a"), self._endpoint("ep_b")
        with (
            patch.object(ingest, "ALL_ENDPOINTS", [first, second]),
            patch.object(ingest, "sync_endpoint", side_effect=failure) as sync,
            patch.object(ingest, "_record_sync_failure") as record_failure,
            patch.object(ingest, "_record_sync_history") as history,
            patch.object(ingest, "_SENTINEL_PATH") as sentinel,
        ):
            with pytest.raises(TokenExpiredError) as exc:
                ingest.sync_all(engine, client, scheduled=scheduled)

        session = engine.connect.return_value.__enter__.return_value
        sync.assert_called_once_with(session, client, first, progress=ANY, backfill_from=None)
        record_failure.assert_called_once_with(session, first.name, str(exc.value), 0)
        history.assert_called_once_with(session, first.name, 0, ANY, "error", str(exc.value))
        sentinel.touch.assert_not_called()
        if isinstance(failure, OAuthError):
            assert "invalid_grant" in caplog.text
            assert "make oauth-setup" in caplog.text
            if not scheduled:
                assert caplog.text.index("next scheduled sync") < caplog.text.index("make oauth-setup")
        if scheduled or not isinstance(failure, OAuthError):
            assert "next scheduled sync" not in caplog.text

    @pytest.mark.parametrize("writer", ["_record_sync_failure", "_record_sync_history"])
    def test_auth_failure_still_stops_sync_if_recording_fails(self, writer, caplog):
        from oura_ingest import ingest
        from sqlalchemy.exc import OperationalError

        rejected = requests.HTTPError(response=Mock(status_code=401))
        with (
            patch.object(ingest, "ALL_ENDPOINTS", [self._endpoint("ep_a"), self._endpoint("ep_b")]),
            patch.object(ingest, "sync_endpoint", side_effect=rejected) as sync,
            patch.object(ingest, writer, side_effect=OperationalError(None, None, Exception("database unavailable"))),
            pytest.raises(ingest.TokenExpiredError) as exc,
        ):
            ingest.sync_all(MagicMock(), MagicMock())
        sync.assert_called_once()
        assert exc.value.__cause__ is rejected
        assert "database unavailable" in caplog.text

    @pytest.mark.parametrize(
        "rejected", [requests.HTTPError(response=Mock(status_code=401)), OAuthError("invalid_grant")]
    )
    def test_auth_failure_still_stops_sync_if_partial_batch_cannot_be_written(self, rejected):
        from oura_ingest import ingest
        from sqlalchemy.exc import IntegrityError

        def interrupted():
            yield {"day": "2026-11-01", "score": 80}
            yield {"day": "2026-11-02", "score": 81}
            yield {"day": None, "score": 82}
            raise rejected

        engine, client = self._engine(), MagicMock()
        client.fetch_all.return_value = interrupted()
        failed_write = IntegrityError(None, None, Exception("missing day"))
        with (
            patch.object(ingest, "ALL_ENDPOINTS", [self._endpoint("ep_a"), self._endpoint("ep_b")]),
            patch.object(ingest, "BATCH_SIZE", 2),
            patch.object(ingest, "_get_start_date", return_value="2026-11-01"),
            patch.object(ingest, "_upsert_batch", side_effect=[2, failed_write]),
            patch.object(ingest, "_record_sync_history") as history,
            patch.object(ingest, "_SENTINEL_PATH") as sentinel,
            pytest.raises(ingest.TokenExpiredError) as exc,
        ):
            ingest.sync_all(engine, client)
        assert exc.value.__cause__ is rejected
        assert rejected.__cause__ is failed_write
        client.fetch_all.assert_called_once()
        history.assert_called_once_with(
            engine.connect.return_value.__enter__.return_value, "ep_a", 2, ANY, "error", str(exc.value)
        )
        sentinel.touch.assert_not_called()

    def test_non_401_http_error_records_failure_then_continues_to_next_endpoint(self, caplog):
        from oura_ingest import ingest

        engine, client = self._engine(), MagicMock()
        ep_a, ep_b = self._endpoint("ep_a"), self._endpoint("ep_b")
        http_500 = requests.HTTPError("500 at /sleep?next_token=private-page", response=Mock(status_code=500))
        with (
            patch.object(ingest, "ALL_ENDPOINTS", [ep_a, ep_b]),
            patch.object(ingest, "sync_endpoint", side_effect=[http_500, 3]) as mock_sync,
            patch.object(ingest, "_record_sync_failure") as mock_fail,
            patch.object(ingest, "_record_sync_history") as mock_hist,
            patch.object(ingest, "_SENTINEL_PATH"),
        ):
            ingest.sync_all(engine, client)

        assert "private-page" not in caplog.text
        assert mock_fail.call_args.args[2] == mock_hist.call_args_list[0].args[5] == "HTTPError 500"
        # Exhausting retries for one endpoint must not short-circuit the others.
        assert [c.args[2] for c in mock_sync.call_args_list] == [ep_a, ep_b]
        mock_fail.assert_called_once()
        assert mock_fail.call_args[0][1] == "ep_a"
        assert mock_hist.call_args_list[0].args[4] == "error"

    def test_http_error_without_response_is_not_token_expiry(self):
        from oura_ingest import ingest

        engine, client = self._engine(), MagicMock()
        http_none = requests.HTTPError(response=None)
        with (
            patch.object(ingest, "ALL_ENDPOINTS", [self._endpoint("ep_a")]),
            patch.object(ingest, "sync_endpoint", side_effect=http_none),
            patch.object(ingest, "_record_sync_failure") as mock_fail,
            patch.object(ingest, "_record_sync_history"),
            patch.object(ingest, "_SENTINEL_PATH"),
        ):
            ingest.sync_all(engine, client)  # must NOT raise TokenExpiredError

        mock_fail.assert_called_once()

    def test_generic_exception_records_failure_then_continues_to_next_endpoint(self):
        from oura_ingest import ingest

        engine, client = self._engine(), MagicMock()
        ep_a, ep_b = self._endpoint("ep_a"), self._endpoint("ep_b")
        with (
            patch.object(ingest, "ALL_ENDPOINTS", [ep_a, ep_b]),
            patch.object(ingest, "sync_endpoint", side_effect=[RuntimeError("boom"), 3]) as mock_sync,
            patch.object(ingest, "_record_sync_failure") as mock_fail,
            patch.object(ingest, "_record_sync_history") as mock_hist,
            patch.object(ingest, "_SENTINEL_PATH") as sentinel,
        ):
            ingest.sync_all(engine, client)

        # A failure on the first endpoint must not skip the rest: both are attempted, in order.
        assert [c.args[2] for c in mock_sync.call_args_list] == [ep_a, ep_b]
        # Exactly one failure recorded, for the endpoint that raised.
        mock_fail.assert_called_once()
        assert mock_fail.call_args[0][1] == "ep_a"
        assert mock_hist.call_args_list[0].args[4] == "error"
        # The second endpoint succeeded, so the run is healthy enough to refresh the sentinel.
        sentinel.touch.assert_called_once()

    def test_all_failed_endpoints_do_not_touch_sentinel(self):
        from oura_ingest import ingest
        from oura_ingest.endpoint import simple_endpoint

        engine, client = self._engine(), MagicMock()
        ep = simple_endpoint("ep_a", "day", lambda row: {"day": row["day"]})
        client.fetch_all.return_value = iter([{"day": "2025-01-01"}, {"day": "2025-01-02"}, {}])
        with (
            patch.object(ingest, "ALL_ENDPOINTS", [ep]),
            patch.object(ingest, "_get_start_date", return_value="2025-01-01"),
            patch.object(ingest, "_upsert_batch", return_value=2),
            patch.object(ingest, "_record_sync_failure") as mock_fail,
            patch.object(ingest, "_record_sync_history") as mock_history,
            patch.object(ingest, "_SENTINEL_PATH") as sentinel,
        ):
            ingest.sync_all(engine, client)

        mock_fail.assert_called_once()
        assert mock_history.call_args.args[2:5] == (2, ANY, "error")
        sentinel.touch.assert_not_called()

    @pytest.mark.parametrize(("endpoint", "complete"), [("sleep", False), ("daily_activity", True)])
    def test_view_refresh_failure_only_blocks_sleep_import_success(self, caplog, endpoint, complete):
        from oura_ingest import ingest

        engine, client = self._engine(), MagicMock()
        engine.connect.return_value.__enter__.return_value.execute.side_effect = Exception("private database details")
        with (
            patch.object(ingest, "ALL_ENDPOINTS", [self._endpoint(endpoint)]),
            patch.object(ingest, "sync_endpoint", return_value=1),
            patch.object(ingest, "_SENTINEL_PATH") as sentinel,
            caplog.at_level("WARNING"),
        ):
            assert ingest.sync_all(engine, client) is complete

        assert any("Could not refresh" in r.message for r in caplog.records)
        assert "private database details" not in caplog.text
        # The sentinel is still written despite the view-refresh failure.
        sentinel.touch.assert_called_once()

    def test_sentinel_write_failure_is_swallowed(self):
        from oura_ingest import ingest

        engine, client = self._engine(), MagicMock()
        with (
            patch.object(ingest, "ALL_ENDPOINTS", [self._endpoint("ep_a")]),
            patch.object(ingest, "sync_endpoint", return_value=1),
            patch.object(ingest, "_SENTINEL_PATH") as sentinel,
        ):
            sentinel.touch.side_effect = OSError("read-only fs")
            ingest.sync_all(engine, client)  # must not raise


def test_missing_oauth_storage_stops_only_the_current_run(caplog):
    from oura_ingest import ingest
    from oura_ingest.auth import OAuthStoreUnavailable
    from sqlalchemy.engine import Connection

    engine = MagicMock()
    session = MagicMock(spec=Connection, invalidated=False, closed=False)
    engine.connect.return_value.__enter__.return_value = session
    with (
        patch.object(ingest, "ALL_ENDPOINTS", [Mock(name="first"), Mock(name="second")]),
        patch.object(
            ingest, "sync_endpoint", side_effect=OAuthStoreUnavailable("Could not persist OAuth state")
        ) as sync,
        patch.object(ingest, "_record_sync_failure") as failure,
        patch.object(ingest, "_record_sync_history") as history,
        patch.object(ingest, "_SENTINEL_PATH") as sentinel,
    ):
        assert ingest.sync_all(engine, MagicMock(), scheduled=True) is False
    sync.assert_called_once()
    failure.assert_called_once()
    history.assert_called_once()
    sentinel.touch.assert_not_called()
    assert "oauth-setup" not in caplog.text
    assert "OAuth" in caplog.text
    assert "Traceback" not in caplog.text
