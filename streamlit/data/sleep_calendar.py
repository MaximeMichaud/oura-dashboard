"""Write main sleeps as an iCalendar file (RFC 5545), from nights that are already loaded."""

from __future__ import annotations

from datetime import date, datetime, timezone
from typing import NamedTuple
from uuid import UUID, uuid5
from zoneinfo import ZoneInfo

import pandas as pd

from data.sleep_schedule import _parse, _sleeps

# A different value would give every night a new identifier and break updates of events already imported.
_NAMESPACE = UUID("bc476860-66e6-4a93-ab69-dce1fa937ed9")


class SleepEvent(NamedTuple):
    """One main sleep under its Oura date, with both ends in UTC."""

    day: date
    begin: datetime
    finish: datetime


def _has_offset(value) -> bool:
    stamp = _parse(value)
    return stamp is not None and stamp.tzinfo is not None


def sleep_events(records: pd.DataFrame, timezone_name: str, *, demo: bool) -> list[SleepEvent]:
    """Apply the rules of the schedule table to the same records, and keep instants instead of clock times.

    Only synthetic nights may borrow the selected timezone. A personal time without a UTC offset is not
    an instant, and its event would move with the timezone chosen in the sidebar.
    """
    if not demo:
        times = records.reindex(columns=["bedtime_start", "bedtime_end"])
        records = records[times.map(_has_offset).all(axis=1).astype(bool)]
    return [
        SleepEvent(sleep.day.date(), sleep.begin, sleep.finish) for sleep in _sleeps(records, ZoneInfo(timezone_name))
    ]


def event_id(day: date, *, demo: bool) -> str:
    """Same identifier for a date in every export. It holds no Oura identifier, and demo nights have their own."""
    return str(uuid5(_NAMESPACE, f"{'demo' if demo else 'personal'}:{day.isoformat()}"))


def _utc(stamp: datetime) -> str:
    return stamp.astimezone(timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def sleep_calendar(events: list[SleepEvent], *, demo: bool, exported_at: datetime) -> bytes:
    """One private event per night that leaves the time free. RFC 5545 needs CRLF and at least one event.

    UTC times need no timezone definition and stay exact when a clock change repeats an hour. Every line is
    fixed ASCII text under the 75 bytes that would require folding.
    """
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//oura-dashboard//Sleep calendar//EN", "CALSCALE:GREGORIAN"]
    for event in events:
        lines += [
            "BEGIN:VEVENT",
            f"UID:{event_id(event.day, demo=demo)}",
            # The latest export wins in apps that compare revisions of the same event.
            f"DTSTAMP:{_utc(exported_at)}",
            f"DTSTART:{_utc(event.begin)}",
            f"DTEND:{_utc(event.finish)}",
            f"SUMMARY:{'Demo main sleep' if demo else 'Main sleep'}",
            "CLASS:PRIVATE",
            "TRANSP:TRANSPARENT",
            "END:VEVENT",
        ]
    return "\r\n".join([*lines, "END:VCALENDAR", ""]).encode("ascii")
