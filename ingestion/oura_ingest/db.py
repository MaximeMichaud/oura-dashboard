import logging
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar

import psycopg
from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import SQLAlchemyError

from .config import cfg
from .shutdown import check_stop, stop_requested

log = logging.getLogger(__name__)

# Imports and event checks must serialize access to the same single-use OAuth state.
_LOCK_KEY = "hashtext('oura-dashboard.ingestion')"
SYNC_LOCK = text(f"SELECT pg_try_advisory_lock({_LOCK_KEY})")
SYNC_UNLOCK = text(f"SELECT pg_advisory_unlock({_LOCK_KEY})")
_active_guard: ContextVar[Connection | None] = ContextVar("ingestion_guard", default=None)


@contextmanager
def ingestion_guard(engine: Engine, *, read_only: bool = False) -> Iterator[Connection | None]:
    """Keep a session lock across API waits and batch commits without an open transaction."""
    with engine.connect() as guard:
        if read_only:
            guard.execution_options(isolation_level="AUTOCOMMIT")
        # Never return this session to the pool, even when cleanup fails.
        guard.detach()
        if read_only:
            guard.exec_driver_sql("SET default_transaction_read_only = on")
        acquired = guard.scalar(SYNC_LOCK)
        guard.commit()  # A session lock survives COMMIT. Never wait for Oura inside a transaction.
        if not acquired:
            yield None
            return
        active = _active_guard.set(guard)
        try:
            yield guard
        finally:
            _active_guard.reset(active)
            # Closing the socket alone can leave the lock visible to an immediate retry.
            # Wait for PostgreSQL to acknowledge the unlock before returning to the caller.
            if not guard.invalidated:
                try:
                    guard.scalar(SYNC_UNLOCK)
                except SQLAlchemyError:
                    log.warning("Could not confirm ingestion lock release, closing the database session")


@contextmanager
def oauth_reader(engine: Engine) -> Iterator[Connection]:
    """Before spending a refresh token, read it on the session that still owns the lock."""
    guard = _active_guard.get()
    if guard is None or guard.engine is not engine:
        with engine.connect() as conn:
            yield conn
    else:
        if guard.invalidated or guard.closed:
            raise DatabaseNotReady("The ingestion lock was lost")
        with guard.begin():
            yield guard


# connect_timeout ends once the socket is ready. Bound each driver operation
# too, including COMMIT, the pool ping and the first query after a restart.
DATABASE_RESPONSE_TIMEOUT = 20.0


class _ImportConnection(psycopg.Connection):
    def wait(self, gen, interval=0.1, timeout=None):
        if timeout is None:
            timeout = DATABASE_RESPONSE_TIMEOUT
        try:
            return super().wait(gen, interval=interval, timeout=timeout)
        except psycopg.OperationalError:
            # A response may still arrive, so this session cannot be reused.
            if self.pgconn.transaction_status == psycopg.pq.TransactionStatus.ACTIVE:
                self.close()
            raise


def _connect(dialect, record, args, kwargs):
    # Bind secrets and measurements separately from the SQL PostgreSQL displays.
    connection = _ImportConnection.connect(*args, **kwargs)
    try:
        with connection.transaction():
            # Keep errors useful without including bind values or entire failed rows.
            # A restricted role can only change the parameters it has been granted.
            connection.execute("SET log_parameter_max_length_on_error = 0")
            connection.execute(
                "SELECT set_config(name, setting, false) FROM (VALUES "
                "('log_parameter_max_length', '0'), ('log_error_verbosity', 'terse')) AS settings(name, setting) "
                "WHERE has_parameter_privilege(name, 'SET')"
            )
    except BaseException:
        connection.close()
        raise
    return connection


def _engine():
    engine = create_engine(
        cfg.database_url, pool_pre_ping=True, hide_parameters=True, connect_args={"connect_timeout": 5}
    )
    event.listen(engine, "do_connect", _connect)
    return engine


class DatabaseNotReady(RuntimeError):
    """The database did not become available during the startup checks."""


def wait_for_db(retries: int = 30, delay: float = 2.0) -> Engine:
    engine = _engine()
    for attempt in range(1, retries + 1):
        check_stop()
        try:
            with engine.connect() as conn:
                conn.execute(text("SELECT 1"))
            log.info("Database ready")
            return engine
        except Exception as e:
            log.warning("Waiting for database... (%d/%d) %s", attempt, retries, type(e).__name__)
            stop_requested.wait(delay)
    check_stop()
    raise DatabaseNotReady("Database not available after %d retries" % retries)
