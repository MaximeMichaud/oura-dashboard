"""Cross-provider guarantees for the demo, comparisons and filtered downloads."""

import json
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import Mock

import pandas as pd
import pytest
from components.comparisons import correlation, steps_and_sleep
from components.exports import daily_csv, night_json
from data import providers
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from streamlit.testing.v1 import AppTest

ROOT = Path(__file__).parents[1] / "streamlit"


def test_download_uses_iso_days_and_only_requested_numeric_fields():
    frame = pd.DataFrame(
        [
            {"day": "2026-01-03", "score": None, "steps": 0, "note": "private"},
            {"day": None, "score": 95},
            {"day": "2026-01-01", "score": 40},
            {"day": "2026-01-01", "score": 73, "steps": "=invalid"},
        ]
    )
    data = daily_csv(frame, ("day", "steps", "score", "missing"))
    assert data == b"day,steps,score,missing\n2026-01-01,,73,\n2026-01-03,0,,\n"
    assert list(frame.columns) == ["day", "score", "steps", "note"]


@pytest.mark.parametrize("score", [0, 81, None])
def test_night_summary_never_borrows_another_score_or_includes_raw_data(score):
    sessions = {"id": "private", "average_hrv": float("nan"), "total_sleep": 25200, "heart_rate": {"items": [59]}}
    days = pd.DataFrame({"Date": ["2026-01-03", "2026-01-02"], "Score": [91, score]})
    raw = night_json(date(2026, 1, 2), sessions, days)
    summary = json.loads(raw)
    assert summary["day"] == "2026-01-02"
    assert summary["sleep_score"] == score
    assert summary["primary_sleep"]["average_hrv_ms"] is None
    assert summary["primary_sleep"]["total_sleep_seconds"] == 25200
    assert "private" not in raw and "items" not in raw and "NaN" not in raw
    assert json.loads(night_json(date(2026, 1, 4), sessions, days))["sleep_score"] is None


def test_selected_night_export_excludes_the_nap_and_keeps_one_daily_score():
    night = date(2026, 1, 2)
    api = ApiProvider("sample")
    records = {
        "sleep": [
            {"day": night.isoformat(), "type": "late_nap", "total_sleep_duration": 1800},
            {"day": night.isoformat(), "type": "long_sleep", "total_sleep_duration": 25_200},
        ],
        "daily_sleep": [{"day": night.isoformat(), "score": 82}],
    }
    api._fetch_cached = lambda endpoint, *_: records[endpoint]
    summary = json.loads(night_json(night, api.sleep_session(night), api.sleep_contributors_table(night, night)))
    assert set(summary) == {"day", "sleep_score", "primary_sleep"}
    assert summary["day"] == night.isoformat() and summary["sleep_score"] == 82
    assert summary["primary_sleep"]["total_sleep_seconds"] == 25_200
    assert "sleep_score" not in summary["primary_sleep"]


def test_missing_api_measurements_stay_blank():
    provider = ApiProvider("sample")
    records = {
        "daily_activity": [{"day": "2026-01-02", "steps": 0}],
        "daily_sleep": [{"day": "2026-01-02", "contributors": None}],
        "daily_readiness": [{"day": "2026-01-02", "contributors": None}],
        "sleep": [{"day": "2026-01-02", "type": "long_sleep", "total_sleep_duration": 19800}],
    }
    provider._fetch_cached = lambda endpoint, *_: records[endpoint]
    day = date(2026, 1, 2)
    trend = provider.scores_trend(day, day)
    assert daily_csv(trend, ("day", "sleep_score", "readiness_score", "steps")).endswith(b"2026-01-02,,,0\n")
    assert pd.isna(provider.readiness_contributors_trend(day, day).iloc[0]["Previous Night"])
    stages = provider.sleep_duration_breakdown(day, day).iloc[0]
    assert pd.isna(stages["deep"]) and stages["total_sleep"] == 19800


def test_sleep_without_main_session_still_shows_daily_scores_and_naps(monkeypatch):
    provider = ApiProvider("sample")
    data = {
        "sleep": [{"day": "2026-04-02", "type": "late_nap"}],
        "daily_sleep": [{"day": "2026-04-02", "score": 82}],
    }
    provider._fetch_cached = lambda endpoint, *_: data[endpoint]
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    # Use the app entrypoint so Streamlit can resolve the destination of the page link.
    page = AppTest.from_file(str(ROOT / "app.py"))
    page.session_state["user_timezone"] = "America/Toronto"
    page.session_state["start_date"] = date(2026, 4, 1)
    page.session_state["end_date"] = date(2026, 4, 2)
    page.run(timeout=10).switch_page("pages/2_Sleep.py").run(timeout=10)
    assert not page.exception
    assert "Overview" in page.info[0].value
    assert page.dataframe[0].value["Score"].tolist() == [82]
    assert "Nap Frequency" in page.get("plotly_chart")[0].proto.spec
    assert not page.selectbox


def test_demo_matches_phases_samples_and_time_in_bed():
    provider = DemoProvider()
    assert provider.sleep_session(provider._end) is None
    for night in provider.available_nights(provider._start, provider._end):
        session = provider.sleep_session(night)
        seconds = sum(session[key] for key in ("deep_sleep", "light_sleep", "rem_sleep"))
        duration = pd.Timestamp(session["bedtime_end"]) - pd.Timestamp(session["bedtime_start"])
        assert seconds == session["total_sleep"]
        assert seconds + session["awake_time"] == duration.total_seconds() == len(session["sleep_phase_5_min"]) * 300
        assert min(session["heart_rate"]["items"]) == session["lowest_heart_rate"]


@pytest.mark.parametrize("unavailable", [True, False])
def test_compose_demo_never_falls_back_to_personal_data(monkeypatch, unavailable):
    monkeypatch.setenv("OURA_DEMO_ONLY", "true")
    monkeypatch.setenv("POSTGRES_HOST", "demo-db")
    monkeypatch.setenv("POSTGRES_DB", "oura_demo")
    monkeypatch.setenv("OURA_TOKEN", "sample")
    connect = Mock(side_effect=RuntimeError("offline") if unavailable else None)
    monkeypatch.setattr("data.postgres_provider.PostgresProvider.test_connection", connect)
    app = AppTest.from_string(
        "from data.providers import get_provider, show_provider_sidebar\nget_provider()\nshow_provider_sidebar()"
    ).run()
    assert not app.exception and not app.text_input
    connect.assert_called_once()
    if unavailable:
        assert "sample database" in app.error[0].value
        assert "provider" not in app.session_state
    else:
        assert app.session_state["provider_mode"] == "demo"
        assert "Synthetic" in app.caption[0].value


def test_step_pairs_skip_holes_and_preserve_zero():
    days = [date(2026, 6, 1) + timedelta(days=i) for i in range(4)]
    trend = pd.DataFrame({"day": days, "steps": [5500, None, 0, 4600], "sleep_score": [None, 60, 80, 75]})
    pairs = steps_and_sleep(trend)
    assert pairs["day"].dt.date.tolist() == [days[1], days[3]]
    assert pairs["steps"].tolist() == [5500, 0]
    assert pairs["sleep_score"].tolist() == [60, 75]
    assert "hidden" in correlation(pairs, "steps", "sleep_score")


def test_a_missing_date_breaks_step_pairs_even_when_rows_are_adjacent():
    trend = pd.DataFrame(
        {
            "day": ["2027-01-03", "2026-12-31", "2027-01-01"],
            "steps": [300, 0, 12000],
            "sleep_score": [72, 66, 84],
        }
    )
    pairs = steps_and_sleep(trend)
    assert pairs["day"].dt.date.tolist() == [date(2027, 1, 1)]
    assert pairs["steps"].tolist() == [0]
    assert pairs["sleep_score"].tolist() == [84]


def test_pearson_needs_five_pairs_and_uses_the_actual_values_instead_of_ranks():
    pairs = pd.DataFrame({"steps": range(5), "score": [50, 51, 52, 53, 70]})
    assert "hidden" in correlation(pairs.iloc[:4], "steps", "score")
    # The ranks are identical, but the last score is much further from its neighbours.
    assert "Pearson r = +0.80" in correlation(pairs, "steps", "score")
    pairs["score"] = [50, 51, 52, 51, 49.999]
    assert correlation(pairs, "steps", "score") == "Pearson r = 0.00."


def test_correlation_requires_variation():
    pairs = pd.DataFrame({"hrv": range(25, 31)})
    pairs["readiness"] = 2 * pairs["hrv"]
    assert "+1.00" in correlation(pairs, "hrv", "readiness")
    pairs["readiness"] = 75
    assert "undefined" in correlation(pairs, "hrv", "readiness")


def test_newer_nap_with_no_end_never_changes_the_selected_main_night():
    from components.sleep import episode_caption

    day = date(2026, 6, 1)
    provider = ApiProvider("sample")
    provider._fetch_cached = lambda *_: [
        {"day": day.isoformat(), "type": "late_nap", "bedtime_start": "2026-06-01T18:00:00Z"},
        {"day": day.isoformat(), "type": "long_sleep", "bedtime_start": "2026-05-31T23:00:00-04:00"},
        {"day": day.isoformat(), "type": "rest", "bedtime_start": "2026-06-01T20:00:00Z"},
    ]
    episode = provider.latest_sleep_episode(day, day)
    assert "Nap · 2026-06-01 14:00 EDT · end unknown" in episode_caption(episode, "America/Toronto")
    assert provider.available_nights(day, day) == [day]
    assert provider.sleep_session(day)["bedtime_start"] == "2026-05-31T23:00:00-04:00"


@pytest.mark.parametrize("score", [None, 0, 82])
def test_score_only_sleep_navigation_does_not_promise_missing_scores(monkeypatch, score):
    provider = DemoProvider()
    provider.sleep_contributors_table = lambda *_: pd.DataFrame({"Date": ["2026-01-22"], "Score": [score]})
    provider.available_nights = lambda *_: []
    provider.nap_frequency = lambda *_: pd.DataFrame()
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    page = AppTest.from_file(str(ROOT / "app.py"))
    page.session_state["provider_mode"] = "demo"
    page.query_params.update(tz="Asia/Tokyo")
    page.run(timeout=15)
    next(box for box in page.sidebar.selectbox if box.label == "Time Range").select("Last 7 days").run()
    page.switch_page("pages/2_Sleep.py").run(timeout=15)
    assert not page.exception
    links = [button for button in page.button if button.label == "View scores in Overview"]
    if score is None:
        assert not links
        assert any("No sleep data available" in item.value for item in page.info)
    else:
        assert len(links) == 1
        previous_start = page.session_state["start_date"]
        links[0].click().run(timeout=15)
        assert any(title.value == "Overview" for title in page.title)
        assert not page.exception and page.session_state["start_date"] == previous_start
        assert page.query_params == {"tz": "Asia/Tokyo"}
        assert page.session_state["user_timezone"] == "Asia/Tokyo"


@pytest.mark.parametrize(
    ("page", "name", "expected"),
    [
        ("2_Sleep", "sleep", "deep_sleep,efficiency,latency,rem_sleep,restfulness,timing,total_sleep"),
        (
            "3_Readiness",
            "readiness",
            "activity_balance,body_temperature,hrv_balance,previous_day_activity,"
            "previous_night,recovery_index,resting_heart_rate,sleep_balance,sleep_regularity",
        ),
    ],
)
def test_contributor_csv_labels_identify_scores_not_units(monkeypatch, page, name, expected):
    monkeypatch.setattr(providers, "get_provider", DemoProvider)
    export = Mock()
    monkeypatch.setattr("components.exports.download_daily_csv", export)
    app = AppTest.from_file(str(ROOT / f"pages/{page}.py")).run(timeout=15)
    assert not app.exception
    [(frame, filename, fields)] = [call.args for call in export.call_args_list if call.args[1] == name]
    assert filename == name
    assert fields == ("day", "score", *(f"{key}_score" for key in expected.split(",")))
    assert frame[list(fields)].notna().all().all()
