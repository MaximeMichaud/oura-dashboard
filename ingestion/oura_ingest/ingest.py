import itertools
import logging
import re
import threading
import time
from contextlib import ExitStack
from dataclasses import dataclass, field
from datetime import date, timedelta
from pathlib import Path

import requests
from psycopg2.errors import CardinalityViolation
from sqlalchemy import text
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.exc import DBAPIError, SQLAlchemyError

from .api_client import OuraClient
from .auth import OAuthError
from .config import cfg
from .endpoints import ALL_ENDPOINTS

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

_sync_lock = threading.Lock()
_SENTINEL_PATH = Path("/tmp/oura-last-sync")

# Only allow safe SQL identifiers (lowercase letters, digits, underscores)
_SAFE_IDENT = re.compile(r"^[a-z_][a-z0-9_]*$")


def _validate_ident(name: str) -> str:
    if not _SAFE_IDENT.match(name):
        raise ValueError(f"Invalid SQL identifier: {name!r}")
    return name


def _get_start_date(
    engine: Engine,
    endpoint_name: str,
    initial_history_days: int | None = None,
    always_full_sync: bool = False,
    today: date | None = None,
) -> str:
    """Get the start date for an endpoint: last sync date minus overlap, or HISTORY_START_DATE."""
    if always_full_sync:
        return cfg.HISTORY_START_DATE
    with engine.connect() as conn:
        row = conn.execute(
            text("SELECT last_sync_date FROM sync_log WHERE endpoint = :ep"),
            {"ep": endpoint_name},
        ).fetchone()
    if row and row[0]:
        d = row[0] - timedelta(days=cfg.OVERLAP_DAYS)
        return d.isoformat()
    history_start = date.fromisoformat(cfg.HISTORY_START_DATE)
    if initial_history_days is not None:
        today = today or cfg.local_date()
        history_start = max(history_start, today - timedelta(days=initial_history_days))
    return history_start.isoformat()


def _upsert_batch(engine: Engine, table: str, pk: str, rows: list[dict]) -> int:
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
    sql = insert + ", ".join([placeholders] * len(rows)) + conflict

    with engine.begin() as conn:
        try:
            with conn.begin_nested():
                conn.exec_driver_sql(sql, tuple(itertools.chain.from_iterable(params)))
        except DBAPIError as exc:
            if not isinstance(exc.orig, CardinalityViolation):
                raise
            # PostgreSQL cannot update the same key twice in one statement.
            # Replay in order after the savepoint rollback, including equivalent timestamps.
            conn.exec_driver_sql(insert + placeholders + conflict, params)
    return len(rows)


def _upsert(engine: Engine, table: str, pk: str, rows: list[dict]) -> int:
    """UPSERT rows in batches."""
    if not rows:
        return 0
    total = 0
    for i in range(0, len(rows), BATCH_SIZE):
        batch = rows[i : i + BATCH_SIZE]
        total += _upsert_batch(engine, table, pk, batch)
    return total


def _update_sync_log(conn: Connection, endpoint_name: str, count: int, sync_date: date | None = None):
    sql = (
        "INSERT INTO sync_log (endpoint, last_sync_date, record_count, updated_at,"
        " last_error, consecutive_failures, last_success_at) "
        "VALUES (:ep, :d, :c, now(), NULL, 0, now()) "
        "ON CONFLICT (endpoint) DO UPDATE SET "
        "last_sync_date = :d, record_count = :c, updated_at = now(), "
        "last_error = NULL, consecutive_failures = 0, last_success_at = now() "
        "WHERE sync_log.last_sync_date IS NULL OR sync_log.last_sync_date <= EXCLUDED.last_sync_date"
    )
    cursor_date = sync_date or cfg.local_date()
    conn.execute(text(sql), {"ep": endpoint_name, "d": cursor_date.isoformat(), "c": count})


def _record_sync_failure(engine: Engine, endpoint_name: str, error_msg: str, count: int):
    sql = (
        "INSERT INTO sync_log (endpoint, updated_at, last_error, consecutive_failures, record_count) "
        "VALUES (:ep, now(), :err, 1, :cnt) "
        "ON CONFLICT (endpoint) DO UPDATE SET "
        "last_error = :err, consecutive_failures = sync_log.consecutive_failures + 1, "
        "record_count = CASE WHEN sync_log.last_sync_date IS NULL THEN EXCLUDED.record_count "
        "ELSE sync_log.record_count END, updated_at = now()"
    )
    with engine.begin() as conn:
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
            except Exception:
                failed_count += 1
                rec_id = rec.get("id", rec.get("day", "?"))
                log.warning("[%s] Transform error for record: %s", ep.name, rec_id, exc_info=True)

    # Let the combiner see the end of a complete response before reporting bad
    # documents. An interrupted page still raises immediately, before aggregation.
    rows = valid_rows()
    yield from ep.combine_rows(rows) if ep.combine_rows is not None else rows
    if failed_count:
        raise TransformError(ep.name, failed_count)


def sync_endpoint(
    engine: Engine,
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

    # Staleness gap warning
    gap_days = (today - resume).days
    if gap_days > 3 and not ep.always_full_sync:
        log.warning("[%s] Sync gap: %d days behind", ep.name, gap_days)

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
    except TransformError as exc:
        exc.record_count = progress.committed_rows
        exc.duration = progress.elapsed()
        raise

    count = progress.committed_rows
    duration = progress.elapsed()

    # Batches commit independently, but a cursor and its successful attempt
    # must become visible together. A failed history write leaves a safe retry point.
    with engine.begin() as conn:
        _update_sync_log(conn, ep.name, count, today)
        _record_sync_history(conn, ep.name, count, duration, "success")
    log.info("[%s] Upserted %d records in %.1fs", ep.name, count, duration)
    return count


def sync_all(
    engine: Engine, client: OuraClient, only_endpoint: str | None = None, *, backfill_from: date | None = None
) -> bool:
    """Return whether all requested endpoints synced successfully, including empty results."""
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
        # Keep the lock across batch commits and API waits, without holding a
        # transaction open. Detaching closes the session (and releases the lock)
        # on every exit instead of returning it to the pool.
        guard = stack.enter_context(engine.connect())
        guard.execution_options(isolation_level="AUTOCOMMIT")
        guard.detach()
        if not guard.scalar(text("SELECT pg_try_advisory_lock(hashtext('oura-dashboard.ingestion'))")):
            log.warning("Another ingestion process is syncing this database, skipping this run")
            return False

        total = 0
        successful_endpoints = 0
        for ep in endpoints:
            progress = _SyncProgress()
            try:
                total += sync_endpoint(engine, client, ep, progress=progress, backfill_from=backfill_from)
                successful_endpoints += 1
            except Exception as e:
                auth_error = None
                if isinstance(e, OAuthError):
                    auth_error = "Oura OAuth token refresh failed"
                    log.critical("%s (%s). Stopping all syncs; re-run 'make oauth-setup'.", auth_error, e)
                elif isinstance(e, requests.HTTPError) and e.response is not None and e.response.status_code == 401:
                    auth_error = "Oura API token is invalid or expired (401)"
                    log.critical("%s. Stopping all syncs.", auth_error)

                message = auth_error or str(e)
                count = progress.committed_rows
                total += count
                duration = progress.elapsed()
                try:
                    _record_sync_failure(engine, ep.name, message, count)
                    with engine.begin() as conn:
                        _record_sync_history(conn, ep.name, count, duration, "error", message)
                except SQLAlchemyError:
                    if not auth_error:
                        raise
                    log.exception("[%s] Could not record the authentication failure", ep.name)
                if auth_error:
                    raise TokenExpiredError(auth_error) from e
                log.error("[%s] Sync failed", ep.name, exc_info=True)

        # Refresh materialized view after sync (CONCURRENTLY cannot run inside a transaction)
        try:
            with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
                conn.execute(text("REFRESH MATERIALIZED VIEW CONCURRENTLY sleep_primary"))
            log.info("Refreshed materialized view sleep_primary")
        except Exception:
            log.warning("Could not refresh sleep_primary view", exc_info=True)

        # A failed run must not make the ingestion healthcheck look fresh.
        if successful_endpoints:
            try:
                _SENTINEL_PATH.touch()
            except OSError:
                log.debug("Could not write sentinel file %s", _SENTINEL_PATH)

        log.info("Sync complete - endpoints=%d/%d, committed_rows=%d", successful_endpoints, len(endpoints), total)
        return successful_endpoints == len(endpoints)
