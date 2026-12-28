"""Compare stored records with the ones Oura still returns, without changing either."""

import logging
from collections import Counter
from datetime import date, timedelta

from sqlalchemy import text
from sqlalchemy.engine import Connection, Engine

from .api_client import OuraClient, RateLimitError, request_failure
from .auth import OAuthError, OAuthStoreUnavailable, refresh_advice
from .config import cfg
from .db import ingestion_guard
from .shutdown import check_stop

log = logging.getLogger(__name__)

# Collections of individually identified events, with the date field shared by the API and the table.
DAY_FIELDS = {"sleep": "day", "workout": "day", "session": "day", "tag": "day", "enhanced_tag": "start_day"}

# Oura may filter by UTC time or exclude the end date. The extra days keep an event close to
# local midnight, or moved to a neighboring date, from looking absent.
_MARGIN = timedelta(days=2)


def _fetch_days(client: OuraClient, endpoint: str, start: date, end: date) -> dict[str, date]:
    """Map every identifier Oura returns to its date. A partial or malformed response raises."""
    days = {}
    for record in client.fetch_all(endpoint, (start - _MARGIN).isoformat(), (end + _MARGIN).isoformat()):
        if not isinstance(record.get("id"), str) or not record["id"].strip():
            raise ValueError("Record without an identifier")
        days[record["id"]] = date.fromisoformat(record[DAY_FIELDS[endpoint]])
    return days


def _stored_days(conn: Connection, endpoint: str, start: date, end: date) -> dict[str, date]:
    day = DAY_FIELDS[endpoint]
    # A deletion already recorded locally no longer contributes to the main night.
    active = " AND type IS DISTINCT FROM 'deleted'" if endpoint == "sleep" else ""
    rows = conn.execute(
        text(f"SELECT id, {day} FROM {endpoint} WHERE {day} BETWEEN :start AND :end{active}"),
        {"start": start, "end": end},
    )
    return {record_id: stored_day for record_id, stored_day in rows}


def _reason(exc: Exception) -> str:
    """Describe a failure without the URL, parameters or rejected value its message can contain."""
    if isinstance(exc, (OAuthError, RateLimitError)):
        return str(exc)
    return request_failure(exc)


def _report(endpoint: str, start: date, end: date, stored: dict[str, date], returned: dict[str, date]) -> None:
    missing = Counter(day for record_id, day in stored.items() if record_id not in returned)
    moved = Counter(day for record_id, day in stored.items() if returned.get(record_id, day) != day)
    print(f"{endpoint}, {start} to {end}: {len(stored)} stored, {missing.total()} missing, {moved.total()} moved")
    if not missing and not moved:
        return

    stored_counts, returned_counts = Counter(stored.values()), Counter(returned.values())
    print("date        stored  returned  missing  moved")
    for day in sorted(missing.keys() | moved.keys()):
        print(f"{day}  {stored_counts[day]:>6}  {returned_counts[day]:>8}  {missing[day]:>7}  {moved[day]:>5}")
    if not returned:
        print("Oura returned nothing at all for this period. Check that it still grants access to this collection.")
    print("Missing means absent from this response, not deleted. Stored records were not changed.")


def check_missing(engine: Engine, client: OuraClient, endpoint: str, start: date) -> bool:
    """Print the stored events Oura no longer returns, as counts per date.

    Return whether the comparison completed, whatever it found. An incomplete one prints no counts.
    """
    today = cfg.local_date()
    try:
        with ingestion_guard(engine, read_only=True) as guard:
            if guard is None:
                log.warning("Another ingestion process is syncing this database, skipping this check")
                return False
            returned = _fetch_days(client, endpoint, start, today)
            # This read fails if the session holding the lock was lost during the API requests.
            stored = _stored_days(guard, endpoint, start, today)
        check_stop()
    except Exception as exc:
        log.error("[%s] Check incomplete, no result: %s", endpoint, _reason(exc))
        if isinstance(exc, OAuthError) and not isinstance(exc, OAuthStoreUnavailable):
            log.error("%s", refresh_advice(scheduled=False))
        return False
    _report(endpoint, start, today, stored, returned)
    return True
