"""Sensor readings keep their instants whatever the timezone of the PostgreSQL session."""

import json
import os
from contextlib import nullcontext
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import Mock
from zoneinfo import ZoneInfo

import pandas as pd
import pytest
from data import providers
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.postgres_provider import PostgresProvider
from sqlalchemy import create_engine, text
from streamlit.testing.v1 import AppTest

import streamlit as st

PAGES = [("8_Ring.py", "Battery Level"), ("6_Heart_Rate.py", "Heart Rate by Source")]
TORONTO = "America/Toronto"
# Four half-hourly readings on each side of a Toronto clock change, on the clock selected in the sidebar.
CLOCKS = [
    (TORONTO, "2026-11-01T05:00Z", ["01:00 EDT", "01:30 EDT", "01:00 EST", "01:30 EST"]),
    (TORONTO, "2026-03-08T06:00Z", ["01:00 EST", "01:30 EST", "03:00 EDT", "03:30 EDT"]),
    ("Asia/Tokyo", "2026-11-01T05:00Z", ["14:00 JST", "14:30 JST", "15:00 JST", "15:30 JST"]),
]


def _readings(first: datetime, count: int, step: timedelta) -> list[dict]:
    """Invented samples, written with the Toronto offset in effect at each instant."""
    stamps = [(first + i * step).astimezone(ZoneInfo(TORONTO)) for i in range(count)]
    return [
        {"timestamp": stamp.isoformat(), "bpm": 60 + i % 7, "level": 90 - i % 80, "source": "awake"}
        for i, stamp in enumerate(stamps)
    ]


def _api(rows):
    provider = ApiProvider("test-token")
    provider._fetch_cached = lambda endpoint, *_args, **_kwargs: (
        rows if endpoint in ("heartrate", "ring_battery_level") else []
    )
    return provider


@pytest.fixture
def postgres(monkeypatch):
    """Store readings in temporary tables and read them back in a session with the given timezone."""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL is required for PostgreSQL provider tests")
    engine = create_engine(url)
    st.cache_data.clear()
    try:
        with engine.connect() as connection, connection.begin():
            # Only the connection is replaced, so the readings go through the real query_df.
            monkeypatch.setattr("components.db.get_engine", lambda: Mock(connect=lambda: nullcontext(connection)))

            def store(session, rows):
                connection.execute(text("SELECT set_config('TimeZone', :session, true)"), {"session": session})
                for table in ("heartrate", "ring_battery_level", "ring_configuration", "personal_info"):
                    connection.execute(
                        text(f"CREATE TEMP TABLE {table} (LIKE public.{table} INCLUDING DEFAULTS) ON COMMIT DROP")
                    )
                connection.execute(
                    text("INSERT INTO heartrate (timestamp, bpm, source) VALUES (:timestamp, :bpm, :source)"), rows
                )
                connection.execute(
                    text("INSERT INTO ring_battery_level (timestamp, level) VALUES (:timestamp, :level)"), rows
                )
                return PostgresProvider()

            yield store
    finally:
        engine.dispose()
        st.cache_data.clear()


def _points(monkeypatch, page, title, provider, zone, day):
    """Open the page and return the (position, tooltip) of every reading on its chart."""
    st.cache_data.clear()
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    app = AppTest.from_file(str(Path(__file__).parents[1] / "streamlit/pages" / page), default_timeout=20)
    app.session_state["user_timezone"] = zone
    app.session_state["start_date"] = app.session_state["end_date"] = day
    app.run()
    assert not app.exception, [error.message for error in app.exception]
    charts = [json.loads(element.proto.spec) for element in app.get("plotly_chart")]
    (chart,) = [chart for chart in charts if chart["layout"]["title"]["text"] == title]
    points = [point for trace in chart["data"] for point in zip(trace["x"], trace["hovertext"], strict=True)]
    return sorted((pd.Timestamp(x), label) for x, label in points)


@pytest.mark.parametrize("session", ["UTC", TORONTO])
@pytest.mark.parametrize(("zone", "first", "clock"), CLOCKS)
@pytest.mark.parametrize(("page", "title"), PAGES)
def test_pages_show_the_selected_clock_in_any_session(monkeypatch, postgres, session, zone, first, clock, page, title):
    first = datetime.fromisoformat(first)
    rows = _readings(first, 4, timedelta(minutes=30))
    day = first.date()
    points = _points(monkeypatch, page, title, postgres(session, rows), zone, day)
    assert [label for _, label in points] == [f"{day} {time}" for time in clock]
    assert {after[0] - before[0] for before, after in zip(points, points[1:])} == {pd.Timedelta(minutes=30)}
    assert points == _points(monkeypatch, page, title, _api(rows), zone, day)


@pytest.mark.parametrize("session", ["UTC", TORONTO])
@pytest.mark.parametrize(("seconds", "minutes"), [(1800, None), (45, 1)])
def test_stored_readings_are_the_same_instants_as_in_the_api(monkeypatch, postgres, session, seconds, minutes):
    # The three local days around the repeated hour last 73 hours. Above 5,000 samples, the chart uses averages.
    first, start, end = datetime(2026, 10, 31, 4, tzinfo=timezone.utc), date(2026, 10, 31), date(2026, 11, 2)
    rows = _readings(first, 73 * 3600 // seconds, timedelta(seconds=seconds))
    instants = [first + timedelta(seconds=seconds * i) for i in range(len(rows))]
    stored, live = postgres(session, rows), _api(rows)
    monkeypatch.setattr(st, "session_state", {"user_timezone": TORONTO})

    battery = stored.battery_series(start, end)
    assert battery["timestamp"].tolist() == instants
    pd.testing.assert_series_equal(battery["timestamp"], live.battery_series(start, end)["timestamp"])
    assert stored.ring_summary(start, end)["timestamp"] == instants[-1]

    pulse = stored.heart_rate_series(start, end)
    pd.testing.assert_frame_equal(pulse, live.heart_rate_series(start, end))
    assert pulse.attrs.get("interval_minutes") == minutes
    assert set(pulse["timestamp"]) <= set(instants)
    assert len(pulse) == (73 * 60 if minutes else len(instants))

    before = date(2026, 10, 1)
    assert stored.battery_series(before, before).empty and stored.heart_rate_series(before, before).empty


@pytest.mark.parametrize(("page", "title"), PAGES)
def test_demo_readings_stay_on_local_wall_time(monkeypatch, page, title):
    day, provider = date(2026, 11, 1), DemoProvider()
    times = (provider.battery_series if title == "Battery Level" else provider.heart_rate_series)(day, day)["timestamp"]
    assert times.dt.tz is None and times.iloc[0] == pd.Timestamp(day)
    points = _points(monkeypatch, page, title, provider, TORONTO, day)
    assert points == [(stamp, f"{stamp:%Y-%m-%d %H:%M}") for stamp in times]
