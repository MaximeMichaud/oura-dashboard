"""Oura may accept a token and still refuse some collections, or all of them, with HTTP 403.

A simulated Oura answers below requests with fabricated readings. A refusal stays apart from a missing
reading on every page and every rerun, and nothing from the response reaches the page or the logs.
"""

import json
import logging
from datetime import date, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit

import pytest
import requests
from components import sidebar, year_report
from data import api_provider, demo_provider, providers
from data.api_provider import ApiProvider
from streamlit.testing.v1 import AppTest

ROOT = Path(__file__).parents[1] / "streamlit"
HOME = "app.py"
PAGES = [HOME, *(f"pages/{page.name}" for page in sorted((ROOT / "pages").glob("*.py")))]
TODAY = date(2026, 5, 20)
DAYS = [TODAY - timedelta(days=n) for n in range(70)]
RESPONSE_MARKER = "PRIVATE-RESPONSE"
TOKEN = "PRIVATE-TOKEN"
SETTINGS = (
    "OURA_TOKEN",
    "OURA_CLIENT_ID",
    "OURA_CLIENT_SECRET",
    "OURA_REFRESH_TOKEN",
    "OURA_ACCESS_TOKEN",
    "OURA_ACCESS_TOKEN_EXPIRES_AT",
    "OURA_REDIRECT_URI",
    "OURA_OAUTH_SCOPES",
    "OURA_DEMO_ONLY",
    "OURA_SAMPLE_DATA",
    "POSTGRES_HOST",
    "POSTGRES_DB",
)


def _daily(**fields):
    return [{"day": str(day), "id": f"r{day}", **fields} for day in DAYS]


def _at(day, clock):
    return f"{day}T{clock}:00-04:00"


COLLECTIONS = {
    "sleep": [
        {
            "id": f"n{day}",
            "day": str(day),
            "type": "long_sleep",
            "total_sleep_duration": 25200,
            "deep_sleep_duration": 5400,
            "light_sleep_duration": 14400,
            "rem_sleep_duration": 5400,
            "awake_time": 1800,
            "average_hrv": 52,
            "lowest_heart_rate": 48,
            "efficiency": 93,
            "latency": 600,
            "average_breath": 14.5,
            "bedtime_start": _at(day - timedelta(days=1), "23:00"),
            "bedtime_end": _at(day, "06:30"),
        }
        for day in DAYS
    ],
    "daily_sleep": _daily(score=81, contributors={"deep_sleep": 77}),
    "sleep_time": _daily(optimal_bedtime={"start_offset": -3600, "end_offset": 0}),
    "daily_readiness": _daily(score=79, temperature_deviation=0.1, contributors={"hrv_balance": 70}),
    "daily_activity": _daily(score=74, steps=6200, active_calories=400, total_calories=2300, target_calories=450),
    "workout": [
        {
            "id": f"w{day}",
            "day": str(day),
            "activity": "running",
            "calories": 300,
            "distance": 5000,
            "start_datetime": _at(day, "12:00"),
            "end_datetime": _at(day, "12:30"),
        }
        for day in DAYS[::2]
    ],
    "daily_spo2": _daily(spo2_percentage={"average": 97.1}, breathing_disturbance_index=3),
    "daily_stress": _daily(stress_high=3600, recovery_high=7200, day_summary="normal"),
    "daily_resilience": _daily(level="solid", contributors={"stress": 60}),
    "daily_cardiovascular_age": _daily(vascular_age=38, pulse_wave_velocity=6.4),
    "vO2_max": _daily(vo2_max=44),
    "heartrate": [{"timestamp": _at(TODAY, "09:00"), "bpm": 61, "source": "awake"}],
    "session": _daily(
        type="breathing", mood="good", start_datetime=_at(TODAY, "08:00"), end_datetime=_at(TODAY, "08:10")
    ),
    "tag": [],
    "enhanced_tag": [
        {"start_time": _at(day, "20:00"), "start_day": str(day), "end_day": None, "custom_name": "Late meal"}
        for day in DAYS[3:30:3]
    ],
    "rest_mode_period": [{"start_day": str(DAYS[9]), "end_day": str(DAYS[8]), "episodes": []}],
    "ring_battery_level": [{"timestamp": _at(TODAY, "09:00"), "level": 66, "charging": False, "in_charger": False}],
    "ring_configuration": [{"id": "ring", "hardware_type": "gen4", "firmware_version": "9.9", "size": 9}],
    "personal_info": {"id": "person", "age": 40, "height": 1.7, "weight": 70, "biological_sex": "female"},
}
EVERYTHING = frozenset(COLLECTIONS)


class FakeOura:
    """Answer from COLLECTIONS except for the refused names. No request leaves the process."""

    def __init__(self):
        self.refused = frozenset()
        self.status = 403
        self.empty = False
        self.rejects_others = False
        self.accepted_token = None
        self.calls = []

    def send(self, request, **_kwargs):
        url = urlsplit(request.url)
        assert url.hostname == "api.ouraring.com", f"unexpected request to {url.hostname}"
        endpoint, query = url.path.rsplit("/", 1)[1], parse_qs(url.query)
        self.calls.append(endpoint)
        response = requests.Response()
        response.request, response.url = request, request.url
        trusted = self.accepted_token and request.headers["Authorization"] == f"Bearer {self.accepted_token}"
        if endpoint in self.refused and not trusted:
            response.status_code = self.status
            response._content = json.dumps({"detail": RESPONSE_MARKER}).encode()
            return response
        if self.rejects_others:
            response.status_code = 401
            response._content = json.dumps({"detail": RESPONSE_MARKER}).encode()
            return response
        response.status_code = 200
        body = COLLECTIONS[endpoint]
        if endpoint != "personal_info":
            low, high = query.get("start_date", [""])[0], query.get("end_date", ["9999"])[0]
            rows = [row for row in body if low <= row.get("day", row.get("start_day", TODAY.isoformat())) <= high]
            body = {"data": [] if self.empty else rows, "next_token": None}
        response._content = json.dumps(body).encode()
        return response


@pytest.fixture(autouse=True)
def oura(monkeypatch):
    for name in SETTINGS:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("OURA_TOKEN", TOKEN)
    monkeypatch.setattr(sidebar, "_today_in_timezone", lambda _zone, _now=None: TODAY)
    monkeypatch.setattr(year_report, "_today_in_timezone", sidebar._today_in_timezone)
    monkeypatch.setattr(demo_provider.DemoProvider, "__init__", Mock(side_effect=AssertionError("invented data")))
    api = FakeOura()
    monkeypatch.setattr(requests.Session, "send", lambda _session, request, **kwargs: api.send(request, **kwargs))
    return api


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    """No test may log a trace, the response or the token. Streamlit's loggers do not reach caplog."""
    logged = []
    handle = logging.Logger.callHandlers

    def record(logger, entry):
        logged.append(logging.Formatter().format(entry))
        handle(logger, entry)

    monkeypatch.setattr(logging.Logger, "callHandlers", record)
    yield
    logged = "\n".join(logged)
    assert not [private for private in (RESPONSE_MARKER, TOKEN, "Traceback") if private in logged]


def _open(page, **state):
    app = AppTest.from_file(str(ROOT / HOME), default_timeout=30)
    for key, value in state.items():
        app.session_state[key] = value
    if page != HOME:
        app.switch_page(page)
    return _checked(app.run())


def _checked(app):
    """The page is still this page: no trace, no private text, no other source, no forced reconnection."""
    assert not app.exception
    sent = "".join(str(element.proto) for element in [*app.main, *app.sidebar])
    assert RESPONSE_MARKER not in sent and TOKEN not in sent and "api.ouraring.com" not in sent
    assert app.session_state["provider_mode"] == "api"
    assert [title.value for title in app.main.title] != ["Connect your Oura Ring"]
    return app


def _notices(app, kind):
    return [alert.value for alert in getattr(app, kind) if alert.value.startswith("Oura ")]


def _content(app):
    """Chart titles, subheaders and metric labels that show readings."""
    titles = {
        (json.loads(chart.proto.spec)["layout"].get("title") or {}).get("text") for chart in app.get("plotly_chart")
    }
    return titles | {metric.label for metric in app.metric if metric.value not in ("N/A", "0")}


def _button(app, label):
    return next((button for button in app.main.button if button.label == label), None)


@pytest.mark.parametrize(
    ("page", "refused", "named", "kept", "gone"),
    [
        ("1_Overview", {"daily_spo2"}, "SpO2", "Scores & Steps Trend", "SpO2 Trend"),
        ("1_Overview", {"sleep"}, "sleep sessions", "Scores & Steps Trend", "Sleep Duration Breakdown (hours)"),
        ("2_Sleep", {"sleep_time"}, "bedtime recommendations", "HRV Trend", None),
        ("2_Sleep", {"daily_sleep"}, "sleep scores", "HRV Trend", None),
        ("4_Activity", {"workout"}, "workouts", "Steps Trend", "Workout Types"),
        ("4_Activity", {"daily_activity"}, "daily activity", "Workout Types", "Steps Trend"),
        ("5_Body", {"daily_spo2"}, "SpO2", "Stress vs Recovery Trend (hours)", "SpO2 Trend"),
        (
            "5_Body",
            {"daily_stress", "daily_resilience"},
            "stress and resilience",
            "SpO2 Trend",
            "Stress vs Recovery Trend (hours)",
        ),
        (
            "5_Body",
            {"daily_cardiovascular_age", "vO2_max", "daily_spo2"},
            "SpO2, cardiovascular age and VO2 max",
            "Stress vs Recovery Trend (hours)",
            "VO2 Max Trend",
        ),
        ("7_Context", {"session"}, "sessions", "Tags", "Sessions"),
        ("7_Context", {"tag", "enhanced_tag"}, "tags", "Sessions", "Tags"),
        ("7_Context", {"rest_mode_period"}, "rest mode", "Sessions", "Rest Mode Periods"),
        ("8_Ring", {"ring_battery_level"}, "ring battery", "Hardware", "Battery Level"),
        ("8_Ring", {"ring_configuration"}, "ring configuration", "Battery Level", "Hardware"),
        ("8_Ring", {"personal_info"}, "profile", "Battery Level", "Age"),
    ],
)
def test_other_collections_stay_beside_a_notice_that_survives_reruns(oura, page, refused, named, kept, gone):
    page = f"pages/{page}.py"
    allowed = _open(page)
    assert {kept, gone} - {None} <= _content(allowed)
    assert not _notices(allowed, "warning") and not _notices(allowed, "error")

    oura.refused, oura.calls = frozenset(refused), []
    app = _open(page)
    for _ in range(2):
        (notice,) = _notices(app, "warning")
        assert notice.startswith(f"Oura refused access to **{named}**. ") and "membership" not in notice
        assert "not that nothing was recorded. Other readings are not affected." in notice
        assert not _notices(app, "error"), "a later answer must correct the first refusal"
        order = [element.type for element in app.main if element.type in ("warning", "title")]
        assert order[0] == "warning", "the notice comes before the title"
        assert kept in _content(app) and gone not in _content(app)
        first_run = list(oura.calls)
        assert all(first_run.count(name) == 1 for name in refused), "one request is enough to learn of a refusal"
        _checked(app.run())
        assert oura.calls == first_run


@pytest.mark.parametrize("page", PAGES)
def test_a_connection_without_any_access_explains_what_to_correct(oura, page):
    oura.refused = EVERYTHING
    app = _open(page)
    first_run = list(oura.calls)
    assert first_run and len(first_run) == len(set(first_run))
    for _ in range(2):
        (notice,) = _notices(app, "error")
        assert notice.startswith("Oura accepted this connection but refused everything requested so far: **")
        assert "Other readings" not in notice
        for step in (
            "membership is active",
            "not that nothing was recorded",
            "Connect your Oura Ring",
            "docs/setup.md#authorize-oura",
        ):
            assert step in notice
        assert f"`{providers.DEFAULT_SCOPES}`" in notice
        assert not _notices(app, "warning") and _button(app, "Check access again")
        assert not app.get("plotly_chart") and not app.dataframe
        _checked(app.run())
        assert oura.calls == first_run


@pytest.mark.parametrize("page", PAGES)
def test_missing_readings_are_never_called_a_refusal(oura, page):
    oura.empty = True
    app = _open(page)
    assert oura.calls
    assert not _notices(app, "warning") and not _notices(app, "error") and not _button(app, "Check access again")


def test_refused_workouts_never_turn_into_nights_without_a_workout(oura):
    app = _open(HOME, night_comparison="Workouts")
    assert any("After a workout" in text.value for text in app.markdown)

    oura.refused = frozenset({"workout"})
    app = _open(HOME, night_comparison="Workouts")
    for _ in range(2):
        assert "**workouts**" in _notices(app, "warning")[0]
        assert any("Could not load workouts and daily activity" in alert.value for alert in app.warning)
        shown = [text.value for text in [*app.markdown, *app.caption]]
        assert not any("No workout logged" in text for text in shown)
        assert "Latest night" in app.subheader[0].value
        _checked(app.run())
    app.segmented_control(key="night_comparison").set_value("Weekends").run()
    assert not _notices(_checked(app), "warning"), "the notice only covers what this view asked for"
    assert app.get("plotly_chart")


def test_refused_scores_are_unavailable_rather_than_pending(oura):
    oura.refused = frozenset({"daily_sleep", "daily_readiness", "daily_activity"})
    app = _open(HOME, check_scores=True)
    assert {metric.value for metric in app.metric} == {"Unavailable"}
    assert _notices(app, "warning")


@pytest.mark.parametrize("refused", ["daily_sleep", "daily_readiness", "daily_activity"])
def test_one_refused_score_leaves_both_authorized_scores_available(oura, refused):
    oura.refused = {refused}
    expected = {"Sleep": "81", "Readiness": "79", "Activity": "74"}
    expected[{"daily_sleep": "Sleep", "daily_readiness": "Readiness", "daily_activity": "Activity"}[refused]] = (
        "Unavailable"
    )
    app = _open(HOME, check_scores=True)
    for _ in range(2):
        assert {metric.label: metric.value for metric in app.metric} == expected
        assert _notices(app, "warning")
        assert not any("Check your connection" in item.value for item in app.warning)
        _checked(app.run())
    assert oura.calls.count(refused) == 1


@pytest.mark.parametrize(
    "refused",
    [{"daily_sleep"}, {"daily_readiness"}, {"daily_activity"}, {"daily_sleep", "daily_readiness", "daily_activity"}],
)
def test_optional_refusals_leave_the_sleep_year_downloadable(oura, refused, monkeypatch):
    oura.refused = refused
    render = Mock(wraps=year_report.render_year)
    monkeypatch.setattr(year_report, "render_year", render)
    app = _open(HOME, sleep_year=True, sleep_year_daily=True)
    assert _notices(app, "warning")
    assert not any("Could not prepare" in item.value for item in app.warning)
    (nights,) = render.call_args.args
    assert len(nights) == len(DAYS)
    assert nights[-1]["sleep"] == 25200
    for endpoint, field, value in (
        ("daily_sleep", "sleepScore", 81),
        ("daily_readiness", "readiness", 79),
        ("daily_activity", "steps", 6200),
    ):
        assert nights[-1][field] == (None if endpoint in refused else value)
        assert oura.calls.count(endpoint) == 1


@pytest.mark.parametrize(
    ("endpoint", "label", "fields"),
    [
        ("daily_sleep", "sleep scores", ",79,74,6200"),
        ("daily_readiness", "readiness", "81,,74,6200"),
        ("daily_activity", "activity and steps", "81,79,,"),
    ],
)
def test_daily_csv_explains_a_refusal_and_keeps_authorized_columns(oura, monkeypatch, endpoint, label, fields):
    oura.refused = {endpoint}
    send = Mock()
    monkeypatch.setattr("components.exports._send_file", send)
    app = _open(HOME, daily_export=True, daily_period="Previous 7 days")
    app.multiselect(key="daily_columns").set_value(
        ["sleep_score", "readiness_score", "activity_score", "steps", "sleep_seconds"]
    ).run()
    assert any(f"Oura declined access to {label}" in message.value for message in app.warning)
    send.assert_not_called()
    _checked(app.button(key="daily_save").click().run())
    data = send.call_args.kwargs["data"]
    assert data["name"] == "oura-daily-2026-05-13-2026-05-19.csv"
    assert data["report"].splitlines() == [
        "day,sleep_score,readiness_score,activity_score,steps,sleep_seconds",
        *(f"2026-05-{day},{fields},25200" for day in range(13, 20)),
    ]
    assert oura.calls.count(endpoint) == 1


@pytest.mark.parametrize(
    ("endpoint", "label", "last"),
    [
        ("daily_stress", "stress and recovery", "97.1,,,25200"),
        ("daily_spo2", "overnight SpO₂", ",7200,3600,25200"),
    ],
)
def test_daily_picker_keeps_the_other_columns_when_an_optional_reading_is_refused(
    oura, monkeypatch, endpoint, label, last
):
    oura.refused = {endpoint}
    send = Mock()
    monkeypatch.setattr("components.exports._send_file", send)
    app = _open(HOME, daily_export=True, daily_period="Previous 7 days")
    choice = app.multiselect(key="daily_columns")
    assert choice.value == ["sleep_seconds", "hrv_ms", "steps"]
    fields = ["spo2_average_percent", "recovery_high_seconds", "stress_high_seconds", "sleep_seconds"]
    choice.set_value(fields).run()
    assert not app.exception
    assert any(f"Oura declined access to {label}" in item.value for item in app.warning)
    send.assert_not_called()
    app.session_state["daily_preview"] = True
    _checked(app.button(key="daily_save").click().run())
    assert any("High recovery (s)" in item.value and "SpO₂ (%)" in item.value for item in app.markdown)
    expected = "Average overnight SpO₂ (%) | 97.1 | 7" if endpoint == "daily_stress" else "High stress (s) | 3600 | 7"
    assert any(expected in item.value for item in app.markdown)
    assert send.call_args.kwargs["data"]["report"].splitlines() == [
        "day," + ",".join(fields),
        *(f"2026-05-{day},{last}" for day in range(13, 20)),
    ]


def test_date_presets_distinguish_today_from_seven_completed_days(oura, monkeypatch):
    send = Mock()
    monkeypatch.setattr("components.exports._send_file", send)
    app = _open(HOME, daily_export=True)
    assert any("Today’s readings" in item.value for item in app.caption)
    _checked(app.button(key="daily_save").click().run())
    assert send.call_args.kwargs["data"]["name"].endswith("2026-05-20.csv")
    _checked(app.radio(key="daily_period").set_value("Previous 7 days").run())
    assert not any("Today’s readings" in item.value for item in app.caption)
    _checked(app.button(key="daily_save").click().run())
    data = send.call_args.kwargs["data"]
    assert data["name"] == "oura-daily-2026-05-13-2026-05-19.csv"
    assert data["report"].splitlines()[-1] == "2026-05-19,25200,52,6200"
    assert len(data["report"].splitlines()) == 8


def test_optional_daily_readings_never_invent_rest_days_and_can_be_retried(oura):
    oura.refused = {"daily_activity"}
    app = _open(HOME, check_scores=True, night_comparison="Workouts", sleep_year=True, sleep_year_daily=True)
    for _ in range(2):
        assert any("Could not load workouts and daily activity" in item.value for item in app.warning)
        assert not any("No workout logged" in item.value for item in app.markdown)
        assert {m.label: m.value for m in app.metric} == {"Sleep": "81", "Readiness": "79", "Activity": "Unavailable"}
        _checked(app.run())
    assert oura.calls.count("daily_activity") == 1
    oura.refused = frozenset()
    _checked(_button(app, "Check access again").click().run())
    assert not _notices(app, "warning")
    assert any("After a workout" in item.value for item in app.markdown)
    assert {m.label: m.value for m in app.metric}["Activity"] == "74"


def test_missing_sleep_permission_never_produces_a_scores_only_year(oura):
    oura.refused = {"sleep"}
    app = _open(HOME, check_scores=True, sleep_year=True, sleep_year_daily=True)
    assert _notices(app, "warning")
    assert {m.value for m in app.metric} == {"81", "79", "74"}
    assert not any("sleep year" in item.label for item in [*app.button, *app.get("download_button")])
    assert not any("No measured main night" in item.value for item in app.info)


@pytest.mark.parametrize(
    ("page", "state", "refused", "expected"),
    [
        ("1_Overview", {"period_review": True}, {"daily_sleep", "daily_readiness"}, "sleep scores and readiness"),
        ("2_Sleep", {"sleep_totals": True}, {"sleep"}, "sleep sessions"),
        ("4_Activity", {"activity_intervals": True}, {"daily_activity"}, "daily activity"),
        ("7_Context", {"explore_tags": True}, {"sleep"}, "sleep sessions"),
        (
            "7_Context",
            {"explore_tags": True},
            {"daily_sleep", "daily_readiness", "daily_activity"},
            "sleep scores and readiness",
        ),
    ],
)
def test_optional_views_open_with_a_refused_collection(oura, page, state, refused, expected):
    oura.refused = frozenset(refused)
    app = _open(f"pages/{page}.py", **state)
    assert f"**{expected}**" in _notices(app, "warning")[0]
    if page == "7_Context":
        assert "daily_activity" not in oura.calls


def test_comparing_workouts_with_refused_nights_leaves_them_unavailable(oura):
    oura.refused = frozenset({"sleep"})
    app = _open("pages/4_Activity.py")
    assert not _notices(app, "warning"), "the page has not asked for a night yet"
    app.toggle[0].set_value(True).run()
    assert "**sleep sessions**" in _notices(_checked(app), "warning")[0]
    nights = next(table.value for table in app.dataframe if "night" in table.value)
    assert nights["sleep_h"].isna().all() and nights["hrv_ms"].isna().all()


def test_oxygen_export_does_not_suggest_more_dates_when_sleep_is_refused(oura):
    oura.refused = frozenset({"sleep"})
    app = _open("pages/5_Body.py")
    app.toggle(key="export_spo2").set_value(True).run()
    assert "**sleep sessions**" in _notices(_checked(app), "warning")[0]
    assert "SpO2 Trend" in _content(app)
    assert not any("longer range" in notice.value for notice in app.info)
    assert not app.get("download_button")


def test_a_membership_lost_during_the_session_is_not_reported_as_partial(oura, monkeypatch):
    app = _open("pages/5_Body.py")
    monkeypatch.setattr(ApiProvider, "CACHE_TTL_SECONDS", 0)
    oura.refused = EVERYTHING
    _checked(app.run())
    assert "refused everything requested so far" in _notices(app, "error")[0] and not _notices(app, "warning")


def test_restored_access_is_found_on_request_or_when_the_cache_expires(oura, monkeypatch):
    oura.refused = frozenset({"daily_spo2"})
    clicked, waited = _open("pages/5_Body.py"), _open("pages/5_Body.py")
    oura.refused = frozenset()

    _button(clicked, "Check access again").click().run()
    assert "SpO2 Trend" in _content(_checked(clicked))
    assert not _notices(clicked, "warning") and not _button(clicked, "Check access again")

    assert _notices(_checked(waited.run()), "warning")
    monkeypatch.setattr(ApiProvider, "CACHE_TTL_SECONDS", 0)
    assert "SpO2 Trend" in _content(_checked(waited.run())) and not _notices(waited, "warning")


def test_a_new_authorization_starts_without_the_previous_refusals(oura):
    oura.refused, oura.accepted_token = EVERYTHING, "fuller-access"
    app = _open("pages/6_Heart_Rate.py")
    assert _notices(app, "error")
    app.sidebar.text_input(key="oura_legacy_token").input("fuller-access").run()
    assert "Daily Range" in _content(_checked(app)) and not _notices(app, "error")


def test_the_notice_follows_the_page(oura):
    oura.refused = frozenset({"daily_spo2", "session"})
    app = _open("pages/5_Body.py")
    assert "**SpO2**" in _notices(app, "warning")[0]
    app.switch_page("pages/7_Context.py").run()
    assert "**sessions**" in _notices(_checked(app), "warning")[0]
    app.switch_page("pages/3_Readiness.py").run()
    assert not _notices(_checked(app), "warning") and not _button(app, "Check access again")


def test_a_deliberately_reduced_scope_list_points_to_its_setting(oura, monkeypatch):
    monkeypatch.setenv("OURA_OAUTH_SCOPES", "daily workout")
    oura.refused = frozenset({"daily_spo2"})
    (notice,) = _notices(_open("pages/5_Body.py"), "warning")
    assert "`daily workout`" in notice and "OURA_OAUTH_SCOPES limits this server" in notice


def test_a_rejected_token_still_opens_the_connection_screen_after_a_refusal(oura):
    oura.refused, oura.rejects_others = frozenset({"daily_spo2"}), True
    app = AppTest.from_file(str(ROOT / HOME), default_timeout=30).switch_page("pages/5_Body.py").run()
    assert not app.exception
    assert [title.value for title in app.main.title] == ["Connect your Oura Ring"]
    assert "refused this connection" in app.error[0].value and len(app.error) == 1
    assert "provider" not in app.session_state and not _button(app, "Check access again")
    calls = list(oura.calls)
    app.run()
    assert oura.calls == calls, "a rejected token waits for the user"


def test_other_failures_are_not_called_refusals(oura):
    oura.refused, oura.status = frozenset({"sleep"}), 404
    app = _open(HOME)
    assert not _notices(app, "warning") and not _button(app, "Check access again")
    assert any("Could not load your sleep history" in alert.value for alert in app.warning)
    _checked(app.run())
    assert oura.calls.count("sleep") == 2, "only a refusal is remembered"


def test_a_refusal_without_a_page_to_explain_it_raises_nothing_private(oura):
    oura.refused = EVERYTHING
    with pytest.raises(providers.AccessRefused) as caught:
        providers._ApiConnection(TOKEN).workouts(TODAY, TODAY)
    assert str(caught.value) == "Oura refused access to workouts"
    assert caught.value.__cause__ is None and caught.value.__context__ is None


@pytest.fixture
def clock(monkeypatch):
    waits = []
    fake = SimpleNamespace(now=1000.0, waits=waits, sleep=waits.append)
    fake.monotonic = lambda: fake.now
    # The Streamlit runner needs its own clock and sleeps.
    for module in (api_provider, providers):
        monkeypatch.setattr(module, "time", fake)
    return fake


@pytest.mark.parametrize("page", PAGES)
def test_service_outage_stops_the_page_and_retry_keeps_the_connection(oura, clock, page):
    oura.status, oura.refused = 503, EVERYTHING
    app = _open(page)
    connection = app.session_state["provider"]
    assert len(oura.calls) == 2 and clock.waits == [1]
    assert "Oura is temporarily unavailable" in app.main.error[0].value
    assert not app.get("download_button") and not _button(app, "Check access again")
    oura.refused = frozenset()
    _checked(_button(app, "Try again").click().run())
    assert not app.main.error and not _button(app, "Try again")
    assert app.session_state["provider"] is connection
    assert len(oura.calls) > 2


def test_rate_limit_has_no_blocking_sleep_and_is_shared_across_pages(oura, clock, monkeypatch):
    oura.status, oura.refused = 429, EVERYTHING
    send = oura.send

    def limited(*args, **kwargs):
        response = send(*args, **kwargs)
        response.headers["Retry-After"] = "93"
        return response

    monkeypatch.setattr(oura, "send", limited)
    app = _open(HOME)
    assert "93 seconds" in app.main.warning[0].value
    clock.now += 92
    _checked(_button(app, "Try again").click().run())
    assert "1 second." in app.main.warning[0].value
    _checked(app.switch_page("pages/6_Heart_Rate.py").run())
    assert _button(app, "Try again") and len(oura.calls) == 1 and not clock.waits
    oura.refused = frozenset()
    clock.now += 1
    _checked(_button(app, "Try again").click().run())
    assert not _button(app, "Try again") and "heartrate" in oura.calls
    assert not clock.waits


def test_an_outage_after_a_successful_read_never_relabels_the_old_download(oura, clock):
    app = _open("pages/6_Heart_Rate.py")
    assert app.get("download_button")
    clock.now += ApiProvider.CACHE_TTL_SECONDS
    oura.status, oura.refused = 503, EVERYTHING
    _checked(app.run())
    assert app.main.error and not app.get("download_button")
    assert not app.get("plotly_chart")
    oura.refused = frozenset()
    _checked(_button(app, "Try again").click().run())
    assert app.get("download_button")


@pytest.mark.parametrize("response", [None, {"data": [{"day": "not a day"}]}])
def test_an_invalid_sleep_response_explains_the_interruption_without_reconnecting(oura, monkeypatch, response):
    send = oura.send

    def malformed(request, **kwargs):
        broken = send(request, **kwargs)
        broken._content = json.dumps(response).encode()
        return broken

    monkeypatch.setattr(oura, "send", malformed)
    app = _open("pages/2_Sleep.py")
    assert "Oura did not return a complete response" in app.main.error[0].value
    assert not app.get("download_button") and _button(app, "Try again")


@pytest.mark.parametrize("failure", ["invalid", "loop", "bad_json", "denied_range", "timeout", "connection"])
def test_a_failed_second_page_is_never_exported_or_cached(oura, clock, monkeypatch, failure):
    send = oura.send
    calls = []

    def broken(request, **kwargs):
        calls.append(request.url)
        response = send(request, **kwargs)
        if len(calls) == 1 or failure == "loop":
            response._content = json.dumps({"data": [], "next_token": RESPONSE_MARKER}).encode()
        elif failure == "invalid":
            response._content = b'{"data":[null]}'
        elif failure == "bad_json":
            response._content = b"<html>"
        elif failure == "denied_range":
            response.status_code = 422
        elif failure == "timeout":
            raise requests.Timeout(RESPONSE_MARKER)
        else:
            raise requests.ConnectionError(RESPONSE_MARKER)
        return response

    monkeypatch.setattr(oura, "send", broken)
    app = _open("pages/6_Heart_Rate.py")
    assert len(calls) == (3 if failure in {"timeout", "connection"} else 2)
    assert RESPONSE_MARKER in calls[1]
    assert app.main.error and not app.get("download_button")
    assert not _button(app, "Check access again")
    monkeypatch.setattr(oura, "send", send)
    before = len(oura.calls)
    _checked(_button(app, "Try again").click().run())
    assert "heartrate" in oura.calls[before:]
    assert not app.main.error and app.get("download_button")


def test_every_collection_read_by_the_dashboard_has_a_name():
    assert set(providers._READINGS) == EVERYTHING
