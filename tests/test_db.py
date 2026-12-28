"""Tests for oura_ingest.db (task 24)."""

from unittest.mock import MagicMock, Mock, call, patch

import pytest
from sqlalchemy.exc import SQLAlchemyError


def test_busy_guard_does_not_attempt_to_release_another_imports_lock():
    from oura_ingest.db import SYNC_LOCK, ingestion_guard

    engine = MagicMock()
    session = engine.connect.return_value
    session.__enter__.return_value.scalar.return_value = False
    with ingestion_guard(engine) as guard:
        assert guard is None
    session.__enter__.return_value.scalar.assert_called_once_with(SYNC_LOCK)
    session.__exit__.assert_called_once()


def test_unlock_error_does_not_hide_an_interrupted_import(caplog):
    from oura_ingest.db import SYNC_LOCK, SYNC_UNLOCK, ingestion_guard

    engine = MagicMock()
    session = engine.connect.return_value
    conn = session.__enter__.return_value
    conn.invalidated = False
    conn.scalar.side_effect = [True, SQLAlchemyError("internal driver details")]
    with pytest.raises(InterruptedError, match="interrupted"), ingestion_guard(engine) as guard:
        assert guard is conn
        raise InterruptedError("interrupted")
    assert conn.scalar.call_args_list == [call(SYNC_LOCK), call(SYNC_UNLOCK)]
    conn.detach.assert_called_once()
    session.__exit__.assert_called_once()
    assert "Could not confirm ingestion lock release" in caplog.text
    assert "internal driver details" not in caplog.text


class TestInstalledPostgresDriver:
    def test_ingestion_engine_loads_installed_driver(self):
        from oura_ingest.config import Config
        from sqlalchemy import create_engine

        engine = create_engine(Config().database_url)
        try:
            assert engine.dialect.dbapi.__name__ == "psycopg2"
        finally:
            engine.dispose()

    def test_streamlit_engine_loads_installed_driver(self):
        from components.db import get_engine

        get_engine.clear()
        engine = get_engine()
        try:
            assert engine.dialect.dbapi.__name__ == "psycopg2"
        finally:
            engine.dispose()
            get_engine.clear()


class TestWaitForDb:
    def test_immediate_success(self):
        """Database available on first try."""
        mock_engine = MagicMock()
        mock_conn = MagicMock()
        mock_engine.connect.return_value.__enter__ = Mock(return_value=mock_conn)
        mock_engine.connect.return_value.__exit__ = Mock(return_value=False)

        with patch("oura_ingest.db.create_engine", return_value=mock_engine):
            from oura_ingest.db import wait_for_db

            result = wait_for_db(retries=3, delay=0)
            assert result is mock_engine
            assert mock_engine.connect.call_count == 1

    def test_success_after_retries(self):
        """Database becomes available after 2 failures."""
        mock_engine = MagicMock()

        # First 2 calls raise, third succeeds
        mock_conn = MagicMock()
        good_ctx = MagicMock()
        good_ctx.__enter__ = Mock(return_value=mock_conn)
        good_ctx.__exit__ = Mock(return_value=False)

        mock_engine.connect.side_effect = [
            Exception("not ready"),
            Exception("still not ready"),
            good_ctx,
        ]

        with patch("oura_ingest.db.create_engine", return_value=mock_engine):
            from oura_ingest.db import wait_for_db

            result = wait_for_db(retries=3, delay=0)
            assert result is mock_engine
            assert mock_engine.connect.call_count == 3

    def test_exhausted_retries(self):
        """RuntimeError raised after all retries fail."""
        mock_engine = MagicMock()
        mock_engine.connect.side_effect = Exception("db down")

        with (
            patch("oura_ingest.db.create_engine", return_value=mock_engine),
            pytest.raises(RuntimeError, match="not available"),
        ):
            from oura_ingest.db import wait_for_db

            wait_for_db(retries=3, delay=0)

    def test_shutdown_stops_waiting_for_the_database(self):
        from oura_ingest.db import wait_for_db
        from oura_ingest.shutdown import StopRequested, stop_requested

        def unavailable():
            stop_requested.set()
            raise ConnectionError("server not ready")

        with patch("oura_ingest.db.create_engine") as factory:
            factory.return_value.connect.side_effect = unavailable
            try:
                with pytest.raises(StopRequested):
                    wait_for_db(retries=2, delay=0)
                factory.return_value.connect.assert_called_once()
            finally:
                stop_requested.clear()
