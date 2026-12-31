import itertools
import logging
import re
import threading
import time
from contextlib import ExitStack, contextmanager, nullcontext
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from pathlib import Path

import requests
from sqlalchemy import text
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import DBAPIError, SQLAlchemyError, StatementError

from .api_client import OuraClient, request_failure
from .auth import OAuthError, OAuthStoreUnavailable, refresh_advice
from .config import cfg
from .db import ingestion_guard
from .endpoints import ALL_ENDPOINTS
from .shutdown import StopRequested, check_stop, stop_requested

# Raised on 401 to stop all syncing (invalid/expired token)


class TokenExpiredError(Exception):
    pass


class TransformError(RuntimeError):
    def __init__(self, endpoint_name: str, failed_count: int):
        self.failed_count = failed_count
        self.record_count = 0
        self.duration = 0.0
        super().__init__(f"{failed_count} record(s) failed transformation for {endpoint_name}")


@dataclass
class _SyncProgress:
    committed_rows: int = 0
    started_at: float = field(default_factory=time.monotonic)

    def elapsed(self) -> float:
        return time.monotonic() - self.started_at


log = logging.getLogger(__name__)

BATCH_SIZE = 500

# On-demand syncs report how many days of this endpoint they changed.
_DAY_SUMMARY_ENDPOINT = "daily_sleep"

_sync_lock = threading.Lock()
_SENTINEL_PATH = Path("/tmp/oura-last-sync")

# Only allow safe SQL identifiers (lowercase letters, digits, underscores)
_SAFE_IDENT = re.compile(r"^[a-z_][a-z0-9_]*$")


def _validate_ident(name: str) -> str:
    if not _SAFE_IDENT.match(name):
        raise ValueError(f"Invalid SQL identifier: {name!r}")
    return name


class _LockLost(Exception):
    """The PostgreSQL session that held the ingestion lock has ended."""


@contextmanager
def _transaction(engine: Engine | Connection, *, read_only: bool = False):
    """Use a short transaction on the lock holder, or an independent engine for a standalone call."""
    if not isinstance(engine, Connection):
        with engine.connect() if read_only else engine.begin() as conn:
            yield conn
        return
    # SQLAlchemy can reconnect an invalidated Connection between transactions.
    # A new session would no longer own this run's advisory lock.
    if engine.invalidated or engine.closed:
        raise _LockLost
    try:
        with engine.begin():
            yield engine
    except SQLAlchemyError as exc:
        if engine.invalidated or engine.closed:
            raise _LockLost from exc
        raise


def _get_start_date(
    engine: Engine | Connection,
    endpoint_name: str,
    initial_history_days: int | None = None,
    always_full_sync: bool = False,
    today: date | None = None,
) -> str:
    """Get the start date for an endpoint: last sync date minus overlap, or HISTORY_START_DATE."""
    if always_full_sync:
        return cfg.HISTORY_START_DATE
    with _transaction(engine, read_only=True) as conn:
        row = conn.execute(
            text("SELECT last_sync_date FROM sync_log WHERE endpoint = :ep"),
            {"ep": endpoint_name},
        ).fetchone()
    if row and row[0]:
        # The lookback is deliberate. A fresh import normally fetches eight prior days.
        today = today or cfg.local_date()
        gap_days = (today - row[0]).days
        if gap_days > 3:
            log.warning("[%s] Sync gap: %d days behind", endpoint_name, gap_days)
        # Moving west can put the saved cursor ahead of the current local day.
        d = min(today, row[0]) - timedelta(days=cfg.OVERLAP_DAYS)
        # Oura can add an end date long after a tag's start date. Recheck older
        # entries on the first successful import of the day, then resume the overlap.
        if endpoint_name == "enhanced_tag" and gap_days > 0:
            d = min(d, date.fromisoformat(cfg.HISTORY_START_DATE))
        return d.isoformat()
    history_start = date.fromisoformat(cfg.HISTORY_START_DATE)
    if initial_history_days is not None:
        today = today or cfg.local_date()
        history_start = max(history_start, today - timedelta(days=initial_history_days))
    return history_start.isoformat()


def _has_repeated_key(rows: list[dict], pk: str) -> bool:
    """Recognize repeated Oura keys, including one instant written with two offsets."""
    seen = set()
    for row in rows:
        value = row.get(pk)
        if pk == "timestamp" and isinstance(value, str):
            try:
                value = datetime.fromisoformat(value)
            except ValueError:
                # Let PostgreSQL interpret other timestamp formats one row at a time.
                return True
        if value in seen:
            return True
        seen.add(value)
    return False


def _sqlstate(error: StatementError) -> str | None:
    # Ingestion uses psycopg 3. Shared SQL integration fixtures may still use psycopg 2.
    return getattr(error.orig, "sqlstate", None) or getattr(error.orig, "pgcode", None)


def _upsert_batch(engine: Engine | Connection, table: str, pk: str, rows: list[dict]) -> int:
    """UPSERT a batch of rows using ON CONFLICT DO UPDATE."""
    if not rows:
        return 0

    table = _validate_ident(table)
    pk = _validate_ident(pk)
    # Union of all keys across rows to handle optional fields
    all_keys: set[str] = set()
    for r in rows:
        all_keys.update(r.keys())
    cols = sorted(_validate_ident(c) for c in all_keys)

    non_pk_cols = [c for c in cols if c != pk]
    if not non_pk_cols:
        return 0

    # Bind values in column order, filling missing fields with NULL.
    params = [tuple(row.get(c) for c in cols) for row in rows]
    insert = f"INSERT INTO {table} ({', '.join(cols)}) VALUES "
    placeholders = "(" + ", ".join(["%s"] * len(cols)) + ")"
    update_list = ", ".join(f"{c} = EXCLUDED.{c}" for c in non_pk_cols)
    conflict = f" ON CONFLICT ({pk}) DO UPDATE SET {update_list}, updated_at = now()"
    with _transaction(engine) as conn:
        # If the same key occurs twice, PostgreSQL rejects the bulk statement and can
        # log its full contents. Execute the rows in order in the same transaction.
        if _has_repeated_key(rows, pk):
            conn.exec_driver_sql(insert + placeholders + conflict, params)
            return len(rows)
        sql = insert + ", ".join([placeholders] * len(rows)) + conflict
        try:
            with conn.begin_nested():
                conn.exec_driver_sql(sql, tuple(itertools.chain.from_iterable(params)))
        except DBAPIError as exc:
            if _sqlstate(exc) != "21000":  # cardinality_violation
                raise
            # PostgreSQL can also equate keys in formats outside the normal API forms.
            conn.exec_driver_sql(insert + placeholders + conflict, params)
    return len(rows)


def _upsert(engine: Engine | Connection, table: str, pk: str, rows: list[dict]) -> int:
    """UPSERT rows in batches."""
    if not rows:
        return 0
    total = 0
    for i in range(0, len(rows), BATCH_SIZE):
        batch = rows[i : i + BATCH_SIZE]
        total += _upsert_batch(engine, table, pk, batch)
    return total


def _update_sync_log(conn: Connection, endpoint_name: str, count: int, sync_date: date | None = None):
    # Keep the furthest date and its count together. Health reflects every successful attempt,
    # including one made after a switch to a time zone where the calendar is a day behind.
    sql = (
        "INSERT INTO sync_log (endpoint, last_sync_date, record_count, updated_at,"
        " last_error, consecutive_failures, last_success_at) "
        "VALUES (:ep, :d, :c, now(), NULL, 0, now()) "
        "ON CONFLICT (endpoint) DO UPDATE SET "
        "last_sync_date = GREATEST(sync_log.last_sync_date, EXCLUDED.last_sync_date), "
        "record_count = CASE WHEN sync_log.last_sync_date > EXCLUDED.last_sync_date "
        "THEN sync_log.record_count ELSE EXCLUDED.record_count END, updated_at = now(), "
        "last_error = NULL, consecutive_failures = 0, last_success_at = now() "
    )
    cursor_date = sync_date or cfg.local_date()
    conn.execute(text(sql), {"ep": endpoint_name, "d": cursor_date.isoformat(), "c": count})


def _record_sync_failure(engine: Engine | Connection, endpoint_name: str, error_msg: str, count: int):
    sql = (
        "INSERT INTO sync_log (endpoint, updated_at, last_error, consecutive_failures, record_count) "
        "VALUES (:ep, now(), :err, 1, :cnt) "
        "ON CONFLICT (endpoint) DO UPDATE SET "
        "last_error = :err, consecutive_failures = sync_log.consecutive_failures + 1, "
        "record_count = CASE WHEN sync_log.last_sync_date IS NULL THEN EXCLUDED.record_count "
        "ELSE sync_log.record_count END, updated_at = now()"
    )
    with _transaction(engine) as conn:
        conn.execute(text(sql), {"ep": endpoint_name, "err": error_msg, "cnt": count})


def _record_sync_history(
    conn: Connection,
    endpoint_name: str,
    count: int,
    duration: float,
    status: str,
    error: str | None = None,
):
    sql = (
        "INSERT INTO sync_history (endpoint, record_count, duration_seconds, status, error_message) "
        "VALUES (:ep, :cnt, :dur, :status, :err)"
    )
    conn.execute(text(sql), {"ep": endpoint_name, "cnt": count, "dur": duration, "status": status, "err": error})


def _chunked(iterable, n):
    """Pass on any pending stream error while the final partial chunk is written."""
    it = iter(iterable)
    while True:
        chunk = []
        try:
            chunk.extend(itertools.islice(it, n))
        except Exception as error:
            if chunk:
                yield chunk, error
            raise
        if not chunk:
            return
        yield chunk, None


def _transform_stream(ep, records):
    """Apply transforms, then fail the stream if any records were invalid."""
    failed_count = 0

    def valid_rows():
        nonlocal failed_count
        for rec in records:
            try:
                yield ep.transform(rec)
            except Exception as exc:
                failed_count += 1
                log.warning("[%s] Transform error (%s), skipping the record", ep.name, type(exc).__name__)

    # Let the combiner see the end of a complete response before reporting bad
    # documents. An interrupted page still raises immediately, before aggregation.
    rows = valid_rows()
    yield from ep.combine_rows(rows) if ep.combine_rows is not None else rows
    if failed_count:
        raise TransformError(ep.name, failed_count)


def _read_days(engine: Engine | Connection, ep) -> dict[date, tuple] | None:
    """Map each stored day to its write time and measurements, or return None if the read fails."""
    try:
        with _transaction(engine, read_only=True) as conn:
            rows = conn.execute(text(f"SELECT * FROM {_validate_ident(ep.table)}")).mappings().all()
    except SQLAlchemyError:
        # The summary is informative. It must never fail an import.
        log.warning("[%s] Could not read the stored days, skipping the day summary", ep.name)
        return None
    return {
        row[ep.pk]: (row["updated_at"], {column: value for column, value in row.items() if column != "updated_at"})
        for row in rows
    }


def _count_days(before: dict[date, tuple], after: dict[date, tuple]) -> tuple[int, int, int]:
    """Count the days added, changed and left unchanged by the writes between two reads.

    Every upsert refreshes updated_at, even when the measurements stay the same. It only
    identifies the days that were written, and never makes a day count as changed.
    """
    added = changed = unchanged = 0
    for day, (written_at, values) in after.items():
        if day not in before:
            added += 1
            continue
        previously_written_at, previous_values = before[day]
        if written_at == previously_written_at:
            continue
        if values == previous_values:
            unchanged += 1
        else:
            changed += 1
    return added, changed, unchanged


@contextmanager
def _day_summary(engine: Engine | Connection, ep):
    """Log what the enclosed sync changed, including the batches committed before a failure."""
    before = _read_days(engine, ep)
    outcome = "Incomplete import, days saved"
    try:
        yield
        outcome = "Days"
    finally:
        after = _read_days(engine, ep) if before is not None else None
        if after is not None:
            counts = _count_days(before, after)
            log.info("[%s] %s: %d added, %d changed, %d unchanged", ep.name, outcome, *counts)


def sync_endpoint(
    engine: Engine | Connection,
    client: OuraClient,
    ep,
    *,
    progress: _SyncProgress | None = None,
    backfill_from: date | None = None,
) -> int:
    """Sync a single endpoint: fetch from API, transform, upsert in chunks."""
    if progress is None:
        progress = _SyncProgress()
    today = cfg.local_date()
    initial_history_days = ep.initial_history_days
    if initial_history_days == -1:
        initial_history_days = cfg.TIMESERIES_HISTORY_DAYS
    start = _get_start_date(engine, ep.name, initial_history_days, ep.always_full_sync, today)
    resume = date.fromisoformat(start)
    # The cursor advances to today on success, so the entire pending range must be included.
    if backfill_from is not None and backfill_from < resume:
        start = backfill_from.isoformat()
    end = today.isoformat()
    log.info("[%s] Fetching %s -> %s", ep.name, start, end)

    # Only endpoints with conflicting daily documents need to combine pages before batching.
    stream = _transform_stream(
        ep,
        client.fetch_all(
            ep.api_path,
            start,
            end,
            query_mode=ep.query_mode,
            response_mode=ep.response_mode,
        ),
    )
    try:
        for batch, pending_error in _chunked(stream, BATCH_SIZE):
            try:
                progress.committed_rows += _upsert_batch(engine, ep.table, ep.pk, batch)
            except Exception as write_error:
                # A rejected partial batch must not hide the reason the stream
                # stopped. In particular, auth failures stop all other endpoints.
                if pending_error is not None:
                    raise pending_error from write_error
                raise
        # A stop can arrive after the last page while its final batch commits.
        check_stop()
    except TransformError as exc:
        exc.record_count = progress.committed_rows
        exc.duration = progress.elapsed()
        raise

    count = progress.committed_rows
    duration = progress.elapsed()

    # Batches commit independently, but a cursor and its successful attempt
    # must become visible together. A failed history write leaves a safe retry point.
    with _transaction(engine) as conn:
        _update_sync_log(conn, ep.name, count, today)
        _record_sync_history(conn, ep.name, count, duration, "success")
    log.info("[%s] Upserted %d records in %.1fs", ep.name, count, duration)
    return count


def _refresh_main_nights(engine: Engine | Connection) -> bool:
    """Publish committed nights even if a subsequent request failed."""
    try:
        with _transaction(engine) as conn:
            conn.execute(text("REFRESH MATERIALIZED VIEW CONCURRENTLY sleep_primary"))
        log.info("Refreshed materialized view sleep_primary")
        return True
    except _LockLost:
        raise
    except Exception as exc:
        log.warning("Could not refresh sleep_primary view (%s)", type(exc).__name__)
        return False


def sync_all(
    engine: Engine,
    client: OuraClient,
    only_endpoint: str | None = None,
    *,
    backfill_from: date | None = None,
    scheduled: bool = False,
) -> bool:
    """Return whether all requested collections and their dashboard data are current.

    On-demand syncs also log how many daily_sleep days they changed. The long-running
    service passes scheduled=True to skip that comparison.
    """
    if not _sync_lock.acquire(blocking=False):
        log.warning("Sync already in progress, skipping this run")
        return False

    with ExitStack() as stack:
        stack.callback(_sync_lock.release)
        endpoints = ALL_ENDPOINTS
        if only_endpoint or backfill_from is not None:
            endpoints = [ep for ep in ALL_ENDPOINTS if ep.name == only_endpoint]
            if not endpoints:
                log.error("Unknown endpoint: %s", only_endpoint)
                return False

        # The scheduler and a one-off backfill can run in separate containers.
        session = stack.enter_context(ingestion_guard(engine))
        if session is None:
            log.warning("Another ingestion process is syncing this database, skipping this run")
            return False

        try:
            return _sync_locked(session, client, endpoints, backfill_from, scheduled)
        except _LockLost:
            log.error("PostgreSQL ingestion lock lost. Stopping this import. Retry after the database recovers.")
            return False


def _sync_locked(
    engine: Connection, client: OuraClient, endpoints, backfill_from: date | None, scheduled: bool
) -> bool:
    total = 0
    includes_sleep = any(ep.name == "sleep" for ep in endpoints)
    successful_endpoints = 0
    view_ready = False
    for ep in endpoints:
        if stop_requested.is_set():
            if includes_sleep and successful_endpoints and not view_ready:
                _refresh_main_nights(engine)
            log.info("Stopped before %s after %d completed collections", ep.name, successful_endpoints)
            return False
        progress = _SyncProgress()
        summarize = ep.name == _DAY_SUMMARY_ENDPOINT and not scheduled
        try:
            with _day_summary(engine, ep) if summarize else nullcontext():
                total += sync_endpoint(engine, client, ep, progress=progress, backfill_from=backfill_from)
            successful_endpoints += 1
        except _LockLost:
            raise
        except Exception as e:
            auth_error = None
            if isinstance(e, OAuthStoreUnavailable):
                log.error("[%s] %s. Stopping this import.", ep.name, e)
            elif isinstance(e, OAuthError):
                auth_error = "Oura OAuth token refresh failed"
                log.critical("%s (%s). %s", auth_error, e, refresh_advice(scheduled=scheduled))
            elif isinstance(e, requests.HTTPError) and e.response is not None and e.response.status_code == 401:
                auth_error = "Oura API token is invalid or expired (401)"
                log.critical("%s. Stopping all syncs.", auth_error)

            # A database exception can include every parameter in the batch and the rejected health record.
            if isinstance(e, StatementError):
                state = _sqlstate(e)
                code = f", SQLSTATE {state}" if state else ""
                message = f"Database write failed ({type(e).__name__}{code})"
            elif isinstance(e, requests.RequestException):
                message = auth_error or request_failure(e)
            else:
                message = auth_error or str(e)
            count = progress.committed_rows
            total += count
            duration = progress.elapsed()
            try:
                _record_sync_failure(engine, ep.name, message, count)
                with _transaction(engine) as conn:
                    _record_sync_history(conn, ep.name, count, duration, "error", message)
            except SQLAlchemyError:
                if not auth_error:
                    raise
                log.error("[%s] Could not record the authentication failure (database unavailable)", ep.name)
            if auth_error or isinstance(e, (StopRequested, OAuthStoreUnavailable)):
                if total and includes_sleep and not view_ready:
                    _refresh_main_nights(engine)
                if isinstance(e, OAuthStoreUnavailable):
                    return False
                if isinstance(e, StopRequested):
                    log.info("[%s] Stopped after saving %d records", ep.name, count)
                    return False
                raise TokenExpiredError(auth_error) from e
            if isinstance(e, (TransformError, StatementError, requests.RequestException)) or isinstance(
                e.__cause__, StatementError
            ):
                log.error("[%s] Sync failed: %s", ep.name, message)
            else:
                log.error("[%s] Sync failed", ep.name, exc_info=True)

        # Only sleep feeds this view. Publish its committed nights before a slow
        # backfill or a rate limit on another collection delays the first visit.
        if ep.name == "sleep" and len(endpoints) > 1:
            view_ready = _refresh_main_nights(engine)

    # Retry a failed refresh. Even a targeted run can repair an earlier failure.
    view_ready = view_ready or _refresh_main_nights(engine) or not includes_sleep

    # A failed run must not make the ingestion healthcheck look fresh.
    if successful_endpoints:
        try:
            _SENTINEL_PATH.touch()
        except OSError:
            log.debug("Could not write sentinel file %s", _SENTINEL_PATH)

    log.info("Sync complete - endpoints=%d/%d, committed_rows=%d", successful_endpoints, len(endpoints), total)
    return successful_endpoints == len(endpoints) and view_ready
