import base64
import json
import os
import subprocess
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import pytest
import requests
from components.charts import bar_chart, dual_axis_chart, line_chart, pie_chart, stacked_area
from components.sidebar import _today_in_timezone
from data import providers
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.postgres_provider import PostgresProvider
from sqlalchemy import create_engine, text
from sqlalchemy.pool import StaticPool
from streamlit.testing.v1 import AppTest

import streamlit as st


def test_headless_startup_skips_public_ip_discovery(tmp_path):
    # Load the same config as the image in a fresh process, without a user's overrides.
    subprocess.run(
        [
            sys.executable,
            "-I",
            "-c",
            """
from unittest.mock import patch
from streamlit import config
from streamlit.web import bootstrap

config.get_config_options()
assert config.get_option("server.headless")
assert config.get_option("server.enableCORS")
assert config.get_option("server.enableXsrfProtection")
assert not config.get_option("browser.gatherUsageStats")
with patch("streamlit.net_util.get_external_ip", return_value=None) as lookup:
    bootstrap._print_url(is_running_hello=False)
    lookup.assert_not_called()
""",
        ],
        env={"HOME": str(tmp_path)},
        cwd=Path(__file__).resolve().parents[1] / "streamlit",
        check=True,
        timeout=30,
    )


def _api_response(*, data, next_token=None):
    response = Mock(status_code=200, headers={})
    response.json.return_value = {"data": data, "next_token": next_token}
    return response


def test_oauth_env_client_secret_is_not_used_as_widget_value(monkeypatch):
    monkeypatch.setenv("OURA_CLIENT_ID", "browser-client-id")
    monkeypatch.setenv("OURA_CLIENT_SECRET", "server-client-secret")
    monkeypatch.delenv("OURA_REDIRECT_URI", raising=False)
    response = Mock(status_code=200)
    response.json.return_value = {"access_token": "access-token"}
    post = Mock(return_value=response)
    monkeypatch.setattr("data.oauth.requests.post", post)
    app = AppTest.from_string("from data.providers import show_provider_sidebar\nshow_provider_sidebar()").run()
    assert not app.exception
    fields = {box.label: box for box in app.sidebar.text_input}
    secret, callback = fields["Client Secret"], fields["Callback URL"]
    assert secret.value == ""
    assert secret.proto.type == secret.proto.PASSWORD
    assert callback.proto.type == callback.proto.PASSWORD
    url = app.sidebar.code[0].value
    assert "server-client-secret" not in url
    state = parse_qs(urlsplit(url).query)["state"][0]
    callback.input(f"{providers.DEFAULT_REDIRECT_URI}?code=authorization-code&state={state}")
    app.button[0].click().run()
    assert not app.exception
    post.assert_called_once()
    assert post.call_args.kwargs["data"]["client_secret"] == "server-client-secret"
    assert app.session_state["oura_access_token"] == "access-token"


def test_api_workouts_preserve_dashboard_columns():
    provider = ApiProvider("test-token")
    provider._fetch_cached = Mock(
        return_value=[
            {
                "day": "2026-07-08",
                "activity": "running",
                "calories": 420,
                "distance": 5100,
                "start_datetime": "2026-07-08T12:00:00Z",
                "end_datetime": "2026-07-08T12:45:00Z",
                "intensity": "moderate",
                "source": "autodetected",
                "type": "legacy-value",
            }
        ]
    )

    workouts = provider.workouts(date(2026, 7, 1), date(2026, 7, 9))

    assert workouts.columns.tolist() == [
        "day",
        "activity",
        "calories",
        "distance",
        "start_datetime",
        "end_datetime",
        "intensity",
        "source",
    ]
    assert workouts.iloc[0].to_dict() == {
        "day": "2026-07-08",
        "activity": "running",
        "calories": 420,
        "distance": 5100,
        "start_datetime": "2026-07-08T12:00:00Z",
        "end_datetime": "2026-07-08T12:45:00Z",
        "intensity": "moderate",
        "source": "autodetected",
    }


@pytest.mark.parametrize("seconds", [":00", ""])
def test_api_sessions_preserve_local_dates_and_measure_elapsed_time_across_dst(seconds):
    provider = ApiProvider("test-token")
    provider._fetch_cached = Mock(
        return_value=[
            {
                "id": "before",
                "day": "2026-10-31",
                "type": "meditation",
                "mood": "good",
                "start_datetime": "2026-10-31T23:30:00-04:00",
                "end_datetime": "2026-10-31T23:45:00-04:00",
            },
            {
                "id": "during",
                "day": "2026-11-01",
                "type": "rest",
                "start_datetime": f"2026-11-01T01:50{seconds}-04:00",
                "end_datetime": f"2026-11-01T01:10{seconds}-05:00",
            },
            {
                "id": "after",
                "day": "2026-11-01",
                "type": "breathing",
                "mood": None,
                "start_datetime": "2026-11-01T01:20:00-05:00",
                "end_datetime": "2026-11-01T01:25:30-05:00",
            },
        ]
    )

    sessions = provider.sessions(date(2026, 10, 31), date(2026, 11, 1))

    assert sessions["day"].tolist() == ["2026-11-01", "2026-11-01", "2026-10-31"]
    assert sessions["type"].tolist() == ["breathing", "rest", "meditation"]
    assert sessions["duration_minutes"].tolist() == [5.5, 20, 15]
    assert pd.Timestamp(sessions.iloc[-1]["start_datetime"]).date() == date(2026, 10, 31)
    assert sessions["mood"].dropna().tolist() == ["good"]


def test_context_renders_api_sessions_when_all_moods_are_omitted(monkeypatch):
    provider = ApiProvider("test-token")
    sessions = [
        {
            "id": "spring",
            "day": "2026-03-08",
            "type": "rest",
            "start_datetime": "2026-03-08T01:50-05:00",
            "end_datetime": "2026-03-08T03:10:00-04:00",
        }
    ]
    provider._fetch_cached = Mock(side_effect=lambda endpoint, *_: sessions if endpoint == "session" else [])
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    page = AppTest.from_file(str(Path(__file__).parents[1] / "streamlit/pages/7_Context.py"))
    page.session_state["start_date"] = page.session_state["end_date"] = date(2026, 3, 8)
    page.run()

    assert not page.exception
    frame = page.dataframe[0].value
    assert frame["mood"].isna().all()
    assert frame["duration_minutes"].tolist() == [20]


@pytest.mark.parametrize("seconds", [":00", ""])
def test_api_tags_sort_both_formats_by_instant_and_keep_local_dates(seconds):
    provider = ApiProvider("test-token")
    feeds = {
        "tag": [
            {
                "id": "legacy",
                "day": "2026-11-01",
                "timestamp": "2026-11-01T01:50:00-04:00",
                "text": None,
                "tags": ["coffee"],
            }
        ],
        "enhanced_tag": [
            {"id": "later", "start_day": "2026-11-01", "start_time": f"2026-11-01T01:10{seconds}-05:00"},
            {"id": "early", "start_day": "2026-10-31", "start_time": "2026-10-31T23:30:00-04:00"},
        ],
    }
    provider._fetch_cached = Mock(side_effect=lambda endpoint, *_: feeds[endpoint])

    tags = provider.tags(date(2026, 10, 31), date(2026, 11, 1))

    assert tags["kind"].tolist() == ["Enhanced", "Tag", "Enhanced"]
    assert tags["label"].dropna().tolist() == ["coffee"]
    assert pd.Timestamp(tags.iloc[-1]["time"]).date() == date(2026, 10, 31)


@pytest.mark.parametrize("page", [{}, {"data": None}, {"data": [None]}, {"data": [], "next_token": 1}])
def test_api_fetch_does_not_cache_partial_collections(page):
    provider = ApiProvider("test-token")
    malformed = Mock()
    malformed.json.return_value = page
    provider._request = Mock(
        side_effect=[_api_response(data=[{"score": 80}], next_token="page2"), malformed, _api_response(data=[])]
    )
    with pytest.raises(ValueError, match="daily_sleep"):
        provider._fetch_cached("daily_sleep")
    assert provider._fetch_cached("daily_sleep") == []
    assert provider._request.call_count == 3


def test_api_fetch_rejects_cyclic_next_token(monkeypatch):
    provider = ApiProvider("test-token")
    responses = [
        _api_response(data=[{"id": "first"}], next_token="repeated-token"),
        _api_response(data=[{"id": "second"}], next_token="repeated-token"),
    ]
    get = Mock(side_effect=responses)
    monkeypatch.setattr("data.api_provider.requests.get", get)

    with pytest.raises(RuntimeError, match="cyclic next_token"):
        provider._fetch("daily_sleep", date(2026, 7, 1), date(2026, 7, 2))

    assert get.call_count == 2
    assert get.call_args_list[1].kwargs["params"] == {"next_token": "repeated-token"}


def test_api_datetime_range_uses_selected_timezone(monkeypatch):
    provider = ApiProvider("test-token")
    monkeypatch.setitem(providers.st.session_state, "user_timezone", "America/Toronto")
    fixed_now = datetime(2026, 7, 9, 2, 30, tzinfo=timezone.utc)

    class _FixedDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return fixed_now if tz else fixed_now.replace(tzinfo=None)

    monkeypatch.setattr("data.api_provider.datetime", _FixedDatetime)

    params = provider._datetime_range_params(date(2026, 7, 7), date(2026, 7, 8))

    assert params == {
        "start_datetime": "2026-07-07T04:00:00+00:00",
        "end_datetime": "2026-07-09T02:30:00+00:00",
    }


def test_api_pulse_stops_at_now_only_while_the_last_local_day_is_in_progress(monkeypatch):
    monkeypatch.setattr(providers.st, "session_state", {"user_timezone": "Pacific/Chatham"})
    clock = Mock(wraps=datetime)
    monkeypatch.setattr("data.api_provider.datetime", clock)
    provider = ApiProvider("test-token")
    provider._request = Mock(return_value=_api_response(data=[]))

    # Midnight on 1 January in Chatham is still 31 December in UTC.
    for now, expected in [
        ("2026-12-31T10:04:00+00:00", "2026-12-31T10:04:00+00:00"),
        ("2026-12-31T10:15:00+00:00", "2026-12-31T10:14:59.999999+00:00"),
    ]:
        clock.now.return_value = datetime.fromisoformat(now)
        provider._fetch("heartrate", date(2025, 12, 31), date(2026, 12, 31), query_mode="datetime")
        assert provider._request.call_args.args[1]["end_datetime"] == expected


@pytest.mark.parametrize("start", [date(2026, 10, 7), date(2026, 8, 8)])
def test_api_datetime_chunks_respect_30_days_across_fall_back(monkeypatch, start):
    monkeypatch.setattr(providers.st, "session_state", {"user_timezone": "America/Toronto"})
    provider = ApiProvider("test-token")
    provider._request = Mock(return_value=_api_response(data=[]))
    end = date(2026, 11, 5)

    assert provider._fetch("heartrate", start, end, query_mode="datetime") == []

    ranges = [
        (
            datetime.fromisoformat(call.args[1]["start_datetime"]),
            datetime.fromisoformat(call.args[1]["end_datetime"]),
        )
        for call in provider._request.call_args_list
    ]
    expected = provider._datetime_range_params(start, end)
    assert ranges[0][0] == datetime.fromisoformat(expected["start_datetime"])
    assert ranges[-1][1] == datetime.fromisoformat(expected["end_datetime"])
    for range_start, range_end in ranges:
        assert range_end - range_start <= timedelta(days=30)
    for (_, previous_end), (next_start, _) in zip(ranges, ranges[1:]):
        assert next_start == previous_end + timedelta(microseconds=1)


@pytest.mark.parametrize(
    ("timezone_name", "day", "expected"),
    [
        # Clocks fall back at midnight, so 23:00 to 24:00 happens twice.
        ("America/Santiago", date(2026, 4, 4), ("2026-04-04T03:00:00+00:00", "2026-04-05T03:59:59.999999+00:00")),
        # Midnight is skipped and the next day starts when clocks jump to 01:00.
        ("America/Santiago", date(2026, 9, 5), ("2026-09-05T04:00:00+00:00", "2026-09-06T03:59:59.999999+00:00")),
        ("America/Santiago", date(2026, 9, 6), ("2026-09-06T04:00:00+00:00", "2026-09-07T02:59:59.999999+00:00")),
        # Midnight happens twice and the day starts at the first one.
        ("America/Havana", date(2025, 11, 2), ("2025-11-02T04:00:00+00:00", "2025-11-03T04:59:59.999999+00:00")),
    ],
)
def test_api_datetime_range_covers_local_days_with_midnight_transitions(monkeypatch, timezone_name, day, expected):
    monkeypatch.setattr(providers.st, "session_state", {"user_timezone": timezone_name})
    provider = ApiProvider("test-token")

    params = provider._datetime_range_params(day, day)

    assert (params["start_datetime"], params["end_datetime"]) == expected


@pytest.mark.parametrize("start", [date(2026, 3, 6), date(2026, 3, 5)])
def test_api_datetime_chunks_keep_the_repeated_hour_before_midnight(monkeypatch, start):
    monkeypatch.setattr(providers.st, "session_state", {"user_timezone": "America/Santiago"})
    fixed_now = datetime(2026, 4, 20, 15, 0, tzinfo=timezone.utc)

    class _FixedDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return fixed_now if tz else fixed_now.replace(tzinfo=None)

    monkeypatch.setattr("data.api_provider.datetime", _FixedDatetime)
    # Both samples are at 23:30 on April 4 in Santiago, before and after clocks fall back.
    samples = [
        {"timestamp": "2026-04-05T02:30:00+00:00", "bpm": 70},
        {"timestamp": "2026-04-05T03:30:00+00:00", "bpm": 80},
    ]
    ranges = []

    def request(url, params):
        range_start, range_end = (datetime.fromisoformat(params[key]) for key in ("start_datetime", "end_datetime"))
        ranges.append((range_start, range_end))
        return _api_response(
            data=[row for row in samples if range_start <= datetime.fromisoformat(row["timestamp"]) <= range_end]
        )

    provider = ApiProvider("test-token")
    provider._request = Mock(side_effect=request)

    records = provider._fetch("heartrate", start, date(2026, 4, 20), query_mode="datetime")

    assert [row["bpm"] for row in records] == [70, 80]
    assert ranges[0][0] == datetime.fromisoformat(f"{start}T03:00:00+00:00")
    assert ranges[-1][1] == fixed_now
    for range_start, range_end in ranges:
        assert range_end - range_start <= timedelta(days=30)
    for (_, previous_end), (next_start, _) in zip(ranges, ranges[1:]):
        assert next_start == previous_end + timedelta(microseconds=1)


def test_api_request_retries_transient_network_errors(monkeypatch):
    provider = ApiProvider("test-token")
    response = _api_response(data=[])
    get = Mock(side_effect=[requests.Timeout("slow"), response])
    delays = []
    monkeypatch.setattr("data.api_provider.requests.get", get)
    monkeypatch.setattr("data.api_provider.time.sleep", delays.append)

    assert provider._request("https://example.test", {}) is response
    assert get.call_count == 2
    assert delays == [1]


def test_today_uses_selected_timezone():
    instant = datetime(2026, 7, 9, 2, 30, tzinfo=timezone.utc)

    assert _today_in_timezone("America/Toronto", instant) == date(2026, 7, 8)
    assert _today_in_timezone("Asia/Tokyo", instant) == date(2026, 7, 9)


def test_setup_day_follows_the_selected_timezone(monkeypatch):
    values = pd.Series(
        [
            pd.Timestamp("2026-11-13 02:00:00+00:00"),
            "2026-11-13T02:00:00.000Z",
            pd.Timestamp("2026-11-13 22:00:00+00:00"),
            None,
        ]
    )

    provider = Mock()
    provider.ring_summary.return_value = {}
    provider.battery_series.return_value = pd.DataFrame()
    provider.ring_configurations.side_effect = lambda: pd.DataFrame({"set_up_at": values})
    provider.personal_profile.return_value = {}
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    page = AppTest.from_file(str(Path(__file__).parents[1] / "streamlit/pages/8_Ring.py"))
    page.session_state["user_timezone"] = "America/Toronto"
    page.run()

    assert not page.exception
    days = page.dataframe[0].value["Set Up"].tolist()
    assert days[:3] == ["2026-11-12", "2026-11-12", "2026-11-13"]
    assert pd.isna(days[3])
    page.session_state["user_timezone"] = "Asia/Tokyo"
    page.run()
    assert not page.exception
    days = page.dataframe[0].value["Set Up"].tolist()
    assert days[:3] == ["2026-11-13", "2026-11-13", "2026-11-14"]
    assert pd.isna(days[3])


@pytest.fixture
def frontend_pg_connection(monkeypatch):
    """Execute provider queries against transaction-local synthetic tables."""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL is required for PostgreSQL provider tests")
    engine = create_engine(url)
    try:
        with engine.connect() as connection, connection.begin():
            monkeypatch.setattr(
                "data.postgres_provider.query_df",
                lambda sql, params=None: pd.read_sql(text(sql), connection, params=params),
            )
            yield connection
    finally:
        engine.dispose()


def test_postgres_profile_uses_the_streamlit_reader_without_exposing_the_account_id(monkeypatch):
    """Keep the temporary table on one connection while exercising the real query and cache."""
    from components import db

    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL is required for PostgreSQL provider tests")
    engine = create_engine(url, poolclass=StaticPool)
    monkeypatch.setattr(db, "get_engine", lambda: engine)
    monkeypatch.setattr("data.postgres_provider.get_engine", lambda: engine)
    provider = PostgresProvider()
    provider.personal_profile.clear()
    try:
        with engine.begin() as conn:
            conn.exec_driver_sql("CREATE TEMP TABLE personal_info (LIKE public.personal_info)")
        provider.test_connection()
        assert provider.personal_profile() == {}
        with engine.begin() as conn:
            conn.exec_driver_sql(
                "INSERT INTO pg_temp.personal_info (id, age, weight, height, biological_sex) "
                "VALUES ('synthetic-id', 37, NULL, 1.75, 'female')"
            )
        assert db.query_df("SELECT age FROM personal_info WHERE id = :id", {"id": "synthetic-id"}).age.tolist() == [37]
        provider.personal_profile.clear()
        assert provider.personal_profile() == {"age": 37, "weight": None, "height": 1.75, "biological_sex": "female"}
    finally:
        provider.personal_profile.clear()
        engine.dispose()


@pytest.mark.parametrize("first,second", [(25000, 25000), (None, 0)])
def test_api_primary_sleep_is_independent_of_input_order(first, second):
    night = date(2026, 10, 1)
    provider = ApiProvider("test-token")
    base = {"day": night.isoformat(), "type": "long_sleep"}
    sessions = [
        dict(base, id="b", total_sleep_duration=first, average_hrv=44, latency=1800, deep_sleep_duration=600),
        dict(base, id="a", total_sleep_duration=second, average_hrv=55, latency=600, deep_sleep_duration=3600),
        dict(base, id="0", type="late_nap", total_sleep_duration=27000, average_hrv=32),
    ]
    for records in (sessions, sessions[::-1]):
        provider._fetch_cached = Mock(return_value=records)
        assert provider.sleep_session(night)["average_hrv"] == 55
        assert provider.sleep_hrv_trend(night, night)["hrv"].tolist() == [55]
        assert provider.sleep_latency_trend(night, night)["latency_min"].tolist() == [10]
        assert provider.sleep_duration_breakdown(night, night)["deep"].tolist() == [1]


def test_postgres_sleep_details_prefer_longest_measured_session(frontend_pg_connection):
    frontend_pg_connection.exec_driver_sql("""
        CREATE TEMP TABLE sleep (
            id text, day date, type text, total_sleep int, average_hrv real,
            deep_sleep int, light_sleep int, rem_sleep int, awake_time int
        ) ON COMMIT DROP;
        INSERT INTO sleep (id, day, type, total_sleep, average_hrv, deep_sleep) VALUES
            ('0', '2026-10-01', 'long_sleep', NULL, 41, 3600),
            ('b', '2026-10-01', 'long_sleep', 25000, 44, 600),
            ('a', '2026-10-01', 'long_sleep', 25000, 72, 7200),
            ('c', '2026-10-01', 'long_sleep', 4000, 50, 600);
    """)
    provider = PostgresProvider()
    night = date(2026, 10, 1)
    assert provider.sleep_session(night)["average_hrv"] == 72
    assert provider.sleep_phases_pie(night)["deep"] == 120


def test_postgres_scores_preserve_days_without_activity(frontend_pg_connection):
    conn = frontend_pg_connection
    for table, metric in [("daily_sleep", "score"), ("daily_readiness", "score"), ("daily_activity", "steps")]:
        conn.execute(text(f"CREATE TEMP TABLE {table} (day date PRIMARY KEY, {metric} int) ON COMMIT DROP"))
    conn.execute(text("INSERT INTO daily_sleep VALUES ('2026-07-01', 81), ('2026-07-03', 83), ('2026-07-04', 99)"))
    conn.execute(text("INSERT INTO daily_readiness VALUES ('2026-07-02', 82), ('2026-07-03', 84)"))
    conn.execute(text("INSERT INTO daily_activity VALUES ('2026-07-03', 5000)"))

    frame = PostgresProvider.scores_trend.__wrapped__(PostgresProvider(), date(2026, 7, 1), date(2026, 7, 3))

    assert frame["day"].tolist() == [date(2026, 7, day) for day in range(1, 4)]
    assert frame.iloc[0]["sleep_score"] == 81
    assert pd.isna(frame.iloc[0]["steps"])
    assert frame.iloc[1]["readiness_score"] == 82
    assert frame.iloc[2]["sleep_score"] == 83
    assert frame.iloc[2]["readiness_score"] == 84
    assert frame.iloc[2]["steps"] == 5000

    # Context must keep working without any usable activity data.
    conn.exec_driver_sql("ALTER TABLE pg_temp.daily_activity RENAME COLUMN day TO unavailable")
    scores = PostgresProvider.scores_trend.__wrapped__(
        PostgresProvider(), date(2026, 7, 1), date(2026, 7, 3), include_steps=False
    )
    pd.testing.assert_frame_equal(scores, frame.drop(columns="steps"))


def test_api_latest_scores_keep_the_newest_record_outside_the_last_week():
    """Latest cards must follow the newest day on or before the selected end.

    Postgres has no seven-day cap. A gap longer than a week, or a response that is
    not ordered by day, must not blank the card or show an older score.
    """
    provider = ApiProvider("test-token")

    def fetch(endpoint, start=None, end=None, **_kwargs):
        if endpoint != "daily_sleep":
            return []
        if start is None or start > date(2026, 5, 1):
            return []
        return [
            {"day": "2026-05-20", "score": 61},
            {"day": "2026-05-01", "score": 99},
        ]

    provider._fetch_cached = fetch

    assert provider.latest_scores(date(2026, 7, 1))["sleep_score"] == 61


def test_an_unavailable_collection_never_zeroes_out_another_overview_reading():
    provider = ApiProvider("test-token")
    responses = {
        "daily_sleep": [{"day": "2026-12-31", "score": 88}],
        "daily_readiness": [{"day": "2027-01-01", "score": 75}],
        "daily_stress": [{"day": "2026-12-30", "day_summary": "normal"}],
    }

    def fetch(endpoint, *_args):
        if endpoint in responses:
            return responses[endpoint]
        raise requests.Timeout()

    provider._fetch_cached = fetch
    latest = provider.latest_scores(date(2027, 1, 1))
    assert (latest["sleep_score"], latest["sleep_score_day"]) == (88, "2026-12-31")
    assert (latest["readiness_score"], latest["readiness_score_day"]) == (75, "2027-01-01")
    assert (latest["stress_summary"], latest["stress_summary_day"]) == ("normal", "2026-12-30")
    for field in ("spo2", "resilience_level", "cardio_age", "pulse_wave_velocity", "steps", "active_cal", "vo2_max"):
        assert latest.get(field) is None
        assert latest.get(f"{field}_day") is None


def test_api_latest_score_uses_the_newest_day_when_the_payload_is_unsorted():
    provider = ApiProvider("test-token")
    provider._fetch_cached = lambda endpoint, start=None, end=None, **_kwargs: (
        [
            {"day": "2026-06-30", "score": 80},
            {"day": "2026-06-28", "score": 10},
        ]
        if endpoint == "daily_sleep"
        else []
    )

    assert provider.latest_scores(date(2026, 7, 1))["sleep_score"] == 80


def test_api_vo2_personal_best_includes_history_older_than_one_year():
    provider = ApiProvider("test-token")

    def fetch(endpoint, start=None, end=None, **_kwargs):
        if endpoint != "vO2_max":
            return []
        recent = {"day": "2026-06-01", "vo2_max": 42}
        if start is not None and start > date(2024, 1, 1):
            return [recent]
        return [{"day": "2024-01-01", "vo2_max": 55}, recent]

    provider._fetch_cached = fetch

    result = provider.latest_scores(date(2026, 7, 1))

    assert result["vo2_max"] == 42
    assert result["vo2_max_pb"] == 55


@pytest.mark.parametrize(
    ("endpoint", "method", "record", "field", "expected"),
    [
        ("daily_sleep", "sleep_contributors_latest", {"contributors": {"deep_sleep": 75}}, "Deep Sleep", 75),
        ("sleep_time", "optimal_bedtime", {"optimal_bedtime": {"start_offset": 3600}}, "optimal_bedtime_start", 3600),
        ("daily_readiness", "readiness_latest", {"score": 80}, "score", 80),
        ("daily_activity", "activity_latest", {"score": 70}, "score", 70),
        ("daily_stress", "stress_latest", {"day_summary": "restored"}, "day_summary", "restored"),
        ("daily_resilience", "resilience_latest", {"level": "solid"}, "level", "solid"),
        ("daily_spo2", "spo2_latest", {"spo2_percentage": {"average": 97}}, "spo2", 97),
    ],
)
def test_api_detail_cards_select_latest_historical_day(endpoint, method, record, field, expected):
    provider = ApiProvider("test-token")
    records = [
        {"day": "2026-05-20", **record},
        {"day": "2026-05-01"},
        {"day": "2026-08-01"},
    ]

    def fetch(actual_endpoint, start, end):
        assert actual_endpoint == endpoint
        return [row for row in records if start.isoformat() <= row["day"] <= end.isoformat()]

    provider._fetch_cached = fetch
    result = getattr(provider, method)(date(2026, 7, 1))
    if isinstance(result, pd.DataFrame):
        result = result.iloc[0]
    assert result[field] == expected


def test_api_overview_skips_missing_spo2_and_stress_summaries():
    provider = ApiProvider("test-token")
    payloads = {
        "daily_spo2": [
            {"day": "2026-06-27", "spo2_percentage": {"average": 97}},
            {"day": "2026-06-28", "spo2_percentage": {"average": 0}},
            {"day": "2026-06-29", "spo2_percentage": {"average": -1}},
            {"day": "2026-06-30", "spo2_percentage": None},
        ],
        "daily_stress": [
            {"day": "2026-06-28", "day_summary": "restored"},
            {"day": "2026-06-29", "day_summary": ""},
            {"day": "2026-06-30", "day_summary": None},
        ],
    }
    provider._fetch_cached = lambda endpoint, *_args: payloads.get(endpoint, [])
    scores = provider.latest_scores(date(2026, 7, 1))
    assert scores["spo2"] == 97
    assert scores["stress_summary"] == "restored"
    assert provider.spo2_latest(date(2026, 7, 1))["spo2"] is None
    assert provider.stress_latest(date(2026, 7, 1))["day_summary"] is None


@pytest.mark.parametrize("source", ["api", "postgres"])
@pytest.mark.parametrize(
    ("averages", "expected"),
    [
        pytest.param([98, None, 0, 96], [98, None, None, 96], id="missing-day"),
        pytest.param([None] * 4, [None] * 4, id="all-missing"),
    ],
)
def test_spo2_trend_keeps_days_without_a_measurement(request, source, averages, expected):
    """Oura can send a day with spo2_percentage null. Both modes keep that day as a gap in the trend."""
    days = [date(2026, 10, day) for day in range(5, 9)]
    if source == "api":
        rows = [
            {"day": day.isoformat(), "spo2_percentage": None if value is None else {"average": value}}
            for day, value in zip(days, averages)
        ]
        provider = ApiProvider("test-token")
        provider._fetch_cached = lambda endpoint, *_args: rows if endpoint == "daily_spo2" else []
        frame = provider.spo2_trend(days[0], days[-1])
    else:
        conn = request.getfixturevalue("frontend_pg_connection")
        conn.execute(
            text("CREATE TEMP TABLE daily_spo2 (day date PRIMARY KEY, spo2_percentage_average real) ON COMMIT DROP")
        )
        for day, value in zip(days, averages):
            conn.execute(text("INSERT INTO daily_spo2 VALUES (:day, :value)"), {"day": day, "value": value})
        frame = PostgresProvider.spo2_trend.__wrapped__(PostgresProvider(), days[0], days[-1])

    assert [pd.Timestamp(day).date() for day in frame["day"]] == days
    assert [None if pd.isna(value) else float(value) for value in frame["spo2"]] == expected


@pytest.mark.parametrize(
    "start",
    [
        pytest.param(date(2026, 10, 2), id="range-starts-on-first-readiness-day"),
        pytest.param(date(2026, 10, 1), id="range-already-holds-previous-night"),
    ],
)
def test_api_hrv_vs_readiness_reads_the_night_before_the_first_day(monkeypatch, start):
    """Each readiness day pairs with the previous night, as in the Postgres join.

    The Oura API only returns rows inside the requested dates, so the first day of
    the range needs the sleep of the day before it.
    """
    payloads = {
        "sleep": [
            {"day": "2026-10-01", "type": "long_sleep", "total_sleep_duration": 28800, "average_hrv": 60},
            {"day": "2026-10-02", "type": "long_sleep", "total_sleep_duration": 27000, "average_hrv": 70},
            {"day": "2026-10-03", "type": "long_sleep", "total_sleep_duration": 27500, "average_hrv": 75},
        ],
        "daily_readiness": [
            {"day": "2026-10-02", "score": 80},
            {"day": "2026-10-03", "score": 90},
            {"day": "2026-10-04", "score": 95},
        ],
    }
    calls = []

    def get(url, headers=None, params=None, timeout=None):
        endpoint = url.rsplit("/", 1)[-1]
        calls.append((endpoint, dict(params)))
        rows = [row for row in payloads[endpoint] if params["start_date"] <= row["day"] <= params["end_date"]]
        return _api_response(data=rows)

    monkeypatch.setattr("data.api_provider.requests.get", get)
    end = date(2026, 10, 3)

    provider = ApiProvider("test-token")
    provider.sleep_duration_breakdown(start, end)  # Overview has already loaded this range.
    calls.clear()
    frame = provider.hrv_vs_readiness(start, end)

    assert [(row.day.date(), row.hrv, row.readiness) for row in frame.itertuples(index=False)] == [
        (date(2026, 10, 2), 60, 80),
        (date(2026, 10, 3), 70, 90),
    ]
    readiness_bounds = [params for endpoint, params in calls if endpoint == "daily_readiness"]
    assert readiness_bounds == [{"start_date": start.isoformat(), "end_date": end.isoformat()}]
    sleep_bounds = [params for endpoint, params in calls if endpoint == "sleep"]
    assert sleep_bounds == (
        [{"start_date": "2026-10-01", "end_date": "2026-10-02"}] if start == date(2026, 10, 2) else []
    )


def test_api_heart_rate_daily_uses_the_selected_timezone(monkeypatch):
    monkeypatch.setattr(providers.st, "session_state", {"user_timezone": "America/Toronto"})
    provider = ApiProvider("test-token")
    provider._fetch_cached = lambda *_args, **_kwargs: [
        {"timestamp": "2026-11-13T17:00:00+00:00", "bpm": 80, "source": "awake"},
        {"timestamp": "2026-11-14T02:00:00+00:00", "bpm": 40, "source": "awake"},
    ]

    frame = provider.heart_rate_daily(date(2026, 11, 13), date(2026, 11, 13))

    assert frame["day"].tolist() == [date(2026, 11, 13)]
    assert int(frame.iloc[0]["minimum"]) == 40
    assert int(frame.iloc[0]["maximum"]) == 80


def test_api_revised_sensor_samples_count_once_across_pages(monkeypatch):
    """A correction can change the source and use another offset for the same instant."""
    monkeypatch.setattr(providers.st, "session_state", {"user_timezone": "America/Toronto"})
    day = date(2026, 5, 1)
    provider = ApiProvider("test-token")
    first = "2026-05-01T13:05:02.123456Z"
    second = "2026-05-01T09:05:02.123456-04:00"
    earlier = "2026-05-01T13:05:02.123455Z"
    provider._request = Mock(
        side_effect=[
            _api_response(data=[dict(timestamp=first, bpm=130, source="awake")], next_token="pulse"),
            _api_response(
                data=[dict(timestamp=second, bpm=60, source="sleep"), dict(timestamp=earlier, bpm=58, source="sleep")]
            ),
            _api_response(data=[dict(timestamp=first, level=10, charging=True)], next_token="battery"),
            _api_response(data=[dict(timestamp=second, level=87, charging=False), dict(timestamp=earlier, level=88)]),
        ]
    )

    data = provider.heart_rate_data(day, day)
    assert data.summary == {"latest": 60, "minimum": 58, "maximum": 60, "average": 59}
    assert data.series["bpm"].tolist() == [58, 60]
    assert data.sources.to_dict("records") == [{"source": "sleep", "count": 2}]
    assert data.daily.iloc[0].tolist() == [day, 58, 59, 60]
    battery = provider.battery_series(day, day)
    assert battery["level"].tolist() == [88, 87]
    assert not battery["charging"].iloc[-1]


@pytest.mark.parametrize("mode", ["api", "postgres"])
def test_daily_and_overall_heart_rate_round_half_up_to_one_decimal(request, monkeypatch, mode):
    """The summary, daily chart and CSV all use the precision of the PostgreSQL aggregate."""
    monkeypatch.setattr(providers.st, "session_state", {"user_timezone": "UTC"})
    day = date(2026, 6, 8)
    rows = [dict(timestamp=f"{day}T13:0{i}:00Z", bpm=bpm, source="awake") for i, bpm in enumerate([60, 60, 60, 61])]
    if mode == "api":
        provider = ApiProvider("test-token")
        provider._request = Mock(return_value=_api_response(data=rows))
    else:
        conn = request.getfixturevalue("frontend_pg_connection")
        conn.exec_driver_sql("CREATE TEMP TABLE heartrate (timestamp timestamptz, bpm int, source text) ON COMMIT DROP")
        conn.execute(text("INSERT INTO heartrate VALUES (:timestamp, :bpm, :source)"), rows)
        provider = PostgresProvider()
    data = provider.heart_rate_data(day, day)
    assert data.summary["average"] == 60.3
    assert data.daily["average"].tolist() == [60.3]


def test_api_heart_rate_views_share_one_conversion_and_isolate_series_edits(monkeypatch):
    monkeypatch.setattr(providers.st, "session_state", {"user_timezone": "UTC"})
    convert = Mock(wraps=pd.to_datetime)
    monkeypatch.setattr(pd, "to_datetime", convert)
    provider = ApiProvider("test-token")
    day = date(2026, 11, 13)
    provider._fetch = Mock(
        return_value=[
            {"timestamp": "2026-11-13T17:00:00Z", "bpm": 80, "source": "awake"},
            {"timestamp": "2026-11-13T02:00:00Z", "bpm": 40, "source": "sleep"},
        ]
    )

    assert provider.heart_rate_summary(day, day) == {"latest": 80, "average": 60, "minimum": 40, "maximum": 80}
    series = provider.heart_rate_series(day, day)
    assert series["bpm"].tolist() == [40, 80]
    series.loc[series.index[0], "bpm"] = 100
    series["source"] = "edited"
    assert provider.heart_rate_sources(day, day).set_index("source")["count"].to_dict() == {"awake": 1, "sleep": 1}
    assert provider.heart_rate_daily(day, day)["average"].tolist() == [60]
    assert provider.heart_rate_series(day, day).columns.tolist() == ["timestamp", "bpm", "source"]
    convert.assert_called_once()
    provider._fetch.assert_called_once_with("heartrate", day, day, query_mode="datetime", response_mode="collection")


def test_heart_rate_page_uses_one_version_of_the_samples(monkeypatch):
    day = date(2026, 11, 13)
    provider = ApiProvider("test-token")
    sample = {"timestamp": "2026-11-13T17:00:00Z", "bpm": 60, "source": "awake"}
    # Simulate expiration between the cards and the charts.
    provider._fetch_cached = Mock(side_effect=[[sample], *[[dict(sample, bpm=82)]] * 3])
    page = _run_page(monkeypatch, "6_Heart_Rate.py", provider, day, day)
    assert _card_text(page, "Latest") == "60 bpm"
    assert _plot_values(_chart(page, "Heart Rate by Source")["data"][0]["y"]) == [60]
    assert _plot_values(_chart(page, "Daily Range")["data"][1]["y"]) == [60]
    provider._fetch_cached.assert_called_once()


def test_demo_heart_rate_page_generates_samples_once(monkeypatch):
    day = date(2026, 11, 13)
    provider = DemoProvider()
    provider._demo_heart_rate = Mock(wraps=provider._demo_heart_rate)
    _run_page(monkeypatch, "6_Heart_Rate.py", provider, day, day)
    provider._demo_heart_rate.assert_called_once_with(day, day)


def test_api_heart_rate_refresh_respects_timezone_expiry_and_errors(monkeypatch):
    session = {"user_timezone": "UTC"}
    monkeypatch.setattr(providers.st, "session_state", session)
    clock = Mock(return_value=1000)
    monkeypatch.setattr("data.api_provider.time.monotonic", clock)
    provider = ApiProvider("test-token")
    day = date(2026, 11, 13)
    sample = {"timestamp": "2026-11-13T17:00:00Z", "bpm": 80, "source": "awake"}
    provider._fetch = Mock(side_effect=[[sample], [dict(sample, bpm=70)], requests.Timeout(), []])

    assert provider.heart_rate_summary(day, day)["latest"] == 80
    session["user_timezone"] = "America/Toronto"
    assert provider.heart_rate_summary(day, day)["latest"] == 70
    clock.return_value = 1299
    assert provider.heart_rate_summary(day, day)["latest"] == 70
    clock.return_value = 1300
    with pytest.raises(requests.Timeout):
        provider.heart_rate_summary(day, day)
    assert provider.heart_rate_summary(day, day) == {}


def test_postgres_heart_rate_day_follows_the_user_timezone(frontend_pg_connection, monkeypatch):
    monkeypatch.setattr("data.postgres_provider.st.session_state", {"user_timezone": "America/Toronto"})
    conn = frontend_pg_connection
    conn.execute(text("SET LOCAL TIME ZONE 'UTC'"))
    conn.execute(text("CREATE TEMP TABLE heartrate (timestamp timestamptz PRIMARY KEY, bpm int) ON COMMIT DROP"))
    conn.execute(
        text("""
            INSERT INTO heartrate VALUES
                ('2026-11-13 17:00:00+00', 80),
                ('2026-11-14 02:00:00+00', 40)
        """)
    )

    provider = PostgresProvider()
    same_day = provider.heart_rate_daily(date(2026, 11, 13), date(2026, 11, 13))
    next_day = provider.heart_rate_daily(date(2026, 11, 14), date(2026, 11, 14))

    assert same_day["day"].tolist() == [date(2026, 11, 13)]
    assert int(same_day.iloc[0]["minimum"]) == 40
    assert int(same_day.iloc[0]["maximum"]) == 80
    assert next_day.empty


def test_postgres_timestamp_ranges_follow_the_user_timezone(frontend_pg_connection, monkeypatch):
    """Summary, series, sources, and battery use the same local civil-day bounds."""
    monkeypatch.setattr("data.postgres_provider.st.session_state", {"user_timezone": "America/Toronto"})
    conn = frontend_pg_connection
    conn.execute(text("SET LOCAL TIME ZONE 'UTC'"))
    conn.execute(
        text("""
            CREATE TEMP TABLE heartrate (
                timestamp timestamptz PRIMARY KEY, bpm int, source text
            ) ON COMMIT DROP
        """)
    )
    conn.execute(
        text("""
            CREATE TEMP TABLE ring_battery_level (
                timestamp timestamptz PRIMARY KEY, level int, charging bool, in_charger bool
            ) ON COMMIT DROP
        """)
    )
    conn.execute(
        text(
            "CREATE TEMP TABLE ring_configuration ("
            "hardware_type text, firmware_version text, set_up_at timestamptz, color text, design text, size int"
            ") ON COMMIT DROP"
        )
    )
    conn.execute(
        text("""
            INSERT INTO heartrate VALUES
                ('2026-11-13 17:00:00+00', 80, 'awake'),
                ('2026-11-14 02:00:00+00', 40, 'awake')
        """)
    )
    conn.execute(
        text("""
            INSERT INTO ring_battery_level VALUES
                ('2026-11-13 17:00:00+00', 90, false, false),
                ('2026-11-14 02:00:00+00', 70, true, false)
        """)
    )

    provider = PostgresProvider()
    summary = provider.heart_rate_summary(date(2026, 11, 13), date(2026, 11, 13))
    sources = provider.heart_rate_sources(date(2026, 11, 13), date(2026, 11, 13))
    series = provider.heart_rate_series(date(2026, 11, 13), date(2026, 11, 13))
    battery = provider.battery_series(date(2026, 11, 13), date(2026, 11, 13))
    ring = provider.ring_summary(date(2026, 11, 13), date(2026, 11, 13))
    next_summary = provider.heart_rate_summary(date(2026, 11, 14), date(2026, 11, 14))

    assert int(summary["minimum"]) == 40
    assert int(summary["maximum"]) == 80
    assert int(summary["latest"]) == 40
    assert int(sources.iloc[0]["count"]) == 2
    assert len(series) == 2
    assert battery["level"].tolist() == [90, 70]
    assert int(ring["latest_level"]) == 70
    assert int(ring["minimum_level"]) == 70
    assert pd.isna(next_summary["minimum"])


@pytest.mark.parametrize("day", [date(2026, 3, 8), date(2026, 11, 1)])
def test_postgres_timestamp_bounds_cover_dst_days_and_timezone_changes(frontend_pg_connection, monkeypatch, day):
    session = {"user_timezone": "America/Toronto"}
    monkeypatch.setattr("data.postgres_provider.st.session_state", session)
    conn = frontend_pg_connection
    conn.execute(text("SET LOCAL TIME ZONE 'UTC'"))
    conn.execute(text("CREATE TEMP TABLE heartrate (timestamp timestamptz, bpm int) ON COMMIT DROP"))
    zone = ZoneInfo("America/Toronto")
    start = datetime.combine(day, datetime.min.time(), zone).astimezone(timezone.utc)
    end = datetime.combine(day + timedelta(days=1), datetime.min.time(), zone).astimezone(timezone.utc)
    conn.execute(
        text("INSERT INTO heartrate VALUES (:timestamp, :bpm)"),
        [
            {"timestamp": start - timedelta(microseconds=1), "bpm": 100},
            {"timestamp": start, "bpm": 60},
            {"timestamp": end - timedelta(microseconds=1), "bpm": 40},
            {"timestamp": end, "bpm": 120},
        ],
    )
    provider = PostgresProvider()
    local = provider.heart_rate_daily(day, day)
    assert local["day"].tolist() == [day]
    assert local.iloc[0][["minimum", "average", "maximum"]].tolist() == [40, 50, 60]
    session["user_timezone"] = "UTC"
    utc = provider.heart_rate_daily(day, day)
    assert utc.iloc[0][["minimum", "average", "maximum"]].tolist() == [60, 80, 100]
    session["user_timezone"] = "America/Toronto"
    pd.testing.assert_frame_equal(provider.heart_rate_daily(day, day), local)


def test_postgres_sensor_days_include_both_midnights_when_the_hour_repeats(frontend_pg_connection, monkeypatch):
    monkeypatch.setattr(providers.st, "session_state", {"user_timezone": "Atlantic/Azores"})
    frontend_pg_connection.exec_driver_sql("""
        SET LOCAL TIME ZONE 'Asia/Tokyo';
        CREATE TEMP TABLE heartrate (timestamp timestamptz PRIMARY KEY, bpm int, source text) ON COMMIT DROP;
        CREATE TEMP TABLE ring_battery_level (
            timestamp timestamptz PRIMARY KEY, level int, charging bool, in_charger bool
        ) ON COMMIT DROP;
        INSERT INTO heartrate VALUES
            ('2026-10-24 23:59:59.999999+00', 52, 'awake'),
            ('2026-10-25 00:00:00+00', 61, 'awake'),
            ('2026-10-25 00:00:00-01', 59, 'sleep'),
            ('2026-10-26 00:00:00-01', 69, 'awake');
        INSERT INTO ring_battery_level SELECT timestamp, bpm, false, false FROM heartrate;
    """)
    provider = PostgresProvider()
    day = date(2026, 10, 25)
    previous = day - timedelta(days=1)
    assert provider.heart_rate_summary(previous, previous)["latest"] == 52
    assert provider.battery_series(previous, previous)["level"].tolist() == [52]
    data = provider.heart_rate_data(day, day)
    assert data.summary == {"latest": 59, "average": 60, "minimum": 59, "maximum": 61}
    assert data.daily["day"].tolist() == [day]
    assert data.daily["average"].tolist() == [60]
    assert data.series["bpm"].tolist() == [61, 59]
    assert data.sources.set_index("source")["count"].to_dict() == {"awake": 1, "sleep": 1}
    assert provider.battery_series(day, day)["level"].tolist() == [61, 59]


def test_postgres_tag_labels_list_tag_names(frontend_pg_connection):
    conn = frontend_pg_connection
    conn.execute(
        text("""
            CREATE TEMP TABLE tag (
                timestamp timestamptz, day date, text text, tags jsonb
            ) ON COMMIT DROP
        """)
    )
    conn.execute(
        text("""
            CREATE TEMP TABLE enhanced_tag (
                start_time timestamptz, start_day date, end_day date, custom_name text,
                tag_type_code text, comment text
            ) ON COMMIT DROP
        """)
    )
    conn.execute(
        text("""
            INSERT INTO tag VALUES
                ('2026-10-01 12:00+00', '2026-10-01', 'after lunch', '["caffeine", "alcohol"]')
        """)
    )

    frame = PostgresProvider().tags(date(2026, 10, 1), date(2026, 10, 1))

    assert frame.iloc[0]["label"] == "caffeine, alcohol"


def test_postgres_enhanced_tag_duration_overlaps_the_selected_days(frontend_pg_connection):
    conn = frontend_pg_connection
    conn.execute(text("CREATE TEMP TABLE tag (timestamp timestamptz, day date, text text, tags jsonb) ON COMMIT DROP"))
    conn.execute(
        text("""
            CREATE TEMP TABLE enhanced_tag (
                start_time timestamptz, start_day date, end_day date,
                custom_name text, tag_type_code text, comment text
            ) ON COMMIT DROP
        """)
    )
    conn.execute(
        text("""
            INSERT INTO enhanced_tag
                (start_time, start_day, end_day, custom_name, tag_type_code, comment)
            VALUES
                ('2026-09-28 12:00+00', '2026-09-28', '2026-10-02', 'illness', NULL, NULL),
                ('2026-09-01 12:00+00', '2026-09-01', '2026-09-15', 'travel', NULL, NULL),
                ('2026-10-01 12:00+00', '2026-10-01', NULL, 'caffeine', NULL, NULL),
                ('2026-09-30 12:00+00', '2026-09-30', NULL, NULL, 'alcohol', NULL),
                ('2026-10-02 12:00+00', '2026-10-02', '2026-10-05', 'sauna', NULL, NULL),
                ('2026-10-03 12:00+00', '2026-10-03', '2026-10-04', 'late', NULL, NULL)
        """)
    )

    labels = set(PostgresProvider().tags(date(2026, 10, 1), date(2026, 10, 2))["label"])

    assert labels == {"illness", "caffeine", "sauna"}


def test_postgres_sync_status_does_not_treat_failed_attempts_as_fresh(frontend_pg_connection):
    conn = frontend_pg_connection
    conn.execute(
        text("""
            CREATE TEMP TABLE sync_log (
                endpoint text PRIMARY KEY, last_sync_date date, updated_at timestamptz,
                last_success_at timestamptz, last_error text, consecutive_failures int
            ) ON COMMIT DROP
        """)
    )
    conn.execute(
        text("""
            INSERT INTO sync_log VALUES
                ('healthy', CURRENT_DATE, now(), now(), NULL, 0),
                ('limit', CURRENT_DATE, now(), now() - interval '2 hours', NULL, 0),
                ('ahead', CURRENT_DATE, now(), now() + interval '1 microsecond', NULL, 0),
                ('failing', CURRENT_DATE, now(), now(), 'HTTP 401', 1),
                ('stale', CURRENT_DATE - 1, now(), now() - interval '1 day', NULL, 0),
                ('never_synced', NULL, now(), NULL, NULL, 0)
        """)
    )

    frame = PostgresProvider.sync_status.__wrapped__(PostgresProvider())
    statuses = frame.set_index("endpoint")["status"].to_dict()

    assert statuses == {
        "healthy": "Fresh",
        "limit": "Fresh",
        "ahead": "Check clock",
        "failing": "Error",
        "stale": "Stale",
        "never_synced": "Never synced",
    }
    assert frame.set_index("endpoint").loc["failing", "last_error"] == "HTTP 401"


def test_api_cache_expires_so_new_sync_data_becomes_visible(monkeypatch):
    monkeypatch.setattr(providers.st, "session_state", {})
    clock = Mock(return_value=1000)
    monkeypatch.setattr("data.api_provider.time.monotonic", clock)
    provider = ApiProvider("test-token")
    provider._fetch = Mock(side_effect=[[], [{"day": "2026-07-08", "score": 90}]])
    args = ("daily_sleep", date(2026, 7, 1), date(2026, 7, 8))

    assert provider._fetch_cached(*args) == []
    clock.return_value = 1299
    assert provider._fetch_cached(*args) == []
    provider._fetch.assert_called_once()
    clock.return_value = 1300
    assert provider._fetch_cached(*args) == [{"day": "2026-07-08", "score": 90}]


def test_slow_api_response_cannot_replace_a_more_recent_result(monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    provider = ApiProvider("test-token")
    first_started, release_first = Event(), Event()
    clock = Mock(return_value=1000)
    monkeypatch.setattr("data.api_provider.time.monotonic", clock)

    def fetch(*args, **kwargs):
        if not first_started.is_set():
            first_started.set()
            assert release_first.wait(timeout=10)
            return [{"score": 60}]
        return [{"score": 80}]

    provider._fetch = Mock(side_effect=fetch)
    with ThreadPoolExecutor(max_workers=1) as worker:
        slow = worker.submit(provider._fetch_cached, "daily_sleep")
        try:
            assert first_started.wait(timeout=10)
            assert provider._fetch_cached("daily_sleep") == [{"score": 80}]
            clock.return_value = 1299
        finally:
            release_first.set()
        assert slow.result(timeout=10) == [{"score": 80}]
    assert provider._fetch_cached("daily_sleep") == [{"score": 80}]
    assert provider._fetch.call_count == 2
    # Finishing the slower request must not extend the more recent result's TTL.
    clock.return_value = 1300
    provider._fetch_cached("daily_sleep")
    assert provider._fetch.call_count == 3


def test_api_cache_is_isolated_between_accounts(monkeypatch):
    monkeypatch.setattr(providers.st, "session_state", {})
    first = ApiProvider("first-account-token")
    second = ApiProvider("second-account-token")
    first._fetch = Mock(return_value=[{"score": 90}])
    second._fetch = Mock(return_value=[{"score": 50}])

    assert first._fetch_cached("daily_sleep") == [{"score": 90}]
    assert second._fetch_cached("daily_sleep") == [{"score": 50}]


def test_api_datetime_cache_changes_with_selected_timezone(monkeypatch):
    session = {"user_timezone": "America/Toronto"}
    monkeypatch.setattr(providers.st, "session_state", session)
    provider = ApiProvider("test-token")
    provider._fetch = Mock(side_effect=[[{"bpm": 60}], [{"bpm": 70}]])
    args = ("heartrate", date(2026, 7, 1), date(2026, 7, 8))

    assert provider._fetch_cached(*args, query_mode="datetime") == [{"bpm": 60}]
    session["user_timezone"] = "Asia/Tokyo"
    assert provider._fetch_cached(*args, query_mode="datetime") == [{"bpm": 70}]


# ---------------------------------------------------------------------------
# Cardiovascular age and pulse wave velocity (m/s)
# ---------------------------------------------------------------------------
_CARDIO_COLUMNS = ["day", "vascular_age", "pulse_wave_velocity", "algorithm_version"]


@pytest.fixture(params=["api", "postgres"])
def cardio_provider(request):
    # Unversioned and explicitly null history, an unreported day and a change
    # first visible on different days for the two measurements.
    rows = [
        {"day": "2026-06-01", "vascular_age": 42},
        {"day": "2026-06-02", "vascular_age": 41, "pulse_wave_velocity": 6.9, "version": "v1"},
        {"day": "2026-06-03", "vascular_age": 40, "pulse_wave_velocity": 7.0, "version": None},
        {"day": "2026-06-05", "vascular_age": 39, "pulse_wave_velocity": 7.1, "version": "v1"},
        {"day": "2026-06-06", "vascular_age": None, "pulse_wave_velocity": 7.2, "version": "v2"},
        {"day": "2026-06-07", "vascular_age": None, "pulse_wave_velocity": None, "version": "v2"},
        {"day": "2026-06-08", "vascular_age": 38, "pulse_wave_velocity": None, "version": "v2"},
        {"day": "2026-06-09", "vascular_age": 37, "pulse_wave_velocity": 7.3, "version": "v2"},
    ]
    if request.param == "api":
        provider = ApiProvider("test-token")

        def get(url, params):
            if not url.endswith("/daily_cardiovascular_age"):
                return _api_response(data=[])
            return _api_response(
                data=[
                    {"id": row["day"], **row}
                    for row in reversed(rows)
                    if params["start_date"] <= row["day"] <= params["end_date"]
                ]
            )

        provider._request = get
    else:
        conn = request.getfixturevalue("frontend_pg_connection")
        conn.exec_driver_sql("""
            CREATE TEMP TABLE daily_cardiovascular_age (LIKE public.daily_cardiovascular_age) ON COMMIT DROP;
            ALTER TABLE daily_cardiovascular_age ADD COLUMN IF NOT EXISTS algorithm_version text;
        """)
        conn.execute(
            text(
                "INSERT INTO daily_cardiovascular_age (day, vascular_age, pulse_wave_velocity, algorithm_version) "
                "VALUES (:day, :vascular_age, :pulse_wave_velocity, :version)"
            ),
            [{"pulse_wave_velocity": None, "version": None, **row} for row in rows],
        )
        provider = PostgresProvider()
    st.cache_data.clear()
    yield provider
    st.cache_data.clear()


def test_cardio_scores_pair_each_latest_measurement_with_its_own_day_and_version(cardio_provider):
    scores = cardio_provider.latest_scores(date(2026, 6, 7))
    assert scores["cardio_age"] == 39
    assert pd.Timestamp(scores["cardio_age_day"]).date() == date(2026, 6, 5)
    assert scores["cardio_age_algorithm_version"] == "v1"
    assert scores["pulse_wave_velocity"] == pytest.approx(7.2)
    assert pd.Timestamp(scores["pulse_wave_velocity_day"]).date() == date(2026, 6, 6)
    assert scores["pulse_wave_velocity_algorithm_version"] == "v2"

    # A missing version must not inherit a known version from an earlier reading.
    unversioned = cardio_provider.latest_scores(date(2026, 6, 3))
    assert unversioned["cardio_age"] == 40
    assert unversioned["pulse_wave_velocity"] == 7.0
    assert pd.isna(unversioned["cardio_age_algorithm_version"])
    assert pd.isna(unversioned["pulse_wave_velocity_algorithm_version"])


def test_cardio_trend_keeps_versions_on_the_reported_days_only(cardio_provider):
    frame = cardio_provider.cardio_age_trend(date(2026, 6, 1), date(2026, 6, 7))
    assert frame.columns.tolist() == _CARDIO_COLUMNS
    assert [pd.Timestamp(day).day for day in frame["day"]] == [1, 2, 3, 5, 6, 7]
    assert [None if pd.isna(v) else v for v in frame["algorithm_version"]] == [None, "v1", None, "v1", "v2", "v2"]
    assert frame["vascular_age"].isna().tolist() == [False, False, False, False, True, True]
    assert frame["pulse_wave_velocity"].isna().tolist() == [True, False, False, False, False, True]


# Older history has no pulse wave velocity, and the newest row may lack it too.
_PWV_HISTORY = [
    ("2026-06-01", 40, None),
    ("2026-06-10", 38, 7.4),
    ("2026-06-20", 37, None),
    ("2026-07-05", 36, 9.9),
]
_PWV_OLD_HISTORY_ONLY = [("2026-06-01", 40, None), ("2026-06-20", 37, None)]

_LATEST_SCORES_TABLES = [
    "daily_sleep (day date, score int)",
    "daily_readiness (day date, score int)",
    "daily_activity (day date, active_calories int, steps int)",
    "daily_stress (day date, day_summary text)",
    "daily_resilience (day date, level text)",
    "daily_spo2 (day date, spo2_percentage_average real)",
    "daily_cardiovascular_age (day date PRIMARY KEY, vascular_age int, pulse_wave_velocity real)",
    "daily_vo2_max (day date, vo2_max real)",
]


@pytest.mark.parametrize(
    ("rows", "latest", "latest_day", "trend"),
    [
        pytest.param(_PWV_HISTORY, 7.4, date(2026, 6, 10), [None, 7.4, None], id="skips-rows-without-value"),
        pytest.param(_PWV_OLD_HISTORY_ONLY, None, None, [None, None], id="old-history-only"),
    ],
)
def test_postgres_pulse_wave_velocity_ignores_rows_without_it(frontend_pg_connection, rows, latest, latest_day, trend):
    conn = frontend_pg_connection
    for table in _LATEST_SCORES_TABLES:
        conn.execute(text(f"CREATE TEMP TABLE {table} ON COMMIT DROP"))
    for day, vascular_age, pwv in rows:
        conn.execute(
            text("INSERT INTO daily_cardiovascular_age VALUES (:day, :age, :pwv)"),
            {"day": day, "age": vascular_age, "pwv": pwv},
        )
    provider = PostgresProvider()

    scores = PostgresProvider.latest_scores.__wrapped__(provider, date(2026, 7, 1))
    frame = PostgresProvider.cardio_age_trend.__wrapped__(provider, date(2026, 6, 1), date(2026, 7, 1))

    assert scores["cardio_age"] == 37
    if latest is None:
        assert pd.isna(scores["pulse_wave_velocity"])
        assert pd.isna(scores["pulse_wave_velocity_day"])
    else:
        assert scores["pulse_wave_velocity"] == pytest.approx(latest)
        assert scores["pulse_wave_velocity_day"] == latest_day
    assert frame.columns.tolist() == _CARDIO_COLUMNS
    assert frame["algorithm_version"].isna().all()
    assert pd.isna(scores["cardio_age_algorithm_version"])
    assert pd.isna(scores["pulse_wave_velocity_algorithm_version"])
    values = frame["pulse_wave_velocity"].tolist()
    assert [None if pd.isna(value) else pytest.approx(value) for value in values] == trend


def _pwv_api_payload(rows):
    payload = []
    for index, (day, vascular_age, pwv) in enumerate(rows):
        record = {"id": day, "day": day, "vascular_age": vascular_age}
        if index:  # The oldest record omits the key, later ones send it, possibly as null.
            record["pulse_wave_velocity"] = pwv
        payload.append(record)
    return payload


@pytest.mark.parametrize(
    ("rows", "latest", "latest_day"),
    [
        pytest.param(_PWV_HISTORY, 7.4, "2026-06-10", id="skips-rows-without-value"),
        pytest.param(_PWV_OLD_HISTORY_ONLY, None, None, id="old-history-only"),
    ],
)
def test_api_pulse_wave_velocity_reuses_the_cardiovascular_history(rows, latest, latest_day):
    payload = _pwv_api_payload(rows)
    calls = []

    def fetch(endpoint, start=None, end=None, **_kwargs):
        calls.append(endpoint)
        if endpoint != "daily_cardiovascular_age":
            return []
        return [row for row in payload if start.isoformat() <= row["day"] <= end.isoformat()]

    provider = ApiProvider("test-token")
    provider._fetch_cached = fetch

    scores = provider.latest_scores(date(2026, 7, 1))

    assert calls.count("daily_cardiovascular_age") == 1
    assert scores["cardio_age"] == 37
    assert scores["pulse_wave_velocity"] == latest
    assert scores["pulse_wave_velocity_day"] == latest_day

    frame = provider.cardio_age_trend(date(2026, 6, 1), date(2026, 7, 1))

    assert frame.columns.tolist() == _CARDIO_COLUMNS
    assert frame["algorithm_version"].isna().all()
    assert scores["cardio_age_algorithm_version"] is None
    assert scores["pulse_wave_velocity_algorithm_version"] is None
    expected = [row[2] for row in rows if row[0] <= "2026-07-01"]
    assert [None if pd.isna(value) else value for value in frame["pulse_wave_velocity"]] == expected


@pytest.mark.parametrize("reverse", [False, True])
def test_cardio_conflicts_are_consistent_across_api_cards_trends_and_ingestion(monkeypatch, reverse):
    from unittest.mock import MagicMock

    from oura_ingest import ingest
    from oura_ingest.endpoints.cardiovascular import DAILY_CARDIOVASCULAR_AGE_ENDPOINT

    rows = [
        {"day": "2026-05-01", "version": "v1", "vascular_age": 42, "pulse_wave_velocity": 7.0},
        {"day": "2026-05-02", "version": "v1", "vascular_age": 41, "pulse_wave_velocity": 6.8},
        {"day": "2026-05-03", "version": "v1", "vascular_age": 40, "pulse_wave_velocity": 6.7},
        {"day": "2026-05-02", "version": "v2", "vascular_age": 43, "pulse_wave_velocity": None},
        {"day": "2026-05-03", "version": "v1", "vascular_age": 40, "pulse_wave_velocity": 7.1},
    ]
    if reverse:
        rows.reverse()
    provider = ApiProvider("test-token")
    provider._fetch_cached = lambda name, *_args, **_kwargs: rows if name == "daily_cardiovascular_age" else []
    end = date(2026, 5, 3)
    scores = provider.latest_scores(end)
    assert scores["cardio_age"] == 40
    assert scores["cardio_age_algorithm_version"] == "v1"
    assert scores["pulse_wave_velocity"] == 6.8
    assert scores["pulse_wave_velocity_day"] == "2026-05-02"
    assert scores["pulse_wave_velocity_algorithm_version"] is None

    frame = provider.cardio_age_trend(date(2026, 5, 1), end)
    frame["day"] = frame["day"].dt.strftime("%Y-%m-%d")
    expected = [
        {"day": "2026-05-01", "algorithm_version": "v1", "vascular_age": 42, "pulse_wave_velocity": 7.0},
        {"day": "2026-05-02", "algorithm_version": None, "vascular_age": None, "pulse_wave_velocity": 6.8},
        {"day": "2026-05-03", "algorithm_version": "v1", "vascular_age": 40, "pulse_wave_velocity": None},
    ]
    assert frame.astype(object).where(frame.notna(), None).to_dict("records") == expected

    # An intervening page or a database batch boundary must not change a day's result.
    client = MagicMock()
    client.fetch_all.return_value = iter(rows)
    stored = []
    monkeypatch.setattr(ingest, "BATCH_SIZE", 1)
    monkeypatch.setattr(ingest, "_upsert_batch", lambda _engine, _table, _pk, batch: stored.extend(batch) or len(batch))
    monkeypatch.setattr(ingest, "_get_start_date", lambda *_: "2026-05-01")
    assert ingest.sync_endpoint(MagicMock(), client, DAILY_CARDIOVASCULAR_AGE_ENDPOINT) == 3
    assert sorted(stored, key=lambda r: r["day"]) == expected


def test_api_cardio_ignores_documents_without_a_valid_calendar_day():
    provider = ApiProvider("test-token")
    rows = [
        {"day": "2026-02-28", "vascular_age": 40},
        {"day": "2026-02-30", "vascular_age": 42},
        {"day": None, "vascular_age": 43},
        {"vascular_age": 44},
    ]
    provider._fetch_cached = lambda name, *_args, **_kwargs: rows if name == "daily_cardiovascular_age" else []
    last_day = date(2026, 3, 1)
    assert provider.latest_scores(last_day)["cardio_age"] == 40
    frame = provider.cardio_age_trend(date(2026, 2, 28), last_day)
    assert frame["vascular_age"].tolist() == [40]


def test_api_cardio_trend_without_records_keeps_the_pulse_wave_velocity_column():
    provider = ApiProvider("test-token")
    provider._fetch_cached = lambda *_args, **_kwargs: []

    frame = provider.cardio_age_trend(date(2026, 6, 1), date(2026, 7, 1))

    assert frame.empty
    assert frame.columns.tolist() == _CARDIO_COLUMNS


def test_demo_pulse_wave_velocity_matches_its_trend():
    provider = DemoProvider()
    today = date.today()

    scores = provider.latest_scores(today)
    frame = provider.cardio_age_trend(today - timedelta(days=30), today)

    assert not frame.empty
    assert frame["pulse_wave_velocity"].notna().all()
    assert scores["pulse_wave_velocity"] == frame["pulse_wave_velocity"].iloc[-1]
    assert scores["pulse_wave_velocity_day"] == frame["day"].iloc[-1]
    assert frame.columns.tolist() == _CARDIO_COLUMNS
    assert frame["algorithm_version"].unique().tolist() == ["v1", "v2"]
    for index in (0, -1):
        row = frame.iloc[index]
        latest = provider.latest_scores(row["day"])
        for key in ("cardio_age", "pulse_wave_velocity"):
            assert latest[f"{key}_day"] == row["day"]
            assert latest[f"{key}_algorithm_version"] == row["algorithm_version"]


def test_demo_cardio_does_not_show_future_measurements_before_its_history():
    provider = DemoProvider()
    end = provider._start - timedelta(days=1)
    assert provider.cardio_age_trend(end - timedelta(days=7), end).empty
    scores = provider.latest_scores(end)
    for key in ("cardio_age", "pulse_wave_velocity"):
        assert scores[key] is None
        assert scores[f"{key}_day"] is None
        assert scores[f"{key}_algorithm_version"] is None


def _body_page(monkeypatch, scores, cardio_rows):
    provider = DemoProvider()
    provider.latest_scores = lambda _end: scores
    provider.cardio_age_trend = lambda _start, _end: pd.DataFrame(
        cardio_rows, columns=["day", "vascular_age", "pulse_wave_velocity"]
    )
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    page = AppTest.from_file(str(Path(__file__).parents[1] / "streamlit/pages/5_Body.py"))
    page.session_state["start_date"] = date(2026, 6, 1)
    page.session_state["end_date"] = date(2026, 7, 1)
    page.run(timeout=30)
    assert not page.exception
    return page


def _pwv_card(page):
    cards = [element.value for element in page.markdown if "Pulse Wave Velocity" in element.value]
    assert len(cards) == 1
    return cards[0]


def _cardio_trends(page):
    specs = [json.loads(element.proto.spec) for element in page.get("plotly_chart")]
    return [
        spec
        for spec in specs
        if spec["layout"].get("title", {}).get("text") in {"Cardiovascular Age Trend", "Pulse Wave Velocity Trend"}
    ]


def test_body_marks_the_first_changed_version_on_each_measured_series(monkeypatch, cardio_provider):
    app = _run_page(monkeypatch, "5_Body.py", cardio_provider, date(2026, 6, 1), date(2026, 6, 8))
    captions = [item.value for item in app.caption]
    assert captions.count("Algorithm version: v2") == 2
    assert [item for item in captions if item.startswith("Latest measurement")] == ["Latest measurement: 2026-06-06"]
    for title, unit, versions, change_day in [
        ("Cardiovascular Age Trend", "yrs", ["unknown", "v1", "unknown", None, "v1", None, None, "v2"], 8),
        ("Pulse Wave Velocity Trend", "m/s", [None, "v1", "unknown", None, "v1", "v2", None, None], 6),
    ]:
        chart = _chart(app, title)
        (trace,) = chart["data"]
        assert [pd.Timestamp(day).day for day in trace["x"]] == list(range(1, 9))
        assert [value is None for value in _plot_values(trace["y"])] == [v is None for v in versions]
        assert not trace["connectgaps"] and trace.get("fill") in (None, "none")
        assert trace["customdata"] == versions
        assert "Algorithm version: %{customdata}" in trace["hovertemplate"] and unit in trace["hovertemplate"]
        assert trace["mode"] == "lines+markers"
        assert [i + 1 for i, symbol in enumerate(trace["marker"]["symbol"]) if symbol == "diamond"] == [change_day]
        assert any(f"2026-06-{change_day:02} (v1 → v2)" in caption for caption in captions)
    assert sum("→" in caption for caption in captions) == 2


def test_body_only_draws_the_measurement_present_in_the_window(monkeypatch, cardio_provider):
    day = date(2026, 6, 6)
    app = _run_page(monkeypatch, "5_Body.py", cardio_provider, day, day)
    assert [item.value for item in app.caption] == [
        "Latest measurement: 2026-06-05",
        "Algorithm version: v1",
        "Algorithm version: v2",
        "◆ Observed algorithm version changes · 2026-06-06 (v1 → v2)",
    ]
    assert [item.value for item in app.info] == ["No cardiovascular age recorded in this period."]
    (chart,) = _cardio_trends(app)
    assert chart["layout"]["title"]["text"] == "Pulse Wave Velocity Trend"
    (trace,) = chart["data"]
    assert _plot_values(trace["y"]) == pytest.approx([7.2])
    assert trace["customdata"] == ["v2"]
    assert trace["mode"] == "lines+markers"
    assert trace["marker"]["symbol"] == ["diamond"]


def test_body_keeps_card_versions_outside_an_empty_period_without_drawing_them(monkeypatch, cardio_provider):
    day = date(2026, 6, 7)  # Oura reported a version but neither measurement.
    app = _run_page(monkeypatch, "5_Body.py", cardio_provider, day, day)
    assert [item.value for item in app.caption] == [
        "Latest measurement: 2026-06-05",
        "Algorithm version: v1",
        "Latest measurement: 2026-06-06",
        "Algorithm version: v2",
    ]
    assert [item.value for item in app.info] == [
        "No cardiovascular age recorded in this period.",
        "No pulse wave velocity recorded in this period.",
    ]
    assert not _cardio_trends(app)

    app.session_state["start_date"] = app.session_state["end_date"] = date(2026, 5, 31)
    app.run(timeout=20)
    assert not app.exception
    assert not app.caption
    assert not _cardio_trends(app)
    assert _card_text(app, "Cardiovascular Age") == _card_text(app, "Pulse Wave Velocity") == "N/A"


@pytest.mark.parametrize(
    ("latest_day", "caption"),
    [
        pytest.param(date(2026, 6, 10), "Latest measurement: 2026-06-10", id="older-than-the-end-date"),
        pytest.param(date(2026, 7, 1), None, id="on-the-end-date"),
    ],
)
def test_body_page_shows_a_single_pulse_wave_velocity_measurement(monkeypatch, latest_day, caption):
    rows = [(date(2026, 6, 1), 40, None), (latest_day, 38, 7.4)]
    page = _body_page(
        monkeypatch,
        {"cardio_age": 38, "pulse_wave_velocity": 7.4, "pulse_wave_velocity_day": latest_day},
        rows,
    )

    assert ">7.4 m/s</div>" in _pwv_card(page)
    captions = [element.value for element in page.caption if element.value.startswith("Latest measurement")]
    assert captions == ([caption] if caption else [])
    assert [item.value for item in page.caption if item.value.startswith("Algorithm")] == [
        "Algorithm version: unknown",
        "Algorithm version: unknown",
    ]
    assert not any("→" in item.value for item in page.caption)
    assert not page.info
    spec = _chart(page, "Pulse Wave Velocity Trend")
    (trace,) = spec["data"]
    assert trace["mode"] == "lines+markers"
    *missing, reading = _plot_values(trace["y"])
    assert missing and all(v is None for v in missing) and reading == 7.4
    assert not trace["connectgaps"]
    assert [pd.Timestamp(day).date() for day in trace["x"]] == list(pd.date_range("2026-06-01", latest_day).date)
    assert "m/s" in trace["hovertemplate"]
    assert trace["customdata"] == [None] * len(missing) + ["unknown"]
    first, last = (pd.Timestamp(bound) for bound in spec["layout"]["xaxis"]["range"])
    assert first < pd.Timestamp("2026-06-01") and last > pd.Timestamp("2026-07-01")


@pytest.mark.parametrize(
    ("scores", "card", "captions"),
    [
        pytest.param({"cardio_age": 37}, ">N/A</div>", [], id="never-recorded"),
        pytest.param(
            {"cardio_age": 37, "pulse_wave_velocity": float("nan"), "pulse_wave_velocity_day": None},
            ">N/A</div>",
            [],
            id="sql-null",
        ),
        pytest.param(
            {"cardio_age": 37, "pulse_wave_velocity": 6.9, "pulse_wave_velocity_day": "2026-05-20"},
            ">6.9 m/s</div>",
            ["Latest measurement: 2026-05-20"],
            id="latest-before-the-period",
        ),
    ],
)
def test_body_page_explains_missing_pulse_wave_velocity(monkeypatch, scores, card, captions):
    page = _body_page(monkeypatch, scores, [(date(2026, 6, 1), 40, None), (date(2026, 6, 20), 37, None)])

    assert card in _pwv_card(page)
    assert [element.value for element in page.caption if element.value.startswith("Latest measurement")] == captions
    assert [element.value for element in page.info] == ["No pulse wave velocity recorded in this period."]
    assert [spec["layout"]["title"]["text"] for spec in _cardio_trends(page)] == ["Cardiovascular Age Trend"]


def _run_page(monkeypatch, page, provider, start, end):
    """Run one page against a provider, as the sidebar would with the selected days."""
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    st.cache_data.clear()
    app = AppTest.from_file(str(Path(__file__).parents[1] / "streamlit/pages" / page))
    app.session_state["start_date"], app.session_state["end_date"] = start, end
    app.run(timeout=20)
    assert not app.exception, [str(error) for error in app.exception]
    return app


def _chart(app, title):
    charts = [json.loads(element.proto.spec) for element in app.get("plotly_chart")]
    return next(chart for chart in charts if chart["layout"].get("title", {}).get("text") == title)


def _plot_values(raw):
    """Plotly ships numeric arrays as base64; return plain numbers with None for gaps."""
    if isinstance(raw, dict):
        raw = np.frombuffer(base64.b64decode(raw["bdata"]), dtype=raw["dtype"])
    return [None if pd.isna(value) else float(value) for value in raw]


DURATION_DAYS = [date(2026, 11, day) for day in range(10, 13)]


def _card_text(app, title):
    """Value shown by a stat card, unit included."""
    html = next(element.value for element in app.markdown if f">{title}</div>" in element.value)
    return html.split("font-weight:bold;", 1)[1].split(">", 1)[1].split("</div>", 1)[0]


def _stacked_points(chart):
    """Values a stacked chart draws, as {band: {day: value}}. A Plotly stack group draws None as zero."""
    points = {}
    for trace in chart["data"]:
        if trace.get("hoverinfo") == "skip":
            continue
        values = _plot_values(trace["customdata"] if "customdata" in trace else trace["y"])
        for day, value in zip(trace["x"], values):
            points.setdefault(trace["name"], {})[str(day)[:10]] = value
    return points


def test_pie_legends_keep_small_values_distinct_from_measured_zeros():
    colors = ["#1F77B4", "#7EB2DD", "#9467BD"]
    chart = pie_chart(["Deep", "Light", "REM"], [0, 0.025, 113.5], colors=colors, unit="min")
    (pie,) = chart.data
    assert pie.labels == ("Deep · 0 min", "Light · <0.1 min", "REM · 113.5 min")
    assert list(pie.values) == [0, 0.025, 113.5]
    assert pie.insidetextfont.color == ("#FFFFFF", "#000000", "#000000")
    assert chart.layout.uniformtext.mode == "hide"
    assert chart.layout.uniformtext.minsize >= 12


def test_one_day_charts_use_a_calendar_label_and_a_visible_bar():
    day = pd.Timestamp("2026-12-25")
    frame = pd.DataFrame({"day": [day], "light": [150], "deep": [50]})
    stacked = stacked_area(frame, "day", ["deep", "light"], percent=True)
    assert stacked.layout.barmode == "stack"
    assert [trace.y[0] for trace in stacked.data] == [25, 75]
    for figure in [
        stacked,
        line_chart(frame, "day", "deep"),
        bar_chart(frame, "day", "deep"),
        dual_axis_chart(frame, "day", ["light"], ["deep"], bar_cols=["light"]),
    ]:
        assert figure.layout.xaxis.ticktext == ("2026-12-25",)
        assert figure.layout.xaxis.range == (day - pd.Timedelta(hours=12), day + pd.Timedelta(hours=12))
        for trace in figure.data:
            if trace.type == "bar":
                assert trace.width == 43_200_000
            else:
                assert "markers" in trace.mode


def test_stacked_area_keep_gaps_stacks_only_known_values():
    """With keep_gaps, a band stops at a missing value, which adds nothing to the bands above it."""
    days = pd.to_datetime(["2026-11-10", "2026-11-11", "2026-11-12"])
    frame = pd.DataFrame({"day": days, "stress": [1.0, None, 0.0], "recovery": [0.5, 0.0, None]})

    figure = stacked_area(frame, "day", ["stress", "recovery"], keep_gaps=True)

    bands = []
    for base, top in zip(figure.data[1::2], figure.data[2::2]):
        assert list(base.x) == list(top.x)
        assert top.fill == "tonexty"
        bands.append((top.name, [str(day)[:10] for day in top.x], list(base.y), list(top.y)))
    assert bands == [
        ("stress", ["2026-11-10"], [0.0], [1.0]),
        ("stress", ["2026-11-12"], [0.0], [0.0]),
        ("recovery", ["2026-11-10", "2026-11-11"], [1.0, 0.0], [1.5, 0.0]),
    ]


@pytest.mark.parametrize("source", ["api", "postgres"])
@pytest.mark.parametrize(
    ("stress", "recovery", "card", "bars", "drawn"),
    [
        pytest.param(
            [3600, None, 0],
            [1800, 0, None],
            "0 min",
            {"Stress": 0.0},
            {
                "stress_h": {"2026-11-10": 1.0, "2026-11-12": 0.0},
                "recovery_h": {"2026-11-10": 0.5, "2026-11-11": 0.0},
            },
            id="missing-values",
        ),
        pytest.param(
            [3600, 0, 0],
            [1800, 0, 0],
            "0 min",
            {"Stress": 0.0, "Recovery": 0.0},
            {
                "stress_h": {"2026-11-10": 1.0, "2026-11-11": 0.0, "2026-11-12": 0.0},
                "recovery_h": {"2026-11-10": 0.5, "2026-11-11": 0.0, "2026-11-12": 0.0},
            },
            id="real-zeros",
        ),
        pytest.param([None] * 3, [None] * 3, "N/A", None, {}, id="all-missing"),
    ],
)
def test_body_stress_keeps_missing_durations_apart_from_zero(
    request, monkeypatch, source, stress, recovery, card, bars, drawn
):
    """A stress or recovery duration Oura leaves out is unknown, not 0 h, in the cards and the trend."""
    rows = list(zip(DURATION_DAYS, stress, recovery))
    if source == "api":
        payload = [{"day": day.isoformat(), "stress_high": high, "recovery_high": low} for day, high, low in rows]
        provider = ApiProvider("test-token")
        provider._fetch_cached = lambda endpoint, *_args, **_kwargs: payload if endpoint == "daily_stress" else []
    else:
        conn = request.getfixturevalue("frontend_pg_connection")
        conn.execute(
            text("CREATE TEMP TABLE daily_stress (LIKE public.daily_stress INCLUDING DEFAULTS) ON COMMIT DROP")
        )
        for day, high, low in rows:
            conn.execute(
                text("INSERT INTO daily_stress (day, stress_high, recovery_high) VALUES (:day, :high, :low)"),
                {"day": day, "high": high, "low": low},
            )
        provider = PostgresProvider()

    app = _run_page(monkeypatch, "5_Body.py", provider, DURATION_DAYS[0], DURATION_DAYS[-1])

    frame = provider.stress_trend(DURATION_DAYS[0], DURATION_DAYS[-1])
    assert [None if pd.isna(value) else float(value) for value in frame["stress_h"]] == [
        None if value is None else value / 3600 for value in stress
    ]
    assert [None if pd.isna(value) else float(value) for value in frame["recovery_h"]] == [
        None if value is None else value / 3600 for value in recovery
    ]
    assert _card_text(app, "Stress Duration") == card
    titles = [json.loads(element.proto.spec)["layout"]["title"]["text"] for element in app.get("plotly_chart")]
    if bars is None:
        assert "Stress vs Recovery (hours)" not in titles
    else:
        gauge = _chart(app, "Stress vs Recovery (hours)")["data"][0]
        assert dict(zip(gauge["y"], _plot_values(gauge["x"]))) == bars
    trend = _chart(app, "Stress vs Recovery Trend (hours)")
    assert [str(day)[:10] for day in trend["data"][0]["x"]] == [day.isoformat() for day in DURATION_DAYS]
    assert _stacked_points(trend) == drawn


@pytest.mark.parametrize("source", ["api", "postgres"])
@pytest.mark.parametrize(
    ("latencies", "average", "card"),
    [
        pytest.param([1800, None, 1800], [30.0, 30.0, 30.0], "N/A", id="missing-latency"),
        pytest.param([1800, 0, 1800], [30.0, 15.0, 20.0], "0 min", id="zero-latency"),
        pytest.param([1800, 30, 1800], [30.0, 15.25, 121 / 6], "30 s", id="half-a-minute"),
        pytest.param([1800, 90, 1800], [30.0, 15.75, 20.5], "1.5 min", id="ninety-seconds"),
        pytest.param([None] * 3, [None] * 3, "N/A", id="all-missing"),
    ],
)
def test_sleep_latency_keeps_a_missing_night_apart_from_zero(request, monkeypatch, source, latencies, average, card):
    """The latency trend and its 7-day average skip a night without latency instead of counting 0 min."""
    expected = [None if value is None else value / 60 for value in latencies]
    nights = [
        {
            "id": day.isoformat(),
            "day": day.isoformat(),
            "type": "long_sleep",
            "total_sleep_duration": 25000,
            "latency": latency,
            "bedtime_start": f"{day - timedelta(days=1)}T22:00:00+00:00",
            "bedtime_end": f"{day}T06:00:00+00:00",
        }
        for day, latency in zip(DURATION_DAYS, latencies)
    ]
    if source == "api":
        provider = ApiProvider("test-token")
        provider._fetch_cached = lambda endpoint, *_args, **_kwargs: nights if endpoint == "sleep" else []
    else:
        conn = request.getfixturevalue("frontend_pg_connection")
        conn.execute(text("CREATE TEMP TABLE sleep (LIKE public.sleep INCLUDING DEFAULTS) ON COMMIT DROP"))
        for night in nights:
            conn.execute(
                text(
                    "INSERT INTO sleep (id, day, type, total_sleep, latency, bedtime_start, bedtime_end) "
                    "VALUES (:id, :day, :type, :total_sleep_duration, :latency, :bedtime_start, :bedtime_end)"
                ),
                night,
            )
        conn.execute(
            text(
                "CREATE TEMP TABLE sleep_primary ON COMMIT DROP AS SELECT DISTINCT ON (day) * FROM sleep "
                "WHERE type = 'long_sleep' ORDER BY day, total_sleep DESC"
            )
        )
        provider = PostgresProvider()

    app = _run_page(monkeypatch, "2_Sleep.py", provider, DURATION_DAYS[0], DURATION_DAYS[-1])
    next(box for box in app.selectbox if box.label == "Night").select(DURATION_DAYS[1]).run(timeout=20)
    assert not app.exception, [str(error) for error in app.exception]

    if all(value is None for value in expected):
        from components.charts import seven_day_trend

        trend = seven_day_trend(provider.sleep_latency_trend, DURATION_DAYS[0], DURATION_DAYS[-1], "latency_min")
        assert len(trend) == len(latencies)
        assert trend[["latency_min", "7d_avg"]].isna().all().all()
        assert "No time to fall asleep was recorded for these nights." in [c.value for c in app.caption]
        assert all("Sleep Latency Trend" not in plot.proto.spec for plot in app.get("plotly_chart"))
    else:
        traces = {trace["name"]: _plot_values(trace["y"]) for trace in _chart(app, "Sleep Latency Trend")["data"]}
        assert traces == {"Time to sleep": expected, "7-day average": average}
    assert _card_text(app, "Latency") == card


def test_body_does_not_connect_separate_measurements_over_unrecorded_days(monkeypatch):
    start, end = date(2026, 11, 1), date(2026, 11, 12)
    provider = DemoProvider()
    provider.cardio_age_trend = lambda *_: pd.DataFrame(
        {"day": [start, end], "vascular_age": [43, 44], "pulse_wave_velocity": [6.5, 7.5]}
    )
    provider.spo2_trend = lambda *_: pd.DataFrame({"day": [start, end], "spo2": [96, 98]})
    provider.stress_trend = lambda *_: pd.DataFrame(
        {"day": [start, end], "stress_h": [1, 2], "recovery_h": [0.25, 0.5]}
    )
    page = _run_page(monkeypatch, "5_Body.py", provider, start, end)
    for title, first, last in [
        ("SpO2 Trend", 96, 98),
        ("Cardiovascular Age Trend", 43, 44),
        ("Pulse Wave Velocity Trend", 6.5, 7.5),
    ]:
        (trace,) = _chart(page, title)["data"]
        assert _plot_values(trace["y"]) == [first] + [None] * 10 + [last]
        assert trace["mode"] == "lines+markers"
        assert trace.get("fill") in (None, "none") and not trace.get("connectgaps")
    trend = _chart(page, "Stress vs Recovery Trend (hours)")
    assert len(trend["data"][0]["x"]) == 12
    assert _stacked_points(trend)["stress_h"] == {"2026-11-01": 1, "2026-11-12": 2}


@pytest.mark.parametrize(
    ("page", "method", "column", "title"),
    [
        ("2_Sleep.py", "sleep_hrv_trend", "hrv", "HRV Trend"),
        ("2_Sleep.py", "sleep_latency_trend", "latency_min", "Sleep Latency Trend"),
        ("3_Readiness.py", "readiness_trend", "score", "Readiness Score Trend"),
    ],
)
def test_seven_day_trends_use_previous_civil_days_without_displaying_them(monkeypatch, page, method, column, title):
    provider = DemoProvider()
    end = date.today() - timedelta(days=1)
    start = end - timedelta(days=10)
    days = [start - timedelta(days=7), start - timedelta(days=1), start, end]
    samples = pd.DataFrame({"day": days, column: [1, 30, 90, 60]})

    def fetch(first, last):
        return samples.loc[samples.day.between(first, last)].copy()

    monkeypatch.setattr(provider, method, fetch)
    result = _run_page(monkeypatch, page, provider, start, end)
    readings, average = _chart(result, title)["data"]
    assert [pd.Timestamp(day).date() for day in readings["x"]] == list(pd.date_range(start, end).date)
    assert _plot_values(readings["y"]) == [90] + [None] * 9 + [60]
    assert _plot_values(average["y"]) == [60] + [None] * 9 + [60]


@pytest.mark.parametrize("endpoint", ["heartrate", "ring_battery_level"])
def test_api_samples_accept_mixed_iso_precision_and_offsets(endpoint):
    provider = ApiProvider("test-token")
    day = date(2026, 11, 1)
    rows = [
        {"timestamp": "2026-11-01T01:15-05:00", "source": "awake", "bpm": 71, "level": 70},
        {"timestamp": "2026-11-01T01:30:00.300-04:00", "source": "awake", "bpm": 64, "level": 71},
        {"timestamp": "2026-11-01T06:40:00Z", "source": "awake", "bpm": 82, "level": 65},
    ]
    provider._fetch_cached = Mock(return_value=rows)
    if endpoint == "heartrate":
        frame = provider.heart_rate_series(day, day)
        assert frame["bpm"].tolist() == [64, 71, 82]
    else:
        frame = provider.battery_series(day, day)
        assert frame["level"].tolist() == [71, 70, 65]
    assert frame["timestamp"].iloc[0] == pd.Timestamp("2026-11-01T05:30:00.300Z")


def test_ring_summary_uses_setup_instants_instead_of_string_order():
    provider = ApiProvider("test-token")
    configs = [
        {"hardware_type": "gen4", "set_up_at": "2026-11-01T05:30:00Z"},
        {"hardware_type": "or5", "set_up_at": "2026-11-01T05:30:00.500Z"},
        {"hardware_type": "gen3", "set_up_at": None},
    ]
    provider._fetch_cached = lambda endpoint, **kwargs: configs
    provider.battery_series = Mock(return_value=pd.DataFrame())
    assert provider.ring_summary(date(2026, 11, 1), date(2026, 11, 1))["hardware_type"] == "or5"


@pytest.mark.parametrize(
    ("header", "expected"),
    [
        (None, 60),
        ("unavailable", 60),
        ("-5", 60),
        ("90.7", 90),
        ("NaN", 60),
        ("inf", 60),
        ("Wed, 21 Oct 2015 07:28:00 GMT", 0),
        ("Wed, 21 Oct 2015 07:30:00 GMT", 90),
        ("900", 120),
    ],
)
def test_api_retries_bad_or_dated_rate_limits_without_negative_sleep(monkeypatch, header, expected):
    provider = ApiProvider("test-token")
    response = _api_response(data=[])
    limited = Mock(status_code=429, headers={} if header is None else {"Retry-After": header})
    delays = []
    clock = Mock()
    clock.now.return_value = datetime(2015, 10, 21, 7, 28, 30, tzinfo=timezone.utc)
    monkeypatch.setattr("data.api_provider.datetime", clock)
    monkeypatch.setattr("data.api_provider.requests.get", Mock(side_effect=[limited, response]))
    monkeypatch.setattr("data.api_provider.time.sleep", delays.append)
    assert provider._request("https://example.test", {}) is response
    assert delays == [expected]


@pytest.mark.parametrize(("total", "expected"), [(None, "N/A"), (float("nan"), "N/A"), (0, "0.0h"), (5400, "1.5h")])
def test_sleep_cards_distinguish_unknown_durations_and_zero(monkeypatch, total, expected):
    provider = DemoProvider()
    night = date.today() - timedelta(days=1)
    session = provider.sleep_session(night)
    session.update(total_sleep=total, efficiency=float("nan"), average_hrv=None)
    monkeypatch.setattr(provider, "sleep_session", lambda _: session)
    app = _run_page(monkeypatch, "2_Sleep.py", provider, night - timedelta(days=3), night)
    assert _card_text(app, "Total Sleep") == expected
    assert _card_text(app, "Efficiency") == "N/A"
    assert _card_text(app, "Avg HRV") == "N/A"


@pytest.mark.parametrize(
    ("charging", "in_charger", "status"),
    [
        (None, None, ""),
        (None, True, " · In charger"),
        (False, False, " · Not charging"),
        (False, True, " · In charger, not charging"),
        (True, True, " · Charging"),
    ],
)
def test_ring_page_uses_one_reading_for_state_level_and_local_time(monkeypatch, charging, in_charger, status):
    provider = ApiProvider("test-token")
    day = date(2026, 11, 1)
    sample = {"timestamp": "2026-11-01T06:10:00Z", "level": 0, "charging": charging, "in_charger": in_charger}
    provider._fetch_cached = Mock(
        side_effect=lambda endpoint, *args, **kwargs: [sample] if endpoint == "ring_battery_level" else []
    )
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    app = AppTest.from_file(str(Path(__file__).parents[1] / "streamlit/pages/8_Ring.py"))
    app.session_state["user_timezone"] = "America/Toronto"
    app.session_state["start_date"] = app.session_state["end_date"] = day
    app.run(timeout=15)
    assert not app.exception
    assert _card_text(app, "Battery") == "0%"
    assert _card_text(app, "Range Minimum") == "0%"
    assert [line.value for line in app.caption] == [f"Latest battery reading 2026-11-01 01:10 EST{status}"]
    assert _plot_values(_chart(app, "Battery Level")["data"][0]["y"]) == [0]
    calls = [call.args[0] for call in provider._fetch_cached.call_args_list]
    assert calls.count("ring_battery_level") == calls.count("ring_configuration") == 1


@pytest.mark.parametrize(
    ("page", "title"), [("8_Ring.py", "Battery Level"), ("6_Heart_Rate.py", "Heart Rate by Source")]
)
@pytest.mark.parametrize(
    ("times", "expected"),
    [
        (["2026-07-02T02:30:00Z", "2026-07-02T03:30:00Z"], ["2026-07-01 22:30 EDT", "2026-07-01 23:30 EDT"]),
        (["2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z"], ["2026-11-01 01:30 EDT", "2026-11-01 01:30 EST"]),
    ],
)
def test_sensor_charts_match_the_selected_clock_even_when_an_hour_repeats(monkeypatch, page, title, times, expected):
    provider = ApiProvider("test-token")
    samples = [{"timestamp": stamp, "level": 83, "bpm": 65, "source": "awake"} for stamp in times]
    provider._fetch_cached = lambda endpoint, *args, **kwargs: (
        samples if endpoint in ("heartrate", "ring_battery_level") else []
    )
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    app = AppTest.from_file(str(Path(__file__).parents[1] / "streamlit/pages" / page))
    app.session_state["user_timezone"] = "America/Toronto"
    app.session_state["start_date"] = app.session_state["end_date"] = date.fromisoformat(expected[0][:10])
    app.run(timeout=15)
    assert not app.exception
    (trace,) = _chart(app, title)["data"]
    assert trace["hovertext"] == expected
    before, after = map(pd.Timestamp, trace["x"])
    assert after - before == pd.Timedelta(hours=1)
    if "07-01" in expected[0]:
        assert before == pd.Timestamp("2026-07-01 22:30")
    else:
        # A fixed list of ticks disappears when the user zooms between them.
        axis = _chart(app, title)["layout"]["xaxis"]
        assert "tickvals" not in axis and axis.get("tickmode", "auto") == "auto"
        assert "UTC" in axis["title"]["text"] and "local" in axis["title"]["text"]
        assert any("%Y" in stop["value"] for stop in axis["tickformatstops"])


def test_overview_keeps_a_missing_calendar_day_out_of_both_score_lines(monkeypatch):
    provider = DemoProvider()
    start = date.today() - timedelta(days=7)
    end = start + timedelta(days=6)
    days = [start + timedelta(days=i) for i in range(7) if i != 3]
    provider.hrv_vs_readiness = lambda *_: pd.DataFrame(
        {"day": days, "hrv": range(30, 36), "readiness": range(60, 72, 2)}
    )
    provider.scores_trend = lambda *_: pd.DataFrame(
        {"day": days, "steps": [0] * 6, "sleep_score": [80] * 6, "readiness_score": [82] * 6}
    )
    app = _run_page(monkeypatch, "1_Overview.py", provider, start, end)
    for title in ["Scores & Steps Trend", "HRV vs Next-Day Readiness"]:
        for trace in _chart(app, title)["data"][:2]:
            assert len(trace["x"]) == 7 and _plot_values(trace["y"])[3] is None
            assert trace["mode"] == "lines+markers"
            assert not trace["connectgaps"]
    assert any("6 of 7" in item.value and "Pearson r = +1.00" in item.value for item in app.caption)


def test_first_demo_score_has_no_previous_night():
    provider = DemoProvider()
    first = provider.first_recorded_day("UTC")
    day = provider.hrv_vs_readiness(first, first)
    assert day.readiness.tolist() == [provider.latest_scores(first)["readiness_score"]]
    assert day.hrv.isna().tolist() == [True]


def test_single_score_day_needs_another_date_for_steps_and_the_right_file_for_hrv(monkeypatch):
    from data.oura_files import ExportProvider

    provider = ExportProvider(
        [
            ("sleepmodel.csv", b"day;type;total_sleep_duration;average_hrv\n2027-01-01;long_sleep;25200;40"),
            ("dailysleep.csv", b"day;score\n2027-01-01;80"),
            ("dailyactivity.csv", b"day;steps\n2027-01-01;12000"),
        ]
    )
    day = date(2027, 1, 1)
    app = _run_page(monkeypatch, "1_Overview.py", provider, day, day)
    app.session_state["provider_mode"] = "export"
    app.session_state["next_day_scores"] = True
    app.run()
    assert any("at least two consecutive days" in item.value for item in app.info)
    next(item for item in app.radio if item.label == "Compare").set_value("HRV and next-day readiness").run()
    assert not app.exception
    assert any("dailyreadiness.csv" in item.value and "sleepmodel.csv" in item.value for item in app.info)


def test_next_day_tooltips_distinguish_both_dates_and_the_plot_toolbar_clears_high_values(monkeypatch):
    from data.oura_files import ExportProvider

    provider = ExportProvider(
        [
            (
                "sleepmodel.csv",
                b"day;type;total_sleep_duration;average_hrv\n2026-12-30;long_sleep;25200;50\n"
                b"2027-01-01;long_sleep;25200;38",
            ),
            ("dailyreadiness.csv", b"day;score\n2026-12-31;72\n2027-01-01;80\n2027-01-03;85"),
            ("dailysleep.csv", b"day;score\n2027-01-01;80\n2027-01-02;60"),
            ("dailyactivity.csv", b"day;steps\n2026-12-31;12000\n2027-01-01;1000"),
        ]
    )
    app = _run_page(monkeypatch, "1_Overview.py", provider, date(2026, 12, 31), date(2027, 1, 3))
    chart = _chart(app, "HRV vs Next-Day Readiness")
    hrv, scores = chart["data"]
    assert _plot_values(scores["y"]) == [72, 80, None, 85]
    assert _plot_values(hrv["y"]) == [50, None, None, None]
    assert hrv["customdata"] == ["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]
    assert "%{customdata}" in hrv["hovertemplate"] and "ms" in hrv["hovertemplate"]
    assert "%{x|%Y-%m-%d}" in scores["hovertemplate"]
    assert chart["layout"]["xaxis"]["title"]["text"] == "Readiness date"
    app.session_state["next_day_scores"] = True
    app.run()
    plots = [json.loads(element.proto.spec) for element in app.get("plotly_chart")]
    scatter = next(p for p in plots if p["layout"].get("xaxis", {}).get("title", {}).get("text") == "Steps")
    assert scatter["layout"]["margin"]["t"] >= 40
    assert "%{x:.0f}" in scatter["data"][0]["hovertemplate"]
    assert scatter["data"][0]["customdata"][0] == ["2026-12-31", "2027-01-01"]


def test_overview_pairs_match_the_plotted_nights_and_dates_in_a_shuffled_export(monkeypatch):
    from data.oura_files import ExportProvider

    # The first readiness score needs the preceding night. The zero on Dec 30
    # would reverse the sign of the relationship if it counted as measured HRV.
    days = [date(2026, 12, 29) + timedelta(days=i) for i in range(8)]
    sleep = ["day;type;total_sleep_duration;average_hrv"]
    for day, value in zip(days[:-1], [40, 0, 30, "", 50, 60, 70], strict=True):
        sleep.append(f"{day};long_sleep;25000;{value}")
    sleep.append(f"{days[1]};late_nap;3600;55")
    scores = [f"{d};{v}" for d, v in zip(days[1:], [70, 40, 75, 86, 65, 60, 55], strict=True)]
    provider = ExportProvider(
        [
            ("sleepmodel.csv", "\n".join(sleep).encode()),
            ("dailyreadiness.csv", ("day;score\n" + "\n".join(reversed(scores))).encode()),
        ]
    )
    app = _run_page(monkeypatch, "1_Overview.py", provider, days[1], days[-1])
    app.session_state["provider_mode"] = "export"
    lines = _chart(app, "HRV vs Next-Day Readiness")["data"]
    assert _plot_values(lines[0]["y"]) == [40, None, 30, None, 50, 60, 70]
    assert _plot_values(lines[1]["y"]) == [70, 40, 75, 86, 65, 60, 55]
    assert any("5 of 7" in item.value and "Pearson r = -1.00" in item.value for item in app.caption)

    app.session_state["next_day_scores"] = True
    app.run()
    assert any("dailyactivity.csv" in item.value and "dailysleep.csv" in item.value for item in app.info)
    next(item for item in app.radio if item.label == "Compare").set_value("HRV and next-day readiness").run()
    assert not app.exception
    dates = next(table.value for table in app.dataframe if "Score date" in table.value)
    expected = [
        ["2026-12-29", 40, "2026-12-30", 70],
        ["2026-12-31", 30, "2027-01-01", 75],
        ["2027-01-02", 50, "2027-01-03", 65],
        ["2027-01-03", 60, "2027-01-04", 60],
        ["2027-01-04", 70, "2027-01-05", 55],
    ]
    assert dates.values.tolist() == expected
    traces = (json.loads(chart.proto.spec)["data"] for chart in app.get("plotly_chart"))
    points = next(t for chart in traces for t in chart if t.get("mode") == "markers" and "customdata" in t)
    assert points["customdata"] == [[row[0], row[2]] for row in expected]
    assert _plot_values(points["x"]) == [row[1] for row in expected]
    assert _plot_values(points["y"]) == [row[3] for row in expected]
    assert any("5 complete pairs." in item.value and "Pearson r = -1.00" in item.value for item in app.caption)


def test_body_preserves_change_markers_across_a_gap_at_the_window_edge(monkeypatch):
    provider = DemoProvider()
    history = pd.DataFrame(
        [
            ("2026-11-01", 41, 7.25, "v2"),
            ("2026-11-06", None, 7.25, "v1"),
            ("2026-11-12", 42, 7.25, None),
            ("2026-11-15", 43, 7.25, "v1"),
            ("2026-11-16", 44, 7.25, "v2"),
        ],
        columns=["day", "vascular_age", "pulse_wave_velocity", "algorithm_version"],
    )
    history["day"] = pd.to_datetime(history.day)
    provider.cardio_age_trend = lambda start, end: history[history.day.between(pd.Timestamp(start), pd.Timestamp(end))]
    app = _run_page(monkeypatch, "5_Body.py", provider, date(2026, 11, 10), date(2026, 11, 15))
    age, velocity = _cardio_trends(app)
    assert age["data"][0]["marker"]["symbol"] == ["circle", "circle", "circle", "diamond"]
    assert "diamond" not in velocity["data"][0].get("marker", {}).get("symbol", [])
    assert [item.value for item in app.caption if "→" in item.value] == [
        "◆ Observed algorithm version changes · 2026-11-15 (v2 → v1)"
    ]


@pytest.mark.parametrize("page", ["1_Overview.py", "5_Body.py"])
def test_the_age_gauge_covers_all_reported_ages(monkeypatch, page):
    provider = DemoProvider()
    provider.latest_scores = lambda end: {"cardio_age": 92, "cardio_age_day": end}
    app = _run_page(monkeypatch, page, provider, date(2026, 12, 1), date(2026, 12, 15))
    (gauge,) = [
        trace["gauge"]
        for chart in app.get("plotly_chart")
        for trace in json.loads(chart.proto.spec)["data"]
        if trace["type"] == "indicator" and trace["value"] == 92
    ]
    assert gauge["axis"]["range"] == [18, 100]
    assert gauge["steps"][0]["range"][0] == 18 and gauge["steps"][-1]["range"][1] == 100


def test_body_keeps_velocity_rounding_units_and_running_stress_clear(monkeypatch):
    provider = DemoProvider()
    provider.latest_scores = lambda end: {"pulse_wave_velocity": 7.25, "vo2_max": 42}
    provider.vo2_max_trend = lambda start, end: pd.DataFrame({"day": [end], "vo2_max": [42]})
    provider.stress_latest = lambda end: {"stress_high": 120, "stress_high_day": end}
    app = _run_page(monkeypatch, "5_Body.py", provider, date(2026, 12, 1), date(2026, 12, 15))
    assert _card_text(app, "Pulse Wave Velocity") == "7.3 m/s"
    assert _card_text(app, "VO2 Max") == "42.0 mL/kg/min"
    trend = _chart(app, "VO2 Max Trend")
    assert trend["layout"]["yaxis"]["title"]["text"] == "mL/kg/min"
    assert "mL/kg/min" in trend["data"][0]["hovertemplate"]
    for complete in [False, True]:
        app.session_state["period_end_complete"] = complete
        app.run(timeout=20)
        assert not app.exception
        assert sum(item.value == "So far today" for item in app.caption) == (0 if complete else 2)


def test_one_day_of_resilience_is_labelled_with_its_date_not_the_next_midnight(monkeypatch):
    day = date(2026, 12, 20)
    provider = DemoProvider()
    provider.resilience_timeline = lambda start, end: pd.DataFrame({"day": [day], "level": ["solid"]})
    chart = _chart(_run_page(monkeypatch, "5_Body.py", provider, day, day), "Resilience Level Timeline")
    axis = chart["layout"]["xaxis"]
    assert axis["ticktext"] == ["2026-12-20"]
    assert pd.to_datetime(axis["tickvals"]).tolist() == [pd.Timestamp("2026-12-20 12:00")]


def test_resilience_timeline_has_full_days_with_gaps_even_between_identical_levels(monkeypatch):
    provider = DemoProvider()
    provider.resilience_timeline = lambda start, end: pd.DataFrame(
        {
            "day": [date(2026, 12, day) for day in (14, 15, 23, 24, 25, 26)],
            "level": ["solid", "solid", "solid", "strong", None, "strong"],
        }
    )
    page = _run_page(monkeypatch, "5_Body.py", provider, date(2026, 12, 12), date(2026, 12, 27))
    chart = _chart(page, "Resilience Level Timeline")
    assert [pd.Timestamp(x).day for x in chart["layout"]["xaxis"]["range"]] == [12, 28]
    spans = {
        (trace["name"], pd.Timestamp(begin).day): ms / 86_400_000
        for trace in chart["data"]
        for begin, ms in zip(trace["base"], _plot_values(trace["x"]), strict=True)
    }
    assert spans == {("solid", 14): 2, ("solid", 23): 1, ("strong", 24): 1, ("strong", 26): 1}


def test_api_resilience_omitted_level_does_not_fill_or_hide_missing_days():
    provider = ApiProvider("test-token")
    provider._request = lambda *_args, **_kwargs: _api_response(data=[{"day": "2026-12-14"}])
    result = provider.resilience_timeline(date(2026, 12, 12), date(2026, 12, 27))
    assert len(result) == 1 and result.level.isna().all()


@pytest.mark.parametrize("mode", ["api", "postgres"])
@pytest.mark.parametrize(
    ("zone", "start", "span", "minutes"),
    [
        ("America/Toronto", date(2026, 10, 10), 31, 10),
        ("America/Havana", date(2026, 10, 1), 91, 30),
        ("Asia/Kathmandu", date(2026, 9, 10), 91, 30),
        ("Australia/Lord_Howe", date(2026, 4, 1), 181, 60),
        ("Pacific/Chatham", date(2025, 12, 31), 366, 120),
    ],
)
def test_long_pulse_charts_do_not_mix_dates_sources_or_repeated_clock_hours(
    request, monkeypatch, mode, zone, start, span, minutes
):
    """A group starts at an actual reading and never borrows bpm from an adjacent local date."""
    tz = ZoneInfo(zone)
    end = start + timedelta(days=span - 1)
    monkeypatch.setattr(providers.st, "session_state", {"user_timezone": zone})
    st.cache_data.clear()
    # Include both occurrences of the repeated hour, plus the first minute and
    # last minute of each local day. A dense burst brings the total above 5,000.
    instants = {
        datetime.combine(start, datetime.min.time(), tz).astimezone(timezone.utc) + timedelta(seconds=i)
        for i in range(1, 5002)
    }
    for i in range(span):
        day = start + timedelta(days=i)
        for hour, minute in [(0, 0), (0, 1), (0, 2), (0, 3), (1, 54), (3, 3), (23, 59)]:
            for fold in [0, 1]:
                sample = datetime(day.year, day.month, day.day, hour, minute, 5, tzinfo=tz, fold=fold)
                actual = sample.astimezone(timezone.utc)
                if actual.astimezone(tz).date() == day:
                    instants.add(actual)

    expected = {}
    rows = []
    for stamp in sorted(instants):
        local = stamp.astimezone(tz)
        source = "rest" if local.minute % 5 == 1 else "awake"
        bpm = 50 + 30 * (local.day % 2) + 5 * local.fold + (source == "rest") + (local.minute % 3)
        key = (local.date(), local.utcoffset(), (local.hour * 60 + local.minute) // minutes, source)
        point = expected.setdefault(key, (stamp, []))
        point[1].append(bpm)
        rows.append({"timestamp": stamp.isoformat(), "bpm": bpm, "source": source})

    if mode == "api":
        # This fixture includes a 23:59 reading on the last day, so it must be a finished day.
        clock = Mock(wraps=datetime)
        next_midnight = datetime.combine(end + timedelta(days=1), datetime.min.time(), tz)
        clock.now.return_value = next_midnight.astimezone(timezone.utc)
        monkeypatch.setattr("data.api_provider.datetime", clock)
        provider = ApiProvider("test-token")

        def get(_url, params):
            first, last = map(datetime.fromisoformat, [params["start_datetime"], params["end_datetime"]])
            assert last - first <= timedelta(days=30)
            return _api_response(
                data=[r for r in reversed(rows) if first <= datetime.fromisoformat(r["timestamp"]) <= last]
            )

        provider._request = Mock(side_effect=get)
    else:
        conn = request.getfixturevalue("frontend_pg_connection")
        conn.exec_driver_sql("CREATE TEMP TABLE heartrate (timestamp timestamptz, bpm int, source text) ON COMMIT DROP")
        conn.execute(text("INSERT INTO heartrate VALUES (:timestamp, :bpm, :source)"), rows)
        provider = PostgresProvider()

    data = provider.heart_rate_data(start, end)
    assert data.sources["count"].sum() == len(instants)
    assert len(data.daily) == span
    assert data.summary["maximum"] == max(row["bpm"] for row in rows)
    assert len(data.series) == len(expected)
    assert data.series["timestamp"].is_monotonic_increasing
    points = {(p.timestamp, p.source): p.bpm for p in data.series.itertuples()}
    for (*_, source), (stamp, samples) in expected.items():
        # Exact half-up rounding by counting tenths using integers.
        assert points[stamp, source] == ((sum(samples) * 20 + len(samples)) // (2 * len(samples))) / 10
    if mode == "api":
        requests_made = provider._request.call_count
        assert requests_made >= 2
    pd.testing.assert_frame_equal(provider.heart_rate_series(start, end), data.series)
    assert data.series.attrs["interval_minutes"] == minutes
    if mode == "api":
        assert provider._request.call_count == requests_made


@pytest.mark.parametrize("mode", ["api", "postgres"])
def test_five_thousand_samples_keep_their_exact_instants_and_values(request, monkeypatch, mode):
    monkeypatch.setattr(providers.st, "session_state", {"user_timezone": "UTC"})
    st.cache_data.clear()
    first = datetime(2026, 2, 1, 0, 1, 20, tzinfo=timezone.utc)
    rows = [
        dict(timestamp=(first + timedelta(minutes=i)).isoformat(), bpm=60 + i % 3, source="awake") for i in range(5000)
    ]
    if mode == "api":
        provider = ApiProvider("test-token")
        provider._request = Mock(return_value=_api_response(data=rows))
    else:
        conn = request.getfixturevalue("frontend_pg_connection")
        conn.exec_driver_sql("CREATE TEMP TABLE heartrate (timestamp timestamptz, bpm int, source text) ON COMMIT DROP")
        conn.execute(text("INSERT INTO heartrate VALUES (:timestamp, :bpm, :source)"), rows)
        provider = PostgresProvider()
    points = provider.heart_rate_series(first.date(), first.date() + timedelta(days=3))
    assert len(points) == len(rows)
    assert points["timestamp"].iloc[0] == first
    assert points["bpm"].tolist() == [row["bpm"] for row in rows]
    assert not points.attrs.get("interval_minutes")


def test_heart_rate_does_not_bridge_a_40_hour_gap_or_reassign_source_colors(monkeypatch):
    provider = ApiProvider("test-token")
    start = date(2026, 12, 22)
    end = date(2026, 12, 24)
    samples = [
        {"timestamp": "2026-12-22T17:00:00Z", "source": "awake", "bpm": 65},
        {"timestamp": "2026-12-24T09:00:00Z", "source": "awake", "bpm": 89},
    ]
    provider._fetch_cached = lambda *_args, **_kwargs: list(samples)
    palette = {}
    for sources in [(), ("workout", "sleep"), ("session", "rest", "live", "future")]:
        for i, source in enumerate(sources):
            samples.append({"timestamp": f"2026-12-24T{10 + i}:0{len(samples)}:00Z", "source": source, "bpm": 80})
        app = _run_page(monkeypatch, "6_Heart_Rate.py", provider, start, end)
        chart = _chart(app, "Heart Rate by Source")
        (pie,) = _chart(app, "Samples by Source")["data"]
        colors = dict(zip(pie["customdata"], pie["marker"]["colors"], strict=True))
        for name, label in zip(pie["customdata"], pie["labels"], strict=True):
            assert label == f"{name} · {sum(s['source'] == name for s in samples)}"
        assert len(set(colors.values())) == len(colors)
        assert set(colors) == {r["source"] for r in samples}
        assert all(colors[source] == color for source, color in palette.items())
        for trace in chart["data"]:
            assert trace["mode"] == "markers"
            assert trace["marker"]["color"] == colors[trace["name"]]
            readings = [r for r in samples if r["source"] == trace["name"]]
            assert _plot_values(trace["y"]) == [r["bpm"] for r in sorted(readings, key=lambda r: r["timestamp"])]
        palette = colors


def test_heart_rate_explains_long_intervals_and_keeps_raw_counts(monkeypatch):
    provider = ApiProvider("test-token")
    samples = [
        {
            "timestamp": (datetime(2026, 12, 3, tzinfo=timezone.utc) + timedelta(seconds=i)).isoformat(),
            "source": "awake",
            "bpm": 70 if i else 90,
        }
        for i in range(5001)
    ]
    provider._fetch_cached = lambda *_args, **_kwargs: samples
    app = _run_page(monkeypatch, "6_Heart_Rate.py", provider, date(2026, 11, 25), date(2026, 12, 25))
    assert any("10-minute average" in caption.value and "first sample" in caption.value for caption in app.caption)
    (trace,) = _chart(app, "Heart Rate by Source")["data"]
    assert "10-minute average" in trace["hovertemplate"]
    assert _plot_values(trace["y"]) == [70] * 9
    assert _card_text(app, "Maximum") == "90 bpm"
    assert _plot_values(_chart(app, "Samples by Source")["data"][0]["values"]) == [5001]


def _check_context_clocks(monkeypatch, provider):
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    page = AppTest.from_file(str(Path(__file__).parents[1] / "streamlit/pages/7_Context.py"))
    page.session_state["start_date"] = date(2026, 10, 31)
    page.session_state["end_date"] = date(2026, 11, 1)
    page.session_state["user_timezone"] = "America/Toronto"
    page.run()
    assert not page.exception
    sessions, tags, rest = [item.value for item in page.dataframe]
    times = ["2026-11-01 01:30:00-05:00", "2026-11-01 01:30:00-04:00", "2026-10-31 16:00:00-04:00"]
    assert sessions["start_datetime"].tolist() == times
    assert tags["time"].tolist() == times
    assert rest["start_time"].tolist() == [times[-1]]
    assert rest["end_time"].isna().all()

    page.session_state["user_timezone"] = "Asia/Tokyo"
    page.run()
    assert not page.exception
    assert page.dataframe[0].value["start_datetime"].tolist() == [
        "2026-11-01 15:30:00+09:00",
        "2026-11-01 14:30:00+09:00",
        "2026-11-01 05:00:00+09:00",
    ]


@pytest.mark.parametrize("session", ["America/Toronto", "UTC"])
def test_context_clocks_are_independent_of_the_database_session(monkeypatch, frontend_pg_connection, session):
    db = frontend_pg_connection
    db.execute(text("SELECT set_config('TimeZone', :session, true)"), {"session": session})
    db.exec_driver_sql(
        """
        CREATE TEMP TABLE session (
            day date, type text, mood text, start_datetime timestamptz, end_datetime timestamptz);
        CREATE TEMP TABLE tag (LIKE public.tag);
        CREATE TEMP TABLE enhanced_tag (LIKE public.enhanced_tag);
        CREATE TEMP TABLE rest_mode_period (LIKE public.rest_mode_period);
        INSERT INTO session VALUES
            ('2026-10-31','rest',NULL,'2026-10-31 20:00Z','2026-10-31 20:05Z'),
            ('2026-11-01','rest',NULL,'2026-11-01 05:30Z','2026-11-01 05:35Z'),
            ('2026-11-01','rest',NULL,'2026-11-01 06:30Z','2026-11-01 06:35Z');
        INSERT INTO enhanced_tag (id, start_day, start_time, custom_name)
            SELECT start_datetime::text, day, start_datetime, 'travel' FROM session;
        INSERT INTO rest_mode_period (id, start_day, start_time)
            VALUES ('active', '2026-10-31', '2026-10-31 20:00Z');
        """
    )
    st.cache_data.clear()
    try:
        _check_context_clocks(monkeypatch, PostgresProvider())
    finally:
        st.cache_data.clear()


def test_context_clocks_use_the_selected_zone_for_direct_api_dates(monkeypatch):
    provider = ApiProvider("test-token")
    times = ["2026-10-31T20:00:00Z", "2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z"]
    data = {
        "session": [
            {"day": t[:10], "type": "rest", "start_datetime": t, "end_datetime": t.replace(":00Z", ":30Z")}
            for t in times
        ],
        "enhanced_tag": [{"start_time": t, "start_day": t[:10], "custom_name": "travel"} for t in times],
        "rest_mode_period": [{"start_time": times[0], "start_day": times[0][:10]}],
    }
    provider._fetch_cached = lambda endpoint, *_: data.get(endpoint, [])
    _check_context_clocks(monkeypatch, provider)
