"""Personal and synthetic nightly oxygen exports must stay distinct."""

import json
import os
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from unittest.mock import Mock

import pandas as pd
import pytest
from components.spo2_export import export_nights
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.postgres_provider import PostgresProvider
from sqlalchemy import create_engine, text
from streamlit.testing.v1 import AppTest

import streamlit as st

DAY = date(2026, 11, 1)
ZONE = "America/Toronto"
NOW = datetime(2026, 11, 1, 6, 15, tzinfo=UTC)
BODY = Path(__file__).parents[1] / "streamlit/pages/5_Body.py"


def _export(values, times, demo=False):
    readings = pd.DataFrame(values, columns=["day", "spo2"])
    readings["id"] = "private"
    ends = pd.DataFrame(times, columns=["day", "bedtime_end"])
    ends["comment"] = "private"
    return export_nights(readings, ends, ZONE, demo=demo, now=NOW)


def test_repeated_hour_uses_the_actual_offset_and_rejects_a_future_instant():
    values = [(DAY, 97.5), (DAY, 97.5)]
    output, skipped = _export(values, [(DAY, "2026-11-01T05:30:00Z")])
    assert skipped == 0
    assert json.loads(output) == {
        "schema": "oura-spo2-v1",
        "source": "oura",
        "timezone": ZONE,
        "nights": [{"day": "2026-11-01", "sleep_end": "2026-11-01T01:30:00-04:00", "spo2_percent": 97.5}],
    }
    future, skipped = _export(values, [(DAY, "2026-11-01T01:30:00-05:00")])
    assert skipped == 1
    assert not json.loads(future)["nights"]


@pytest.mark.parametrize("spo2", [0, 101, -2, None, pd.NA, float("inf"), float("nan"), "bad"])
def test_invalid_oxygen_averages_are_never_exported(spo2):
    output, skipped = _export([(DAY, spo2)], [(DAY, "2026-11-01T06:10:00Z")])
    assert skipped == 1
    assert not json.loads(output)["nights"]


@pytest.mark.parametrize("end", [None, "bad", "2026-11-01T01:10", "2026-11-01T02:00Z"])
def test_do_not_guess_a_real_timestamp_or_move_the_oura_day(end):
    output, skipped = _export([(DAY, 97)], [(DAY, end)])
    assert skipped == 1
    assert not json.loads(output)["nights"]


def test_skip_conflicts_instead_of_arbitrarily_picking_a_value_or_session():
    prior = DAY - timedelta(days=1)
    output, skipped = _export(
        [(prior, 95), (prior, 94), (DAY, 100)],
        [(prior, "2026-10-31T12:00Z"), (DAY, "2026-11-01T06:00Z"), (DAY, "2026-11-01T06:01Z")],
    )
    assert skipped == 2
    assert not json.loads(output)["nights"]


def test_demo_marks_synthetic_values_and_keeps_seven_latest_eligible_nights():
    days = [DAY - timedelta(days=i) for i in range(1, 11)]
    output, skipped = _export([(d, 97) for d in days], [(d, f"{d}T07:00:00") for d in days[1:]], demo=True)
    assert skipped == 1
    payload = json.loads(output)
    assert payload["source"] == "demo"
    assert [n["day"] for n in payload["nights"]] == [d.isoformat() for d in reversed(days[1:8])]
    assert payload["nights"][-1]["sleep_end"] == "2026-10-30T07:00:00-04:00"


def test_api_reuses_one_collection_and_chooses_the_main_sleep():
    api = ApiProvider("dummy")
    api._fetch_cached = Mock(
        return_value=[
            dict(day=str(DAY), type=kind, total_sleep_duration=seconds, bedtime_end=end)
            for kind, seconds, end in [
                ("late_nap", 4000, "2026-11-01T05:00Z"),
                ("long_sleep", 2000, "2026-11-01T05:30Z"),
                ("long_sleep", 3000, "2026-11-01T06:00Z"),
            ]
        ]
    )
    ends = api.primary_sleep_ends(DAY, DAY)
    assert ends["bedtime_end"].tolist() == ["2026-11-01T06:00Z"]
    api._fetch_cached.assert_called_once_with("sleep", DAY, DAY)


def test_postgres_joins_only_main_sleep_and_converts_to_display_zone(monkeypatch):
    if not (url := os.getenv("TEST_DATABASE_URL")):
        pytest.skip("Requires TEST_DATABASE_URL")
    st.cache_data.clear()
    engine = create_engine(url)
    try:
        with engine.connect() as conn, conn.begin():
            conn.execute(text("INSERT INTO daily_spo2 (day, spo2_percentage_average) VALUES ('2026-11-01', 97.5)"))
            conn.execute(
                text("""
                INSERT INTO sleep (id, day, type, bedtime_end) VALUES
                  ('main', '2026-11-01', 'long_sleep', '2026-11-01 06:01:00+00'),
                  ('nap', '2026-11-01', 'late_nap', '2026-11-01 14:00:00+00')
            """)
            )
            conn.execute(text("REFRESH MATERIALIZED VIEW sleep_primary"))
            monkeypatch.setattr(
                "data.postgres_provider.query_df", lambda sql, params: pd.read_sql(text(sql), conn, params=params)
            )
            provider = PostgresProvider()
            output, skipped = export_nights(
                provider.spo2_trend(DAY, DAY), provider.primary_sleep_ends(DAY, DAY), ZONE, demo=False, now=NOW
            )
            assert skipped == 0
            assert json.loads(output)["nights"][0]["sleep_end"] == "2026-11-01T01:01:00-05:00"
            conn.rollback()
    finally:
        engine.dispose()
        st.cache_data.clear()


def test_export_is_on_demand_and_provider_errors_do_not_break_body(monkeypatch):
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    provider = DemoProvider()
    provider.primary_sleep_ends = Mock(wraps=provider.primary_sleep_ends)
    page = AppTest.from_file(str(BODY), default_timeout=20)
    page.session_state["provider"] = provider
    page.session_state["provider_mode"] = "demo"
    page.session_state["user_timezone"] = ZONE
    page.run()
    assert not page.exception
    provider.primary_sleep_ends.assert_not_called()
    page.toggle(key="export_spo2").set_value(True).run()
    assert not page.exception
    assert page.get("download_button")[0].label == "Download demo SpO₂ JSON"
    assert len(page.table[0].value) == 7
    provider.primary_sleep_ends.side_effect = ValueError("private")
    page.run()
    assert not page.exception and page.warning
    assert "private" not in page.warning[0].value
    assert not page.get("download_button")


@pytest.mark.parametrize("mode", ["api", "postgresql"])
def test_review_explains_unmatched_days_and_removes_the_previous_download(monkeypatch, mode):
    # A sleep without an oxygen reading must never supply another day's wake time.
    provider = ApiProvider("unused")
    days = ["2020-01-01", "2020-01-02", "2020-01-03"]
    sleep = [
        {"type": "long_sleep", "day": day, "bedtime_end": f"{day}T12:00:00Z", "total_sleep_duration": 24000}
        for day in days[:2]
    ]
    readings = [{"day": day, "spo2_percentage": {"average": 97.5}} for day in days[1:]]
    provider._fetch_cached = lambda endpoint, *_: {"daily_spo2": readings, "sleep": sleep}[endpoint]
    downloads = []
    download = st.download_button

    def collect(label, **kwargs):
        downloads.append(json.loads(kwargs["data"]))
        return download(label, **kwargs)

    monkeypatch.setattr(st, "download_button", collect)
    page = AppTest.from_string("""
from datetime import date
import streamlit as st
from components.spo2_export import review_spo2

start, end = date(2020, 1, 1), date(2020, 1, 3)
provider = st.session_state["provider"]
review_spo2(provider, provider.spo2_trend(start, end), start, end)
""")
    page.session_state["provider"] = provider
    page.session_state["user_timezone"] = ZONE
    page.session_state["provider_mode"] = mode
    page.run().toggle(key="export_spo2").set_value(True).run()
    assert not page.exception
    assert "Days excluded in this range: 1." in page.caption[1].value
    assert "keep it private" in page.caption[2].value
    assert page.get("download_button")[0].label == "Download SpO₂ JSON"
    assert downloads[0]["source"] == "oura"
    assert downloads[0]["nights"] == [
        {"day": "2020-01-02", "sleep_end": "2020-01-02T07:00:00-05:00", "spo2_percent": 97.5}
    ]

    sleep.pop()
    page.run()
    assert not page.exception
    assert "Days excluded in this range: 2." in page.caption[1].value
    assert "No matching nights" in page.info[0].value
    assert not page.table and not page.get("download_button") and len(downloads) == 1
