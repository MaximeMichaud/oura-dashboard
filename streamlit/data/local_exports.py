"""CSV and JSON exports shared by the pages and the terminal. This module never loads Streamlit."""

from __future__ import annotations

import csv
import io
import json
import re
from datetime import date, datetime
from math import inf, isfinite
from zoneinfo import ZoneInfo

import pandas as pd

from data.daily_export import checked_columns, read_daily
from data.personal import night_readings
from data.tag_insights import _tag_name

DATASETS = ("daily", "nights", "overview", "activity", "workouts", "tags")
FORMATS = ("csv", "json")

NIGHT_COLUMNS = ("day", "sleep_minutes", "deep_minutes", "hrv_ms")
OVERVIEW_COLUMNS = ("day", "sleep_score", "readiness_score", "steps")
ACTIVITY_COLUMNS = ("day", "steps", "active_calories", "total_calories", "distance_km", "score")
WORKOUT_COLUMNS = (
    "day",
    "start_time",
    "end_time",
    "duration_minutes",
    "activity",
    "intensity",
    "source",
    "calories_kcal",
    "distance_km",
)
TAG_COLUMNS = ("start_day", "end_day", "start_time", "end_time", "name", "collection")

# Overview and Activity repeat the page queries, so the same dates give the same bytes.
_NIGHTS = """
    SELECT day, total_sleep, deep_sleep / 3600.0 AS deep, average_hrv AS hrv
    FROM sleep_primary
    WHERE day >= %(start)s AND day <= %(end)s
    ORDER BY day
"""
_OVERVIEW = """
    SELECT day, s.score AS sleep_score, r.score AS readiness_score, a.steps
    FROM daily_sleep s
    FULL OUTER JOIN daily_readiness r USING (day)
    FULL OUTER JOIN daily_activity a USING (day)
    WHERE day >= %(start)s AND day <= %(end)s
    ORDER BY day
"""
_ACTIVITY = """
    SELECT day, steps, active_calories, total_calories,
           equivalent_walking_distance / 1000.0 AS distance_km,
           NULLIF(score, 0) AS score
    FROM daily_activity
    WHERE day >= %(start)s AND day <= %(end)s
    ORDER BY day
"""
# Free text stays in the database. Only its presence is read.
_WORKOUTS = r"""
    SELECT day, start_datetime, end_datetime, activity, intensity, source, calories, distance,
           label ~ '\S' AS has_private_text
    FROM workout
    WHERE day >= %(start)s AND day <= %(end)s
    ORDER BY day, start_datetime, id
"""
_TAGS = r"""
    SELECT start_day, end_day, start_time, end_time, name, code, collection, has_private_text
    FROM (
        SELECT tag.day AS start_day, NULL::date AS end_day,
               tag.timestamp AS start_time, NULL::timestamptz AS end_time,
               item.value AS name, NULL::text AS code, 'tag'::text AS collection,
               tag.text ~ '\S' AS has_private_text, tag.id AS id, item.ordinality AS ordinality
        FROM tag LEFT JOIN LATERAL
             jsonb_array_elements_text(tag.tags) WITH ORDINALITY AS item(value, ordinality) ON TRUE
        WHERE tag.day >= %(start)s AND tag.day <= %(end)s
        UNION ALL
        SELECT start_day, end_day, start_time, end_time, custom_name, tag_type_code, 'enhanced_tag'::text,
               comment ~ '\S', id, 1
        FROM enhanced_tag
        WHERE start_day <= %(end)s AND GREATEST(start_day, end_day) >= %(start)s
    ) AS entries
    ORDER BY start_day, start_time, collection, id, ordinality
"""

_CONTROL_CHARACTERS = re.compile(r"[\x00-\x1f\x7f-\x9f\u2028\u2029]+")
_FORMULA_STARTS = ("=", "+", "-", "@", "＝", "＋", "－", "＠")


def daily_values(frame: pd.DataFrame, columns: tuple[str, ...]) -> pd.DataFrame:
    """Keep the requested date and numeric measurements, one row per day in date order."""
    daily = frame.reindex(columns=columns).copy()
    daily["day"] = pd.to_datetime(daily["day"]).dt.date
    daily = daily.dropna(subset=["day"]).sort_values("day", kind="stable").drop_duplicates("day", keep="last")
    for name in columns[1:]:
        daily[name] = pd.to_numeric(daily[name], errors="coerce").convert_dtypes()
    return daily


def daily_csv(frame: pd.DataFrame, columns: tuple[str, ...]) -> bytes:
    """Export only the requested date and numeric measurements, with stable headers."""
    return daily_values(frame, columns).to_csv(index=False, lineterminator="\n").encode("utf-8")


def export_data(
    cursor, dataset: str, start: date, end: date, timezone: str, fmt: str, *, columns: tuple[str, ...] | None = None
) -> tuple[str, int, bool]:
    """Return the text, the number of days with exported data and whether private text was left out.

    Both dates are included. The cursor returns plain tuples, inside a transaction owned by the caller.
    """
    if dataset not in DATASETS or fmt not in FORMATS:
        raise ValueError("Unknown export dataset or format.")
    zone = ZoneInfo(timezone)
    if dataset == "daily":
        columns = checked_columns(columns)
        rows = read_daily(cursor, start, end, columns)
        days = sum(any(row[name] is not None for name in columns) for row in rows)
        return daily_file(rows, columns, fmt), days, False
    if columns is not None:
        raise ValueError("Choose columns only for the daily export.")
    if dataset == "workouts":
        return _export_workouts(cursor, start, end, zone, fmt)
    if dataset == "tags":
        return _export_tags(cursor, start, end, zone, fmt)
    if dataset == "nights":
        columns, frame = NIGHT_COLUMNS, _night_frame(cursor, start, end)
    elif dataset == "overview":
        columns = OVERVIEW_COLUMNS
        frame = _read_frame(cursor, _OVERVIEW, columns, start, end)
    else:
        columns = ACTIVITY_COLUMNS
        frame = _read_frame(cursor, _ACTIVITY, columns, start, end)
    values = daily_values(frame, columns)
    days = len(values.dropna(how="all", subset=list(columns[1:])))
    output = daily_csv(frame, columns).decode("utf-8") if fmt == "csv" else _json(_records(values))
    return output, days, False


def _read(cursor, sql: str, start: date, end: date) -> list[tuple]:
    cursor.execute(sql, {"start": start, "end": end})
    return cursor.fetchall()


def _read_frame(cursor, sql: str, columns: tuple[str, ...], start: date, end: date) -> pd.DataFrame:
    # pandas.read_sql converts NUMERIC the same way for the pages.
    return pd.DataFrame.from_records(_read(cursor, sql, start, end), columns=columns, coerce_float=True)


def _night_frame(cursor, start: date, end: date) -> pd.DataFrame:
    """Use the readings of the home page, without the dates that have none."""
    sleep = _read_frame(cursor, _NIGHTS, ("day", "total_sleep", "deep", "hrv"), start, end)
    readings = night_readings(sleep, sleep, start, end)
    return readings.where(readings < inf).dropna(how="all").reset_index()


def _export_workouts(cursor, start: date, end: date, zone: ZoneInfo, fmt: str) -> tuple[str, int, bool]:
    rows = []
    private = False
    for day, begin, finish, activity, intensity, source, calories, distance, has_text in _read(
        cursor, _WORKOUTS, start, end
    ):
        private = private or bool(has_text)
        minutes = (finish - begin).total_seconds() / 60 if begin and finish and finish >= begin else None
        rows.append(
            {
                "day": day.isoformat(),
                "start_time": _local_time(begin, zone),
                "end_time": _local_time(finish, zone),
                "duration_minutes": _number(minutes),
                "activity": _single_line(activity),
                "intensity": _single_line(intensity),
                "source": _single_line(source),
                "calories_kcal": _number(calories),
                "distance_km": None if distance is None else _number(distance / 1000),
            }
        )
    return _render(rows, WORKOUT_COLUMNS, fmt), len({row["day"] for row in rows}), private


def _export_tags(cursor, start: date, end: date, zone: ZoneInfo, fmt: str) -> tuple[str, int, bool]:
    """Write one row per tag name. An entry without a name keeps its row and its dates."""
    rows = []
    days: set[int] = set()
    private = False
    for first, last, begin, finish, name, code, collection, has_text in _read(cursor, _TAGS, start, end):
        private = private or bool(has_text)
        rows.append(
            {
                "start_day": first.isoformat(),
                "end_day": last.isoformat() if last else None,
                "start_time": _local_time(begin, zone),
                "end_time": _local_time(finish, zone),
                "name": _single_line(_tag_name(name, code)),
                "collection": collection,
            }
        )
        # Count the covered days of the selected period only. The row keeps its original dates.
        covered_until = min(max(first, last or first), end)
        days.update(range(max(first, start).toordinal(), covered_until.toordinal() + 1))
    return _render(rows, TAG_COLUMNS, fmt), len(days), private


def _local_time(value: datetime | None, zone: ZoneInfo) -> str | None:
    return value.astimezone(zone).isoformat(timespec="seconds") if value else None


def _number(value: float | None) -> int | float | None:
    if value is None or not isfinite(value):
        return None
    return int(value) if float(value).is_integer() else float(value)


def _single_line(value: str | None) -> str | None:
    """Names are free text. A line break or a terminal control code must not reach the output."""
    return _CONTROL_CHARACTERS.sub(" ", value or "").strip() or None


def _csv_cell(value):
    """Spreadsheets run text that looks like a formula. The apostrophe keeps it as text."""
    return f"'{value}" if isinstance(value, str) and value.startswith(_FORMULA_STARTS) else value


def _records(values: pd.DataFrame) -> list[dict]:
    values = values.assign(day=values["day"].map(date.isoformat))
    rows = zip(*(values[name].tolist() for name in values))
    return [{name: None if pd.isna(value) else value for name, value in zip(values, row)} for row in rows]


def _json(rows: list[dict]) -> str:
    return json.dumps(rows, ensure_ascii=False, allow_nan=False, indent=2) + "\n"


def daily_file(rows: list[dict], columns: tuple[str, ...], fmt: str = "csv") -> str:
    """Use the same ordered, selected fields in Streamlit and the terminal."""
    return _render(rows, ("day", *columns), fmt)


def _render(rows: list[dict], columns: tuple[str, ...], fmt: str) -> str:
    if fmt == "json":
        return _json(rows)
    output = io.StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=columns, lineterminator="\n")
    writer.writeheader()
    writer.writerows({name: _csv_cell(value) for name, value in row.items()} for row in rows)
    return output.getvalue()
