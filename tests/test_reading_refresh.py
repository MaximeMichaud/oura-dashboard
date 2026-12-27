"""A new import or an explicit refresh must update cards and charts together."""

import os
from datetime import date
from unittest.mock import Mock

import pytest
from components import db
from data import api_provider, postgres_provider
from data.api_provider import ApiProvider
from data.postgres_provider import PostgresProvider
from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool
from streamlit.testing.v1 import AppTest

import streamlit as st

START, END = date(2026, 12, 21), date(2026, 12, 27)
SCREEN = """
from datetime import date
import streamlit as st
from data.providers import open_provider, show_provider_sidebar

provider = open_provider()
show_provider_sidebar()
latest = provider.readiness_latest(date(2026, 12, 27))
st.metric("Score", latest.get("score"))
"""


def _refresh(page):
    button = next(button for button in page.sidebar.button if button.label == "Refresh readings")
    button.click().run()
    assert not page.exception


def test_live_refresh_reads_the_same_account_without_reloading_or_reauthorizing(monkeypatch):
    for name in ("OURA_DEMO_ONLY", "OURA_SAMPLE_DATA", "POSTGRES_HOST", "OURA_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    rows = [{"day": str(END), "score": 77}]
    fetch = Mock(side_effect=lambda *a, **kw: list(rows))
    monkeypatch.setattr(ApiProvider, "_fetch", fetch)
    page = AppTest.from_string(SCREEN)
    page.session_state["oura_token"] = "session"
    page.session_state["extra_filter"] = "keep"
    page.run()
    assert not page.exception and page.metric[0].value == "77"
    rows[0] = dict(rows[0], score=91)
    page.run()
    assert page.metric[0].value == "77" and fetch.call_count == 1
    _refresh(page)
    assert page.metric[0].value == "91" and fetch.call_count == 2
    assert page.session_state["oura_token"] == "session"
    assert page.session_state["extra_filter"] == "keep"


def test_refresh_preserves_the_live_retry_after_deadline(monkeypatch):
    from data.providers import _ApiConnection

    for name in ("OURA_DEMO_ONLY", "OURA_SAMPLE_DATA", "POSTGRES_HOST"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("OURA_TOKEN", "test")
    provider = _ApiConnection("test")
    page = AppTest.from_string(
        "from data.providers import open_provider, show_provider_sidebar\nopen_provider()\nshow_provider_sidebar()"
    )
    page.session_state["provider"] = provider
    page.session_state["provider_mode"] = "api"
    provider._retry_at = api_provider.time.monotonic() + 60
    page.run()
    _refresh(page)
    assert page.session_state["provider"]._retry_at == provider._retry_at


@pytest.mark.parametrize("endpoint", ["daily_readiness", "daily_cardiovascular_age", "daily_sleep", "daily_activity"])
def test_daily_charts_reuse_the_cards_history_until_expiry(monkeypatch, endpoint):
    provider = ApiProvider("test")
    clock = Mock(return_value=1000)
    monkeypatch.setattr(api_provider, "time", Mock(monotonic=clock))
    rows = [{"day": "2026-12-20", "score": 55}, {"day": str(END), "score": 77}]
    provider._fetch = Mock(side_effect=lambda *a, **kw: list(rows))
    assert len(provider._fetch_cached(endpoint, date(2000, 1, 1), END)) == 2
    rows[1] = dict(rows[1], score=91)
    assert provider._fetch_cached(endpoint, START, END) == [{"day": str(END), "score": 77}]
    assert provider._fetch.call_count == 1
    clock.return_value += provider.CACHE_TTL_SECONDS
    provider._fetch_cached(endpoint, date(2000, 1, 1), END)
    assert provider._fetch_cached(endpoint, START, END) == [rows[1]]
    assert provider._fetch.call_count == 2


def test_correction_in_the_last_api_page_replaces_the_whole_readiness_day():
    provider = ApiProvider("test")
    earlier = dict(day=str(END), score=77, temperature_deviation=0.3, contributors={"hrv_balance": 41})
    correction = dict(day=str(END), score=91, temperature_deviation=None, contributors={"hrv_balance": 82})
    provider._fetch = lambda endpoint, *_args, **_kwargs: [earlier, correction] if endpoint == "daily_readiness" else []
    assert provider.latest_scores(END)["readiness_score"] == provider.readiness_latest(END)["score"] == 91
    assert provider.readiness_latest(END)["temperature_deviation"] is None
    assert provider.readiness_trend(START, END)["score"].tolist() == [91]
    assert provider.readiness_contributors_trend(START, END)["HRV Balance"].tolist() == [82]
    assert provider.scores_trend(START, END)["readiness_score"].tolist() == [91]


def test_a_white_space_stress_summary_keeps_the_current_duration_and_last_known_label():
    provider = ApiProvider("test")
    rows = [dict(day=str(START), day_summary="normal"), dict(day=str(END), day_summary=" \t", stress_high=0)]
    provider._fetch = lambda endpoint, *_a, **_kw: rows if endpoint == "daily_stress" else []
    latest = provider.latest_scores(END)
    assert latest["stress_summary"] == "normal" and latest["stress_summary_day"] == str(START)
    details = provider.stress_latest(END)
    assert details["day_summary"] is None and details["stress_high"] == 0
    assert details["stress_high_day"] == str(END)


@pytest.mark.parametrize("invalid", ["/invalid/path", "Missing/Zone", ""])
def test_unusable_time_zone_falls_back_to_utc_for_both_sources(monkeypatch, invalid):
    monkeypatch.setattr(st, "session_state", {"user_timezone": invalid})
    monkeypatch.delenv("USER_TIMEZONE", raising=False)
    assert ApiProvider._user_timezone().key == postgres_provider._display_timezone() == "UTC"


@pytest.fixture
def connection(monkeypatch):
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL is required for PostgreSQL refresh tests")
    engine = create_engine(url, poolclass=StaticPool)
    monkeypatch.setattr(db, "get_engine", lambda: engine)
    monkeypatch.setattr(postgres_provider, "get_engine", lambda: engine)
    monkeypatch.setenv("POSTGRES_HOST", "test")
    monkeypatch.delenv("OURA_DEMO_ONLY", raising=False)
    monkeypatch.delenv("OURA_SAMPLE_DATA", raising=False)
    st.cache_data.clear()
    try:
        with engine.begin() as conn:
            for table in ("daily_readiness", "daily_cardiovascular_age", "sync_log", "sleep_primary"):
                conn.exec_driver_sql(f"CREATE TEMP TABLE {table} (LIKE public.{table})")
            conn.exec_driver_sql("""
                INSERT INTO pg_temp.daily_readiness(day,score) VALUES ('2026-12-25',77);
                INSERT INTO pg_temp.daily_cardiovascular_age(day,vascular_age,algorithm_version)
                  VALUES ('2026-12-25',42,'v1');
                INSERT INTO pg_temp.sync_log(endpoint,updated_at) VALUES ('daily_readiness','2026-12-25')
            """)
        yield engine
    finally:
        st.cache_data.clear()
        engine.dispose()


def _read_database():
    provider = PostgresProvider()
    provider.test_connection()
    return provider


def test_completed_sync_invalidates_other_pages_but_navigation_reuses_unchanged_readings(connection, monkeypatch):
    read = Mock(wraps=postgres_provider.query_df)
    monkeypatch.setattr(postgres_provider, "query_df", read)
    first = _read_database().latest_scores(END)
    assert (first["readiness_score"], first["cardio_age"]) == (77, 42)
    assert _read_database().latest_scores(END)["readiness_score"] == 77
    assert read.call_count == 1
    with connection.begin() as conn:
        conn.exec_driver_sql("""
            INSERT INTO pg_temp.daily_readiness(day,score) VALUES ('2026-12-27',91);
            INSERT INTO pg_temp.daily_cardiovascular_age(day,vascular_age,algorithm_version)
              VALUES ('2026-12-27',41,'v2');
            UPDATE pg_temp.sync_log SET updated_at='2026-12-27'
        """)
    next_page = _read_database()
    latest = next_page.latest_scores(END)
    assert latest["readiness_score"] == next_page.readiness_latest(END)["score"] == 91
    assert latest["cardio_age"] == next_page.cardio_age_trend(START, END).iloc[-1]["vascular_age"] == 41
    assert latest["cardio_age_algorithm_version"] == "v2"
    assert latest["cardio_age_day"] == END


def test_refresh_also_rereads_database_changes_outside_a_scheduled_import(connection):
    page = AppTest.from_string(SCREEN).run()
    assert not page.exception and page.metric[0].value == "77"
    with connection.begin() as conn:
        conn.exec_driver_sql("UPDATE pg_temp.daily_readiness SET score=91")
    _refresh(page)
    assert page.metric[0].value == "91"


def test_a_materialized_view_refresh_after_the_last_log_update_releases_older_results(connection):
    assert _read_database().primary_sleep_ends(START, END).empty
    with connection.begin() as conn:
        conn.exec_driver_sql(
            "INSERT INTO pg_temp.sleep_primary (id,day,type,bedtime_start,bedtime_end,updated_at) "
            "VALUES ('night','2026-12-27','long_sleep','2026-12-26 22:00Z','2026-12-27 06:00Z',now())"
        )
    assert _read_database().primary_sleep_ends(START, END)["day"].tolist() == [END]
