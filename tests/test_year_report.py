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
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.oura_files import ExportProvider
from data.postgres_provider import PostgresProvider
from data.year_report import MARKER, TEMPLATE, load_year, query_year, recorded_years, render_year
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
    # 23:59:40 rounds to midnight, never to 1440.
    ("2024-12-31", 25200, 3600, 45, 50, 0, 420),
]
EXPECTED = [dict(zip(FIELDS, values)) for values in YEAR_2024]
YEAR_2023 = [dict(zip(FIELDS, ("2023-12-31", 25200, 3600, 45, 50, 1380, 420)))]


@pytest.fixture(autouse=True)
def template(tmp_path, monkeypatch):
    page = tmp_path / "index.html"
    page.write_text(f"<!doctype html><title>Été</title>{MARKER}<script>const page = 1</script>", encoding="utf-8")
    monkeypatch.setattr("data.year_report.TEMPLATE", page)
    return page


def _api(*records):
    provider = ApiProvider("test-token")

    def fetch(endpoint, start=None, end=None, **_):
        return [row for row in records if endpoint == "sleep" and str(start) <= row["day"] <= str(end)]

    provider._fetch = Mock(side_effect=fetch)
    return provider


def _export(*records):
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=list(records[0]))
    writer.writeheader()
    writer.writerows(records)
    return ExportProvider([("sleepmodel.csv", out.getvalue().encode())])


class Cursor:
    """Main nights as psycopg2 returns them, with instants in UTC."""

    def __init__(self, *nights):
        self.nights = nights
        self.periods = []

    def execute(self, sql, params):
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
        ("2024-04-30T23:00:00-04:00", None),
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

    def start(*nights):
        connection = MagicMock()
        connection.cursor.return_value.__enter__.return_value = Cursor(*nights)
        monkeypatch.setattr(cli, "connect", Mock(return_value=connection))
        return connection

    monkeypatch.setenv("USER_TIMEZONE", ZONE)
    monkeypatch.delenv("OURA_DEMO_ONLY", raising=False)
    monkeypatch.setattr(cli, "datetime", Clock)
    return start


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
    original = st.download_button

    def start(provider, mode, *, opened=True):
        downloads = []

        def button(label, **options):
            if "sleep year" in label:
                downloads.append((label, options))
            return original(label, **options)

        monkeypatch.setattr("streamlit.download_button", button)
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
    assert options["mime"] == "text/html" and options["on_click"] == "ignore"
    payload = _payload(options["data"])
    assert payload["source"] == source
    assert payload["nights"] == load_year(provider, year, date.today() + timedelta(days=1), ZONE)
    assert note in _section(app).caption[-1].value


def test_whole_years_are_available_from_files_whatever_the_time_range(home):
    app, downloads = home(_export(*NIGHTS, *OTHERS), "export")
    assert app.sidebar.selectbox(key="time_range").value == "Last 30 days"
    choice = app.selectbox(key="sleep_year_choice")
    assert choice.options == ["2025", "2024", "2023"] and choice.value == 2025
    choice.select(2024).run()
    assert not app.exception
    options = downloads[-1][1]
    assert options["file_name"] == "oura-sleep-year-2024.html"
    assert _payload(options["data"]) == {"source": "dashboard", "skipped": 0, "nights": EXPECTED}
    assert _section(app).markdown[0].value == "**6 main nights in 2024** · Naps are not included."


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


def test_demo_file_names_both_years(home):
    app, downloads = home(_export(*NIGHTS, *OTHERS), "demo")
    app.selectbox(key="sleep_year_choice").select(2024)
    app.toggle(key="sleep_year_previous").set_value(True).run()
    label, options = downloads[-1]
    assert (label, options["file_name"]) == ("Download demo sleep years", "oura-demo-sleep-year-2023-2024.html")
    assert _payload(options["data"]) == {"source": "demo", "skipped": 0, "nights": YEAR_2023 + EXPECTED}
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
            for night in [*NIGHTS, *OTHERS]:
                conn.execute(
                    text("""
                    INSERT INTO sleep (id, day, type, bedtime_start, bedtime_end, total_sleep, deep_sleep,
                                       average_hrv, lowest_heart_rate, heart_rate)
                    VALUES (:id, :day, :type, :bedtime_start, :bedtime_end, :total_sleep_duration,
                            :deep_sleep_duration, :average_hrv, :lowest_heart_rate,
                            jsonb_build_object('timestamp', CAST(:bedtime_start AS text)))
                    """),
                    night,
                )
            conn.execute(text("REFRESH MATERIALIZED VIEW sleep_primary"))
            conn.execute(text("SET LOCAL ROLE oura_grafana"))
            monkeypatch.setattr(
                "data.postgres_provider.query_df", lambda sql, params: pd.read_sql(text(sql), conn, params=params)
            )
            with conn.connection.cursor() as cursor:
                assert query_year(cursor, 2024, TODAY, ZONE) == (2024, EXPECTED)
                assert query_year(cursor, None, TODAY, ZONE)[0] == 2025
                assert query_year(cursor, None, date(2024, 12, 31), ZONE) == (2024, EXPECTED)
                assert query_year(cursor, 2001, TODAY, ZONE) == (2001, [])
                arguments = cli.build_parser().parse_args(["year", "2024", "--previous"])
                result = cli.query(cursor, arguments, TODAY, ZONE)
                assert (result["nights"], result["previous"]) == (6, 1)
                assert _payload(result["output"])["nights"] == YEAR_2023 + EXPECTED
            assert load_year(PostgresProvider(), 2024, TODAY, ZONE) == EXPECTED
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
