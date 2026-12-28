"""Overview: last seven complete days, dated cards, HRV coverage and weekly averages."""

import json
import os
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import pandas as pd
import pytest
from components.sidebar import _today_in_timezone
from data import providers
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.postgres_provider import PostgresProvider
from data.weekly import Average, Week, average, change, complete_weeks, paired_days
from sqlalchemy import create_engine, text
from streamlit.testing.v1 import AppTest

import streamlit as st

OVERVIEW = Path(__file__).parents[1] / "streamlit/pages/1_Overview.py"
TODAY = date(2026, 12, 25)  # A Friday.
RECENT, PREVIOUS = complete_weeks(TODAY)
CARDS = [
    "sleep_score",
    "readiness_score",
    "active_cal",
    "steps",
    "stress_summary",
    "resilience_level",
    "spo2",
]


def _days(first, last):
    return [first + timedelta(days=i) for i in range((last - first).days + 1)]


def _scores(rows):
    return pd.DataFrame(rows, columns=["day", "sleep_score", "readiness_score", "steps"])


# -- Calculations --


def test_complete_weeks_end_yesterday_and_do_not_overlap():
    assert RECENT == Week(date(2026, 12, 18), date(2026, 12, 24))
    assert PREVIOUS == Week(date(2026, 12, 11), date(2026, 12, 17))


@pytest.mark.parametrize(
    ("instant", "last_complete_day"),
    [
        pytest.param(datetime(2026, 11, 2, 4, 30, tzinfo=timezone.utc), date(2026, 10, 31), id="25-hour-day-running"),
        pytest.param(datetime(2026, 11, 2, 5, 30, tzinfo=timezone.utc), date(2026, 11, 1), id="25-hour-day-over"),
        pytest.param(datetime(2026, 3, 9, 3, 30, tzinfo=timezone.utc), date(2026, 3, 7), id="23-hour-day-running"),
        pytest.param(datetime(2026, 3, 9, 4, 30, tzinfo=timezone.utc), date(2026, 3, 8), id="23-hour-day-over"),
    ],
)
def test_complete_weeks_keep_seven_calendar_days_across_clock_changes(instant, last_complete_day):
    recent, previous = complete_weeks(_today_in_timezone("America/Toronto", instant))

    assert recent.end == last_complete_day
    assert len(_days(*recent)) == len(_days(*previous)) == 7
    assert previous.end == recent.start - timedelta(days=1)


def test_average_counts_zero_and_leaves_missing_days_out():
    frame = pd.DataFrame(
        {
            "day": [RECENT.start - timedelta(days=1), *_days(*RECENT)[:6], TODAY],
            "steps": [99999, 5000, 0, None, 5000, 5000, 5000, 99999],
        }
    )

    # Six rows, one of them blank, and a seventh day without any row.
    assert average(frame, "steps", RECENT) == Average(4000, 5)
    assert average(frame, "steps", Week(date(2026, 1, 1), date(2026, 1, 7))) == Average(None, 0)


@pytest.mark.parametrize("as_day", [str, pd.Timestamp, lambda day: day], ids=["text", "timestamp", "date"])
def test_average_accepts_each_provider_date_type_and_counts_a_repeated_day_once(as_day):
    frame = pd.DataFrame({"day": [as_day(RECENT.start), as_day(RECENT.start), as_day(RECENT.end)], "s": [10, 80, 90]})

    assert average(frame, "s", RECENT) == Average(85, 2)


def test_average_reads_a_column_without_any_value_as_missing():
    frame = pd.DataFrame({"day": _days(*RECENT), "steps": [None] * 7})

    assert average(frame, "steps", RECENT) == Average(None, 0)


@pytest.mark.parametrize(
    ("recent", "previous", "decimals", "expected"),
    [
        (78.0, 75.43, 1, "+2.6"),
        (6902, 9474, 0, "-2,572"),
        (80, 80, 1, "No change"),
        (80.04, 79.96, 1, "No change"),  # Both cards read 80.0.
        (79.96, 80.04, 1, "No change"),
        (None, 80, 1, None),
        (80, None, 1, None),
        (0, 5000, 0, "-5,000"),
    ],
)
def test_change_matches_the_displayed_averages(recent, previous, decimals, expected):
    assert change(Average(recent, 7), Average(previous, 7), decimals) == expected


# -- The three sources --


@pytest.fixture
def pg_connection(monkeypatch):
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


_PG_TABLES = {
    "daily_sleep": "day date, score int",
    "daily_readiness": "day date, score int",
    "daily_activity": "day date, active_calories int, steps int",
    "daily_stress": "day date, day_summary text",
    "daily_resilience": "day date, level text",
    "daily_spo2": "day date, spo2_percentage_average real",
    "daily_cardiovascular_age": "day date, vascular_age int, pulse_wave_velocity real",
    "daily_vo2_max": "day date, vo2_max real",
    "sleep_primary": "day date, average_hrv real",
}


@pytest.fixture(params=["api", "postgres"])
def load(request):
    """Return a loader that serves the same synthetic rows through the API or PostgreSQL."""
    st.cache_data.clear()

    def from_api(rows):
        payloads = {}
        for table, records in rows.items():
            endpoint = {"sleep_primary": "sleep", "daily_vo2_max": "vO2_max"}.get(table, table)
            payloads[endpoint] = [{**row, "day": str(row["day"]), "type": "long_sleep"} for row in records]
            if table == "daily_spo2":
                payloads[endpoint] = [
                    {"day": str(row["day"]), "spo2_percentage": {"average": row["spo2_percentage_average"]}}
                    for row in records
                ]
        provider = ApiProvider("test-token")
        provider._fetch = lambda endpoint, start, end, **_kwargs: [
            row for row in payloads.get(endpoint, []) if str(start) <= row["day"] <= str(end)
        ]
        return provider

    def from_postgres(rows):
        connection = request.getfixturevalue("pg_connection")
        for table, columns in _PG_TABLES.items():
            connection.execute(text(f"CREATE TEMP TABLE {table} ({columns}) ON COMMIT DROP"))
            for row in rows.get(table, []):
                names = ", ".join(row)
                values = ", ".join(f":{name}" for name in row)
                connection.execute(text(f"INSERT INTO {table} ({names}) VALUES ({values})"), row)
        connection.exec_driver_sql("""
            CREATE TEMP VIEW sleep AS
            SELECT day, average_hrv, 'long_sleep' AS type, 27000 AS total_sleep, 'main' AS id FROM sleep_primary
        """)
        return PostgresProvider()

    yield from_api if request.param == "api" else from_postgres
    st.cache_data.clear()


def test_complete_historical_window_includes_the_last_days_steps(load):
    p = load({"daily_activity": [{"day": TODAY, "steps": 0}, {"day": TODAY - timedelta(days=1), "steps": 90}]})
    steps = p.weekly_trends(TODAY - timedelta(days=1), TODAY, end_complete=True)["steps"]
    assert steps["value"].tolist() == [45]
    assert steps["days"].tolist() == [2]


def test_postgres_first_day_uses_all_collections_and_local_dates(pg_connection):
    st.cache_data.clear()
    provider = PostgresProvider()
    for table in [*_PG_TABLES.keys(), "sleep", "workout", "sleep_time", "session", "tag"]:
        pg_connection.execute(text(f"CREATE TEMP TABLE {table} (day date) ON COMMIT DROP"))
    for table in ("enhanced_tag", "rest_mode_period"):
        pg_connection.execute(text(f"CREATE TEMP TABLE {table} (start_day date) ON COMMIT DROP"))
    for table in ("heartrate", "ring_battery_level"):
        pg_connection.execute(text(f"CREATE TEMP TABLE {table} (timestamp timestamptz) ON COMMIT DROP"))
    assert provider.first_recorded_day("UTC") is None
    pg_connection.execute(text("INSERT INTO heartrate VALUES ('2023-01-01 00:05+00')"))
    pg_connection.execute(text("INSERT INTO sleep VALUES ('2023-01-09')"))
    pg_connection.execute(text("INSERT INTO enhanced_tag VALUES ('2023-01-01')"))
    assert provider.first_recorded_day("America/Toronto") == date(2022, 12, 31)
    assert provider.first_recorded_day("Asia/Tokyo") == date(2023, 1, 1)
    st.cache_data.clear()


def _latest_rows(stress_day=TODAY):
    return {
        "daily_sleep": [{"day": TODAY, "score": 82}],
        "daily_readiness": [{"day": TODAY, "score": 76}],
        "daily_activity": [{"day": TODAY, "active_calories": 40, "steps": 600}],
        "daily_stress": [{"day": stress_day, "day_summary": "restored"}, {"day": TODAY, "day_summary": None}],
        "daily_resilience": [{"day": TODAY, "level": "solid"}],
        "daily_spo2": [
            {"day": TODAY - timedelta(days=1), "spo2_percentage_average": 97.0},
            {"day": TODAY, "spo2_percentage_average": 0},
        ],
    }


def test_latest_scores_date_each_value_separately(load):
    scores = load(_latest_rows(stress_day=date(2026, 12, 23))).latest_scores(TODAY)

    assert {key: pd.Timestamp(scores[f"{key}_day"]).date() for key in CARDS} == {
        **dict.fromkeys(CARDS, TODAY),
        "stress_summary": date(2026, 12, 23),
        "spo2": date(2026, 12, 24),
    }
    assert [scores[key] for key in CARDS] == [82, 76, 40, 600, "restored", "solid", 97]


def test_latest_scores_leave_absent_values_undated(load):
    scores = load({}).latest_scores(TODAY)

    for key in CARDS:
        assert pd.isna(scores.get(key))
        assert pd.isna(scores.get(f"{key}_day"))


def test_weekly_trends_count_days_and_leave_out_the_running_steps(load):
    monday, tuesday, wednesday = _days(date(2026, 12, 21), date(2026, 12, 23))
    provider = load(
        {
            "daily_sleep": [{"day": monday, "score": 80}, {"day": wednesday, "score": 85}],
            "daily_readiness": [{"day": monday, "score": None}, {"day": tuesday, "score": 70}],
            "daily_activity": [
                {"day": monday - timedelta(days=1), "steps": 0},
                {"day": monday, "steps": 8000},
                {"day": tuesday, "steps": 10000},
                {"day": wednesday, "steps": 600},
            ],
            "sleep_primary": [{"day": tuesday, "average_hrv": 40.0}, {"day": wednesday, "average_hrv": None}],
        }
    )

    weekly = provider.weekly_trends(date(2026, 12, 14), wednesday)
    rows = {key: [(w.date(), v, n) for w, v, n in df.itertuples(index=False)] for key, df in weekly.items()}

    assert rows == {
        "sleep": [(monday, 82.5, 2)],
        "readiness": [(monday, 70, 1)],
        "steps": [(date(2026, 12, 14), 0, 1), (monday, 9000, 2)],
        "hrv": [(monday, 40, 1)],
    }
    for frame in weekly.values():
        assert frame.columns.tolist() == ["week", "value", "days"]


def test_weekly_steps_include_the_day_once_it_is_over(load):
    totals = {date(2026, 12, 21): 8000, date(2026, 12, 22): 10000, date(2026, 12, 23): 12000}
    provider = load({"daily_activity": [{"day": day, "steps": steps} for day, steps in totals.items()]})

    steps = provider.weekly_trends(date(2026, 12, 21), date(2026, 12, 24))["steps"]

    assert steps[["value", "days"]].values.tolist() == [[10000, 3]]


def test_weekly_trends_without_any_record_stay_empty(load):
    for frame in load({}).weekly_trends(date(2026, 12, 14), TODAY).values():
        assert frame.empty
        assert frame.columns.tolist() == ["week", "value", "days"]


def test_hrv_pairs_use_the_calendar_day_before_and_need_both_readings(load):
    monday, sunday = date(2026, 12, 14), date(2026, 12, 20)
    nights = _days(monday - timedelta(days=1), sunday)
    provider = load(
        {
            "sleep_primary": [{"day": day, "average_hrv": 40.0} for day in nights if day != monday],
            "daily_readiness": [
                {"day": day, "score": None if day == date(2026, 12, 17) else 75} for day in _days(monday, sunday)
            ],
        }
    )

    frame = provider.hrv_vs_readiness(monday, sunday)

    # Tuesday has no HRV from Monday, and Thursday has no readiness score.
    assert paired_days(frame, ["hrv", "readiness"]) == 5


def test_readiness_line_retains_a_score_when_the_previous_night_is_absent(load):
    dec30, dec31, jan1, jan2 = _days(date(2026, 12, 30), date(2027, 1, 2))
    provider = load(
        {
            "sleep_primary": [{"day": dec30, "average_hrv": 50}, {"day": jan1, "average_hrv": 45}],
            "daily_readiness": [
                {"day": dec31, "score": 70},
                {"day": jan1, "score": 81},
                {"day": jan2, "score": 73},
            ],
        }
    )
    readings = provider.hrv_vs_readiness(dec31, jan2)
    assert [pd.Timestamp(day).date() for day in readings.day] == [dec31, jan1, jan2]
    assert readings.readiness.tolist() == [70, 81, 73]
    assert readings.hrv.isna().tolist() == [False, True, False]
    assert readings.hrv.dropna().tolist() == [50, 45]
    assert paired_days(readings, ["hrv", "readiness"]) == 2


def test_nonpositive_nightly_hrv_leaves_a_gap_and_never_pulls_down_the_week(load):
    days = _days(date(2026, 12, 28), date(2027, 1, 1))
    values = [42, 0, None, -1, 58]
    provider = load(
        {
            "sleep_primary": [{"day": day, "average_hrv": hrv} for day, hrv in zip(days, values, strict=True)],
            "daily_readiness": [{"day": day + timedelta(days=1), "score": 80} for day in reversed(days)],
        }
    )

    trend = provider.sleep_hrv_trend(days[0], days[-1])
    scores = provider.hrv_vs_readiness(days[1], days[-1] + timedelta(days=1))
    assert [pd.Timestamp(day).date() for day in scores.day] == [day + timedelta(days=1) for day in days]
    assert scores.readiness.tolist() == [80] * 5
    for frame in (trend, scores):
        assert frame.hrv.dropna().tolist() == [42, 58]
        assert frame.hrv.isna().tolist() == [False, True, True, True, False]
    assert [provider.sleep_session(day)["average_hrv"] for day in days] == [42, None, None, None, 58]
    weekly = provider.weekly_trends(days[0], days[-1])["hrv"]
    assert weekly[["value", "days"]].values.tolist() == [[50, 2]]


def test_api_weekly_trends_count_a_repeated_document_once():
    provider = ApiProvider("test-token")
    rows = [{"day": "2026-12-21", "score": 60}, {"day": "2026-12-21", "score": 80}]
    provider._fetch_cached = lambda endpoint, *_args, **_kwargs: rows if endpoint == "daily_sleep" else []

    sleep = provider.weekly_trends(date(2026, 12, 21), TODAY)["sleep"]

    assert sleep[["value", "days"]].values.tolist() == [[80, 1]]


def test_demo_dates_its_cards_and_leaves_out_the_running_steps():
    provider = DemoProvider()
    end = provider._end - timedelta(days=3)  # The demo has steps for this day.
    start = end - timedelta(days=30)

    scores = provider.latest_scores(end)
    weekly = provider.weekly_trends(start, end)

    assert {scores[f"{key}_day"] for key in CARDS} == {end}
    assert weekly["sleep"]["days"].sum() == weekly["hrv"]["days"].sum() == 31
    assert weekly["steps"]["days"].sum() == 30
    trend = provider.scores_trend(start, end - timedelta(days=1))
    assert (weekly["steps"]["value"] * weekly["steps"]["days"]).sum() == pytest.approx(trend["steps"].sum())


# -- The page --


def _run_overview(monkeypatch, provider, start=TODAY - timedelta(days=30), end=TODAY):
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    st.cache_data.clear()
    app = AppTest.from_file(str(OVERVIEW))
    app.session_state["start_date"], app.session_state["end_date"] = start, end
    app.run(timeout=20)
    assert not app.exception, [str(error) for error in app.exception]
    return app


def _metrics(app):
    return {metric.label: (metric.value, metric.delta, metric.proto.delta_description) for metric in app.metric}


def _coverage(app):
    return [item.value for item in app.caption if item.value.startswith("Days with data")]


class _Overview(DemoProvider):
    """Demo provider with chosen cards and scores, counting how often the scores are read."""

    def __init__(self, trend=None, scores=None):
        super().__init__()
        self._trend, self._scores, self.trend_calls = trend, scores or {}, 0

    def latest_scores(self, end_date):
        return self._scores

    def scores_trend(self, start, end):
        self.trend_calls += 1
        days = pd.to_datetime(self._trend["day"]).dt.date
        return self._trend[(days >= start) & (days <= end)]


def _two_weeks():
    rows = [(day, 80, 76, 8000) for day in _days(*PREVIOUS)]
    rows += [(day, 80, 74, 5000) for day in _days(*RECENT)]
    rows[9] = (rows[9][0], 80, None, None)
    return _scores([*rows, (TODAY, 10, 10, 100)])


def test_overview_compares_complete_weeks_with_one_read_of_the_scores(monkeypatch):
    provider = _Overview(_two_weeks())
    app = _run_overview(monkeypatch, provider)

    assert _metrics(app) == {
        "Avg Sleep Score": ("80.0", "No change", "from 80.0"),
        "Avg Readiness": ("74.0", "-2.0", "from 76.0"),
        "Avg Steps": ("5,000", "-3,000", "from 8,000"),
    }
    assert _coverage(app) == [
        "Days with data: 7 of 7, previously 7 of 7",
        "Days with data: 6 of 7, previously 7 of 7",
        "Days with data: 6 of 7, previously 7 of 7",
    ]
    assert any(
        item.value.startswith("2026-12-18 to 2026-12-24, compared with 2026-12-11 to 2026-12-17.")
        for item in app.caption
    )
    assert provider.trend_calls == 1


def test_overview_asks_for_a_longer_range_instead_of_comparing(monkeypatch):
    app = _run_overview(monkeypatch, _Overview(_two_weeks()), start=TODAY - timedelta(days=7))

    assert _metrics(app)["Avg Steps"] == ("5,000", "", "")
    assert _coverage(app)[2] == "Days with data: 6 of 7"
    assert any("Select Last 30 days or longer" in item.value for item in app.caption)


@pytest.mark.parametrize(
    ("week", "value", "coverage"),
    [
        pytest.param(RECENT, "80.0", "Days with data: 7 of 7, previously 0 of 7", id="no-earlier-week"),
        pytest.param(PREVIOUS, "N/A", "Days with data: 0 of 7, previously 7 of 7", id="no-recent-week"),
    ],
)
def test_overview_has_no_change_when_a_week_is_missing(monkeypatch, week, value, coverage):
    trend = _scores([(day, 80, 80, 8000) for day in _days(*week)])
    app = _run_overview(monkeypatch, _Overview(trend))

    assert _metrics(app)["Avg Sleep Score"] == (value, "", "")
    assert _coverage(app)[0] == coverage


def test_overview_hides_the_summary_without_scores(monkeypatch):
    app = _run_overview(monkeypatch, _Overview(_scores([])))

    assert not app.metric
    assert not _coverage(app)


def _card_dates(app):
    return [item.value for item in app.caption if item.value.startswith(("As of", "So far"))]


def test_overview_dates_only_the_older_cards_and_marks_running_totals(monkeypatch):
    values = [82, 76, 40, 600, "restored", "solid", 97.0]
    scores = dict(zip(CARDS, values)) | {f"{key}_day": TODAY for key in CARDS}
    scores["stress_summary_day"] = "2026-12-23"  # The API keeps day text.
    app = _run_overview(monkeypatch, _Overview(_two_weeks(), scores))
    assert _card_dates(app) == ["So far today", "So far today", "As of 2026-12-23"]

    # Without a summary, the card shows neither a value nor a date.
    scores["stress_summary"] = None
    app = _run_overview(monkeypatch, _Overview(_two_weeks(), scores))
    assert _card_dates(app) == ["So far today", "So far today"]


def test_overview_reports_hrv_coverage_and_fades_partial_weeks(monkeypatch):
    provider = DemoProvider()
    end = provider._end - timedelta(days=3)
    start = end - timedelta(days=30)
    provider._data["avg_hrv"][provider._idx(end) - 3] = None
    app = _run_overview(monkeypatch, provider, start, end)

    assert any(item.value.startswith("30 of 31 days have a readiness score") for item in app.caption)
    charts = [json.loads(element.proto.spec) for element in app.get("plotly_chart")]
    bars = next(chart for chart in charts if chart["layout"].get("title", {}).get("text") == "Avg Steps")["data"][0]
    days = provider.weekly_trends(start, end)["steps"]["days"].tolist()
    assert bars["marker"]["opacity"] == [1 if count == 7 else 0.45 for count in days]
    assert 0.45 in bars["marker"]["opacity"] and 1 in bars["marker"]["opacity"]


@pytest.mark.parametrize("mode", ["api", "demo"])
@pytest.mark.parametrize("days", [7, 30, 90])
def test_overview_renders_every_time_range(monkeypatch, mode, days):
    provider = DemoProvider() if mode == "demo" else ApiProvider("test-token")
    if mode == "api":
        provider._fetch = lambda *_args, **_kwargs: []
    end = provider._end if mode == "demo" else TODAY
    app = _run_overview(monkeypatch, provider, end - timedelta(days=days), end)

    assert len(app.metric) == (3 if mode == "demo" else 0)
    if mode == "demo":
        assert _coverage(app)[0] == "Days with data: 7 of 7" + (", previously 7 of 7" if days > 7 else "")


def test_partial_activity_row_keeps_a_real_zero_and_dates_the_other_total(load):
    prior = TODAY - timedelta(days=1)
    provider = load(
        {
            "daily_activity": [
                {"day": prior, "steps": 1234, "active_calories": 300},
                {"day": TODAY, "steps": 0, "active_calories": None},
            ],
            "daily_vo2_max": [{"day": prior, "vo2_max": 43}, {"day": TODAY, "vo2_max": 52}],
        }
    )
    readings = provider.latest_scores(TODAY)
    assert readings["steps"] == 0 and pd.Timestamp(readings["steps_day"]).date() == TODAY
    assert readings["active_cal"] == 300 and pd.Timestamp(readings["active_cal_day"]).date() == prior
    assert provider.latest_scores(prior)["vo2_max_pb"] == 43
