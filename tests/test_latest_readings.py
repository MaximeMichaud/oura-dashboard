"""Latest cards: a day without a value must not hide the last usable one, and each value keeps its own day."""

import json
import os
from collections import Counter
from datetime import date, timedelta
from pathlib import Path

import pandas as pd
import pytest
from data import providers
from data.api_provider import _HISTORY_START, ApiProvider
from data.demo_provider import DemoProvider
from data.postgres_provider import PostgresProvider
from sqlalchemy import create_engine, text
from streamlit.testing.v1 import AppTest

import streamlit as st

PAGES = Path(__file__).parents[1] / "streamlit/pages"
TODAY = date.today() - timedelta(days=5)  # Inside the demo history, with later days to leave out.
YESTERDAY, BEFORE, TOMORROW = (TODAY + timedelta(days=offset) for offset in (-1, -2, 1))

READINESS = {
    "Activity Balance": "activity_balance",
    "Body Temp": "body_temperature",
    "HRV Balance": "hrv_balance",
    "Prev Day Activity": "previous_day_activity",
    "Previous Night": "previous_night",
    "Recovery Index": "recovery_index",
    "Resting HR": "resting_heart_rate",
    "Sleep Balance": "sleep_balance",
    "Sleep Regularity": "sleep_regularity",
}
RESILIENCE = {"Sleep Recovery": "sleep_recovery", "Daytime Recovery": "daytime_recovery", "Stress": "stress"}

# Database columns and the demo series that hold the same readings.
SERIES = {
    "daily_sleep": {"score": "sleep_score"},
    "daily_readiness": {
        "score": "readiness_score",
        "temperature_deviation": "temp_deviation",
        "contributors_activity_balance": "act_balance_c",
        "contributors_body_temperature": "body_temp_c",
        "contributors_hrv_balance": "hrv_balance_c",
        "contributors_previous_day_activity": "prev_day_c",
        "contributors_previous_night": "prev_night_c",
        "contributors_recovery_index": "recovery_idx_c",
        "contributors_resting_heart_rate": "resting_hr_c",
        "contributors_sleep_balance": "sleep_balance_c",
        "contributors_sleep_regularity": "sleep_reg_c",
    },
    "daily_stress": {
        "day_summary": "stress_summary",
        "stress_high": "stress_high",
        "recovery_high": "recovery_high",
    },
    "daily_resilience": {
        "level": "resilience_level",
        "contributors_sleep_recovery": "res_sleep_recovery",
        "contributors_daytime_recovery": "res_daytime_recovery",
        "contributors_stress": "res_stress",
    },
    "daily_spo2": {"spo2_percentage_average": "spo2", "breathing_disturbance_index": "bdi"},
    "daily_vo2_max": {"vo2_max": "vo2_max"},
}


def _demo(rows):
    """The demo has a row for every day, so a day left out of rows is a day without values."""
    provider = DemoProvider()
    for table, columns in SERIES.items():
        for column, series in columns.items():
            missing = None if column in ("day_summary", "level") else float("nan")
            values = [missing] * provider._days
            for row in rows.get(table, []):
                value = row.get(column)
                # Only Oura reports an unmeasured night as 0 and a missing summary as empty text.
                if value not in (None, "") and (column, value) != ("spo2_percentage_average", 0):
                    values[provider._idx(row["day"])] = value
            provider._data[series] = values
    return provider


def _api_record(table, row):
    record = {"day": str(row["day"])}
    for column, value in row.items():
        if column.startswith("contributors_"):
            record.setdefault("contributors", {})[column.removeprefix("contributors_")] = value
        elif column == "spo2_percentage_average":
            record["spo2_percentage"] = None if value is None else {"average": value}
        elif column != "day":
            record[column] = value
    return record


def _api(rows):
    payloads = {
        "vO2_max" if table == "daily_vo2_max" else table: [_api_record(table, row) for row in records]
        for table, records in rows.items()
    }
    provider = ApiProvider("test-token")
    provider.calls = Counter()

    def fetch(endpoint, start=None, end=None, **_kwargs):
        provider.calls[endpoint, start] += 1
        # Newest first, so that the result cannot depend on the order of the response.
        return [row for row in reversed(payloads.get(endpoint, [])) if str(start) <= row["day"] <= str(end)]

    provider._fetch = fetch
    return provider


@pytest.fixture
def pg_connection(monkeypatch):
    """Run the provider queries against transaction-local copies of the real tables."""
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


@pytest.fixture(params=["demo", "api", "postgres"])
def load(request):
    """Return a loader that serves the same readings through each of the three sources."""

    def from_postgres(rows):
        connection = request.getfixturevalue("pg_connection")
        for table in SERIES:
            connection.execute(
                text(f"CREATE TEMP TABLE {table} (LIKE public.{table} INCLUDING DEFAULTS) ON COMMIT DROP")
            )
            for row in rows.get(table, []):
                values = ", ".join(f":{name}" for name in row)
                connection.execute(text(f"INSERT INTO {table} ({', '.join(row)}) VALUES ({values})"), row)
        return PostgresProvider()

    st.cache_data.clear()
    yield {"demo": _demo, "api": _api, "postgres": from_postgres}[request.param]
    st.cache_data.clear()


def _dated(readings, *keys):
    """Values and days as plain Python objects, whatever the source returns."""
    result = {}
    for key in keys:
        value, day = readings.get(key), readings.get(f"{key}_day")
        result[key] = (None if pd.isna(value) else value, None if pd.isna(day) else pd.Timestamp(day).date())
    return result


def _contributors(readings, names):
    day = readings.get("contributors_day")
    values = {name: None if pd.isna(readings.get(name)) else readings[name] for name in names}
    return values, None if pd.isna(day) else pd.Timestamp(day).date()


def _contributor_columns(fields, value):
    return {f"contributors_{field}": value for field in fields.values()}


# -- The three sources --


@pytest.mark.parametrize(
    ("table", "column", "key", "last", "empty"),
    [
        ("daily_sleep", "score", "sleep_score", 82, None),
        ("daily_readiness", "score", "readiness_score", 76, None),
        ("daily_resilience", "level", "resilience_level", "solid", None),
        ("daily_stress", "day_summary", "stress_summary", "restored", None),
        ("daily_stress", "day_summary", "stress_summary", "restored", ""),
        ("daily_spo2", "spo2_percentage_average", "spo2", 97, None),
        ("daily_spo2", "spo2_percentage_average", "spo2", 97, 0),
        ("daily_vo2_max", "vo2_max", "vo2_max", 44, None),
    ],
)
def test_a_day_without_a_value_does_not_hide_the_last_one(load, table, column, key, last, empty):
    other = "normal" if column == "day_summary" else "strong" if column == "level" else last + 1
    provider = load(
        {
            table: [
                {"day": BEFORE, column: other},
                {"day": YESTERDAY, column: last},
                {"day": TODAY, column: empty},
                {"day": TOMORROW, column: other},
            ]
        }
    )

    assert _dated(provider.latest_scores(TODAY), key) == {key: (last, YESTERDAY)}
    # The value of the day itself wins as soon as there is one.
    assert _dated(provider.latest_scores(TOMORROW), key) == {key: (other, TOMORROW)}


def test_scores_never_recorded_stay_undated(load):
    keys = ["sleep_score", "readiness_score", "resilience_level", "stress_summary", "spo2", "vo2_max"]
    provider = load(
        {"daily_sleep": [{"day": TODAY, "score": None}], "daily_vo2_max": [{"day": TOMORROW, "vo2_max": 44}]}
    )

    assert _dated(provider.latest_scores(TODAY), *keys) == dict.fromkeys(keys, (None, None))


def test_readiness_dates_score_temperature_and_contributors_separately(load):
    provider = load(
        {
            "daily_readiness": [
                {"day": BEFORE, "score": 76, "temperature_deviation": 0.5, **_contributor_columns(READINESS, 60)},
                {"day": YESTERDAY, "score": None, "temperature_deviation": 0.0},
                {"day": TODAY, "score": None, "contributors_hrv_balance": 80, "contributors_sleep_balance": 0},
            ]
        }
    )

    latest = provider.readiness_latest(TODAY)

    # A deviation of 0 is a reading, and so is a contributor at 0.
    assert _dated(latest, "score", "temperature_deviation") == {
        "score": (76, BEFORE),
        "temperature_deviation": (0, YESTERDAY),
    }
    # Contributors describe one day together, without borrowing the missing ones from an older day.
    expected = dict.fromkeys(READINESS) | {"HRV Balance": 80, "Sleep Balance": 0}
    assert _contributors(latest, READINESS) == (expected, TODAY)


def test_resilience_dates_level_and_contributors_separately(load):
    provider = load(
        {
            "daily_resilience": [
                {"day": YESTERDAY, "level": "solid", **_contributor_columns(RESILIENCE, 50)},
                {"day": TODAY, "level": None, "contributors_stress": 0},
            ]
        }
    )

    latest = provider.resilience_latest(TODAY)

    assert _dated(latest, "level") == {"level": ("solid", YESTERDAY)}
    assert _contributors(latest, RESILIENCE) == ({"Sleep Recovery": None, "Daytime Recovery": None, "Stress": 0}, TODAY)
    values, day = _contributors(provider.resilience_latest(YESTERDAY), RESILIENCE)
    assert (set(values.values()), day) == ({50}, YESTERDAY)


def test_stress_durations_keep_a_real_zero_and_skip_a_missing_value(load):
    provider = load(
        {
            "daily_stress": [
                {"day": YESTERDAY, "stress_high": 5400, "recovery_high": 1800},
                {"day": TODAY, "stress_high": 0, "recovery_high": None},
            ]
        }
    )

    assert _dated(provider.stress_latest(TODAY), "stress_high", "recovery_high") == {
        "stress_high": (0, TODAY),
        "recovery_high": (1800, YESTERDAY),
    }


def test_breathing_disturbance_keeps_its_own_day(load):
    provider = load(
        {
            "daily_spo2": [
                {"day": BEFORE, "spo2_percentage_average": 96, "breathing_disturbance_index": 4},
                {"day": YESTERDAY, "spo2_percentage_average": 97, "breathing_disturbance_index": None},
                {"day": TODAY, "spo2_percentage_average": 0, "breathing_disturbance_index": 0},
            ]
        }
    )

    assert _dated(provider.spo2_latest(YESTERDAY), "bdi") == {"bdi": (4, BEFORE)}
    assert _dated(provider.spo2_latest(TODAY), "bdi") == {"bdi": (0, TODAY)}
    # The newest night has no measurement, which is not a saturation of 0%.
    assert pd.isna(provider.spo2_latest(TODAY)["spo2"])


def test_detail_cards_without_any_record_stay_empty(load):
    provider = load({})

    for method in ("readiness_latest", "stress_latest", "resilience_latest", "spo2_latest"):
        assert all(pd.isna(value) for value in getattr(provider, method)(TODAY).values()), method


def test_demo_shows_no_reading_before_its_history():
    provider = DemoProvider()
    end = provider._start - timedelta(days=1)

    scores = provider.latest_scores(end)
    assert scores["vo2_max_pb"] is None
    assert set(scores.values()) == {None}
    for method in ("readiness_latest", "stress_latest", "resilience_latest", "spo2_latest"):
        assert set(getattr(provider, method)(end).values()) == {None}


# -- The pages --


def _run(monkeypatch, page, provider):
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    app = AppTest.from_file(str(PAGES / page))
    app.session_state["start_date"], app.session_state["end_date"] = TODAY - timedelta(days=7), TODAY
    app.run(timeout=20)
    assert not app.exception, [str(error) for error in app.exception]
    return app


def _captions(column):
    return [item.value.removeprefix("Latest measurement: ") for item in column.caption if "Latest" in item.value]


def _card(app, title):
    """Displayed value of a stat card with the date written in the same column."""
    column = next(col for col in app.columns if any(f">{title}</div>" in item.value for item in col.markdown))
    html = next(item.value for item in column.markdown if f">{title}</div>" in item.value)
    return html.split("font-weight:bold;", 1)[1].split(">", 1)[1].split("</div>", 1)[0], *_captions(column)


def _bars(app, title):
    """Bars of a chart by name, with the dates written in the same column."""
    for column in app.columns:
        for element in column.get("plotly_chart"):
            spec = json.loads(element.proto.spec)
            if spec["layout"].get("title", {}).get("text") == title:
                return list(spec["data"][0]["y"]), _captions(column)
    return None


def test_body_keeps_yesterdays_readings_next_to_todays_indicators(monkeypatch, load):
    provider = load(
        {
            "daily_spo2": [
                {"day": YESTERDAY, "spo2_percentage_average": 97, "breathing_disturbance_index": 4},
                {"day": TODAY, "spo2_percentage_average": 0, "breathing_disturbance_index": 2},
            ],
            "daily_stress": [
                {"day": YESTERDAY, "day_summary": "restored", "stress_high": 5400, "recovery_high": 1800},
                {"day": TODAY, "day_summary": "", "stress_high": 0, "recovery_high": 0},
            ],
            "daily_resilience": [
                {"day": YESTERDAY, "level": "solid", **_contributor_columns(RESILIENCE, 50)},
                {"day": TODAY, "level": None, **_contributor_columns(RESILIENCE, 70)},
            ],
            "daily_vo2_max": [{"day": BEFORE, "vo2_max": 44}, {"day": TODAY, "vo2_max": None}],
        }
    )

    app = _run(monkeypatch, "5_Body.py", provider)

    assert _card(app, "SpO2 Average")[0].startswith("97") and _card(app, "SpO2 Average")[1:] == (str(YESTERDAY),)
    assert _card(app, "Breathing Disturbance Index") == ("2 /100",)
    assert _card(app, "Stress Summary") == ("Restored", str(YESTERDAY))
    assert _card(app, "Stress Duration") == ("0 min",)
    assert _bars(app, "Stress vs Recovery (hours)") == (["Stress", "Recovery"], [])
    assert _card(app, "Resilience Level") == ("Solid", str(YESTERDAY))
    assert _card(app, "VO2 Max") == ("44.0 mL/kg/min", str(BEFORE))
    assert _card(app, "Personal Best") == ("44.0 mL/kg/min",)


def test_body_compares_stress_and_recovery_from_one_day_only(monkeypatch, load):
    provider = load(
        {
            "daily_stress": [
                {"day": BEFORE, "stress_high": 5400, "recovery_high": 1800},
                {"day": YESTERDAY, "stress_high": None, "recovery_high": 0},
                {"day": TODAY, "day_summary": "normal"},
            ]
        }
    )

    app = _run(monkeypatch, "5_Body.py", provider)

    assert _card(app, "Stress Summary") == ("Normal",)
    assert _card(app, "Stress Duration") == ("90 min", str(BEFORE))
    assert _bars(app, "Stress vs Recovery (hours)") == (["Recovery"], [str(YESTERDAY)])


def test_overview_and_body_agree_on_the_last_usable_values(monkeypatch, load):
    provider = load(
        {
            "daily_spo2": [
                {"day": YESTERDAY, "spo2_percentage_average": 97},
                {"day": TODAY, "spo2_percentage_average": 0},
            ],
            "daily_stress": [{"day": YESTERDAY, "day_summary": "restored"}, {"day": TODAY, "day_summary": None}],
            "daily_resilience": [{"day": YESTERDAY, "level": "solid"}, {"day": TODAY, "level": None}],
        }
    )

    overview, body = (_run(monkeypatch, page, provider) for page in ("1_Overview.py", "5_Body.py"))

    for overview_title, body_title in [
        ("SpO2", "SpO2 Average"),
        ("Stress", "Stress Summary"),
        ("Resilience", "Resilience Level"),
    ]:
        assert _card(overview, overview_title)[0] == _card(body, body_title)[0] != "N/A"


def test_readiness_page_dates_older_readings_only(monkeypatch, load):
    provider = load(
        {
            "daily_readiness": [
                {"day": BEFORE, "score": 76, "temperature_deviation": 0.5, **_contributor_columns(READINESS, 60)},
                {"day": YESTERDAY, "score": None, "temperature_deviation": None, "contributors_hrv_balance": 80},
                {"day": TODAY, "score": None, "temperature_deviation": 0.0},
            ]
        }
    )

    app = _run(monkeypatch, "3_Readiness.py", provider)

    gauge = next(col for col in app.columns if any("Readiness Score" in item.value for item in col.markdown))
    assert json.loads(gauge.get("plotly_chart")[0].proto.spec)["data"][0]["value"] == 76
    assert _captions(gauge) == [str(BEFORE)]
    assert _card(app, "Temperature Deviation") == ("0.00 °C",)
    assert _bars(app, "Contributors (points)") == (["HRV Balance"], [str(YESTERDAY)])
    assert any(item.value.startswith("1 of 9 contributors available.") for item in app.caption)


def test_readiness_page_without_any_value_says_so(monkeypatch, load):
    app = _run(monkeypatch, "3_Readiness.py", load({"daily_readiness": [{"day": TODAY, "score": None}]}))

    assert [item.value for item in app.info] == ["No readiness data available."]
    assert not _captions(app)


def test_api_pages_read_each_history_once(monkeypatch):
    provider = _api({"daily_stress": [{"day": TODAY, "day_summary": "normal"}]})

    for page in ("1_Overview.py", "3_Readiness.py", "5_Body.py"):
        _run(monkeypatch, page, provider)

    history = {endpoint: calls for (endpoint, start), calls in provider.calls.items() if start == _HISTORY_START}
    assert {"daily_spo2", "daily_stress", "daily_resilience", "daily_readiness", "vO2_max"} <= history.keys()
    assert set(history.values()) == {1}
