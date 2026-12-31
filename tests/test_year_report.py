"""A sleep year holds the main nights of the calendar years asked for, and nothing else about its owner."""

import csv
import io
import json
import os
import re
import subprocess
import sys
from base64 import b64decode
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock, Mock

import oura_local as cli
import pandas as pd
import pytest
from components import year_report
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.oura_files import ExportProvider
from data.postgres_provider import PostgresProvider
from data.year_report import MARKER, TEMPLATE, add_daily, load_year, query_year, recorded_years, render_year
from sqlalchemy import create_engine, text
from streamlit.testing.v1 import AppTest

import streamlit as st

STREAMLIT = Path(__file__).parents[1] / "streamlit"
ZONE = "America/Toronto"
TODAY = date(2025, 3, 9)
FIELDS = ["day", "sleep", "deep", "hrv", "low", "bed", "wake"]


def _night(day, bed=None, wake=None, sleep=25200, deep=3600, hrv=45, low=50, kind="long_sleep", **fields):
    return {
        "id": f"{kind}-{day}-{sleep}",
        "day": day,
        "type": kind,
        "bedtime_start": bed,
        "bedtime_end": wake,
        "total_sleep_duration": sleep,
        "deep_sleep_duration": deep,
        "average_hrv": hrv,
        "lowest_heart_rate": low,
        **fields,
    }


NIGHTS = [
    _night("2023-12-31", "2023-12-30T23:00:00-05:00", "2023-12-31T07:00:00-05:00"),
    # The night of New Year's Eve belongs to the Oura date of its morning.
    _night("2024-01-01", "2023-12-31T23:40:00-05:00", "2024-01-01T07:10:00-05:00", 25211, 4321, 48.5, 47),
    _night("2024-01-02", "2024-01-02T00:15:00-05:00", "2024-01-02T06:45:20-05:00", 21000, 0, None),
    _night("2024-02-29", "2024-02-28T22:00:00+09:00", "2024-02-29T06:00:00+09:00"),
    _night("2024-03-10", "2024-03-09T23:00:00-05:00", "2024-03-10T07:00:00-04:00"),
    _night("2024-06-01", None, None, 24000, None, 0, None),
    _night("2024-06-02", "2024-06-01T23:00:00-04:00", "2024-06-02T07:00:00-04:00", None, None),
    _night("2024-12-31", "2024-12-30T23:59:40-05:00", "2024-12-31T07:00:00-05:00"),
    _night("2025-01-01", "2024-12-31T23:00:00-05:00", "2025-01-01T07:00:00-05:00"),
]
OTHERS = [
    _night("2024-01-01", "2024-01-01T08:00:00-05:00", "2024-01-01T09:00:00-05:00", 3000),
    _night("2024-01-02", "2024-01-02T14:00:00-05:00", "2024-01-02T23:00:00-05:00", 30000, kind="late_nap"),
    _night("2024-08-01", "2024-08-01T14:00:00-04:00", "2024-08-01T15:00:00-04:00", 3000, kind="late_nap"),
]
YEAR_2024 = [
    ("2024-01-01", 25211, 4321, 48.5, 47, 1420, 430),
    ("2024-01-02", 21000, 0, None, 50, 15, 405),
    # A trip keeps the clock of its own bedtime.
    ("2024-02-29", 25200, 3600, 45, 50, 1320, 360),
    ("2024-03-10", 25200, 3600, 45, 50, 1380, 420),
    ("2024-06-01", 24000, None, None, None, None, None),
    # As in the browser viewer, 23:59:40 belongs to minute 23:59.
    ("2024-12-31", 25200, 3600, 45, 50, 1439, 420),
]
EXPECTED = [dict(zip(FIELDS, values)) for values in YEAR_2024]
YEAR_2023 = [dict(zip(FIELDS, ("2023-12-31", 25200, 3600, 45, 50, 1380, 420)))]

# Invented daily values. Steps have the date of their own day, not of the night that follows.
DAILY_FIELDS = ["sleepScore", "readiness", "steps"]
DAILY = {
    "daily_sleep": [
        {"day": "2023-12-31", "score": 64},
        {"day": "2024-01-01", "score": 81},
        {"day": "2024-01-02", "score": 0},
        {"day": "2024-01-03", "score": 99},  # No main night that day.
        {"day": "2024-02-29", "score": 1},
        {"day": "2024-12-31", "score": 100},
        {"day": "2025-01-01", "score": 72},
    ],
    "daily_readiness": [
        {"day": "2024-01-01", "score": 77},
        {"day": "2024-01-02", "score": None},
        {"day": "2024-03-10", "score": 68},
        {"day": "2025-01-01", "score": 70},
    ],
    "daily_activity": [
        {"day": "2023-12-30", "steps": 4100, "non_wear_time": 900},
        {"day": "2023-12-31", "steps": 9012, "non_wear_time": 600},
        {"day": "2024-01-01", "steps": 350, "non_wear_time": 86400},
        {"day": "2024-02-28", "steps": 0, "non_wear_time": 0},
        {"day": "2024-03-09", "steps": 5000, "non_wear_time": None},
        {"day": "2024-05-31", "steps": 0, "non_wear_time": None},
        {"day": "2024-06-01", "steps": 6400, "non_wear_time": 0},  # The next night has no sleep duration.
        {"day": "2024-12-30", "steps": 7000, "non_wear_time": 86399},
        {"day": "2024-12-31", "steps": 8000, "non_wear_time": 0},
    ],
}
DAILY_2024 = [
    (81, 77, 9012),
    (None, None, None),
    (1, None, 0),
    (None, 68, 5000),
    (None, None, None),
    (100, None, 7000),
]


def _with_daily(nights, values):
    return [{**night, **dict(zip(DAILY_FIELDS, row, strict=True))} for night, row in zip(nights, values, strict=True)]


EXPECTED_DAILY = _with_daily(EXPECTED, DAILY_2024)
YEAR_2023_DAILY = _with_daily(YEAR_2023, [(64, None, 4100)])


@pytest.fixture(autouse=True)
def template(tmp_path, monkeypatch):
    page = tmp_path / "index.html"
    page.write_text(f"<!doctype html><title>Été</title>{MARKER}<script>const page = 1</script>", encoding="utf-8")
    monkeypatch.setattr("data.year_report.TEMPLATE", page)
    return page


def _api(*records, **daily):
    provider = ApiProvider("test-token")
    collections = {"sleep": records, **daily}

    def fetch(endpoint, start=None, end=None, **_):
        return [row for row in collections.get(endpoint, ()) if str(start) <= row["day"] <= str(end)]

    provider._fetch = Mock(side_effect=fetch)
    return provider


def _export(*records, **daily):
    files = []
    for name, rows in {"sleepmodel": records, **daily}.items():
        out = io.StringIO()
        writer = csv.DictWriter(out, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
        files.append((name.replace("_", "") + ".csv", out.getvalue().encode()))
    return ExportProvider(files)


class Cursor:
    """Main nights as psycopg2 returns them, with instants in UTC.

    Without daily values, a statement on any other table fails the test.
    """

    def __init__(self, *nights, daily=None):
        self.nights = nights
        self.daily = daily
        self.periods = []
        self.daily_periods = []

    def execute(self, sql, params):
        if self.daily is not None and "daily_activity" in sql:
            start, end = str(params["start"]), str(params["end"])
            self.daily_periods.append((start, end))
            tables = [{row["day"]: row for row in self.daily.get(name, ())} for name in DAILY]
            days = sorted({day for table in tables for day in table if start <= day <= end})
            sleep, readiness, activity = tables
            self.rows = [
                (
                    date.fromisoformat(day),
                    sleep.get(day, {}).get("score"),
                    readiness.get(day, {}).get("score"),
                    activity.get(day, {}).get("steps"),
                    activity.get(day, {}).get("non_wear_time"),
                )
                for day in days
            ]
            return
        assert "FROM sleep_primary" in sql
        if "max(day)" in sql:
            days = [n["day"] for n in self.nights if n["total_sleep_duration"] and n["day"] <= str(params[0])]
            self.rows = [(date.fromisoformat(max(days)) if days else None,)]
            return
        self.periods.append((str(params["start"]), str(params["end"])))
        self.rows = [self._row(n) for n in self.nights if str(params["start"]) <= n["day"] <= str(params["end"])]

    @staticmethod
    def _row(night):
        def utc(value):
            return datetime.fromisoformat(value).astimezone(timezone.utc) if value else None

        deep = night["deep_sleep_duration"]
        return (
            date.fromisoformat(night["day"]),
            night["total_sleep_duration"],
            None if deep is None else deep / 3600,
            night["average_hrv"],
            night["lowest_heart_rate"],
            utc(night["bedtime_start"]),
            utc(night["bedtime_end"]),
            night["bedtime_start"],
            *(
                night[key] / 3600 if night.get(key) is not None else None
                for key in ("light_sleep_duration", "rem_sleep_duration")
            ),
        )

    def fetchone(self):
        return self.rows[0]

    def fetchall(self):
        return self.rows


def _payload(page):
    (data,) = re.findall(r'<template id="oura-year-data">([A-Za-z0-9+/]+=*)</template>', page)
    return json.loads(b64decode(data, validate=True).decode("utf-8"))


# -- Nights --


@pytest.mark.parametrize("source", ["api", "export", "terminal"])
def test_every_source_gives_the_same_main_nights_of_the_calendar_year(source):
    if source == "terminal":
        year, nights = query_year(Cursor(*NIGHTS), 2024, TODAY, ZONE)
        assert year == 2024
    else:
        provider = (_api if source == "api" else _export)(*NIGHTS, *OTHERS)
        nights = load_year(provider, 2024, TODAY, ZONE)
    assert nights == EXPECTED
    assert all(list(night) == FIELDS for night in nights)
    assert all(type(night[name]) is int for night in nights for name in ("sleep", "deep", "low", "bed") if night[name])


STAGE_NIGHTS = (
    _night("2024-12-30", light_sleep_duration=None, rem_sleep_duration=0),
    _night("2024-12-31", light_sleep_duration=14401, rem_sleep_duration=7199),
    _night("2025-01-01", light_sleep_duration=25201, rem_sleep_duration=4050),
)


@pytest.mark.parametrize("source", ["api", "export", "terminal"])
def test_optional_stages_preserve_each_date_zeros_and_gaps(source):
    def read(stages):
        if source == "terminal":
            return query_year(Cursor(*STAGE_NIGHTS), 2025, TODAY, ZONE, previous=True, stages=stages)[1]
        records = [*STAGE_NIGHTS, _night("2024-12-31", sleep=8000, light_sleep_duration=6000, rem_sleep_duration=1)]
        provider = (_api if source == "api" else _export)(*records)
        return load_year(provider, 2025, TODAY, ZONE, previous=True, stages=stages)

    plain = read(False)
    assert all(list(night) == FIELDS for night in plain)
    stages = read(True)
    assert [(night["day"], night["light"], night["rem"]) for night in stages] == [
        ("2024-12-30", None, 0),
        ("2024-12-31", 14401, 7199),
        ("2025-01-01", None, 4050),
    ]
    assert [{key: row[key] for key in FIELDS} for row in stages] == plain


def test_live_connection_reads_the_year_once():
    provider = _api(*NIGHTS)
    load_year(provider, 2024, TODAY, ZONE)
    provider._fetch.assert_called_once()
    assert provider._fetch.call_args.args == ("sleep", date(2024, 1, 1), date(2024, 12, 31))


def test_current_year_stops_today():
    provider = _api(_night("2025-03-09"), _night("2025-03-10"))
    assert [night["day"] for night in load_year(provider, 2025, TODAY, ZONE)] == ["2025-03-09"]
    assert provider._fetch.call_args.args[2] == TODAY
    assert query_year(Cursor(_night("2025-03-10")), None, TODAY, ZONE) == (None, [])


@pytest.mark.parametrize(
    ("bed", "wake"),
    [
        ("2024-05-01T07:00:00-04:00", "2024-05-01T06:00:00-04:00"),
        ("2024-04-29T06:00:00-04:00", "2024-05-01T07:00:00-04:00"),
        ("not a time", "2024-05-01T07:00:00-04:00"),
    ],
)
def test_unusable_times_never_remove_the_measured_night(bed, wake):
    (night,) = load_year(_api(_night("2024-05-01", bed, wake)), 2024, TODAY, ZONE)
    assert (night["sleep"], night["bed"], night["wake"]) == (25200, None, None)


@pytest.mark.parametrize("records", [[], [_night("2024-06-02", sleep=None)], OTHERS[1:]])
def test_a_year_without_a_measured_main_night_is_empty(records):
    assert load_year(_api(*records), 2024, TODAY, ZONE) == []


def test_demo_nights_match_the_sleep_page():
    provider = DemoProvider()
    today = provider._end
    years = recorded_years(provider, today)
    nights = [night for year in reversed(years) for night in load_year(provider, year, today, ZONE)]
    assert [night["day"] for night in nights] == [str(day) for day in provider._data["days"]]
    session = provider.sleep_session(date.fromisoformat(nights[-1]["day"]))
    wake = pd.Timestamp(session["bedtime_end"])
    assert nights[-1] == {
        "day": str(today - timedelta(days=1)),
        "sleep": session["total_sleep"],
        "deep": session["deep_sleep"],
        "hrv": session["average_hrv"],
        "low": session["lowest_heart_rate"],
        "bed": 23 * 60 + 15,
        "wake": wake.hour * 60 + wake.minute,
    }


def test_years_only_come_from_main_nights_when_the_history_is_local():
    assert recorded_years(_export(*NIGHTS, *OTHERS, _night("2022-05-01", kind="late_nap")), TODAY) == [2025, 2024, 2023]
    provider = _api(*NIGHTS)
    assert recorded_years(provider, TODAY) == list(range(2025, 2014, -1))
    provider._fetch.assert_not_called()


# -- Daily values --


@pytest.mark.parametrize("source", ["api", "export", "terminal"])
def test_every_source_adds_the_same_daily_values_only_when_asked(source):
    def read(**options):
        if source == "terminal":
            return query_year(Cursor(*NIGHTS, daily=DAILY), 2024, TODAY, ZONE, **options)[1]
        return load_year(
            (_api if source == "api" else _export)(*NIGHTS, *OTHERS, **DAILY), 2024, TODAY, ZONE, **options
        )

    assert read() == read(daily=False) == EXPECTED
    nights = read(daily=True)
    assert nights == EXPECTED_DAILY
    assert all(list(night) == FIELDS + DAILY_FIELDS for night in nights)
    assert all(type(night[name]) is int for night in nights for name in DAILY_FIELDS if night[name] is not None)


def test_live_connection_downloads_daily_values_once_and_from_december_31():
    provider = _api(*NIGHTS, **DAILY)
    for _ in range(2):
        load_year(provider, 2024, TODAY, ZONE, daily=True)
    # The nights keep the request of the page without daily values, so switching it on never reads them again.
    assert sorted(call.args for call in provider._fetch.call_args_list) == [
        *(
            (name, date(2023, 12, 31), date(2024, 12, 31))
            for name in ("daily_activity", "daily_readiness", "daily_sleep")
        ),
        ("sleep", date(2024, 1, 1), date(2024, 12, 31)),
    ]


def test_current_year_never_asks_for_daily_values_after_today():
    provider = _api(*NIGHTS, **DAILY)
    (night,) = load_year(provider, 2025, TODAY, ZONE, daily=True)
    assert (night["day"], *(night[name] for name in DAILY_FIELDS)) == ("2025-01-01", 72, 70, 8000)
    assert {call.args[2] for call in provider._fetch.call_args_list} == {TODAY}
    cursor = Cursor(*NIGHTS, daily=DAILY)
    assert query_year(cursor, None, TODAY, ZONE, daily=True) == (2025, [night])
    assert cursor.daily_periods == [("2024-12-31", "2025-03-09")]


def test_daily_values_never_create_a_night():
    provider = _api(**DAILY)
    assert load_year(provider, 2024, TODAY, ZONE, daily=True) == []
    assert [call.args[0] for call in provider._fetch.call_args_list] == ["sleep"]
    cursor = Cursor(daily=DAILY)
    assert query_year(cursor, 2024, TODAY, ZONE, daily=True) == (2024, [])
    assert query_year(cursor, None, TODAY, ZONE, daily=True) == (None, [])
    assert not cursor.daily_periods


@pytest.mark.parametrize("present", [(), ("daily_sleep",), ("daily_readiness",), ("daily_activity",)])
@pytest.mark.parametrize("source", ["api", "export", "terminal"])
def test_a_missing_collection_only_leaves_its_own_values_empty(source, present):
    daily = {name: DAILY[name] for name in present}
    if source == "terminal":
        nights = query_year(Cursor(*NIGHTS, daily=daily), 2024, TODAY, ZONE, daily=True)[1]
    else:
        nights = load_year((_api if source == "api" else _export)(*NIGHTS, **daily), 2024, TODAY, ZONE, daily=True)
    kept = [name in present for name in DAILY]
    values = [tuple(value if keep else None for value, keep in zip(row, kept)) for row in DAILY_2024]
    assert nights == _with_daily(EXPECTED, values)


def test_activity_file_without_time_off_the_finger_keeps_only_certain_steps():
    activity = [{"day": row["day"], "steps": row["steps"]} for row in DAILY["daily_activity"]]
    nights = load_year(_export(*NIGHTS, daily_activity=activity), 2024, TODAY, ZONE, daily=True)
    assert [night["steps"] for night in nights] == [9012, 350, None, 5000, None, 7000]


def test_daily_conflicts_are_local_to_one_measure_and_independent_of_order():
    nights = [{"day": "2024-01-01"}, {"day": "2024-01-02"}]
    scores = pd.DataFrame(
        {
            "day": ["2024-01-01"] * 3 + ["2024-01-02"] * 2,
            "sleep_score": [80, 81, 80, 75, None],
            "readiness_score": [90, 90, 0, 65, 77],
        }
    )
    activity = pd.DataFrame(
        {
            "day": ["2023-12-31"] * 2 + ["2024-01-01"] * 2,
            "steps": [0, 10, 234, 234],
            "non_wear_time": [3600, 3600, 86400, 30],
        }
    )
    expected = _with_daily(nights, [(None, 90, None), (75, None, 234)])
    assert add_daily(nights, scores, activity) == expected
    assert add_daily(nights, scores.iloc[::-1], activity.iloc[::-1]) == expected


def _add(score=None, steps=None, unworn=None):
    scores = pd.DataFrame({"day": ["2024-01-01"], "sleep_score": [score], "readiness_score": [score]})
    activity = pd.DataFrame({"day": ["2023-12-31"], "steps": [steps], "non_wear_time": [unworn]})
    (night,) = add_daily([{"day": "2024-01-01"}], scores, activity)
    return night


@pytest.mark.parametrize(
    ("score", "expected"),
    [(1, 1), (100, 100), (0, None), (101, None), (-5, None), (70.5, None), (float("inf"), None), (None, None)],
)
def test_scores_are_whole_numbers_from_1_to_100(score, expected):
    assert _add(score=score) == {"day": "2024-01-01", "sleepScore": expected, "readiness": expected, "steps": None}


@pytest.mark.parametrize(
    ("steps", "unworn", "expected"),
    [
        (0, 0, 0),
        (0, 86399, 0),
        (0, None, None),
        (0, float("nan"), None),
        (0, -1, None),
        (0, 86400, None),
        (5000, None, 5000),
        (5000, 86399, 5000),
        (5000, 86400, None),
        (5000, 90000, None),
        (-1, 0, None),
        (10.5, 0, None),
        (float("inf"), 0, None),
        (None, 0, None),
    ],
)
def test_steps_need_a_worn_ring_and_zero_needs_proof(steps, unworn, expected):
    assert _add(steps=steps, unworn=unworn)["steps"] == expected


def test_demo_daily_values_match_the_demo_history():
    provider = DemoProvider()
    history = provider._data
    year = history["days"][-1].year
    nights = load_year(provider, year, provider._end, ZONE, daily=True)
    for night in nights:
        index = history["days"].index(date.fromisoformat(night["day"]))
        assert (night["sleepScore"], night["readiness"]) == (
            history["sleep_score"][index],
            history["readiness_score"][index],
        )
        assert night["steps"] == (history["steps"][index - 1] if index else None)


def test_daily_page_holds_no_text_or_identifier():
    private = {
        name: [{**row, "id": "private-id", "text": "private note"} for row in rows] for name, rows in DAILY.items()
    }
    page = render_year(load_year(_export(*NIGHTS, **private), 2024, TODAY, ZONE, daily=True), demo=False)
    assert _payload(page) == {"source": "dashboard", "skipped": 0, "nights": EXPECTED_DAILY}
    assert "private" not in json.dumps(_payload(page))


# -- Page --


def test_page_replaces_only_the_marker_and_holds_no_text_or_identifier(template):
    nights = load_year(_export(*({**night, "comment": "private note"} for night in NIGHTS)), 2024, TODAY, ZONE)
    page = render_year(nights, demo=False)
    before, after = template.read_text(encoding="utf-8").split(MARKER)
    assert page.startswith(before + '<template id="oura-year-data">') and page.endswith("</template>" + after)
    assert _payload(page) == {"source": "dashboard", "skipped": 0, "nights": EXPECTED}
    assert _payload(render_year(nights, demo=True))["source"] == "demo"
    decoded = json.dumps(_payload(page))
    assert "private note" not in decoded and "long_sleep" not in decoded


@pytest.mark.parametrize("content", ["<!doctype html>", MARKER * 2])
def test_page_without_exactly_one_marker_is_refused(template, content):
    template.write_text(content)
    with pytest.raises(RuntimeError, match="exactly once"):
        render_year(EXPECTED, demo=False)


def test_empty_download_and_new_reports_reject_an_existing_payload(template):
    from data.year_report import YearPageError, empty_viewer

    assert empty_viewer() == template.read_text(encoding="utf-8")
    template.write_text(render_year(EXPECTED, demo=False) + MARKER, encoding="utf-8")
    with pytest.raises(YearPageError, match="already contains a report"):
        empty_viewer()
    with pytest.raises(YearPageError, match="already contains a report"):
        render_year([], demo=False)


def test_the_page_shipped_with_the_dashboard_accepts_the_nights(monkeypatch):
    """Only its marker matters here. The page itself has its own tests."""
    monkeypatch.setattr("data.year_report.TEMPLATE", TEMPLATE)
    before, after = TEMPLATE.read_text(encoding="utf-8").split(MARKER)
    page = render_year(YEAR_2023 + EXPECTED, demo=False)
    assert page.startswith(before) and page.endswith(after)
    added = page[len(before) : len(page) - len(after)]
    assert _payload(added) == {"source": "dashboard", "skipped": 0, "nights": YEAR_2023 + EXPECTED}


# -- Terminal --


@pytest.fixture
def terminal(monkeypatch):
    class Clock(datetime):
        @classmethod
        def now(cls, tz):
            return datetime(2025, 3, 10, 2, 30, tzinfo=timezone.utc).astimezone(tz)

    def start(*nights, daily=None):
        connection = MagicMock()
        connection.cursor.return_value.__enter__.return_value = Cursor(*nights, daily=daily)
        monkeypatch.setattr(cli, "connect", Mock(return_value=connection))
        return connection

    monkeypatch.setenv("USER_TIMEZONE", ZONE)
    monkeypatch.delenv("OURA_DEMO_ONLY", raising=False)
    monkeypatch.setattr(cli, "datetime", Clock)
    return start


def test_terminal_prints_the_optional_stage_counts_without_reading_daily_data(terminal, capsys):
    terminal(*STAGE_NIGHTS)
    assert cli.main(["year", "--previous", "--stages", "2025"]) == 0
    output = capsys.readouterr()
    assert "Light sleep: 1 · REM sleep: 3" in output.err
    assert "steps" not in output.err
    assert [(n["light"], n["rem"]) for n in _payload(output.out)["nights"]] == [(None, 0), (14401, 7199), (None, 4050)]


def test_terminal_writes_only_the_page_to_stdout(terminal, capsys):
    connection = terminal(*NIGHTS)
    assert cli.main(["year", "2024"]) == 0
    output = capsys.readouterr()
    assert output.out == render_year(EXPECTED, demo=False)
    assert output.err == (
        "2024 · Main nights: 6\nThis page contains private health data for each night. Keep it private.\n"
    )
    connection.set_session.assert_called_once_with(readonly=True, isolation_level="REPEATABLE READ")


def test_terminal_defaults_to_the_latest_year_with_a_main_night(terminal, capsys):
    terminal(*NIGHTS)
    assert cli.main(["year"]) == 0
    assert [night["day"] for night in _payload(capsys.readouterr().out)["nights"]] == ["2025-01-01"]
    terminal(*NIGHTS[:-1])
    assert cli.main(["year"]) == 0
    assert _payload(capsys.readouterr().out)["nights"] == EXPECTED


@pytest.mark.parametrize(
    ("zone", "midnight_utc"),
    [("America/Toronto", "2027-01-01T05:00:00Z"), ("Pacific/Kiritimati", "2026-12-31T10:00:00Z")],
)
def test_terminal_year_follows_local_midnight_and_waits_for_measured_sleep(
    terminal, capsys, monkeypatch, zone, midnight_utc
):
    monkeypatch.setenv("USER_TIMEZONE", zone)
    midnight = datetime.fromisoformat(midnight_utc)
    clock = Mock()
    monkeypatch.setattr(cli, "datetime", clock)
    last = _night("2026-12-31")
    first = _night("2027-01-01")
    for instant, record, expected in [
        (midnight - timedelta(seconds=1), first, last),
        (midnight, first, first),
        (midnight, _night("2027-01-01", sleep=None), last),
    ]:
        clock.now.side_effect = lambda tz, now=instant: now.astimezone(tz)
        terminal(last, record)
        assert cli.main(["year"]) == 0
        assert [n["day"] for n in _payload(capsys.readouterr().out)["nights"]] == [expected["day"]]


def test_terminal_marks_the_demo(terminal, monkeypatch, capsys):
    terminal(*NIGHTS)
    monkeypatch.setenv("OURA_DEMO_ONLY", "true")
    assert cli.main(["year", "2024"]) == 0
    output = capsys.readouterr()
    assert _payload(output.out)["source"] == "demo"
    assert "Synthetic data" in output.err and "private" not in output.err


@pytest.mark.parametrize(
    ("nights", "arguments", "message"),
    [
        (NIGHTS, ["year", "2019"], "No measured main sleep in 2019.\n"),
        ([], ["year"], "No measured main sleep yet.\n"),
    ],
)
def test_terminal_reports_an_empty_year_without_a_page(terminal, capsys, nights, arguments, message):
    terminal(*nights)
    assert cli.main(arguments) == 6
    assert capsys.readouterr() == ("", message)


def _periods(connection):
    return connection.cursor.return_value.__enter__.return_value.periods


def test_terminal_reads_the_previous_year_only_when_asked(terminal, capsys):
    connection = terminal(*NIGHTS)
    assert cli.main(["year", "2024"]) == 0
    assert _periods(connection) == [("2024-01-01", "2024-12-31")]
    capsys.readouterr()

    connection = terminal(*NIGHTS)
    assert cli.main(["year", "2024", "--previous"]) == 0
    assert _periods(connection) == [("2024-01-01", "2024-12-31"), ("2023-01-01", "2023-12-31")]
    output = capsys.readouterr()
    assert output.out == render_year(YEAR_2023 + EXPECTED, demo=False)
    assert _payload(output.out) == {"source": "dashboard", "skipped": 0, "nights": YEAR_2023 + EXPECTED}
    assert output.err == (
        "2024 · Main nights: 6\n2023 · Main nights: 1\n"
        "This page contains private health data for each night from both years. Keep it private.\n"
    )


def test_terminal_previous_year_comes_before_the_latest_one(terminal, monkeypatch, capsys):
    monkeypatch.setenv("OURA_DEMO_ONLY", "true")
    connection = terminal(*NIGHTS)
    assert cli.main(["year", "--previous"]) == 0
    assert _periods(connection) == [("2025-01-01", "2025-03-09"), ("2024-01-01", "2024-12-31")]
    output = capsys.readouterr()
    payload = _payload(output.out)
    assert payload["source"] == "demo"
    assert payload["nights"][:-1] == EXPECTED and payload["nights"][-1]["day"] == "2025-01-01"
    assert output.err == (
        "2025 · Main nights: 1\n2024 · Main nights: 6\nSynthetic data from both years. The page is marked as a demo.\n"
    )


def test_terminal_keeps_the_year_when_the_previous_one_is_empty(terminal, capsys):
    terminal(*NIGHTS)
    assert cli.main(["year", "2023"]) == 0
    alone = capsys.readouterr()
    assert cli.main(["year", "2023", "--previous"]) == 0
    output = capsys.readouterr()
    assert output.out == alone.out and _payload(output.out)["nights"] == YEAR_2023
    assert "No measured main sleep in 2022. The page only includes 2023.\n" in output.err
    assert "both years" not in output.err


def test_terminal_never_replaces_an_empty_year_with_the_previous_one(terminal, capsys):
    connection = terminal(*NIGHTS[:-1])
    assert cli.main(["year", "2025", "--previous"]) == 6
    assert capsys.readouterr() == ("", "No measured main sleep in 2025.\n")
    assert len(_periods(connection)) == 1


def test_terminal_adds_daily_values_to_both_years_in_one_transaction(terminal, capsys):
    connection = terminal(*NIGHTS, daily=DAILY)
    assert cli.main(["year", "2024", "--previous"]) == 0
    assert _payload(capsys.readouterr().out)["nights"] == YEAR_2023 + EXPECTED
    cursor = connection.cursor.return_value.__enter__.return_value
    assert not cursor.daily_periods

    connection = terminal(*NIGHTS, daily=DAILY)
    assert cli.main(["year", "2024", "--previous", "--daily"]) == 0
    cursor = connection.cursor.return_value.__enter__.return_value
    assert cursor.periods == [("2024-01-01", "2024-12-31"), ("2023-01-01", "2023-12-31")]
    assert cursor.daily_periods == [("2023-12-31", "2024-12-31"), ("2022-12-31", "2023-12-31")]
    connection.set_session.assert_called_once_with(readonly=True, isolation_level="REPEATABLE READ")
    connection.cursor.assert_called_once()
    connection.commit.assert_not_called()
    output = capsys.readouterr()
    assert output.out == render_year(YEAR_2023_DAILY + EXPECTED_DAILY, demo=False)
    assert output.err == (
        "2024 · Main nights: 6\n2023 · Main nights: 1\n"
        "Sleep scores: 4 · Readiness scores: 2 · Previous-day steps: 5\n"
        "This page contains private health data for each night from both years, "
        "with daily scores and previous-day steps. Keep it private.\n"
    )


def test_terminal_daily_values_keep_the_demo_mark_and_show_absent_collections(terminal, monkeypatch, capsys):
    monkeypatch.setenv("OURA_DEMO_ONLY", "true")
    terminal(*NIGHTS, daily={})
    assert cli.main(["year", "2024", "--daily"]) == 0
    output = capsys.readouterr()
    assert _payload(output.out) == {
        "source": "demo",
        "skipped": 0,
        "nights": _with_daily(EXPECTED, [(None, None, None)] * 6),
    }
    assert output.err == (
        "2024 · Main nights: 6\nSleep scores: 0 · Readiness scores: 0 · Previous-day steps: 0\n"
        "Synthetic data, with daily scores and previous-day steps. The page is marked as a demo.\n"
    )


def test_terminal_reads_no_daily_value_for_an_empty_year(terminal, capsys):
    connection = terminal(*NIGHTS[:-1], daily=DAILY)
    assert cli.main(["year", "2025", "--previous", "--daily"]) == 6
    assert capsys.readouterr() == ("", "No measured main sleep in 2025.\n")
    assert not connection.cursor.return_value.__enter__.return_value.daily_periods


@pytest.mark.parametrize("damage", ["missing", "folder", "not text", "empty", "no marker", "two markers"])
def test_terminal_explains_an_unusable_page(terminal, template, capsys, damage):
    template.unlink()
    if damage == "folder":
        template.mkdir()
    elif damage != "missing":
        contents = {"not text": b"\xff\xfe" + MARKER.encode(), "empty": b"", "no marker": b"<!doctype html>"}
        template.write_bytes(contents.get(damage, MARKER.encode() * 2))
    connection = terminal(*NIGHTS)
    assert cli.main(["year", "2024", "--previous"]) == 7
    output = capsys.readouterr()
    assert not output.out
    assert output.err.startswith("The sleep year page ") and output.err.count("\n") == 1
    assert "Update or rebuild the dashboard" in output.err
    assert "database" not in output.err and str(template) not in output.err
    connection.close.assert_called_once()


def test_terminal_module_never_loads_streamlit():
    check = "import sys, oura_local, data.year_report; sys.exit('streamlit' in sys.modules)"
    result = subprocess.run([sys.executable, "-c", check], cwd=STREAMLIT, capture_output=True, text=True, timeout=60)
    assert (result.returncode, result.stdout, result.stderr) == (0, "", "")


# -- Home page --


@pytest.fixture
def home(monkeypatch):
    """Open the home page on its default 30 days and capture the sleep year download."""
    monkeypatch.setattr("requests.Session.send", Mock(side_effect=AssertionError("unexpected network request")))
    original = year_report._save_button

    def start(provider, mode, *, opened=True):
        downloads = []

        def button(label, **options):
            downloads.append((label, options))
            return original(label, **options)

        monkeypatch.setattr(year_report, "_save_button", button)
        provider.sync_status = pd.DataFrame  # Only read by the import status above the nights.
        app = AppTest.from_file(str(STREAMLIT / "app.py"), default_timeout=20)
        app.session_state["provider"], app.session_state["provider_mode"] = provider, mode
        app.session_state["sleep_year"] = opened
        app.run()
        assert not app.exception, [str(error) for error in app.exception]
        return app, downloads

    return start


def _section(app):
    return next(item for item in app.expander if item.label == "Your sleep year")


def test_closed_section_reads_nothing_more(home):
    provider = DemoProvider()
    methods = ("available_nights", "sleep_duration_breakdown", "sleep_resting_hr_trend", "sleep_schedule")
    calls = {name: Mock(side_effect=getattr(provider, name)) for name in methods}
    vars(provider).update(calls)
    app, downloads = home(provider, "demo", opened=False)
    assert not _section(app).children and not downloads
    assert {name: call.call_count for name, call in calls.items()} == {
        **dict.fromkeys(methods, 0),
        "sleep_duration_breakdown": 1,  # The nights already shown above the section.
    }


@pytest.mark.parametrize(
    ("mode", "source", "label", "prefix", "note"),
    [
        ("demo", "demo", "Download demo sleep year", "oura-demo", "Synthetic data."),
        ("postgresql", "dashboard", "Download your sleep year", "oura", "private health data"),
        # A source that nobody declared must not pass for a personal one.
        ("other", "demo", "Download demo sleep year", "oura-demo", "Synthetic data."),
    ],
)
def test_download_always_names_its_source(home, mode, source, label, prefix, note):
    provider = DemoProvider()
    app, downloads = home(provider, mode)
    year = _section(app).selectbox[0].value
    assert year == provider._data["days"][-1].year
    ((shown, options),) = downloads
    assert shown == label
    assert options["file_name"] == f"{prefix}-sleep-year-{year}.html"
    payload = _payload(options["data"])
    assert payload["source"] == source
    assert payload["nights"] == load_year(provider, year, date.today() + timedelta(days=1), ZONE)
    assert note in _section(app).caption[-1].value


def test_streamlit_adds_stages_only_when_selected_without_reading_another_collection(home, monkeypatch):
    monkeypatch.setattr(year_report, "_today_in_timezone", lambda zone: TODAY)
    provider = _api(*STAGE_NIGHTS)
    app, downloads = home(provider, "api")
    app.toggle(key="sleep_year_previous").set_value(True).run()
    plain = downloads[-1]
    assert all(list(row) == FIELDS for row in _payload(plain[1]["data"])["nights"])
    assert app.toggle(key="sleep_year_stages").value is False
    reads = provider._fetch.call_count
    app.toggle(key="sleep_year_stages").set_value(True).run()
    assert not app.exception
    assert any("Light sleep: 1 · REM sleep: 3" in line.value for line in _section(app).caption)
    assert "light and REM sleep" in _section(app).caption[-1].value
    nights = _payload(downloads[-1][1]["data"])["nights"]
    assert [(n["light"], n["rem"]) for n in nights] == [(None, 0), (14401, 7199), (None, 4050)]
    app.toggle(key="sleep_year_stages").set_value(False).run()
    assert downloads[-1] == plain and provider._fetch.call_count == reads


def test_only_clicking_save_sends_a_report_and_uses_the_submitted_options(home, monkeypatch):
    send = Mock()
    monkeypatch.setattr("components.exports._send_file", send)
    app, _ = home(_export(*NIGHTS, *OTHERS), "export")
    app.toggle(key="sleep_year_previous").set_value(True).run()
    app.toggle(key="sleep_year_daily").set_value(True).run()
    app.toggle(key="sleep_year_stages").set_value(True).run()
    send.assert_not_called()

    # The last three changes and the save can arrive in the same Streamlit run.
    app.toggle(key="sleep_year_previous").set_value(False)
    app.toggle(key="sleep_year_daily").set_value(False)
    app.toggle(key="sleep_year_stages").set_value(False)
    app.button(key="sleep_year_save").click().run()
    assert not app.exception
    send.assert_called_once()
    sent = send.call_args.kwargs["data"]
    assert sent["name"] == "oura-sleep-year-2025.html"
    assert sent["mime"] == "text/html;charset=utf-8"
    nights = _payload(sent["report"])["nights"]
    assert [n["day"] for n in nights] == ["2025-01-01"]
    assert all(set(night) == set(FIELDS) for night in nights)
    app.run()
    send.assert_called_once()


def test_whole_years_are_available_from_files_whatever_the_time_range(home):
    app, downloads = home(_export(*NIGHTS, *OTHERS), "export")
    assert app.sidebar.selectbox(key="time_range").value == "Last 30 days"
    choice = app.selectbox(key="sleep_year_choice")
    assert choice.options == ["2025", "2024", "2023"] and choice.value == 2025
    choice.select(2024).run()
    assert not app.exception
    options = downloads[-1][1]
    assert options["file_name"] == "oura-sleep-year-2024.html"
    assert _payload(options["data"]) == {"source": "dashboard", "skipped": 1, "nights": EXPECTED}
    assert _section(app).markdown[0].value == "**6 main nights in 2024** · Naps are not included."


@pytest.mark.parametrize("duration", [None, 0, 86401, 25200])
def test_new_year_only_becomes_the_default_after_a_measured_main_night(home, monkeypatch, duration):
    today = date(2027, 1, 2)
    monkeypatch.setattr("components.year_report._today_in_timezone", lambda zone: today)
    monkeypatch.setattr("components.sidebar._today_in_timezone", lambda zone: today)
    provider = _export(
        _night("2025-12-31"),
        _night("2026-12-31"),
        _night("2027-01-01", sleep=duration),
        _night("2027-01-02", kind="late_nap"),
        _night("2027-01-03"),  # Tomorrow in the selected time zone.
    )
    # Sleep must still offer the January night for its other readings.
    assert provider.available_nights(date(2027, 1, 1), today) == [date(2027, 1, 1)]
    app, downloads = home(provider, "export")
    choice = app.selectbox(key="sleep_year_choice")
    year = 2027 if duration == 25200 else 2026
    assert choice.options == [str(y) for y in range(year, 2024, -1)]
    assert choice.value == year
    assert downloads[-1][1]["file_name"] == f"oura-sleep-year-{year}.html"
    app.toggle(key="sleep_year_previous").set_value(True).run()
    assert not app.exception
    nights = _payload(downloads[-1][1]["data"])["nights"]
    assert [n["day"] for n in nights] == (
        ["2026-12-31", "2027-01-01"] if year == 2027 else ["2025-12-31", "2026-12-31"]
    )


def test_unmeasured_export_does_not_offer_a_year_with_no_download(home, monkeypatch):
    monkeypatch.setattr("components.year_report._today_in_timezone", lambda zone: date(2027, 1, 1))
    app, downloads = home(_export(_night("2026-12-31", sleep=None)), "export")
    section = _section(app)
    assert not downloads and not section.selectbox
    assert "measured duration" in section.info[0].value
    assert "Sync" not in section.info[0].value


def test_live_connection_explains_an_empty_year_and_recovers_from_a_failure(home, monkeypatch):
    monkeypatch.setattr("components.year_report._today_in_timezone", lambda zone: TODAY)
    provider = _api(*NIGHTS)
    app, downloads = home(provider, "api")
    assert _section(app).markdown[0].value == "**1 main night in 2025 so far** · Naps are not included."
    app.selectbox(key="sleep_year_choice").select(2019).run()
    assert [item.value for item in _section(app).info] == ["No measured main night in 2019. Choose another year."]

    working = provider._fetch.side_effect
    provider._fetch.side_effect = RuntimeError("private account details")
    app.selectbox(key="sleep_year_choice").select(2024).run()
    (warning,) = _section(app).warning
    assert "Could not prepare your sleep year" in warning.value and "private" not in warning.value
    provider._fetch.side_effect = working
    app.button(key="retry_sleep_year").click().run()
    assert not app.exception and not _section(app).warning
    assert _payload(downloads[-1][1]["data"])["nights"] == EXPECTED


def test_previous_year_is_read_and_included_only_when_asked(home, monkeypatch):
    monkeypatch.setattr("components.year_report._today_in_timezone", lambda zone: TODAY)
    provider = _api(*NIGHTS)

    def years_read():
        starts = [call.args[1] for call in provider._fetch.call_args_list if call.args[0] == "sleep"]
        return [start.year for start in starts if start in {date(2024, 1, 1), date(2025, 1, 1)}]

    app, downloads = home(provider, "api")
    toggle = app.toggle(key="sleep_year_previous")
    assert toggle.label == "Include previous year" and toggle.value is False
    assert years_read() == [2025]
    alone = downloads[-1][1]
    assert alone["file_name"] == "oura-sleep-year-2025.html"

    toggle.set_value(True).run()
    assert not app.exception and years_read() == [2025, 2024]
    label, options = downloads[-1]
    assert label == "Download your sleep years"
    assert options["file_name"] == "oura-sleep-year-2024-2025.html"
    assert _payload(options["data"]) == {
        "source": "dashboard",
        "skipped": 0,
        "nights": EXPECTED + _payload(alone["data"])["nights"],
    }
    section = _section(app)
    assert section.markdown[0].value == (
        "**1 main night in 2025 so far and 6 main nights in 2024** · Both years are in the file. Naps are not included."
    )
    assert "private health data from 2024 and 2025" in section.caption[-1].value and not section.info

    app.toggle(key="sleep_year_previous").set_value(False).run()
    assert downloads[-1][1] == alone and years_read() == [2025, 2024]


def test_daily_values_are_read_and_included_only_when_asked(home, monkeypatch):
    monkeypatch.setattr("components.year_report._today_in_timezone", lambda zone: TODAY)
    provider = _api(*NIGHTS, **DAILY)

    def daily_reads():
        # The home page reads its own daily values for the last 30 days, never from December 31.
        calls = [call.args for call in provider._fetch.call_args_list if call.args[0] in DAILY]
        return sorted((name, start.year) for name, start, _ in calls if (start.month, start.day) == (12, 31))

    app, downloads = home(provider, "api")
    toggle = app.toggle(key="sleep_year_daily")
    assert toggle.label == "Include scores and previous-day steps" and toggle.value is False
    assert not daily_reads()
    alone = downloads[-1]
    assert [list(night) for night in _payload(alone[1]["data"])["nights"]] == [FIELDS]
    note = _section(app).caption[-1].value
    assert "score" not in note and "steps" not in note

    nights_read = len([call for call in provider._fetch.call_args_list if call.args[0] == "sleep"])
    toggle.set_value(True).run()
    assert not app.exception and daily_reads() == [(name, 2024) for name in sorted(DAILY)]
    assert len([call for call in provider._fetch.call_args_list if call.args[0] == "sleep"]) == nights_read
    label, options = downloads[-1]
    assert (label, options["file_name"]) == (alone[0], alone[1]["file_name"])
    latest = _with_daily(_payload(alone[1]["data"])["nights"], [(72, 70, 8000)])
    assert _payload(options["data"]) == {"source": "dashboard", "skipped": 0, "nights": latest}
    captions = [item.value for item in _section(app).caption]
    assert "Nights with daily values · Sleep scores: 1 · Readiness scores: 1 · Previous-day steps: 1" in captions
    assert "private health data" in captions[-1] and captions[-1].endswith("Keep the file private.")
    assert "sleep score, readiness score and the steps of the day before" in captions[-1]

    app.toggle(key="sleep_year_previous").set_value(True).run()
    assert not app.exception and daily_reads() == sorted((name, year) for name in DAILY for year in (2023, 2024))
    assert _payload(downloads[-1][1]["data"])["nights"] == EXPECTED_DAILY + latest

    app.toggle(key="sleep_year_previous").set_value(False)
    app.toggle(key="sleep_year_daily").set_value(False).run()
    assert downloads[-1] == alone and len(daily_reads()) == 6


def test_daily_values_from_files_without_the_daily_collections(home):
    app, downloads = home(_export(*NIGHTS, *OTHERS, daily_readiness=DAILY["daily_readiness"]), "export")
    app.selectbox(key="sleep_year_choice").select(2024)
    app.toggle(key="sleep_year_daily").set_value(True).run()
    assert not app.exception and not _section(app).warning
    nights = _with_daily(EXPECTED, [(None, readiness, None) for _, readiness, _ in DAILY_2024])
    assert _payload(downloads[-1][1]["data"]) == {
        "source": "dashboard",
        "skipped": 1,
        "nights": nights,
        "daily": {"sleepScore": {"status": "absent"}, "readiness": {"status": "ok"}, "steps": {"status": "absent"}},
    }
    captions = [item.value for item in _section(app).caption]
    assert "Nights with daily values · Sleep scores: 0 · Readiness scores: 2 · Previous-day steps: 0" in captions


def test_failed_daily_values_never_pass_for_absent_ones(home, monkeypatch):
    monkeypatch.setattr("components.year_report._today_in_timezone", lambda zone: TODAY)
    provider = _api(*NIGHTS, **DAILY)
    app, downloads = home(provider, "api")
    provider._fetch.side_effect = RuntimeError("private account details")
    app.toggle(key="sleep_year_daily").set_value(True).run()
    (warning,) = _section(app).warning
    assert "private" not in warning.value and len(downloads) == 1
    app.toggle(key="sleep_year_daily").set_value(False).run()
    assert not _section(app).warning and downloads[-1] == downloads[0]


def test_demo_file_names_both_years(home):
    app, downloads = home(_export(*NIGHTS, *OTHERS), "demo")
    app.selectbox(key="sleep_year_choice").select(2024)
    app.toggle(key="sleep_year_previous").set_value(True).run()
    label, options = downloads[-1]
    assert (label, options["file_name"]) == ("Download demo sleep years", "oura-demo-sleep-year-2023-2024.html")
    assert _payload(options["data"]) == {"source": "demo", "skipped": 1, "nights": YEAR_2023 + EXPECTED}
    assert _section(app).caption[-1].value == "Synthetic data from 2023 and 2024. The file is marked as a demo."


def test_empty_previous_year_keeps_the_chosen_one(home):
    app, downloads = home(_export(*NIGHTS, *OTHERS), "export")
    app.selectbox(key="sleep_year_choice").select(2023).run()
    alone = downloads[-1]
    app.toggle(key="sleep_year_previous").set_value(True).run()
    assert downloads[-1] == alone and alone[1]["file_name"] == "oura-sleep-year-2023.html"
    section = _section(app)
    assert [item.value for item in section.info] == ["No measured main night in 2022. The file only includes 2023."]
    assert section.markdown[0].value == "**1 main night in 2023** · Naps are not included."


def test_failed_previous_year_never_passes_for_an_empty_one(home, monkeypatch):
    monkeypatch.setattr("components.year_report._today_in_timezone", lambda zone: TODAY)
    provider = _api(*NIGHTS)
    app, downloads = home(provider, "api")
    provider._fetch.side_effect = RuntimeError("private account details")
    app.toggle(key="sleep_year_previous").set_value(True).run()
    section = _section(app)
    assert len(section.warning) == 1 and not section.info and len(downloads) == 1
    # The year already read stays one click away while Oura is unreachable.
    app.toggle(key="sleep_year_previous").set_value(False).run()
    assert not _section(app).warning and downloads[-1] == downloads[0]


def test_no_history_leaves_the_home_page_usable(home):
    provider = DemoProvider()
    provider.available_nights = Mock(return_value=[])
    app, downloads = home(provider, "postgresql")
    assert "No main night recorded yet" in _section(app).info[0].value and not downloads
    assert "./oura status" in _section(app).info[0].value
    assert "Explore your data" in [item.value for item in app.subheader]


# -- PostgreSQL --


def test_postgres_terminal_and_dashboard_agree_on_the_real_view(monkeypatch):
    if not (url := os.getenv("TEST_DATABASE_URL")):
        pytest.skip("Requires TEST_DATABASE_URL")
    st.cache_data.clear()
    engine = create_engine(url)
    try:
        with engine.connect() as conn, conn.begin():
            conn.execute(text("SET LOCAL timezone TO 'UTC'"))
            rollover = [
                _night("2002-12-31"),
                _night("2003-01-01", sleep=None),
                _night("2003-01-02", kind="late_nap"),
                _night("2003-01-03", sleep=0),
                _night("2003-01-04", sleep=86401),
                _night("2003-01-05", sleep=86400),
            ]
            for night in [*NIGHTS, *OTHERS, *rollover]:
                conn.execute(
                    text("""
                    INSERT INTO sleep (id, day, type, bedtime_start, bedtime_end, total_sleep, deep_sleep,
                                       average_hrv, lowest_heart_rate, heart_rate)
                    VALUES (:id, :day, :type, CAST(CAST(:bedtime_start AS text) AS timestamptz),
                            :bedtime_end, :total_sleep_duration,
                            :deep_sleep_duration, :average_hrv, :lowest_heart_rate,
                            jsonb_build_object('timestamp', CAST(:bedtime_start AS text)))
                    """),
                    night,
                )
            for table, rows in DAILY.items():
                columns = ", ".join(rows[0])
                values = ", ".join(f":{name}" for name in rows[0])
                conn.execute(text(f"INSERT INTO {table} ({columns}) VALUES ({values})"), rows)
            conn.execute(text("REFRESH MATERIALIZED VIEW sleep_primary"))
            conn.execute(text("SET LOCAL ROLE oura_grafana"))
            monkeypatch.setattr(
                "data.postgres_provider.query_df", lambda sql, params: pd.read_sql(text(sql), conn, params=params)
            )
            with conn.connection.cursor() as cursor:
                for day, expected in [(1, 2002), (2, 2002), (3, 2002), (4, 2002), (5, 2003)]:
                    today = date(2003, 1, day)
                    assert query_year(cursor, None, today, ZONE)[0] == expected
                    assert recorded_years(PostgresProvider(), today)[0] == expected
                assert query_year(cursor, 2024, TODAY, ZONE) == (2024, EXPECTED)
                assert query_year(cursor, None, TODAY, ZONE)[0] == 2025
                assert query_year(cursor, None, date(2024, 12, 31), ZONE) == (2024, EXPECTED)
                assert query_year(cursor, 2001, TODAY, ZONE) == (2001, [])
                arguments = cli.build_parser().parse_args(["year", "2024", "--previous"])
                result = cli.query(cursor, arguments, TODAY, ZONE)
                assert (result["nights"], result["previous"]) == (6, 1)
                assert _payload(result["output"])["nights"] == YEAR_2023 + EXPECTED
                arguments = cli.build_parser().parse_args(["year", "2024", "--previous", "--daily"])
                result = cli.query(cursor, arguments, TODAY, ZONE)
                assert _payload(result["output"])["nights"] == YEAR_2023_DAILY + EXPECTED_DAILY
            assert load_year(PostgresProvider(), 2024, TODAY, ZONE) == EXPECTED
            assert load_year(PostgresProvider(), 2024, TODAY, ZONE, daily=True) == EXPECTED_DAILY
            assert load_year(PostgresProvider(), 2023, TODAY, ZONE) == YEAR_2023
            assert recorded_years(PostgresProvider(), TODAY)[:3] == [2025, 2024, 2023]
            assert load_year(PostgresProvider(), 2001, TODAY, ZONE) == []
            conn.rollback()
    finally:
        engine.dispose()
        st.cache_data.clear()


def test_missing_viewer_does_not_suggest_reconnecting_oura(home, template):
    template.unlink()
    app, downloads = home(DemoProvider(), "demo")
    message = _section(app).warning[0].value
    assert "Update or rebuild" in message
    assert "connection" not in message
    assert not downloads


def test_terminal_uses_the_dashboard_default_zone_across_both_clock_changes(terminal, monkeypatch, capsys):
    # Integration containers can have no USER_TIMEZONE. The standard Compose stack sets it explicitly.
    nights = (
        _night("2024-03-10", "2024-03-10T04:00:00Z", "2024-03-10T11:00:00Z"),
        _night("2024-11-03", "2024-11-03T03:00:00Z", "2024-11-03T12:00:00Z"),
    )
    terminal(*nights)
    monkeypatch.delenv("USER_TIMEZONE")
    assert cli.main(["year", "2024"]) == 0
    implicit = _payload(capsys.readouterr().out)["nights"]
    assert [(n["bed"], n["wake"]) for n in implicit] == [(1380, 420), (1380, 420)]
    assert implicit == load_year(_api(*nights), 2024, TODAY, ZONE)
    monkeypatch.setenv("USER_TIMEZONE", "UTC")
    assert cli.main(["year", "2024"]) == 0
    explicit = _payload(capsys.readouterr().out)["nights"]
    assert [(n["bed"], n["wake"]) for n in explicit] == [(240, 660), (180, 720)]


# Real calendar boundaries are independent of the year when the tests run.
@pytest.mark.parametrize("year", [2026, 2027, 2028, 2029])
def test_new_year_begins_at_local_midnight_not_at_midnight_utc(year):
    from components.sidebar import _today_in_timezone

    midnight = datetime(year, 1, 1, 5, tzinfo=timezone.utc)
    yesterday, today = date(year - 1, 12, 31), date(year, 1, 1)
    records = [_night(day.isoformat()) for day in (yesterday, today)]
    for now, expected in [(midnight - timedelta(seconds=1), yesterday), (midnight, today)]:
        end = _today_in_timezone(ZONE, now)
        assert end == expected
        selected, nights = query_year(Cursor(*records), None, end, ZONE)
        assert selected == expected.year and [n["day"] for n in nights] == [expected.isoformat()]
        assert recorded_years(_export(*records), end)[0] == expected.year


def _london():
    return [
        _night("2026-12-26", "2026-12-25T23:00:00-05:00", "2026-12-26T07:00:00-05:00"),
        _night("2026-12-31", "2026-12-30T23:00:00+00:00", "2026-12-31T07:00:00+00:00"),
        _night("2027-01-01", "2026-12-31T23:00:00+00:00", "2027-01-01T07:00:00+00:00"),
        _night("2027-01-02", "2027-01-01T23:00:00+00:00", "2027-01-02T07:00:00+00:00"),
    ]


@pytest.mark.parametrize("source", ["api", "export", "terminal"])
@pytest.mark.parametrize("different_year", [2026, 2027])
def test_two_years_share_the_clock_evidence_without_any_extra_read(source, different_year):
    from data.year_report import YearNotes

    today = date(2027, 1, 7)
    rows = _london()
    if different_year == 2027:
        rows = rows[1:] + [_night("2027-01-06", "2027-01-05T23:00:00-05:00", "2027-01-06T07:00:00-05:00")]
    values = {"daily_activity": [{"day": "2026-12-31", "steps": 8765, "non_wear_time": 0}]}
    notes = YearNotes()
    if source == "terminal":
        cursor = Cursor(*rows, daily=values)
        _, nights = query_year(cursor, 2027, today, ZONE, previous=True, daily=True, notes=notes)
        assert cursor.periods == [("2027-01-01", "2027-01-07"), ("2026-01-01", "2026-12-31")]
        assert len(cursor.daily_periods) == 2
    else:
        provider = (_api if source == "api" else _export)(*rows, **values)
        nights = load_year(provider, 2027, today, ZONE, previous=True, daily=True, notes=notes)
        if source == "api":
            assert len([c for c in provider._fetch.call_args_list if c.args[0] == "sleep"]) == 2
    assert [n["day"] for n in nights] == [n["day"] for n in rows]
    assert all((n["bed"], n["wake"]) == (1380, 420) for n in nights)
    assert [n["day"] for n in nights if n["steps"] == 8765] == ["2027-01-01"]
    assert not notes.assumed and not notes.skipped


def test_two_years_loaded_from_the_home_page_keep_london_times(home, monkeypatch):
    monkeypatch.setattr("components.year_report._today_in_timezone", lambda zone: date(2027, 1, 7))
    app, downloads = home(_export(*_london()), "export")
    payload = _payload(downloads[-1][1]["data"])
    assert payload["assumedClocks"] is True
    assert payload["nights"][0]["bed"] == 1080
    app.toggle(key="sleep_year_previous").set_value(True).run()
    payload = _payload(downloads[-1][1]["data"])
    assert not payload.get("assumedClocks")
    assert [n["bed"] for n in payload["nights"]] == [1380] * 4
    assert downloads[-1][1]["file_name"] == "oura-sleep-year-2026-2027.html"


@pytest.mark.parametrize("source", ["api", "export", "terminal"])
def test_one_excessive_duration_does_not_break_the_other_39_nights(source):
    from data.year_report import YearNotes

    first = date(2026, 11, 1)
    rows = [_night(str(first + timedelta(days=n)), sleep=86401 if n == 14 else 25200) for n in range(40)]
    today = date(2026, 12, 26)
    notes = YearNotes()
    if source == "terminal":
        _, nights = query_year(Cursor(*rows), 2026, today, ZONE, notes=notes)
    else:
        nights = load_year((_api if source == "api" else _export)(*rows), 2026, today, ZONE, notes=notes)
    assert len(nights) == 39 and all(n["day"] != "2026-11-15" for n in nights)
    assert _payload(render_year(nights, demo=False, notes=notes))["skipped"] == 1


def test_home_discloses_skipped_nights_before_the_html_is_downloaded(home, monkeypatch):
    monkeypatch.setattr("components.year_report._today_in_timezone", lambda zone: date(2026, 12, 27))
    provider = _export(_night("2026-12-25", sleep=86401), _night("2026-12-26"))
    app, downloads = home(provider, "export")
    assert "Main nights excluded because the duration exceeded 24 hours: 1." in [note.value for note in app.caption]
    payload = _payload(downloads[-1][1]["data"])
    assert payload["skipped"] == 1
    assert [night["day"] for night in payload["nights"]] == ["2026-12-26"]


def test_file_report_uses_the_longest_valid_sleep_and_counts_rejected_records_in_its_year_only():
    from data.year_report import YearNotes

    p = _export(
        _night("2025-12-30", sleep=0),
        _night("2026-01-01", sleep=90000, hrv=99),
        _night("2026-01-01", sleep=25200, hrv=44),
        _night("2026-01-02", sleep=0),
        _night("2026-01-03", sleep=None),
        _night("2026-01-04", sleep=None, kind="late_nap"),
        _night("2026-01-06", sleep=None),
    )
    notes = YearNotes()
    nights = load_year(p, 2026, date(2026, 1, 5), ZONE, notes=notes)
    assert [(row["day"], row["sleep"], row["hrv"]) for row in nights] == [("2026-01-01", 25200, 44)]
    assert _payload(render_year(nights, demo=False, notes=notes))["skipped"] == 3
    assert p.measured_nights == 1 and p.nights == 5


def test_partial_import_warning_stays_with_the_page_and_unused_files_are_ignored(home, monkeypatch):
    monkeypatch.setattr("components.year_report._today_in_timezone", lambda zone: date(2026, 12, 27))
    sleep = b"day;type;total_sleep_duration\n2026-01-01;long_sleep;25200\n2026-01-02;long_sleep;\n"
    scores = b"day;score\n2026-01-01;77\n2026-01-02\n"
    p = ExportProvider([("sleepmodel.csv", sleep), ("dailysleep.csv", scores)])
    app, downloads = home(p, "export")
    payload = _payload(downloads[-1][1]["data"])
    assert payload["skipped"] == 1 and "partialImport" not in payload and "daily" not in payload
    assert any("1 of 2 main nights" in note.value for note in app.sidebar.caption)
    assert any("without a measured duration" in note.value for note in _section(app).caption)
    app.toggle(key="sleep_year_daily").set_value(True).run()
    payload = _payload(downloads[-1][1]["data"])
    assert payload["partialImport"] is True and payload["daily"]["sleepScore"]["status"] == "ok"
    assert payload["daily"]["readiness"]["status"] == "absent"
    assert payload["nights"][0]["sleepScore"] == 77
    p = ExportProvider([("sleepmodel.csv", sleep + b"2026-01-03;private-text\n")])
    _, downloads = home(p, "export")
    payload = _payload(downloads[-1][1]["data"])
    assert payload["partialImport"] is True and "private-text" not in str(payload)


@pytest.mark.parametrize("provider", [_api, _export])
def test_preserve_a_single_recorded_clock_without_fabricating_the_other(provider):
    records = provider(
        _night("2026-01-01", "2025-12-31T23:10:50+01:00"),
        _night("2026-01-02", None, "2026-01-02T06:55:45+09:00"),
        _night("2026-01-03", "2026-01-02T22:15:00Z"),
        _night("2026-01-04", "2026-01-03T22:00:00Z", "2026-01-04T01:00:00Z"),
    )
    nights = load_year(records, 2026, date(2026, 1, 4), ZONE)
    assert [(n["bed"], n["wake"]) for n in nights] == [(1390, None), (None, 415), (1335, None), (None, None)]


def test_invalid_times_do_not_destroy_valid_measurements():
    short = _night("2026-12-25", "2026-12-25T00:00:00-05:00", "2026-12-25T05:00:00-05:00")
    allowed = _night("2026-12-26", "2026-12-25T23:59:40-05:00", "2026-12-26T06:59:39-05:00")
    short, allowed = load_year(_api(short, allowed), 2026, date(2026, 12, 26), ZONE)
    assert (short["sleep"], short["bed"], short["wake"]) == (25200, None, None)
    assert (allowed["sleep"], allowed["bed"], allowed["wake"]) == (25200, 1439, 419)


@pytest.mark.parametrize("provider", [_api, _export])
def test_a_single_clock_uses_the_same_zone_evidence_as_complete_nights(provider):
    from data.year_report import YearNotes

    notes = YearNotes()
    alone = _night("2024-05-01", "2024-04-30T23:00:00Z")
    (night,) = load_year(provider(alone), 2024, TODAY, ZONE, notes=notes)
    assert (night["sleep"], night["bed"], night["wake"], notes.assumed) == (25200, 1140, None, True)
    notes = YearNotes()
    pair = _night("2024-05-02", "2024-05-01T23:00:00-04:00", "2024-05-02T07:00:00-04:00")
    night, other = load_year(provider(alone, pair, _night("2024-05-03")), 2024, TODAY, ZONE, notes=notes)[:2]
    assert (night["sleep"], night["bed"], night["wake"], notes.assumed) == (25200, 1380, None, False)
    assert (other["bed"], other["wake"]) == (1380, 420)
