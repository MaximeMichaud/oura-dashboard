"""One complete calendar and the same denominators for each data source."""

import json
import os
from contextlib import nullcontext
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.oura_files import ExportProvider
from data.periods import DAY_COLUMNS, FIELDS, compare, gaps, read_dates, read_days
from data.postgres_provider import PostgresProvider
from data.weekly import Week, average, change
from sqlalchemy import create_engine

START = date(2024, 2, 28)
END = date(2024, 3, 2)
RAW = {
    "sleep": [
        {"day": "2024-02-28", "type": "late_nap", "total_sleep_duration": 30000, "average_hrv": 91},
        {"day": "2024-02-28", "type": "long_sleep", "total_sleep_duration": 25000, "average_hrv": 20},
        {"day": "2024-02-28", "type": "long_sleep", "total_sleep_duration": 25200, "average_hrv": 45.5},
        {"day": "2024-03-02", "type": "long_sleep", "total_sleep_duration": 0, "average_hrv": 0},
    ],
    "daily_sleep": [{"day": "2024-02-28", "score": 86}, {"day": "2024-02-29", "score": 82}],
    "daily_readiness": [{"day": "2024-02-28", "score": 0}],
    "daily_activity": [
        {"day": "2024-02-28", "steps": 0, "non_wear_time": 86399},
        {"day": "2024-03-02", "steps": 0, "non_wear_time": 86400},
    ],
}


def expected():
    return [
        dict(zip(DAY_COLUMNS, values, strict=True))
        for values in [
            ("2024-02-28", 86, 0, 0, 25200, 45.5, True, False),
            ("2024-02-29", 82, None, None, None, None, False, None),
            ("2024-03-01", None, None, None, None, None, False, None),
            ("2024-03-02", None, None, 0, None, None, True, True),
        ]
    ]


def test_api_fetches_four_collections_once_and_keeps_leap_day_and_zeros(monkeypatch):
    api = ApiProvider("")
    requests = []

    def fetch(name, start, end, **kwargs):
        assert (start, end) == (START, END)
        requests.append(name)
        return RAW[name]

    monkeypatch.setattr(api, "_fetch", fetch)
    for _ in range(2):
        days = read_days(api, START, END)
        assert list(days[0]) == list(DAY_COLUMNS)
        assert json.loads(json.dumps(days, allow_nan=False)) == expected()
    assert sorted(requests) == sorted(RAW)


def test_files_keep_days_outside_the_recorded_nights_and_ignore_naps():
    files = ExportProvider(
        [
            (
                "sleepmodel.csv",
                b"day,type,total_sleep_duration,average_hrv\n"
                b"2024-02-28,long_sleep,25200,45.5\n2024-02-29,late_nap,1200,38\n",
            ),
            ("dailysleep.csv", b"day,score\n2024-02-28,86\n2024-02-29,82\n"),
        ]
    )
    days = read_days(files, START, END)
    assert days[0]["hrv_ms"] == 45.5
    assert days[0]["steps"] is None
    assert days[1:3] == expected()[1:3]
    assert days[3]["day"] == END.isoformat() and not days[3]["main_session"]


def test_invalid_measurements_and_empty_collections_do_not_pollute_json(monkeypatch):
    api = ApiProvider("")
    source = {"sleep": [dict(RAW["sleep"][1], average_hrv=float("inf"), total_sleep_duration=-1)]}
    monkeypatch.setattr(api, "_fetch", lambda name, *a, **kw: source.get(name, []))
    days = read_days(api, START, START)
    assert days[0]["main_session"] and all(days[0][column] is None for column in FIELDS)
    assert json.loads(json.dumps(days, allow_nan=False)) == days


def test_gaps_count_sessions_independently_from_readings_and_include_a_full_day_off():
    days = expected()
    flagged = gaps(days)
    assert [row["day"] for row in flagged] == [d["day"] for d in days[1:]]
    assert flagged[0]["missing"] == ["readiness_score", "steps", "sleep_seconds", "hrv_ms", "main_session"]
    assert flagged[1]["missing"] == [*FIELDS, "main_session"]
    assert flagged[2]["off_all_day"] and "main_session" not in flagged[2]["missing"]
    assert "steps" not in flagged[2]["missing"]
    assert gaps([dict(days[0], off_all_day=True)]) == [{"day": "2024-02-28", "missing": [], "off_all_day": True}]


def test_compare_counts_each_measure_independently_and_matches_printed_numbers():
    first, second = expected()[:3], [dict(expected()[0], steps=6000, readiness_score=None, sleep_score=86)]
    result = compare(first, second)
    assert result["first"] == {"start": "2024-02-28", "end": "2024-03-01", "days": 3}
    assert result["second"]["days"] == 1
    sleep, readiness, steps, duration, hrv = result["rows"]
    assert (sleep["first"], sleep["first_days"], sleep["change"]) == (84, 2, 2)
    assert (readiness["first"], readiness["second_days"], readiness["change"]) == (0, 0, None)
    assert (steps["first_days"], steps["change"]) == (1, 6000)
    assert duration["first"] == 25200 and hrv["first"] == 45.5
    assert (duration["change"], hrv["change"]) == (0, 0)
    assert gaps([]) == []
    with pytest.raises(ValueError):
        compare(first, [])
    with pytest.raises(ValueError):
        read_days(None, END, START)


def test_demo_complete_weeks_match_overview_for_all_three_scores():
    provider = DemoProvider()
    last = date.today() - timedelta(days=2)
    start = last - timedelta(days=13)
    days = read_days(provider, start, last)
    assert len(days) == 14 and not gaps(days)
    stats = compare(days[:7], days[7:])
    scores = provider.scores_trend(start, last)
    for row in stats["rows"][:3]:
        field = row["metric"]
        decimals = 0 if field == "steps" else 1
        before = average(scores, field, Week(start, start + timedelta(days=6)))
        now = average(scores, field, Week(start + timedelta(days=7), last))
        assert row["first"] == round(before.value, decimals)
        assert row["second"] == round(now.value, decimals)
        assert row["second_days"] == now.days and row["first_days"] == before.days
        assert change(now, before, decimals) == (f"{row['change']:+,.{decimals}f}" if row["change"] else "No change")


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="Set TEST_DATABASE_URL for PostgreSQL")
def test_viewer_matches_api_and_cli_in_one_database_snapshot(monkeypatch):
    engine = create_engine(os.environ["TEST_DATABASE_URL"])
    try:
        with engine.connect() as conn:
            conn.exec_driver_sql("""
                CREATE TEMP TABLE daily_sleep (day date, score int);
                CREATE TEMP TABLE daily_readiness (day date, score int);
                CREATE TEMP TABLE daily_activity (day date, steps int, non_wear_time int);
                CREATE TEMP TABLE sleep_primary (day date, total_sleep int, average_hrv real);
                INSERT INTO daily_sleep VALUES ('2024-02-28', 86), ('2024-02-29', 82);
                INSERT INTO daily_readiness VALUES ('2024-02-28', 0);
                INSERT INTO daily_activity VALUES ('2024-02-28', 0, 86399), ('2024-03-02', 0, 86400);
                INSERT INTO sleep_primary VALUES ('2024-02-28', 25200, 45.5), ('2024-03-02', 0, 'NaN');
                GRANT SELECT ON daily_sleep, daily_readiness, daily_activity, sleep_primary TO oura_grafana;
                SET LOCAL ROLE oura_grafana;
            """)
            monkeypatch.setattr(
                "data.postgres_provider.get_engine", lambda: SimpleNamespace(connect=lambda: nullcontext(conn))
            )
            with conn.connection.cursor() as cur:
                assert read_dates(cur, START, END) == expected()
            PostgresProvider.period_readings.clear()
            assert read_days(PostgresProvider(), START, END) == expected()
    finally:
        PostgresProvider.period_readings.clear()
        engine.dispose()
