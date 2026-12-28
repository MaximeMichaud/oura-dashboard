import base64
import json
import os
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import Mock

import numpy as np
import pandas as pd
import pytest
from components.activity import following_nights, non_wear_caption, workout_minutes
from components.exports import daily_csv
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.oura_files import ExportProvider
from data.postgres_provider import PostgresProvider
from sqlalchemy import create_engine, text
from streamlit.testing.v1 import AppTest

import streamlit as st

PAGE = Path(__file__).parents[1] / "streamlit/pages/4_Activity.py"
TUESDAY = date(2026, 7, 7)
WEDNESDAY = date(2026, 7, 8)
NON_WEAR = [(7200, "2 h"), (0, "0 min"), (None, "unavailable")]


@pytest.fixture
def activity_page(monkeypatch):
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)

    def start(provider, first, last):
        page = AppTest.from_file(str(PAGE), default_timeout=20)
        page.session_state["provider"] = provider
        page.session_state["start_date"] = first
        page.session_state["end_date"] = last
        page.run()
        assert not page.exception
        return page

    return start


@pytest.fixture
def activity_pg_connection(monkeypatch):
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL is required for PostgreSQL provider tests")
    st.cache_data.clear()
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
        st.cache_data.clear()


def _api_provider(**collections):
    """Serve synthetic collections and record every request that misses the provider cache."""
    provider = ApiProvider("test-token")
    provider._fetch = Mock(side_effect=lambda endpoint, *args, **kwargs: collections.get(endpoint, []))
    return provider


def _requests(provider, endpoint):
    return [call.args[1:] for call in provider._fetch.call_args_list if call.args[0] == endpoint]


def _workout(day, start, end, **fields):
    return {"day": day, "activity": "running", "calories": 300, "start_datetime": start, "end_datetime": end, **fields}


def _night(day, hours, hrv, **fields):
    stage = hours * 1200
    return {
        "id": day,
        "day": day,
        "type": "long_sleep",
        "total_sleep_duration": hours * 3600,
        "deep_sleep_duration": stage,
        "light_sleep_duration": stage,
        "rem_sleep_duration": stage,
        "awake_time": 1800,
        "average_hrv": hrv,
        **fields,
    }


def _captions(page):
    return [caption.value for caption in page.caption]


def _breakdown(page):
    """Return the hours of each slice in the breakdown, or None when it is not drawn."""
    for chart in page.get("plotly_chart"):
        plot = json.loads(chart.proto.spec)
        if plot["layout"].get("title", {}).get("text") == "Activity Breakdown (hours)":
            (pie,) = plot["data"]
            assert all(label.endswith(" h") for label in pie["labels"])
            return dict(zip(pie["customdata"], pie["values"], strict=True))
    return None


# -- Time without the ring --


@pytest.mark.parametrize(
    ("seconds", "label"),
    [*NON_WEAR, (float("nan"), "unavailable"), (20, "under 1 min"), (2700, "45 min"), (5400, "1 h 30 min")],
)
def test_non_wear_caption_separates_zero_missing_and_short_durations(seconds, label):
    caption = non_wear_caption({"day": "2026-07-08", "non_wear_time": seconds})

    assert caption == f"Activity on 2026-07-08 · Ring not worn: {label}"


def test_non_wear_caption_needs_an_activity_record():
    assert non_wear_caption({}) is None


@pytest.mark.parametrize(("seconds", "label"), NON_WEAR)
def test_api_page_dates_non_wear_time_without_changing_the_breakdown(activity_page, seconds, label):
    record = {
        "day": "2026-07-07",
        "steps": 4000,
        "high_activity_time": 0,
        "medium_activity_time": 0,
        "low_activity_time": 0,
        "resting_time": 28800,
        "sedentary_time": 36000,
    }
    page = activity_page(
        _api_provider(daily_activity=[{**record, "non_wear_time": seconds}]),
        TUESDAY,
        WEDNESDAY,
    )

    assert f"Activity on 2026-07-07 · Ring not worn: {label}" in _captions(page)
    assert _breakdown(page) == {"High": 0, "Medium": 0, "Low": 0, "Sedentary": 10, "Rest": 8}


@pytest.mark.parametrize("source", ["api", "file", "postgres"])
def test_missing_activity_times_keep_the_recorded_hours_without_percentages(activity_page, source, request):
    row = {
        "day": "2026-07-07",
        "steps": 4500,
        "medium_activity_time": None,
        "low_activity_time": 0,
        "sedentary_time": 30,
        "resting_time": 28800,
    }
    if source == "api":
        provider = _api_provider(daily_activity=[row])
    elif source == "postgres":
        conn = request.getfixturevalue("activity_pg_connection")
        conn.exec_driver_sql(
            "CREATE TEMP TABLE daily_activity (LIKE public.daily_activity INCLUDING DEFAULTS) ON COMMIT DROP"
        )
        conn.execute(
            text(
                "INSERT INTO daily_activity (day, steps, low_activity_time, sedentary_time, resting_time) "
                "VALUES (:day, :steps, :low_activity_time, :sedentary_time, :resting_time)"
            ),
            row,
        )
        provider = PostgresProvider()
    else:
        csv = ";".join(row) + "\n" + ";".join("" if v is None else str(v) for v in row.values())
        provider = ExportProvider(
            [
                ("sleepmodel.csv", b"day;type;total_sleep_duration\n2026-07-07;long_sleep;24000"),
                ("dailyactivity.csv", csv.encode()),
            ]
        )
    latest = provider.activity_latest(WEDNESDAY)
    assert pd.isna(latest["high_h"]) and pd.isna(latest["medium_h"])
    assert latest["low_h"] == 0
    page = activity_page(provider, TUESDAY, WEDNESDAY)
    assert _breakdown(page) is None
    plots = [json.loads(p.proto.spec) for p in page.get("plotly_chart")]
    bars = next(p for p in plots if p["layout"].get("title", {}).get("text") == "Recorded Activity Time (hours)")
    data = bars["data"][0]
    assert data["type"] == "bar"
    assert data["y"] == ["Low", "Sedentary", "Rest"]
    assert data["x"] == pytest.approx([0, 30 / 3600, 8])
    assert data["text"] == ["0 min", "under 1 min", "8 h"]
    assert "Missing durations: High, Medium. Percentages need all five durations." in _captions(page)


def test_activity_with_just_steps_cannot_draw_a_breakdown(activity_page):
    page = activity_page(_api_provider(daily_activity=[{"day": "2026-07-07", "steps": 5000}]), TUESDAY, WEDNESDAY)
    assert _breakdown(page) is None
    assert "No activity durations were reported for this day." in _captions(page)


@pytest.mark.parametrize("recorded_zero", [False, True])
def test_a_day_without_the_ring_is_still_explained(activity_page, recorded_zero):
    record = {"day": "2026-07-08", "steps": 0, "non_wear_time": 86400}
    if recorded_zero:
        record["low_activity_time"] = record["resting_time"] = 0
    page = activity_page(_api_provider(daily_activity=[record]), TUESDAY, WEDNESDAY)

    assert _breakdown(page) is None
    assert "No activity durations were reported for this day." not in _captions(page)
    assert not any("Missing durations:" in entry for entry in _captions(page))
    assert "Activity on 2026-07-08 · Ring not worn: 24 h" in _captions(page)


def test_demo_dates_the_record_behind_the_cards():
    provider = DemoProvider()
    latest = provider.activity_latest(provider._end)

    # Demo history stops the day before it is generated.
    assert latest["day"] == provider._end - timedelta(days=1)
    assert latest["non_wear_time"] > 0
    zero = provider.activity_latest(provider._start)
    assert (zero["day"], zero["non_wear_time"]) == (provider._start, 0)


@pytest.mark.parametrize(("seconds", "label"), NON_WEAR)
def test_postgres_dates_non_wear_time(activity_pg_connection, seconds, label):
    activity_pg_connection.exec_driver_sql("""
        CREATE TEMP TABLE daily_activity (
            day date, score int, active_calories int, total_calories int, steps int, equivalent_walking_distance int,
            high_activity_time int, medium_activity_time int, low_activity_time int, sedentary_time int,
            resting_time int, non_wear_time int, average_met_minutes real,
            contributors_meet_daily_targets int, contributors_move_every_hour int, contributors_recovery_time int,
            contributors_stay_active int, contributors_training_frequency int, contributors_training_volume int,
            target_calories int, target_meters int
        ) ON COMMIT DROP
    """)
    activity_pg_connection.execute(
        text("""
        INSERT INTO daily_activity (day, resting_time, sedentary_time, non_wear_time)
        VALUES ('2026-07-06', 60, 60, 60), ('2026-07-07', 28800, 36000, :seconds)
    """),
        {"seconds": seconds},
    )

    latest = PostgresProvider().activity_latest(WEDNESDAY)

    assert non_wear_caption(latest) == f"Activity on 2026-07-07 · Ring not worn: {label}"
    assert (float(latest["resting_h"]), float(latest["sedentary_h"])) == (8, 10)
    assert all(pd.isna(latest[key]) for key in ("high_h", "medium_h", "low_h"))


# -- Workout days and the following night --


def test_two_workouts_share_one_row_with_the_next_dated_night():
    workouts = pd.DataFrame(
        [
            _workout("2026-07-07", "2026-07-07T07:00:00-04:00", "2026-07-07T07:30:00-04:00"),
            _workout("2026-07-07", "2026-07-07T18:00:00-04:00", "2026-07-07T19:00:00-04:00"),
            _workout("2026-07-09", "2026-07-09T18:00:00-04:00", "2026-07-09T18:45:00-04:00"),
        ]
    )
    # Friday is missing. Saturday must not stand in for the night after Thursday's workout.
    stages = pd.DataFrame(
        {"day": ["2026-07-07", "2026-07-08", "2026-07-11"], "deep": 1.0, "light": [3.0, 4.0, 5.0], "rem": 2.0}
    )
    hrv = pd.DataFrame({"day": ["2026-07-07", "2026-07-08", "2026-07-11"], "hrv": [30, 42, 60]})

    pairs = following_nights(workouts, stages, hrv)

    assert pairs["day"].dt.date.tolist() == [date(2026, 7, 9), TUESDAY]
    assert pairs["duration_min"].tolist() == [45, 90]
    assert pairs["night"].tolist() == ["Night unavailable", "2026-07-08"]
    assert pairs["sleep_h"].isna().tolist() == [True, False] and pairs["sleep_h"].iloc[1] == 7
    assert pairs["hrv_ms"].isna().tolist() == [True, False] and pairs["hrv_ms"].iloc[1] == 42


@pytest.mark.parametrize(
    ("stage", "hrv", "sleep_missing", "hrv_missing"),
    [(2.0, None, False, True), (0.0, 42, True, False), (None, 42, True, False)],
)
def test_a_recorded_night_keeps_its_date_when_one_measurement_is_missing(stage, hrv, sleep_missing, hrv_missing):
    workouts = pd.DataFrame([_workout(TUESDAY, "2026-07-07T07:00:00Z", "2026-07-07T08:00:00Z")])
    stages = pd.DataFrame({"day": [WEDNESDAY], "deep": [stage], "light": [stage], "rem": [stage]})

    (pair,) = following_nights(workouts, stages, pd.DataFrame({"day": [WEDNESDAY], "hrv": [hrv]})).to_dict("records")

    assert pair["night"] == "2026-07-08"
    assert (pd.isna(pair["sleep_h"]), pd.isna(pair["hrv_ms"])) == (sleep_missing, hrv_missing)


def test_no_sleep_in_the_window_leaves_every_night_unavailable():
    workouts = pd.DataFrame([_workout(TUESDAY, "2026-07-07T07:00:00Z", "2026-07-07T08:00:00Z")])

    # The API provider returns a frame without columns when it has no sleep breakdown.
    pairs = following_nights(workouts, pd.DataFrame(), pd.DataFrame(columns=["day", "hrv"]))

    assert pairs["night"].tolist() == ["Night unavailable"]
    assert pairs[["sleep_h", "hrv_ms"]].isna().all(axis=None)


def test_workout_minutes_accept_mixed_offsets_and_keep_unknown_totals_unknown():
    workouts = pd.DataFrame(
        [
            _workout("2026-10-31", "2026-10-31T10:00:00-04:00", "2026-10-31T10:30:00-04:00"),
            _workout("2026-11-01", "2026-11-01T01:50:00.500-04:00", "2026-11-01T01:10:00.500-05:00"),
            _workout("2026-11-02", "2026-11-02T10:00:00-05:00", "2026-11-02T11:00:00-05:00"),
            _workout("2026-11-02", "2026-11-02T18:00:00-05:00", None),
        ]
    )

    minutes = workout_minutes(workouts)

    assert minutes["duration_min"].iloc[:2].tolist() == [30, 20]
    assert pd.isna(minutes["duration_min"].iloc[2])


def test_workout_day_counts_each_elapsed_minute_once_even_during_a_clock_change():
    raw = [
        _workout("2026-07-07", "2026-07-07T09:05:00-04:00", "2026-07-07T10:00:00-04:00"),
        _workout("2026-07-07", "2026-07-07T09:00:00-04:00", "2026-07-07T10:00:00-04:00"),
        _workout("2026-07-07", "2026-07-07T09:12:00-04:00", "2026-07-07T09:15:00-04:00"),
        _workout("2026-07-07", "2026-07-07T09:50:00-04:00", "2026-07-07T10:10:00-04:00"),
        _workout("2026-07-07", "2026-07-07T15:00:00Z", "2026-07-07T15:20:30Z"),
        _workout("2026-11-01", "2026-11-01T01:50:00-04:00", "2026-11-01T01:10:00-05:00"),
        _workout("2026-11-01", "2026-11-01T06:00:00Z", "2026-11-01T06:20:00Z"),
    ]
    for rows in (raw, raw[::-1]):
        workouts = pd.DataFrame(rows)
        assert workout_minutes(workouts)["duration_min"].tolist() == [90.5, 30]
        assert following_nights(workouts, pd.DataFrame(), pd.DataFrame())["duration_min"].tolist() == [30, 90.5]


@pytest.mark.parametrize("finish", ["2026-07-07T12:59:59Z", "invalid", None])
def test_bad_workout_times_leave_the_daily_total_unknown_without_losing_the_night(finish):
    workouts = pd.DataFrame(
        [
            _workout(TUESDAY, "2026-07-07T07:00:00Z", "2026-07-07T08:00:00Z"),
            _workout(TUESDAY, "2026-07-07T13:00:00Z", finish),
        ]
    )
    result = following_nights(workouts, pd.DataFrame([{"day": WEDNESDAY, "total_sleep": 25200}]), pd.DataFrame())
    assert pd.isna(result.iloc[0].duration_min)
    assert result.iloc[0].sleep_h == 7


def test_api_keeps_last_version_of_each_workout_without_merging_anonymous_sessions():
    first = _workout("2026-07-07", "2026-07-07T12:00:00Z", "2026-07-07T12:30:00Z", id="morning")
    corrected = {**first, "end_datetime": "2026-07-07T12:10:00Z", "calories": 90}
    other = _workout("2026-07-07", "2026-07-07T13:00:00Z", "2026-07-07T13:30:00Z", calories=70)
    provider = _api_provider(workout=[first, other, corrected, {**other, "calories": 80}])
    workouts = provider.workouts(TUESDAY, WEDNESDAY)
    assert sorted(workouts["calories"]) == [70, 80, 90]
    assert workout_minutes(workouts)["duration_min"].tolist() == [40]


def test_workout_table_uses_selected_zone_without_changing_oura_day(activity_page, activity_pg_connection):
    activity_pg_connection.exec_driver_sql("""
        CREATE TEMP TABLE workout ON COMMIT DROP AS
        SELECT day, activity, calories, distance, start_datetime, end_datetime, intensity, source
        FROM public.workout WITH NO DATA;
        INSERT INTO workout (day, activity, start_datetime, end_datetime) VALUES
            ('2026-10-28', 'walking', '2026-10-29 03:30Z', '2026-10-29 04:15Z');
    """)
    day = date(2026, 10, 28)
    page = activity_page(PostgresProvider(), day, day)
    page.session_state["user_timezone"] = "America/Toronto"
    page.run()
    assert not page.exception
    row = page.dataframe[0].value.iloc[0]
    assert str(row.day)[:10] == "2026-10-28"
    assert row.start_datetime == "2026-10-28 23:30:00-04:00"
    assert row.end_datetime == "2026-10-29 00:15:00-04:00"


def test_workout_display_keeps_both_offsets_and_reports_empty_duration(activity_page):
    first, last = date(2026, 11, 1), date(2026, 11, 2)
    provider = _api_provider(
        workout=[
            _workout(str(first), "2026-11-01T01:50:00-04:00", "2026-11-01T01:10:00-05:00"),
            _workout(str(last), "2026-11-02T01:50:00-05:00", None),
        ]
    )
    page = activity_page(provider, first, last)
    page.session_state["user_timezone"] = "America/Toronto"
    page.toggle[0].set_value(True).run()
    assert not page.exception
    workouts = page.dataframe[0].value
    assert workouts.iloc[1].start_datetime == "2026-11-01 01:50:00-04:00"
    assert workouts.iloc[1].end_datetime == "2026-11-01 01:10:00-05:00"
    assert pd.isna(workouts.iloc[0].end_datetime)
    minutes = page.dataframe[1].value["duration_min"]
    assert pd.isna(minutes.iloc[0]) and minutes.iloc[1] == 20
    assert any("Workout duration is unavailable" in item.value for item in page.caption)


@pytest.mark.parametrize("readings,expected", [([None], None), ([75, None], None), ([0], 0), ([75, 15], 90)])
def test_workout_calories_require_a_measurement_for_each_workout(activity_page, readings, expected):
    provider = _api_provider(
        daily_activity=[{"day": TUESDAY.isoformat(), "steps": 300}],
        workout=[
            _workout(TUESDAY.isoformat(), f"2026-07-07T1{i}:00:00Z", f"2026-07-07T1{i}:30:00Z", calories=value)
            for i, value in enumerate(readings)
        ],
    )
    page = activity_page(provider, TUESDAY, TUESDAY)
    plots = [json.loads(chart.proto.spec) for chart in page.get("plotly_chart")]
    calories = [plot for plot in plots if plot["layout"].get("title", {}).get("text") == "Workout Calories"]
    assert bool(calories) == (expected is not None)
    assert any("Workout calories are unavailable" in item.value for item in page.caption) == (expected is None)
    if expected is not None:
        values = calories[0]["data"][0]["y"]
        if isinstance(values, dict):
            values = np.frombuffer(base64.b64decode(values["bdata"]), dtype=values["dtype"])
        assert list(values) == [expected]


@pytest.mark.parametrize("source", ["api", "files", "database"])
@pytest.mark.parametrize("include_named", [True, False])
def test_workout_types_count_even_unlabelled_sessions(activity_page, request, source, include_named):
    day = TUESDAY.isoformat()
    rows = [
        _workout(day, f"{day}T1{i}:00:00Z", f"{day}T1{i}:30:00Z", id=str(i), activity=activity)
        for i, activity in enumerate((None, "   ", "brisk_walk" if include_named else None))
    ]
    if source == "api":
        if not include_named:
            for row in rows:
                row.pop("activity")
        provider = _api_provider(workout=rows)
    elif source == "files":
        header = "id;day;activity;start_datetime;end_datetime;calories\n"
        body = "".join(
            f"{r['id']};{day};{r['activity'] or ''};{r['start_datetime']};{r['end_datetime']};{r['calories']}\n"
            for r in rows
        )
        provider = ExportProvider(
            [
                ("sleepmodel.csv", f"day;type;total_sleep_duration\n{day};long_sleep;25200\n".encode()),
                ("workout.csv", (header + body).encode()),
            ]
        )
    else:
        connection = request.getfixturevalue("activity_pg_connection")
        connection.execute(text("CREATE TEMP TABLE workout (LIKE public.workout) ON COMMIT DROP"))
        connection.execute(
            text(
                "INSERT INTO workout (id, day, activity, start_datetime, end_datetime, calories) "
                "VALUES (:id, :day, :activity, :start_datetime, :end_datetime, :calories)"
            ),
            rows,
        )
        provider = PostgresProvider()
    page = activity_page(provider, TUESDAY, TUESDAY)
    plots = [json.loads(chart.proto.spec) for chart in page.get("plotly_chart")]
    [types] = [plot for plot in plots if plot["layout"].get("title", {}).get("text") == "Workout Types"]
    pie = types["data"][0]
    expected = {"Unknown": 2, "Brisk Walk": 1} if include_named else {"Unknown": 3}
    assert dict(zip(pie["labels"], pie["values"], strict=True)) == {
        f"{name} · {count}": count for name, count in expected.items()
    }
    assert page.dataframe[0].value["activity"].value_counts().to_dict() == expected


def test_api_comparison_costs_nothing_until_enabled_then_one_request(activity_page):
    provider = _api_provider(
        daily_activity=[{"day": "2026-11-02", "steps": 8000}],
        workout=[
            _workout("2026-10-31", "2026-10-31T10:00:00-04:00", "2026-10-31T10:30:00-04:00"),
            _workout("2026-11-01", "2026-11-01T10:00:00-05:00", "2026-11-01T10:45:00-05:00"),
            _workout("2026-11-02", "2026-11-02T10:00:00-05:00", "2026-11-02T11:00:00-05:00"),
        ],
        sleep=[
            _night("2026-11-01", 6, 35),
            _night("2026-11-03", 8, 50),
            _night("2026-11-02", 1, 90, id="nap", type="late_nap"),
        ],
    )
    first, last = date(2026, 10, 27), date(2026, 11, 2)

    page = activity_page(provider, first, last)
    assert len(page.dataframe) == 1
    assert _requests(provider, "sleep") == []

    page.toggle[0].set_value(True).run()
    assert not page.exception
    assert _requests(provider, "sleep") == [(date(2026, 11, 1), date(2026, 11, 3))]
    pairs = page.dataframe[1].value
    assert pairs["night"].tolist() == ["2026-11-03", "Night unavailable", "2026-11-01"]
    assert pairs["duration_min"].tolist() == [60, 45, 30]
    assert pairs["sleep_h"].dropna().tolist() == [8, 6]
    assert pairs["hrv_ms"].dropna().tolist() == [50, 35]

    page.toggle[0].set_value(False).run()
    assert len(page.dataframe) == 1
    assert len(_requests(provider, "sleep")) == 1


def test_postgres_workouts_keep_the_next_night_when_its_hrv_is_missing(activity_pg_connection):
    activity_pg_connection.exec_driver_sql("""
        CREATE TEMP TABLE workout ON COMMIT DROP AS
        SELECT day, activity, calories, distance, start_datetime, end_datetime, intensity, source
        FROM public.workout WITH NO DATA;
        INSERT INTO workout (day, activity, start_datetime, end_datetime) VALUES
            ('2026-07-07', 'walking', '2026-07-07 12:00Z', '2026-07-07 12:50Z'),
            ('2026-07-08', 'walking', '2026-07-08 12:00Z', '2026-07-08 12:30Z');
        CREATE TEMP TABLE sleep_primary ON COMMIT DROP AS
        SELECT day, total_sleep, deep_sleep, light_sleep, rem_sleep, awake_time, average_hrv
        FROM public.sleep_primary WITH NO DATA;
        INSERT INTO sleep_primary (day, total_sleep, average_hrv) VALUES
            ('2026-07-08', 27000, 44), ('2026-07-09', 25200, 0);
    """)
    provider = PostgresProvider()
    nights = WEDNESDAY, WEDNESDAY + timedelta(days=1)
    pairs = following_nights(
        provider.workouts(TUESDAY, WEDNESDAY),
        provider.sleep_duration_breakdown(*nights),
        provider.sleep_hrv_trend(*nights),
    )
    assert pairs["night"].tolist() == ["2026-07-09", "2026-07-08"]
    assert pairs["duration_min"].tolist() == [30, 50]
    assert pairs["sleep_h"].tolist() == [7, 7.5]
    assert pairs["hrv_ms"].dropna().tolist() == [44]
    assert pd.isna(pairs.iloc[0].hrv_ms)


def test_postgres_comparison_adds_two_range_queries_only_when_enabled(monkeypatch, activity_page):
    st.cache_data.clear()
    queries = []

    def query_df(sql, params=None):
        queries.append((sql, params))
        if "FROM workout" in sql:
            start = pd.Timestamp("2026-07-07 12:00", tz="UTC")
            return pd.DataFrame([_workout(TUESDAY, start, start + pd.Timedelta(minutes=50), distance=5000.0)])
        if "average_hrv" in sql and " AS hrv" in sql:
            return pd.DataFrame({"day": [WEDNESDAY], "hrv": [44.0]})
        if "FROM sleep_primary" in sql:
            return pd.DataFrame({"day": [WEDNESDAY], "deep": [1.5], "light": [4.0], "rem": [2.0], "awake": [0.5]})
        return pd.DataFrame()

    monkeypatch.setattr("data.postgres_provider.query_df", query_df)

    page = activity_page(PostgresProvider(), TUESDAY, WEDNESDAY)
    assert not [sql for sql, _ in queries if "sleep" in sql]

    page.toggle[0].set_value(True).run()
    assert not page.exception
    nights = [params for sql, params in queries if "sleep" in sql]
    assert nights == [{"start": WEDNESDAY, "end": WEDNESDAY}] * 2
    (pair,) = page.dataframe[1].value.to_dict("records")
    assert (pair["night"], pair["duration_min"], pair["sleep_h"], pair["hrv_ms"]) == ("2026-07-08", 50, 7.5, 44)
    st.cache_data.clear()


def test_demo_comparison_matches_the_nights_of_the_sleep_page(activity_page, monkeypatch):
    provider = DemoProvider()
    first, last = provider._end - timedelta(days=90), provider._end
    # The demo ends yesterday in the generator's timezone. Use the same day on the page.
    monkeypatch.setattr("components.sidebar._today_in_timezone", lambda zone: last)
    page = activity_page(provider, first, last)
    page.toggle[0].set_value(True).run()
    assert not page.exception

    pairs = page.dataframe[1].value
    recorded = set(provider.available_nights(first, last))
    assert len(pairs) == provider.workouts(first, last)["day"].nunique()
    for pair in pairs.to_dict("records"):
        night = pair["day"].date() + timedelta(days=1)
        if night not in recorded:
            assert pair["night"] == "Night unavailable"
            assert pd.isna(pair["sleep_h"]) and pd.isna(pair["hrv_ms"])
            continue
        phases = provider.sleep_phases_pie(night)
        assert pair["night"] == night.isoformat()
        assert pair["sleep_h"] == pytest.approx(sum(phases[phase] for phase in ("deep", "light", "rem")) / 60)
        assert pair["hrv_ms"] == provider.sleep_session(night)["average_hrv"]


def test_page_without_workouts_offers_no_comparison(activity_page):
    page = activity_page(_api_provider(), TUESDAY, WEDNESDAY)

    assert not page.toggle
    assert "No workout data available for this period." in [info.value for info in page.info]
    assert not any("Ring not worn" in caption for caption in _captions(page))


@pytest.mark.parametrize("days", [7, 30])
def test_demo_workouts_do_not_depend_on_the_selected_range(days):
    provider = DemoProvider()
    end = provider._end
    history = provider.workouts(end - timedelta(days=90), end)
    start = end - timedelta(days=days)

    recent = provider.workouts(start, end)

    assert not recent.empty
    expected = history[history["day"] >= start]
    pd.testing.assert_frame_equal(recent.reset_index(drop=True), expected.reset_index(drop=True))


# -- Daily export --


@pytest.mark.parametrize("days", [7, 30])
def test_page_exports_the_trend_already_on_screen(monkeypatch, activity_page, days):
    export = Mock()
    monkeypatch.setattr("components.exports.download_daily_csv", export)
    provider = DemoProvider()
    first, last = provider._end - timedelta(days=days), provider._end
    trend = Mock(wraps=provider.activity_trend)
    monkeypatch.setattr(provider, "activity_trend", trend)

    activity_page(provider, first, last)

    export.assert_called_once()
    trend.assert_called_once_with(first, last)
    frame, name, columns = export.call_args.args
    assert name == "activity"
    assert columns == ("day", "steps", "active_calories", "total_calories", "distance_km", "score")
    pd.testing.assert_frame_equal(frame, provider.activity_trend(first, last))
    assert set(columns) <= set(frame.columns)


def test_api_export_leaves_missing_values_blank_and_keeps_zeros():
    days = [
        {"day": "2026-07-07", "steps": 0},
        {"day": "2026-07-08", "steps": 9000, "active_calories": 0, "equivalent_walking_distance": 0, "score": 80},
    ]
    provider = _api_provider(daily_activity=days)
    columns = ("day", "steps", "active_calories", "distance_km", "score")

    rows = daily_csv(provider.activity_trend(TUESDAY, WEDNESDAY), columns).decode().splitlines()

    assert rows == [",".join(columns), "2026-07-07,0,,,", "2026-07-08,9000,0,0,80"]
    assert provider.activity_latest(TUESDAY)["distance_km"] is None
    assert provider.activity_latest(WEDNESDAY)["distance_km"] == 0


@pytest.mark.parametrize("first", [TUESDAY, WEDNESDAY])
def test_today_workout_has_no_following_night_yet(monkeypatch, activity_page, first):
    monkeypatch.setattr("components.sidebar._today_in_timezone", lambda zone: WEDNESDAY)
    provider = _api_provider(
        daily_activity=[{"day": str(WEDNESDAY), "steps": 250}],
        workout=[_workout(str(WEDNESDAY), "2026-07-08T10:00:00Z", "2026-07-08T10:45:00Z")],
    )
    page = activity_page(provider, first, WEDNESDAY)
    assert "So far today" in _captions(page)
    page.toggle[0].set_value(True).run()
    assert not page.exception
    assert _requests(provider, "sleep") == []
    assert page.dataframe[1].value["night"].tolist() == ["Not yet"]
    assert page.dataframe[1].value[["sleep_h", "hrv_ms"]].isna().all().all()


def test_new_year_workouts_only_request_the_night_that_has_arrived(monkeypatch, activity_page):
    today = date(2027, 1, 1)
    monkeypatch.setattr("components.sidebar._today_in_timezone", lambda zone: today)
    provider = _api_provider(
        workout=[
            _workout("2026-12-31", "2026-12-31T23:40:00-05:00", "2027-01-01T00:10:00-05:00"),
            _workout("2027-01-01", "2027-01-01T12:00:00-05:00", "2027-01-01T13:00:00-05:00"),
        ],
        sleep=[_night("2027-01-01", 7, 47)],
    )
    page = activity_page(provider, date(2026, 12, 1), today)
    assert not _requests(provider, "sleep")
    page.toggle[0].set_value(True).run()
    assert not page.exception
    assert _requests(provider, "sleep") == [(today, today)]
    pairs = page.dataframe[1].value
    assert pairs["night"].tolist() == ["Not yet", "2027-01-01"]
    assert pairs["duration_min"].tolist() == [60, 30]
    assert pairs.iloc[0][["sleep_h", "hrv_ms"]].isna().all()
    assert pairs.iloc[1][["sleep_h", "hrv_ms"]].tolist() == [7, 47]


def test_demo_includes_two_workouts_on_a_single_day():
    provider = DemoProvider()
    end = provider._end
    sessions = provider.workouts(end - timedelta(days=7), end)
    total = workout_minutes(sessions)
    assert len(sessions) > len(total)
    assert 80 in total["duration_min"].values


@pytest.mark.parametrize("source", ["api", "files", "postgres"])
@pytest.mark.parametrize("hourly", [85, 72, 0])
def test_activity_cards_and_factors_keep_their_dates(activity_page, source, hourly, request):
    """A later day without contributors must not hide the last measured set or fill it from other days."""
    from data.oura_files import ExportProvider
    from oura_ingest.endpoints.activity import _transform

    monday = "2026-07-06"
    records = [
        {"day": monday, "steps": 15, "score": 81, "contributors": {"recovery_time": 98}, "active_calories": 73},
        {
            "day": str(TUESDAY),
            "steps": 3000,
            "score": 0,
            "equivalent_walking_distance": 1425,
            "total_calories": 2000,
            "contributors": {"move_every_hour": hourly},
        },
        {"day": str(WEDNESDAY), "steps": 0, "non_wear_time": 300, "total_calories": 0, "contributors": None},
        {"day": "2026-07-09", "score": 88, "steps": 4567, "contributors": {"move_every_hour": 100}},
    ]
    if source == "postgres":
        db = request.getfixturevalue("activity_pg_connection")
        db.exec_driver_sql("CREATE TEMP TABLE daily_activity (LIKE public.daily_activity INCLUDING ALL) ON COMMIT DROP")
        for record in records:
            row = _transform(record)
            columns, values = ", ".join(row), ", ".join(":" + k for k in row)
            db.execute(text(f"INSERT INTO daily_activity ({columns}) VALUES ({values})"), row)
        provider = PostgresProvider()
    elif source == "files":
        fields = (
            "day",
            "steps",
            "score",
            "equivalent_walking_distance",
            "active_calories",
            "total_calories",
            "non_wear_time",
            "contributors",
        )
        rows = [";".join(fields)]
        for record in records:
            rows.append(
                ";".join(json.dumps(record.get(f)) if f == "contributors" else str(record.get(f, "")) for f in fields)
            )
        provider = ExportProvider(
            [
                ("sleepmodel.csv", b"day;type;total_sleep_duration\n2026-07-08;long_sleep;25200"),
                ("dailyactivity.csv", "\n".join(rows).encode()),
            ]
        )
    else:
        provider = _api_provider(daily_activity=records)

    assert not provider.activity_latest(date(2026, 7, 5))
    latest = provider.activity_latest(WEDNESDAY)
    assert (str(latest["day"]), latest["non_wear_time"]) == (str(WEDNESDAY), 300)
    for key, day, expected in [
        ("active_calories", monday, 73),
        ("score", monday, 81),
        ("steps", str(WEDNESDAY), 0),
        ("total_calories", str(WEDNESDAY), 0),
        ("distance_km", str(TUESDAY), 1.425),
    ]:
        assert latest[key] == expected and pd.Timestamp(latest[key + "_day"]).date().isoformat() == day
    assert pd.Timestamp(latest["contributors_day"]).date() == TUESDAY
    assert latest["Move Hourly"] == hourly and pd.isna(latest["Recovery Time"])
    app = activity_page(provider, TUESDAY, WEDNESDAY)
    charts = [json.loads(c.proto.spec) for c in app.get("plotly_chart")]
    (chart,) = [p for p in charts if p["layout"].get("title", {}).get("text") == "Activity Contributors"]
    assert chart["data"][0]["y"] == ["Move Hourly"] and chart["data"][0]["x"] == [hourly]
    assert _captions(app).count(f"Latest measurement: {TUESDAY}") == 2
    assert _captions(app).count(f"Latest measurement: {monday}") == 2
    assert _breakdown(app) is None


def test_the_demo_does_not_display_a_future_activity_when_the_date_precedes_the_history():
    provider = DemoProvider()
    assert provider.activity_latest(provider._start - timedelta(days=1)) == {}
