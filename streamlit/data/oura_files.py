"""Read selected CSVs from the Oura Membership Hub in this Streamlit session only."""

from __future__ import annotations

import csv
import io
import json
import math
import re
from collections import deque
from datetime import date, datetime, timedelta
from functools import partial
from typing import Iterable, NamedTuple

from data.api_provider import ApiProvider

MAX_MIB = 32
MAX_ROWS = 20_000
# Limit both the fields retained from the export and the files the user sends.
# The account, journal, free-text comments, GPS routes and profile are never needed.
FILES = {
    "sleepmodel.csv": "sleep",
    "dailysleep.csv": "daily_sleep",
    "dailyreadiness.csv": "daily_readiness",
    "dailyactivity.csv": "daily_activity",
    "workout.csv": "workout",
}
_REQUIRED = {
    "sleep": ({"day", "type", "total_sleep_duration"},),
    "daily_readiness": ({"day", "score"},),
    "daily_sleep": ({"day", "score"},),
    "daily_activity": ({"day", "steps"}, {"day", "score"}),
    "workout": ({"day", "activity", "start_datetime", "end_datetime"},),
}
_NUMERIC = {
    "sleep": (
        "total_sleep_duration",
        "deep_sleep_duration",
        "light_sleep_duration",
        "rem_sleep_duration",
        "awake_time",
        "average_heart_rate",
        "lowest_heart_rate",
        "average_hrv",
        "efficiency",
        "latency",
        "average_breath",
    ),
    "daily_sleep": ("score",),
    "daily_readiness": ("score", "temperature_deviation", "temperature_trend_deviation"),
    "daily_activity": (
        "score",
        "steps",
        "active_calories",
        "total_calories",
        "equivalent_walking_distance",
        "average_met_minutes",
        "high_activity_time",
        "medium_activity_time",
        "low_activity_time",
        "sedentary_time",
        "resting_time",
        "non_wear_time",
        "target_calories",
        "target_meters",
    ),
    "workout": ("calories", "distance"),
}
_PERIOD = {"sleep": ("bedtime_start", "bedtime_end"), "workout": ("start_datetime", "end_datetime")}


class ExportError(ValueError):
    """A message safe to show without quoting filenames or personal records."""


class RowIssues(NamedTuple):
    """Incomplete rows of one file. Only counts, so they are safe to show."""

    skipped: int = 0  # Left out. Their columns, date or type cannot be trusted.
    emptied: int = 0  # Kept, but at least one impossible or unreadable value is missing.


def picker_limit_mb(limit_mib: int) -> int:
    """Streamlit's picker accepts only whole decimal MB. Check the exact total after upload."""
    return math.ceil(limit_mib * 1024**2 / 1_000_000)


def _missing(value):
    return value is None or (isinstance(value, str) and value.strip().lower() in ("", "null", "none"))


def _number(value):
    if _missing(value):
        return None
    if isinstance(value, bool):
        raise ValueError
    n = float(value)
    if not math.isfinite(n) or abs(n) > 1_000_000_000:
        raise ValueError
    return int(n) if n.is_integer() else n


def _instant(value):
    if _missing(value):
        return None
    stamp = datetime.fromisoformat(value)
    if stamp.utcoffset() is None or not 2000 <= stamp.year <= 2100:
        raise ValueError
    return stamp.isoformat()


def _numeric_map(value):
    if _missing(value):
        return {}
    doc = json.loads(value)
    if not isinstance(doc, dict) or len(doc) > 64:
        raise ValueError
    result = {key: _number(n) for key, n in doc.items() if re.fullmatch("[a-z_]{1,64}", key)}
    if any(score is not None and not 0 <= score <= 100 for score in result.values()):
        raise ValueError
    return result


def _series(value):
    if _missing(value):
        return None
    doc = json.loads(value)
    if not isinstance(doc, dict) or not isinstance(doc.get("items"), list) or len(doc["items"]) > 2880:
        raise ValueError
    interval = _number(doc.get("interval"))
    if not isinstance(interval, int) or not 1 <= interval <= 86400:
        raise ValueError
    return {
        "interval": interval,
        "timestamp": _instant(doc.get("timestamp")),
        "items": [_number(x) for x in doc["items"]],
    }


def _measurement(field, value):
    number = _number(value)
    if number is not None:
        # A thousands separator can look like a decimal point. Reading "12.000"
        # as 12 steps or "25.200" as 25 seconds changes the meaning of a night.
        whole = field in {"steps", "score", "latency", "active_calories", "total_calories"}
        if whole or field.endswith(("_duration", "_time")):
            if not re.fullmatch(r"[0-9]+(?:\.0+)?", value) or value.endswith(".000"):
                raise ValueError
        if field in ("score", "efficiency") and not 0 <= number <= 100:
            raise ValueError
        if (field.endswith(("_duration", "_time")) or field == "latency") and number > 172800:
            raise ValueError
        if number < 0 and not field.startswith("temperature_"):
            raise ValueError
    return number


def _phases(value):
    if _missing(value):
        return None
    if not re.fullmatch("[0-9]{1,5760}", value):
        raise ValueError
    return value


def _record(endpoint: str, raw: dict[str, str]) -> tuple[dict, set[str]]:
    """Return the row and the names of the values that had to be left empty.

    Raise ValueError without a readable date, or type for a sleep period. Nothing then tells what the row is.
    """
    day = date.fromisoformat(raw["day"])
    if not 2000 <= day.year <= 2100:
        raise ValueError
    row = {"day": day.isoformat()}
    emptied = set()

    def read(field, parse):
        try:
            return parse(raw.get(field))
        except (ValueError, TypeError, OverflowError, RecursionError):
            emptied.add(field)
            return None

    for field in _NUMERIC[endpoint]:
        row[field] = read(field, partial(_measurement, field))
    if endpoint in _PERIOD:
        start, end = _PERIOD[endpoint]
        row[start], row[end] = read(start, _instant), read(end, _instant)
        if row[start] and row[end]:
            length = datetime.fromisoformat(row[end]) - datetime.fromisoformat(row[start])
            # A deleted or rest period can have no length, but no sleep fits in it.
            if length < timedelta(0) or (not length and row.get("total_sleep_duration")):
                row[start] = row[end] = None
                emptied.update((start, end))
    if endpoint == "sleep":
        row["type"] = raw["type"].lower()
        if _missing(row["type"]) or not re.fullmatch("[a-z_]{1,50}", row["type"]):
            raise ValueError
        for field in ("heart_rate", "hrv"):
            row[field] = read(field, _series)
        for field in ("sleep_phase_30_sec", "sleep_phase_5_min"):
            row[field] = read(field, _phases)
    elif endpoint == "workout":
        for field in ("activity", "intensity", "source"):
            row[field] = None if _missing(raw.get(field)) else raw[field][:100]
    else:
        row["contributors"] = read("contributors", _numeric_map) or {}
        if endpoint == "daily_activity":
            row["timestamp"] = read("timestamp", _instant)
            row["class_5_min"] = raw.get("class_5_min")
    return row, emptied


def _take_record(lines: deque[str], delimiter: str) -> tuple[list[str], list[str] | None]:
    """Remove the next record. Return its lines and its cells, or None if its quotes are not valid CSV."""
    taken = []

    def take():
        while lines:
            taken.append(lines.popleft())
            yield taken[-1]

    try:
        return taken, next(csv.reader(take(), delimiter=delimiter, strict=True), [])
    except csv.Error:
        return taken, None


def _records(lines: deque[str], delimiter: str, width: int, line: int):
    """Yield the line number and the cells of each record. Skip blank ones. Cells are None if two readings fit."""

    def split(text):
        return text.rstrip("\r\n").split(delimiter)

    while lines:
        taken, cells = _take_record(lines, delimiter)
        if cells is None or (len(taken) > 1 and len(cells) != width):
            # Original files leave quotes as they are, so a label can start with one. It must not swallow
            # the rows below. Read this line without quoting and put the others back.
            lines.extendleft(reversed(taken[1:]))
            del taken[1:]
            cells = split(taken[0])
        elif any(len(split(text)) == width for text in taken[1:]):
            # A cell with a line break, or stray quotes in two rows. Never join two rows.
            yield from ((line + i, None) for i in range(len(taken)))
            cells = []
        cells = [cell.strip() for cell in cells]
        if any(cells):
            yield line, cells
        line += len(taken)


def _repeats_header(text: str, delimiter: str, required: tuple[set[str], ...]) -> bool:
    """Find the header of a second export, even glued to the last row of the first one."""
    names = {cell.strip('﻿" \t\r\n').lower() for cell in text.split(delimiter)}
    return any(len(group - names) <= 1 for group in required)


def _identity(endpoint: str, raw: dict[str, str], row: dict | None):
    if endpoint in _PERIOD and raw.get("id"):
        return raw["id"]
    # Multiple sessions on the same date are legitimate.
    return row and (row["day"], row.get("type"), *(row[field] for field in _PERIOD.get(endpoint, ())))


def _export_name(filename: str) -> str:
    """Use a known CSV name internally. Only rows determine the measurement dates."""
    name = filename.lower()
    dated = re.fullmatch(r"([a-z]+)_(\d{4}-\d\d-\d\d)_(\d{4}-\d\d-\d\d)\.csv", name)
    if dated:
        kind, first, last = dated.groups()
        try:
            if date.fromisoformat(first) <= date.fromisoformat(last):
                name = kind + ".csv"
        except ValueError:
            pass
    return "sleepmodel.csv" if name == "sleep.csv" else name


def _header(name: str, line: str, required: tuple[set[str], ...]) -> tuple[str, int, list[str]]:
    """Choose the separator by the required column names, independently for each file."""
    if len(line) <= 8192:
        for delimiter in (";", ",", "\t"):
            try:
                cells = next(csv.reader([line], delimiter=delimiter, strict=True))
            except csv.Error:
                continue
            fields = [cell.strip().lower() for cell in cells]
            # Unnamed trailing columns are allowed if they stay empty.
            while fields and not fields[-1]:
                fields.pop()
            if "" in fields or len(set(fields)) != len(fields):
                continue
            if any(group.issubset(fields) for group in required):
                return delimiter, len(cells), fields
    expected = "day and either steps or score" if len(required) > 1 else ", ".join(sorted(required[0]))
    raise ExportError(f"Check the header of {name}. Expected unique columns including {expected}.")


def _read(name: str, data: bytes) -> tuple[list[dict], RowIssues]:
    """Read a file and count the rows that are not complete.

    A few isolated ones do not close it. When they outnumber the sound rows, the file itself is in doubt.
    """
    endpoint = FILES[name]
    required = _REQUIRED[endpoint]
    try:
        lines = deque(io.StringIO(data.decode("utf-8-sig"), newline=""))
    except UnicodeDecodeError:
        raise ExportError(f"Could not read {name} as UTF-8 text. Use the original file from Oura.") from None

    delimiter, width, fields = _header(name, lines.popleft() if lines else "", required)
    # Accept an extra separator only when the entire body follows that convention.
    # An isolated extra cell can be a split number that shifts every value after it.
    if width == len(fields) and all(
        text.rstrip(" \r\n").endswith(delimiter) and text.count(delimiter) == width for text in lines if text.strip()
    ):
        width += 1
    first = 2
    for line, text in enumerate(lines, first):
        # The second export can belong to someone else.
        if _repeats_header(text, delimiter, required):
            raise ExportError(f"Found a second header in {name} on line {line}. Choose a single unedited export.")

    rows = []
    seen = {}
    doubtful = []
    skipped = 0
    for count, (line, cells) in enumerate(_records(lines, delimiter, width, first), 1):
        if count > MAX_ROWS:
            raise ExportError(f"Limit each file to {MAX_ROWS:,} rows.")
        row, emptied = None, set()
        # Oura CSVs can have padding after the last named column. Every
        # named column must still be present. Never shift a short row.
        if cells and len(fields) <= len(cells) <= width and not any(cells[len(fields) :]):
            cells = cells[: len(fields)]
            raw = dict(zip(fields, cells))
            try:
                row, emptied = _record(endpoint, raw)
            except ValueError:
                pass
            if identity := _identity(endpoint, raw, row):
                # Count an exact copy once. Nothing tells which one of two versions is right.
                content = hash(tuple(cells))
                if seen.get(identity) == content:
                    continue
                if identity in seen:
                    raise ExportError(
                        f"Two versions of a record in {name}, one on line {line}. Choose a single unedited export."
                    )
                seen[identity] = content
        if row is None:
            skipped += 1
            doubtful.append(line)
            continue
        if emptied:
            doubtful.append(line)
        if endpoint in _PERIOD and raw.get("id"):
            row["id"] = raw["id"]
        rows.append(row)
    issues = RowIssues(skipped, len(doubtful) - skipped)
    if len(doubtful) > len(rows) - issues.emptied:
        raise ExportError(f"Could not read {name} near line {doubtful[0]}. Use the original UTF-8 file from Oura.")
    return rows, issues


class ExportProvider(ApiProvider):
    """Reuse the API's transformations. All records come from the selected local files."""

    def __init__(self, files: Iterable[tuple[str, bytes]]):
        super().__init__("")
        self._records: dict[str, list[dict]] = {}
        # Only the files with incomplete rows, under their name in FILES.
        self.row_issues: dict[str, RowIssues] = {}
        size = 0
        for filename, data in files:
            name = _export_name(filename)
            if name not in FILES:
                raise ExportError("Choose only the supported CSV files from the App Data folder.")
            if FILES[name] in self._records:
                raise ExportError(f"Select only one copy of {name}.")
            size += len(data)
            if size > MAX_MIB * 1024**2:
                raise ExportError(f"Select at most {MAX_MIB} MiB in total.")
            self._records[FILES[name]], issues = _read(name, data)
            if any(issues):
                self.row_issues[name] = issues
        main_days = set()
        measured = set()
        self.excessive_durations: list[date] = []
        self.missing_durations: list[date] = []
        for row in self._records.get("sleep", []):
            if row["type"] != "long_sleep":
                continue
            day = date.fromisoformat(row["day"])
            main_days.add(day)
            if not row["total_sleep_duration"]:
                self.missing_durations.append(day)
            elif row["total_sleep_duration"] > 86400:
                # An impossible duration must not win over a usable sleep on the same date.
                self.excessive_durations.append(day)
                row["total_sleep_duration"] = None
            else:
                measured.add(day)
        if not main_days:
            raise ExportError("Include sleepmodel.csv with at least one main sleep (long_sleep).")
        self.last_night = max(main_days)
        self.first_night = min(main_days)
        self.nights = len(main_days)
        self.measured_nights = len(measured)
        self.collections = frozenset(self._records)
        self.filenames = frozenset(name for name, collection in FILES.items() if collection in self.collections)
        dates = [r["day"] for records in self._records.values() for r in records]
        self._first_day = date.fromisoformat(min(dates))
        self.last_day = date.fromisoformat(max(dates))

    def first_recorded_day(self, timezone_name: str) -> date:
        return self._first_day

    def _request(self, url, params):
        raise RuntimeError("File mode cannot request data from Oura.")

    def _fetch(self, endpoint, start=None, end=None, *, query_mode="date", response_mode="collection"):
        low = start.isoformat() if start else ""
        high = end.isoformat() if end else "9999-12-31"
        return [row for row in self._records.get(endpoint, []) if low <= row["day"] <= high]
