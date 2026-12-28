"""Overview: the two-week cards, the weekly bars and the CSV describe the same calendar days."""

import base64
import json
import os
import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import Mock

import numpy as np
import oura_local as cli
import pandas as pd
import pytest
from components import db, sidebar
from data import postgres_provider
from data.api_provider import ApiProvider
from data.oura_files import ExportProvider
from sqlalchemy import create_engine, text
from sqlalchemy.pool import StaticPool
from streamlit.testing.v1 import AppTest

import streamlit as st

ROOT = Path(__file__).parents[1]
SOURCES = ["api", "files", "postgres"]
CARDS = ("Avg Sleep Score", "Avg Readiness", "Avg Steps")
BARS = (*CARDS, "Avg HRV")

# One second before midnight in Toronto, on Monday January 4th. The seven days before form one
# Monday to Sunday week across New Year, so its cards and its bar have to agree.
LAST_SECOND = datetime(2027, 1, 5, 4, 59, 59, tzinfo=timezone.utc)
MONDAY = date(2027, 1, 4)
WEEK, WEEK_BEFORE = date(2026, 12, 28), date(2026, 12, 21)

# From December 21st to January 4th. None is a record without its reading and "-" is a day without a record.
READINGS = {
    collection: {WEEK_BEFORE + timedelta(days=i): value for i, value in enumerate(values) if value != "-"}
    for collection, values in {
        "daily_sleep": [70] * 7 + [80, "-", None, 90, 85, "-", 87, 10],
        "daily_readiness": [60] * 7 + [70, "-", 75, "-", 80, "-", 71, 10],
        "daily_activity": [4000] * 7 + [0, "-", 6000, 12000, None, 3000, 9000, 100],
        "sleep": [50] * 7 + [50, "-", 50, 50, 50, 50, 50, 50],
    }.items()
}
_FIELDS = {"daily_sleep": "score", "daily_readiness": "score", "daily_activity": "steps", "sleep": "average_hrv"}

CSV = """\
day,sleep_score,readiness_score,steps
2026-12-21,70,60,4000
2026-12-22,70,60,4000
2026-12-23,70,60,4000
2026-12-24,70,60,4000
2026-12-25,70,60,4000
2026-12-26,70,60,4000
2026-12-27,70,60,4000
2026-12-28,80,70,0
2026-12-30,,75,6000
2026-12-31,90,,12000
2027-01-01,85,80,
2027-01-02,,,3000
2027-01-03,87,71,9000
2027-01-04,10,10,100
"""


def _records(collection):
    extra = {"type": "long_sleep", "total_sleep_duration": 25200} if collection == "sleep" else {}
    return [{"day": str(day), _FIELDS[collection]: value, **extra} for day, value in READINGS[collection].items()]


def _api():
    provider = ApiProvider("test-token")
    provider._fetch = lambda endpoint, start, end, **_: [
        row for row in (_records(endpoint) if endpoint in READINGS else []) if str(start) <= row["day"] <= str(end)
    ]
    return provider


def _files():
    names = {
        "sleep": "sleepmodel.csv",
        "daily_sleep": "dailysleep.csv",
        "daily_readiness": "dailyreadiness.csv",
        "daily_activity": "dailyactivity.csv",
    }
    return ExportProvider(
        (name, pd.DataFrame(_records(collection), dtype=object).to_csv(index=False).encode())
        for collection, name in names.items()
    )


def _fill_database(engine):
    """Temporary tables hide the real ones on this single connection."""
    with engine.begin() as connection:
        for table in (*READINGS, "sleep_primary", "sync_log"):
            connection.exec_driver_sql(f"CREATE TEMP TABLE {table} (LIKE public.{table})")
        for collection, readings in READINGS.items():
            table = "sleep_primary" if collection == "sleep" else collection
            connection.execute(
                text(f"INSERT INTO pg_temp.{table} (day, {_FIELDS[collection]}) VALUES (:day, :value)"),
                [{"day": day, "value": value} for day, value in readings.items()],
            )


class _Overview:
    """The page behind its real sidebar, at a chosen instant."""

    def __init__(self, page, clock, download):
        self.page, self.clock, self._download = page, clock, download

    def run(self):
        self.page.run()
        assert not self.page.exception, [error.value for error in self.page.exception]
        return self

    def choose(self, key, value):
        self.page.sidebar.selectbox(key=key).select(value)
        return self.run()

    def custom_dates(self, first, last):
        self.choose("time_range", "Custom dates")
        self.page.sidebar.date_input[0].set_value((first, last))
        return self.run()

    @property
    def captions(self):
        return [item.value for item in self.page.caption]

    @property
    def cards(self):
        coverage = [text for text in self.captions if text.startswith("Days with data")]
        return {
            card.label: (card.value, card.delta, card.proto.delta_description, days.removeprefix("Days with data: "))
            for card, days in zip(self.page.metric, coverage, strict=True)
        }

    @property
    def charts(self):
        charts = {}
        for chart in (json.loads(element.proto.spec) for element in self.page.get("plotly_chart")):
            title = chart["layout"].get("title", {}).get("text")
            if title in BARS:
                charts[title] = chart
        return charts

    @property
    def bars(self):
        """Average and number of days by first day of the week. Every incomplete week has to be faded."""
        found = {}
        for title, chart in self.charts.items():
            (trace,) = chart["data"]
            days = _plain(trace["customdata"])
            assert _plain(trace["marker"]["opacity"]) == [1 if count == 7 else 0.45 for count in days]
            weeks = [date.fromisoformat(week[:10]) for week in trace["x"]]
            found[title] = dict(zip(weeks, zip(_plain(trace["y"]), days), strict=True))
        return found

    @property
    def csv(self):
        name, content = self._download.call_args.args
        assert name == "overview"
        return content.decode()


def _plain(values):
    if isinstance(values, dict):
        return np.frombuffer(base64.b64decode(values["bdata"]), dtype=values["dtype"]).tolist()
    return values


@pytest.fixture
def open_overview(monkeypatch):
    for name in ("OURA_DEMO_ONLY", "OURA_SAMPLE_DATA", "POSTGRES_HOST"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr("requests.Session.send", Mock(side_effect=AssertionError("unexpected network request")))
    clock = {"now": LAST_SECOND}
    today = sidebar._today_in_timezone
    monkeypatch.setattr(sidebar, "_today_in_timezone", lambda zone: today(zone, clock["now"]))
    download = Mock()
    monkeypatch.setattr("components.exports.download_csv", download)
    engines = []

    def start(source):
        page = AppTest.from_file(str(ROOT / "streamlit/app.py"), default_timeout=20)
        if source == "postgres":
            url = os.environ.get("TEST_DATABASE_URL")
            if not url:
                pytest.skip("TEST_DATABASE_URL is required for PostgreSQL provider tests")
            engines.append(create_engine(url, poolclass=StaticPool))
            _fill_database(engines[0])
            for module in (db, postgres_provider):
                monkeypatch.setattr(module, "get_engine", lambda: engines[0])
            monkeypatch.setenv("POSTGRES_HOST", "test")
        else:
            page.session_state["provider"] = _api() if source == "api" else _files()
            page.session_state["provider_mode"] = "api" if source == "api" else "export"
        page.query_params["tz"] = "America/Toronto"
        page.switch_page("pages/1_Overview.py")
        return _Overview(page, clock, download).run()

    st.cache_data.clear()
    yield start
    st.cache_data.clear()
    for engine in engines:
        engine.dispose()


def _documented_week(content, now, monkeypatch, folder):
    """Run the weekly example of docs/exports.md as published, next to the downloaded file."""
    examples = re.findall(r"```python\n(.*?)```", (ROOT / "docs/exports.md").read_text(), re.S)
    (example,) = [code for code in examples if "oura-overview.csv" in code]
    (folder / "oura-overview.csv").write_text(content)
    monkeypatch.chdir(folder)
    monkeypatch.setattr(pd.Timestamp, "now", lambda tz: pd.Timestamp(now).tz_convert(tz))
    scope = {}
    exec(example, scope)
    return list(zip(scope["week"].mean(), scope["week"].count()))


@pytest.mark.parametrize("source", SOURCES)
def test_the_new_year_week_agrees_on_the_cards_the_bars_the_csv_and_the_documented_example(
    open_overview, monkeypatch, tmp_path, source
):
    overview = open_overview(source)

    # Zero steps on Monday count. Tuesday, the blank readings and the 100 steps of the day in progress do not.
    assert overview.cards == {
        "Avg Sleep Score": ("85.5", "+15.5", "from 70.0", "4 of 7, previously 7 of 7"),
        "Avg Readiness": ("74.0", "+14.0", "from 60.0", "4 of 7, previously 7 of 7"),
        "Avg Steps": ("6,000", "+2,000", "from 4,000", "5 of 7, previously 7 of 7"),
    }
    assert overview.bars == {
        "Avg Sleep Score": {WEEK_BEFORE: (70, 7), WEEK: (85.5, 4), MONDAY: (10, 1)},
        "Avg Readiness": {WEEK_BEFORE: (60, 7), WEEK: (74, 4), MONDAY: (10, 1)},
        "Avg Steps": {WEEK_BEFORE: (4000, 7), WEEK: (6000, 5)},
        "Avg HRV": {WEEK_BEFORE: (50, 7), WEEK: (50, 6), MONDAY: (50, 1)},
    }
    unfinished, left_out = {
        "files": ("The last export day may be partial and is excluded.", "the final day of the selected period"),
    }.get(source, ("Today is not included.", "today"))
    assert f"2026-12-28 to 2027-01-03, compared with 2026-12-21 to 2026-12-27. {unfinished}" in overview.captions
    assert any(caption.endswith(f"Steps leave out {left_out}.") for caption in overview.captions)

    # The download keeps the day in progress, the blanks and the zero, so the example has to find the same week.
    assert overview.csv == CSV
    assert _documented_week(overview.csv, LAST_SECOND, monkeypatch, tmp_path) == [(85.5, 4), (74, 4), (6000, 5)]


@pytest.mark.parametrize(
    ("zone", "seconds"),
    [pytest.param("America/Toronto", 1, id="after-midnight"), pytest.param("Asia/Tokyo", 0, id="another-zone")],
)
def test_a_new_day_moves_the_cards_and_the_bars_of_an_open_session(open_overview, zone, seconds):
    overview = open_overview("api")
    assert MONDAY not in overview.bars["Avg Steps"]

    overview.clock["now"] += timedelta(seconds=seconds)
    overview.choose("tz", zone)

    dates = "2026-12-29 to 2027-01-04, compared with 2026-12-22 to 2026-12-28. Today is not included."
    assert dates in overview.captions
    assert overview.cards == {
        "Avg Sleep Score": ("68.0", "-3.4", "from 71.4", "4 of 7, previously 7 of 7"),
        "Avg Readiness": ("59.0", "-2.4", "from 61.4", "4 of 7, previously 7 of 7"),
        "Avg Steps": ("6,020", "+2,591", "from 3,429", "5 of 7, previously 7 of 7"),
    }
    assert overview.bars["Avg Steps"] == {WEEK_BEFORE: (4000, 7), WEEK: (6000, 5), MONDAY: (100, 1)}


@pytest.mark.parametrize("source", SOURCES)
@pytest.mark.parametrize("days", [14, 13])
def test_a_past_range_includes_its_final_day_and_needs_fourteen_days_to_compare(open_overview, source, days):
    sunday = date(2027, 1, 3)
    first = sunday - timedelta(days=days - 1)
    overview = open_overview(source).custom_dates(first, sunday)

    before = {14: ("+2,000", "from 4,000", "5 of 7, previously 7 of 7"), 13: ("", "", "5 of 7")}[days]
    assert overview.cards["Avg Steps"] == ("6,000", *before)
    # The final Sunday has 9,000 steps. Without it, the week would average 5,250 over 4 days.
    assert overview.bars["Avg Steps"] == {WEEK_BEFORE: (4000, days - 7), WEEK: (6000, 5)}
    assert any("Includes the final date of your selection." in caption for caption in overview.captions)
    assert not any(re.search("today|final day|partial", caption, re.I) for caption in overview.captions)

    header, *rows = CSV.splitlines()
    assert overview.csv.splitlines() == [header, *(row for row in rows if str(first) <= row[:10] <= str(sunday))]


@pytest.mark.parametrize("source", SOURCES)
def test_last_seven_completed_days_in_the_new_year_export_example(open_overview, source):
    overview = open_overview(source)
    overview.clock["now"] = datetime(2027, 1, 1, 5, tzinfo=timezone.utc)  # Midnight in Toronto.
    overview.choose("time_range", "Last 7 days")
    header, *rows = CSV.splitlines()
    covered = [row for row in rows if "2026-12-25" <= row[:10] <= "2026-12-31"]
    # The preset includes today. December 29 has no record in any collection.
    assert overview.csv.splitlines() == [header, *covered, "2027-01-01,85,80,"]

    command = "./oura export overview --last 7"
    assert command in (ROOT / "docs/exports.md").read_text()
    parser = cli.build_parser()
    args = parser.parse_args(command.split()[1:])
    today = date(2027, 1, 1)
    cli.validate(parser, args, today)
    assert (args.start, args.end) == (date(2026, 12, 25), date(2026, 12, 31))
    overview.custom_dates(args.start, args.end)
    assert overview.csv.splitlines() == [header, *covered]

    if source == "postgres":
        with db.get_engine().connect() as connection, connection.connection.cursor() as cursor:
            result = cli.query(cursor, args, today, "America/Toronto")
        assert result["output"] == overview.csv


@pytest.mark.parametrize("source", SOURCES)
def test_one_week_uses_its_monday_and_the_same_rounding_as_the_cards(open_overview, monkeypatch, source):
    for collection, readings in [
        ("daily_sleep", [82, 82, 82, 83]),
        ("daily_readiness", [84, 84, 84, 85]),
        ("daily_activity", [5000, 5001]),
    ]:
        monkeypatch.setitem(READINGS, collection, {WEEK + timedelta(i): v for i, v in enumerate(readings)})

    overview = open_overview(source).custom_dates(WEEK, MONDAY - timedelta(days=1))
    charts = overview.charts
    assert set(charts) == set(BARS)
    for name, expected in zip(CARDS, ["82.2", "84.2", "5,000"], strict=True):
        assert overview.cards[name][0] == expected
        (trace,) = charts[name]["data"]
        assert trace["hovertext"] == [expected]
        assert "%{hovertext}" in trace["hovertemplate"]
    for chart in charts.values():
        assert chart["layout"]["xaxis"]["type"] == "category"
        assert chart["data"][0]["x"] == ["2026-12-28"]


@pytest.mark.parametrize("source", SOURCES)
def test_week_bars_leave_a_slot_for_an_entirely_missing_week(open_overview, monkeypatch, source):
    monkeypatch.setitem(READINGS, "daily_sleep", {WEEK_BEFORE: 70, MONDAY: 80})
    overview = open_overview(source)
    chart = overview.charts["Avg Sleep Score"]
    assert chart["data"][0]["x"] == ["2026-12-21", "2027-01-04"]
    axis = chart["layout"]["xaxis"]
    assert axis["categoryorder"] == "array"
    assert axis["categoryarray"] == ["2026-12-21", "2026-12-28", "2027-01-04"]


def test_tomorrow_in_the_export_does_not_turn_today_into_its_last_date(open_overview, monkeypatch):
    monkeypatch.setitem(READINGS["sleep"], MONDAY + timedelta(days=1), 42)
    overview = open_overview("files")
    overview.page.session_state["period_review"] = True
    overview.run()
    assert any("Today is not included." in note for note in overview.captions)
    assert not any("last export day" in note or "last day in your files" in note for note in overview.captions)
    assert any(note.endswith("to 2027-01-03. Today is not included.") for note in overview.captions)
