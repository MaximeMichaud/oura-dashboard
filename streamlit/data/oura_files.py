"""Read selected CSVs from the Oura Membership Hub in this Streamlit session only."""

from __future__ import annotations

import csv
import io
import json
import math
import re
from datetime import date, datetime
from typing import Iterable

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
    "sleep": {"day", "type", "total_sleep_duration"},
    "daily_readiness": {"day", "score"},
    "daily_sleep": {"day", "score"},
    "daily_activity": {"day", "steps"},
    "workout": {"day", "activity", "start_datetime", "end_datetime"},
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


class ExportError(ValueError):
    """A message safe to show without quoting filenames or personal records."""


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


def _record(endpoint: str, raw: dict[str, str]) -> dict:
    day = date.fromisoformat(raw["day"])
    if not 2000 <= day.year <= 2100:
        raise ValueError
    row = {"day": day.isoformat()}
    for field in _NUMERIC[endpoint]:
        number = _number(raw.get(field))
        if number is not None:
            if field in ("score", "efficiency") and not 0 <= number <= 100:
                raise ValueError
            if (field.endswith(("_duration", "_time")) or field == "latency") and number > 172800:
                raise ValueError
            if number < 0 and not field.startswith("temperature_"):
                raise ValueError
        row[field] = number
    if endpoint == "sleep":
        row["type"] = raw["type"].strip().lower()
        if not re.fullmatch("[a-z_]{1,50}", row["type"]):
            raise ValueError
        for field in ("bedtime_start", "bedtime_end"):
            row[field] = _instant(raw.get(field))
        if row["bedtime_start"] and row["bedtime_end"]:
            if datetime.fromisoformat(row["bedtime_start"]) >= datetime.fromisoformat(row["bedtime_end"]):
                raise ValueError
        for field in ("heart_rate", "hrv"):
            row[field] = _series(raw.get(field))
        for field in ("sleep_phase_30_sec", "sleep_phase_5_min"):
            series = raw.get(field)
            if not _missing(series):
                if not re.fullmatch("[0-9]{1,5760}", series):
                    raise ValueError
                row[field] = series
    elif endpoint == "workout":
        for field in ("activity", "intensity", "source"):
            if not _missing(raw.get(field)):
                row[field] = raw[field][:100]
        for field in ("start_datetime", "end_datetime"):
            row[field] = _instant(raw[field])
        if not (row.get("activity") and row["start_datetime"] and row["end_datetime"]):
            raise ValueError
        if datetime.fromisoformat(row["end_datetime"]) < datetime.fromisoformat(row["start_datetime"]):
            raise ValueError
    else:
        row["contributors"] = _numeric_map(raw.get("contributors"))
        if endpoint == "daily_activity":
            row["timestamp"] = _instant(raw.get("timestamp"))
            row["class_5_min"] = raw.get("class_5_min")
    return row


def _read(name: str, data: bytes) -> list[dict]:
    endpoint = FILES[name]
    line = 1
    rows = []
    seen = set()
    try:
        with io.TextIOWrapper(io.BytesIO(data), encoding="utf-8-sig", newline="") as source:
            header = source.readline(8193)
            if len(header) > 8192:
                raise ValueError
            reader = csv.reader(source, delimiter=";" if ";" in header else ",", strict=True)
            source.seek(0)
            fields = [field.strip().lower() for field in next(reader, [])]
            if "" in fields or len(set(fields)) != len(fields) or not _REQUIRED[endpoint].issubset(fields):
                required = ", ".join(sorted(_REQUIRED[endpoint]))
                raise ExportError(f"Check the header of {name}. Expected unique columns including {required}.")
            for cells in reader:
                line = reader.line_num
                if not cells:
                    continue
                if len(rows) >= MAX_ROWS:
                    raise ExportError(f"Limit each file to {MAX_ROWS:,} rows.")
                raw = dict(zip(fields, (cell.strip() for cell in cells), strict=True))
                row = _record(endpoint, raw)
                # Multiple sessions on the same date are legitimate. Exact duplicates are not.
                if endpoint in {"sleep", "workout"}:
                    identity = raw.get("id") or (
                        row["day"],
                        row.get("type"),
                        row.get("bedtime_start") or row.get("start_datetime"),
                        row.get("bedtime_end") or row.get("end_datetime"),
                    )
                    if raw.get("id"):
                        row["id"] = raw["id"]
                else:
                    identity = row["day"]
                if identity in seen:
                    raise ExportError(f"Duplicate record in {name} on line {line}. Choose a single unedited export.")
                seen.add(identity)
                rows.append(row)
    except ExportError:
        raise
    except (csv.Error, ValueError, TypeError, OverflowError, RecursionError):
        raise ExportError(f"Could not read {name} near line {line}. Use the original UTF-8 file from Oura.") from None
    return rows


class ExportProvider(ApiProvider):
    """Reuse the API's transformations. All records come from the selected local files."""

    def __init__(self, files: Iterable[tuple[str, bytes]]):
        super().__init__("")
        self._records: dict[str, list[dict]] = {}
        size = 0
        for filename, data in files:
            name = filename.lower()
            if name not in FILES:
                raise ExportError("Choose only the supported CSV files from the App Data folder.")
            if FILES[name] in self._records:
                raise ExportError(f"Select only one copy of {name}.")
            size += len(data)
            if size > MAX_MIB * 1024**2:
                raise ExportError(f"Select at most {MAX_MIB} MB in total.")
            self._records[FILES[name]] = _read(name, data)
        main_days = [date.fromisoformat(r["day"]) for r in self._records.get("sleep", []) if r["type"] == "long_sleep"]
        if not main_days:
            raise ExportError("Include sleepmodel.csv with at least one main sleep (long_sleep).")
        self.last_night = max(main_days)
        self.first_night = min(main_days)
        self.nights = len(set(main_days))
        self.collections = frozenset(self._records)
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
