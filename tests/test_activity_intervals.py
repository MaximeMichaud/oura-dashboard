"""Recorded five-minute activity from Oura, including days with missing data."""

import json
import os
from contextlib import nullcontext
from datetime import date
from unittest.mock import Mock

import pandas as pd
import pytest
from components.activity_views import LEVELS, activity_blocks, sequence_chart
from data.api_provider import ApiProvider
from data.oura_files import ExportProvider
from data.postgres_provider import PostgresProvider
from oura_ingest.endpoints.activity import DAILY_ACTIVITY_ENDPOINT
from oura_ingest.ingest import _upsert_batch
from sqlalchemy import create_engine, text
from streamlit.testing.v1 import AppTest

import streamlit as st

FIRST, LAST = date(2026, 10, 31), date(2026, 11, 2)
RECORDS = [
    {"day": "2026-11-02", "class_5_min": "053525", "steps": 50},
    {"day": "2026-11-01", "steps": 0},
    {"day": "2026-10-31", "class_5_min": "035552", "timestamp": "2026-10-31T04:00:00-04:00", "steps": 75},
]
SHOW = """
import streamlit as st
from components.activity_views import show_intervals
from datetime import date
show_intervals(st.session_state["provider"], date(2026,10,31), date(2026,11,2), "America/Toronto")
"""


def _app(provider, opened=True):
    app = AppTest.from_string(SHOW, default_timeout=10)
    app.session_state["provider"] = provider
    app.session_state["activity_intervals"] = opened
    app.run()
    assert not app.exception
    return app


def test_intervals_are_optional_and_reuse_the_daily_activity_request():
    p = ApiProvider("unused")
    p._fetch = Mock(return_value=RECORDS)
    _app(p, False)
    p._fetch.assert_not_called()
    p.activity_trend(FIRST, LAST)
    app = _app(p)
    assert app.selectbox[0].options == ["2026-11-02", "2026-10-31"]
    assert "3 separate blocks" in app.markdown[0].value
    table = app.dataframe[0].value
    assert table["Minutes"].sum() == 30
    assert table["Period"].iloc[0] == "minutes 0 to 5"
    assert table["Activity"].iloc[0] == "Ring not worn"
    fig = json.loads(app.get("plotly_chart")[0].proto.spec)
    assert fig["layout"]["annotations"][0]["text"] == "Data unavailable"
    assert fig["layout"]["yaxis"]["categoryarray"] == ["2026-10-31", "2026-11-01", "2026-11-02"]
    app.selectbox[0].select(FIRST).run()
    assert not app.exception and "single block" in app.markdown[0].value
    assert app.dataframe[0].value["Period"].iloc[0] == "04:00 EDT to 04:05 EDT"
    assert p._fetch.call_count == 1


def test_allow_long_travel_days_without_drawing_unbounded_sequences():
    assert activity_blocks("5" * 300)[0].minutes == 1500
    assert activity_blocks("51" * 1000) == []


def test_daylight_saving_and_travel_do_not_compress_or_invent_blocks():
    fall = pd.Timestamp("2026-11-01T01:55:00-04:00").tz_convert("America/Toronto")
    spring = pd.Timestamp("2026-03-08T01:55:00-05:00").tz_convert("America/Toronto")
    midnight = pd.Timestamp("2026-10-31T23:55:00Z")
    starts = {"Fall": fall, "Spring": spring, "Evening": midnight}
    fig = sequence_chart({day: "55" + "4" * 286 for day in starts}, starts)
    assert fig.data[0].x == (10, 10, 10)
    assert "01:55 EDT to 01:05 EST" in fig.data[0].hovertext[0]
    assert "01:55 EST to 03:05 EDT" in fig.data[0].hovertext[1]
    assert "Oct 31 23:55 UTC to Nov 01 00:05 UTC" in fig.data[0].hovertext[2]
    assert fig.layout.xaxis.ticktext == ("0h", "6h", "12h", "18h", "24h")


def test_export_keeps_leading_zeros_and_real_clock_times():
    p = ExportProvider(
        [
            ("sleepmodel.csv", b"day;type;total_sleep_duration\n2026-11-02;long_sleep;23040"),
            ("dailyactivity.csv", b"day;steps;timestamp;class_5_min\n2026-11-02;62;2026-11-02T09:00:00Z;0012345"),
        ]
    )
    app = _app(p)
    table = app.dataframe[0].value
    assert table["Activity"].tolist() == [LEVELS[str(i)].name for i in range(6)]
    assert table["Period"].iloc[0] == "04:00 EST to 04:10 EST"


@pytest.mark.parametrize("record", [{}, {"class_5_min": None}, {"class_5_min": "0362"}])
def test_missing_or_unknown_samples_never_turn_into_fake_zeros(record):
    p = ApiProvider("unused")
    p._fetch = Mock(return_value=[{"day": str(LAST), **record}])
    app = _app(p)
    assert "No 5-minute series" in app.info[0].value
    assert not app.dataframe and not app.get("plotly_chart")


def test_older_database_error_is_local_to_the_intervals():
    p = Mock()
    p.activity_intervals.side_effect = RuntimeError("private")
    app = _app(p)
    assert "daily totals" in app.warning[0].value and "private" not in app.warning[0].value


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="Requires a disposable PostgreSQL database")
def test_postgres_round_trip_including_sparse_days(monkeypatch):
    # Keep writes inside a rolled-back transaction on a session-local copy of the production schema.
    engine = create_engine(os.environ["TEST_DATABASE_URL"])
    try:
        st.cache_data.clear()
        with engine.connect() as conn, conn.begin():
            conn.execute(
                text("CREATE TEMP TABLE daily_activity (LIKE public.daily_activity INCLUDING ALL) ON COMMIT DROP")
            )
            rows = [DAILY_ACTIVITY_ENDPOINT.transform(r) for r in RECORDS]
            nested_engine = Mock()
            nested_engine.begin.return_value = nullcontext(conn)
            assert _upsert_batch(nested_engine, "daily_activity", "day", rows) == 3
            monkeypatch.setattr(
                "data.postgres_provider.query_df", lambda sql, params: pd.read_sql(text(sql), conn, params=params)
            )
            provider = PostgresProvider()
            data = provider.activity_intervals(FIRST, LAST)
            first, missing, last = data["class_5_min"]
            assert first == "053525" and pd.isna(missing) and last == "035552"
            assert data["activity_start"].iloc[2] == pd.Timestamp("2026-10-31T08:00:00Z")
            assert provider.activity_intervals(LAST, LAST)["class_5_min"].tolist() == ["053525"]
            conn.rollback()
    finally:
        st.cache_data.clear()
        engine.dispose()
