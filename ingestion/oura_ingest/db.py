import logging
from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import SQLAlchemyError

from .config import cfg
from .shutdown import check_stop, stop_requested

log = logging.getLogger(__name__)

# Imports and event checks must serialize access to the same single-use OAuth state.
_LOCK_KEY = "hashtext('oura-dashboard.ingestion')"
SYNC_LOCK = text(f"SELECT pg_try_advisory_lock({_LOCK_KEY})")
SYNC_UNLOCK = text(f"SELECT pg_advisory_unlock({_LOCK_KEY})")


@contextmanager
def ingestion_guard(engine: Engine, *, read_only: bool = False) -> Iterator[Connection | None]:
    """Keep a session lock across API waits and batch commits without an open transaction."""
    with engine.connect() as guard:
        guard.execution_options(isolation_level="AUTOCOMMIT")
        # Never return this session to the pool, even when cleanup fails.
        guard.detach()
        if read_only:
            guard.exec_driver_sql("SET default_transaction_read_only = on")
        if not guard.scalar(SYNC_LOCK):
            yield None
            return
        try:
            yield guard
        finally:
            # Closing the socket alone can leave the lock visible to an immediate retry.
            # Wait for PostgreSQL to acknowledge the unlock before returning to the caller.
            if not guard.invalidated:
                try:
                    guard.scalar(SYNC_UNLOCK)
                except SQLAlchemyError:
                    log.warning("Could not confirm ingestion lock release, closing the database session")


def wait_for_db(retries: int = 30, delay: float = 2.0) -> Engine:
    engine = create_engine(cfg.database_url, pool_pre_ping=True, hide_parameters=True)
    for attempt in range(1, retries + 1):
        check_stop()
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            log.info("Database ready")
            return engine
        except Exception as e:
            log.warning("Waiting for database... (%d/%d) %s: %s", attempt, retries, type(e).__name__, e)
            stop_requested.wait(delay)
    check_stop()
    raise RuntimeError("Database not available after %d retries" % retries)
