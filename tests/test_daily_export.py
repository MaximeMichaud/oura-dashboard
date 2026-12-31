"""Daily CSV from the home page, live connections, local files and the terminal."""

from datetime import date
from pathlib import Path
from unittest.mock import Mock

import pytest
from data.api_provider import ApiProvider
from data.daily_export import MEASURES
from data.oura_files import ExportProvider
from streamlit.testing.v1 import AppTest

HOME = Path(__file__).parents[1] / "streamlit" / "app.py"
START = date(2026, 12, 28)
END = date(2027, 1, 3)
FILES = [
    (
        "sleepmodel.csv",
        b"id,day,type,total_sleep_duration,deep_sleep_duration,light_sleep_duration,rem_sleep_duration,"
        b"average_hrv,lowest_heart_rate\n"
        b"a,2026-12-28,long_sleep,25230,0,15930,9300,51.25,49\n"
        b"b,2026-12-29,late_nap,3600,1000,2000,600,80,53\n"
        b"c,2026-12-31,long_sleep,21000,6000,11000,4000,60,50\n"
        b"d,2026-12-31,long_sleep,27000,5901,17099,4000,40,55\n"
        b"e,2027-01-01,long_sleep,24440,1300,21140,2000,,53\n"
        b"f,2027-01-02,long_sleep,0,0,0,0,33,67\n",
    ),
    ("dailysleep.csv", b"day,score\n2026-12-28,80\n2026-12-31,91\n2027-01-01,86\n"),
    ("dailyreadiness.csv", b"day,score\n2026-12-31,65\n2027-01-03,83\n"),
    (
        "dailyactivity.csv",
        b"day,score,steps,non_wear_time\n2026-12-28,0,0,40\n2026-12-29,77,8492,0\n"
        b"2026-12-31,81,8204,\n2027-01-01,55,403,86400\n2027-01-03,92,0,\n",
    ),
]


def test_files_keep_the_chosen_fields_on_each_original_day():
    provider = ExportProvider(FILES)
    rows = provider.daily_export(START, END, tuple(MEASURES))
    assert [list(r.values()) for r in rows] == [
        ["2026-12-28", 80, None, None, 0, 25230, 0, 15930, 9300, 51.25, 49],
        ["2026-12-29", None, None, 77, 8492, None, None, None, None, None, None],
        ["2026-12-30", None, None, None, None, None, None, None, None, None, None],
        ["2026-12-31", 91, 65, 81, 8204, 27000, 5901, 17099, 4000, 40, 55],
        ["2027-01-01", 86, None, 55, None, 24440, 1300, 21140, 2000, None, 53],
        ["2027-01-02", None, None, None, None, None, None, None, None, None, None],
        ["2027-01-03", None, 83, 92, None, None, None, None, None, None, None],
    ]
    assert provider.daily_export(START, START, ("deep_seconds", "steps")) == [
        {"day": "2026-12-28", "deep_seconds": 0, "steps": 0}
    ]


@pytest.mark.parametrize(
    ("columns", "collections"),
    [
        (("steps", "activity_score"), ["daily_activity"]),
        (("hrv_ms", "deep_seconds", "lowest_hr_bpm"), ["sleep"]),
        (("sleep_score",), ["daily_sleep"]),
        (("readiness_score", "steps"), ["daily_readiness", "daily_activity"]),
        (("stress_high_seconds", "recovery_high_seconds"), ["daily_stress"]),
        (("spo2_average_percent",), ["daily_spo2"]),
        (("recovery_high_seconds", "spo2_average_percent", "steps"), ["daily_activity", "daily_stress", "daily_spo2"]),
    ],
)
def test_export_itself_requests_only_relevant_collections(columns, collections):
    provider = ApiProvider("")
    provider._fetch_cached = Mock(return_value=[])
    assert provider.daily_export(START, START, columns) == [{"day": START.isoformat(), **dict.fromkeys(columns)}]
    assert [c.args for c in provider._fetch_cached.call_args_list] == [(name, START, START) for name in collections]


@pytest.fixture
def home(monkeypatch):
    monkeypatch.setattr("requests.Session.send", Mock(side_effect=AssertionError("unexpected network request")))
    monkeypatch.setattr("components.sidebar._today_in_timezone", lambda zone: date(2027, 1, 5))
    provider = ExportProvider(FILES)
    provider.daily_export = Mock(wraps=provider.daily_export)
    send = Mock()
    monkeypatch.setattr("components.exports._send_file", send)
    app = AppTest.from_file(str(HOME), default_timeout=20)
    app.session_state["provider"], app.session_state["provider_mode"] = provider, "export"
    app.run()
    assert not app.exception
    return app, provider, send


def test_optional_daily_fields_never_borrow_another_date_or_count_a_fraction_as_a_percentage():
    provider = ApiProvider("")
    records = {
        "daily_stress": [
            {"day": "2026-12-28", "stress_high": 0, "recovery_high": 600},
            {"day": "2026-12-29", "stress_high": 60, "recovery_high": 0},
            {"day": "2026-12-29", "recovery_high": 12},
            {"day": "2026-12-31", "stress_high": 90000, "recovery_high": "25"},
        ],
        "daily_spo2": [
            {"day": "2026-12-28", "spo2_percentage": {"average": 0.98}},
            {"day": "2026-12-29", "spo2_percentage": {"average": 97.5}},
            {"day": "2027-01-01", "spo2_percentage": {"average": 96}},
            {"day": "2027-01-02", "spo2_percentage": {"average": 0}},
            {"day": "2027-01-03", "spo2_percentage": 95},
        ],
    }
    provider._fetch_cached = Mock(side_effect=lambda name, start, end: records[name])
    rows = provider.daily_export(START, END, ("stress_high_seconds", "recovery_high_seconds", "spo2_average_percent"))
    assert [list(r.values()) for r in rows] == [
        ["2026-12-28", 0, 600, None],
        ["2026-12-29", None, 12, 97.5],
        ["2026-12-30", None, None, None],
        ["2026-12-31", None, None, None],
        ["2027-01-01", None, None, 96],
        ["2027-01-02", None, None, None],
        ["2027-01-03", None, None, None],
    ]


def test_only_submitted_dates_and_columns_leave_the_button(home):
    app, provider, send = home
    provider.daily_export.assert_not_called()
    app.session_state["daily_export"] = True
    app.run()
    assert app.multiselect(key="daily_columns").options == list(MEASURES.values())
    assert not app.exception
    app.radio(key="daily_period").set_value("Previous 7 days").run()
    assert any("2027-01-03 may be incomplete" in item.value for item in app.caption)
    app.multiselect(key="daily_columns").set_value(["sleep_seconds", "hrv_ms", "steps", "rem_seconds"]).run()
    send.assert_not_called()
    # Change two choices and request the file in the same run.
    app.multiselect(key="daily_columns").set_value(["steps", "deep_seconds"])
    app.button(key="daily_save").click().run()
    assert not app.exception
    send.assert_called_once()
    data = send.call_args.kwargs["data"]
    assert data["name"] == "oura-daily-2026-12-28-2027-01-03.csv"
    assert data["mime"] == "text/csv;charset=utf-8"
    assert data["report"].splitlines() == [
        "day,steps,deep_seconds",
        "2026-12-28,0,0",
        "2026-12-29,8492,",
        "2026-12-30,,",
        "2026-12-31,8204,5901",
        "2027-01-01,,1300",
        "2027-01-02,,",
        "2027-01-03,,",
    ]
    assert any("4 of 7 dates" in item.value for item in app.caption)
    app.radio(key="daily_period").set_value("Sidebar dates").run()
    assert not any("2027-01-03 may be incomplete" in item.value for item in app.caption)
    app.button(key="daily_save").click().run()
    second = send.call_args.kwargs["data"]
    assert second["name"] == "oura-daily-2026-12-03-2027-01-02.csv"
    assert len(second["report"].splitlines()) == 32
    assert second["report"].splitlines()[-1] == "2027-01-02,,"
    assert send.call_count == 2


def test_the_preview_displays_one_day_without_changing_the_export_period(home):
    app, _, send = home
    app.session_state["daily_export"] = True
    app.run()
    app.radio(key="daily_period").set_value("Previous 7 days").run()
    app.session_state["daily_preview"] = True
    app.run()
    assert not app.exception
    assert app.selectbox(key="daily_preview_day").value == "2027-01-01"
    app.selectbox(key="daily_preview_day").set_value("2026-12-28").run()
    assert not app.exception
    assert any("| Steps | 0 | 3 |" in v.value and "| Average HRV (ms) | 51.25 | 2 |" in v.value for v in app.markdown)
    app.selectbox(key="daily_preview_day").set_value("2026-12-30").run()
    assert any("| Steps | – | 3 |" in v.value for v in app.markdown)
    send.assert_not_called()
    app.button(key="daily_save").click().run()
    assert not app.exception
    assert len(send.call_args.kwargs["data"]["report"].splitlines()) == 8


def test_empty_selection_and_failed_read_remove_the_previous_download(home):
    app, provider, send = home
    app.session_state["daily_export"] = True
    app.run()
    provider.daily_export.reset_mock()
    app.multiselect(key="daily_columns").set_value([]).run()
    provider.daily_export.assert_not_called()
    assert not app.exception and "daily_save" not in {b.key for b in app.button}
    provider.daily_export.side_effect = ConnectionError("Private filename")
    app.multiselect(key="daily_columns").set_value(["steps"]).run()
    assert not app.exception and "daily_save" not in {b.key for b in app.button}
    assert any("Could not load" in item.value and "Private" not in item.value for item in app.warning)
    send.assert_not_called()
