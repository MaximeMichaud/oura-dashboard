"""The standalone demo shows the same data for a day whatever the selected range."""

from datetime import date, timedelta
from pathlib import Path
from unittest.mock import Mock

import pandas as pd
import pytest
from components.exports import daily_csv
from data import demo_provider, providers
from data.demo_provider import DemoProvider
from streamlit.testing.v1 import AppTest

PAGES = Path(__file__).parents[1] / "streamlit/pages"
SESSION_COLUMNS = ["day", "type", "mood", "start_datetime", "duration_minutes"]
REST_COLUMNS = ["start_day", "end_day", "start_time", "end_time", "episodes"]

# Days before the end of the history: the 7 and 30-day presets, a past range and a single day.
WINDOWS = [(7, 0), (30, 0), (45, 12), (5, 5)]


@pytest.fixture
def provider():
    return DemoProvider()


def _window(provider, first, last=0):
    return provider._end - timedelta(days=first), provider._end - timedelta(days=last)


def _run_page(monkeypatch, page, provider, start, end):
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    app = AppTest.from_file(str(PAGES / page))
    app.session_state["start_date"], app.session_state["end_date"] = start, end
    app.run(timeout=20)
    assert not app.exception, [str(error) for error in app.exception]
    return app


@pytest.mark.parametrize(("first", "last"), WINDOWS)
@pytest.mark.parametrize(
    ("method", "column"),
    [
        ("heart_rate_series", "timestamp"),
        ("heart_rate_daily", "day"),
        ("battery_series", "timestamp"),
        ("sessions", "day"),
    ],
)
def test_a_range_is_a_slice_of_the_history(provider, method, column, first, last):
    start, end = _window(provider, first, last)
    history = getattr(provider, method)(*_window(provider, 90))
    days = pd.to_datetime(history[column]).dt.normalize()
    expected = history[days.between(pd.Timestamp(start), pd.Timestamp(end))].reset_index(drop=True)

    assert not expected.empty
    pd.testing.assert_frame_equal(getattr(provider, method)(start, end), expected)


@pytest.mark.parametrize("method", ["heart_rate_series", "battery_series"])
def test_samples_stay_the_same_the_next_day(provider, monkeypatch, method):
    class Tomorrow(date):
        @classmethod
        def today(cls):
            return date.today() + timedelta(days=1)

    start, end = _window(provider, 7)
    monkeypatch.setattr(demo_provider, "date", Tomorrow)
    later = DemoProvider()

    assert later._end == provider._end + timedelta(days=1)
    pd.testing.assert_frame_equal(getattr(later, method)(start, end), getattr(provider, method)(start, end))


# -- Heart rate --


def test_heart_rate_covers_each_day_once_without_repeating_it(provider):
    start, end = _window(provider, 365)
    series = provider.heart_rate_series(start, end)

    assert len(series) == 366 * 96
    assert series["timestamp"].iloc[0] == pd.Timestamp(start)
    assert series["timestamp"].diff().dropna().eq(pd.Timedelta(minutes=15)).all()
    hours = series["timestamp"].dt.hour
    assert series["source"].eq("rest").equals(hours < 7)
    assert set(hours[series["source"] == "workout"]) == {7, 17}
    assert series["bpm"].min() >= 42
    # Consecutive seeds must not give look-alike days.
    days = series["bpm"].to_numpy().reshape(366, 96)
    assert len({tuple(day) for day in days}) == 366


def test_heart_rate_figures_come_from_the_same_samples(provider):
    window = _window(provider, 7)
    data = provider.heart_rate_data(*window)

    pd.testing.assert_frame_equal(data.series, provider.heart_rate_series(*window))
    pd.testing.assert_frame_equal(data.daily, provider.heart_rate_daily(*window))
    pd.testing.assert_frame_equal(data.sources, provider.heart_rate_sources(*window))
    assert data.summary == provider.heart_rate_summary(*window)
    assert data.summary["latest"] == provider.heart_rate_summary(*_window(provider, 90))["latest"]


def test_heart_rate_csv_rows_match_across_ranges(provider, monkeypatch):
    exported = {}
    for days in (7, 30, 90):
        download = Mock()
        monkeypatch.setattr("components.exports.download_daily_csv", download)
        _run_page(monkeypatch, "6_Heart_Rate.py", provider, *_window(provider, days))
        download.assert_called_once()
        frame, name, columns = download.call_args.args
        assert name == "heart-rate"
        exported[days] = daily_csv(frame, columns).splitlines()

    for days, (header, *rows) in exported.items():
        assert header == b"day,minimum,average,maximum"
        assert len(rows) == days + 1
        assert rows == exported[90][-len(rows) :]


# -- Sessions and rest mode --


@pytest.mark.parametrize(("days", "sessions"), [(7, 1), (30, 3), (90, 9)])
def test_context_page_keeps_recent_events_in_longer_ranges(provider, monkeypatch, days, sessions):
    page = _run_page(monkeypatch, "7_Context.py", provider, *_window(provider, days))
    metrics = {metric.label: metric.value for metric in page.metric}
    assert metrics["Sessions"] == str(sessions)
    assert metrics["Rest Mode Periods"] == "1"


@pytest.mark.parametrize("shift", [-1, 1])
def test_seven_day_range_has_events_when_the_viewer_is_a_day_apart(provider, shift):
    # The selected timezone can be one calendar day away from the server.
    window = _window(provider, 7 - shift, -shift)
    assert len(provider.sessions(*window)) == 1
    assert len(provider.rest_modes(*window)) == 1


def test_sessions_alternate_between_both_types(provider):
    assert provider.sessions(*_window(provider, 30))["type"].tolist() == ["breathing", "meditation", "breathing"]


def test_rest_mode_keeps_its_days_when_a_range_cuts_through_it(provider):
    history = provider.rest_modes(*_window(provider, 90))
    ((first, last),) = history[["start_day", "end_day"]].to_numpy()
    assert last == first + timedelta(days=2)

    day = timedelta(days=1)
    for start, end in [(first - day, first), (first + day, first + day), (last, provider._end)]:
        pd.testing.assert_frame_equal(provider.rest_modes(start, end), history)
    for start, end in [(first - 3 * day, first - day), (last + day, provider._end)]:
        assert provider.rest_modes(start, end).empty


def test_events_keep_their_columns_when_a_range_has_none(provider, monkeypatch):
    past = provider._end - timedelta(days=400)
    assert provider.sessions(past, past).columns.tolist() == SESSION_COLUMNS
    assert provider.rest_modes(past, past).columns.tolist() == REST_COLUMNS

    page = _run_page(monkeypatch, "7_Context.py", provider, past, past)
    messages = [info.value for info in page.info]
    assert "No sessions in the selected range." in messages
    assert "No rest mode periods in the selected range." in messages


# -- Battery --


def test_battery_drains_steadily_and_charges_when_low(provider):
    battery = provider.battery_series(*_window(provider, 90))
    steps = battery["level"].diff().dropna()

    assert len(battery) == 91 * 4
    assert battery["level"].between(12, 100).all()
    assert set(steps) == {-4, 88}
    assert battery["charging"].equals(battery["level"] < 18)
    assert battery["in_charger"].equals(battery["charging"])


def test_ring_summary_shows_the_same_latest_reading_in_every_range(provider):
    month, *others = [provider.ring_summary(*_window(provider, days)) for days in (30, 7, 90)]
    assert month["timestamp"] == pd.Timestamp(provider._end) + pd.Timedelta(hours=18)
    assert others == [month, month]
