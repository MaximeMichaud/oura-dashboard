from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path

import pytest
from components import sidebar
from components.icons import page_icon
from data.demo_provider import DemoProvider
from data.oura_files import ExportProvider
from streamlit.proto.RootContainer_pb2 import RootContainer
from streamlit.runtime.scriptrunner import ScriptRunContext
from streamlit.testing.v1 import AppTest

import streamlit as st

STREAMLIT_DIR = Path(__file__).parent.parent / "streamlit"
VALIDATOR_PATH = Path(__file__).parent.parent / "scripts/validate-streamlit.mjs"

PAGE_ICONS = {
    "app.py": "health_metrics",
    "pages/1_Overview.py": "dashboard",
    "pages/2_Sleep.py": "bedtime",
    "pages/3_Readiness.py": "bolt",
    "pages/4_Activity.py": "directions_run",
    "pages/5_Body.py": "monitor_heart",
    "pages/6_Heart_Rate.py": "favorite",
    "pages/7_Context.py": "event_note",
    "pages/8_Ring.py": "circle",
}


@pytest.mark.parametrize(("relative_path", "icon"), PAGE_ICONS.items())
def test_streamlit_pages_have_distinct_icons(relative_path, icon):
    source = (STREAMLIT_DIR / relative_path).read_text()

    assert f'page_icon=page_icon("{icon}")' in source
    svg = page_icon(icon)
    assert "<svg" in svg and "href=" not in svg and "url(" not in svg
    assert len({page_icon(name) for name in PAGE_ICONS.values()}) == len(PAGE_ICONS)
    assert ":ring:" not in source


def test_sleep_contributors_do_not_require_matplotlib():
    source = (STREAMLIT_DIR / "pages/2_Sleep.py").read_text()

    assert "background_gradient" not in source
    assert "st.column_config.ProgressColumn" in source


@pytest.mark.parametrize(
    ("browser", "server", "query", "zone", "end"),
    [
        ("Asia/Tokyo", None, None, "Asia/Tokyo", date(2027, 1, 1)),
        ("Asia/Tokyo", "America/Toronto", None, "America/Toronto", date(2026, 12, 31)),
        ("Asia/Tokyo", "America/Toronto", "Pacific/Auckland", "Pacific/Auckland", date(2027, 1, 1)),
        ("Missing/Zone", None, None, "America/Toronto", date(2026, 12, 31)),
        (None, None, None, "America/Toronto", date(2026, 12, 31)),
    ],
)
def test_file_session_day_at_new_year(monkeypatch, browser, server, query, zone, end):
    now = datetime(2026, 12, 31, 23, 30, tzinfo=timezone.utc)
    calendar = sidebar._today_in_timezone
    monkeypatch.setattr(sidebar, "_today_in_timezone", lambda tz: calendar(tz, now))
    monkeypatch.setattr(sidebar, "_DEFAULT_TZ", server or "America/Toronto")
    monkeypatch.setattr(type(st.context), "timezone", property(lambda _self: browser))
    if server:
        monkeypatch.setenv("USER_TIMEZONE", server)
    else:
        monkeypatch.delenv("USER_TIMEZONE", raising=False)
    app = AppTest.from_file(str(STREAMLIT_DIR / "app.py"), default_timeout=15)
    csv = b"day,type,total_sleep_duration\n2026-12-31,long_sleep,24000\n2027-01-01,long_sleep,27000\n"
    app.session_state["provider"] = ExportProvider([("sleepmodel.csv", csv)])
    app.session_state["provider_mode"] = "export"
    if query:
        app.query_params["tz"] = query
    app.run()
    assert not app.exception
    assert app.session_state["user_timezone"] == zone
    assert app.session_state["end_date"] == end
    assert not any("Partial export" in warning.value for warning in app.warning)


def test_partial_export_explains_missing_rows_on_every_view_without_showing_their_contents():
    csv = (
        b"day,type,total_sleep_duration,average_hrv\n"
        b"2025-12-30,long_sleep,26400,40\n2025-12-31,long_sleep,24700,38\n"
        b"2026-01-01,long_sleep,25200,private-value\nprivate-date,long_sleep,24400,45\n"
    )
    app = AppTest.from_file(str(STREAMLIT_DIR / "app.py"), default_timeout=15)
    app.session_state["provider"] = ExportProvider([("sleepmodel.csv", csv)])
    app.session_state["provider_mode"] = "export"
    app.run()
    for page in [None, "pages/2_Sleep.py", "pages/5_Body.py"]:
        if page:
            app.switch_page(page).run()
        assert not app.exception
        (message,) = [item.value for item in app.warning if "Partial export" in item.value]
        assert "sleepmodel.csv" in message and "Rows skipped: 1" in message
        assert "Rows kept with unreadable values left blank: 1" in message
        assert "private" not in message


@pytest.fixture
def demo_app(monkeypatch):
    # At 21:00 UTC, Tokyo is one calendar day ahead of Toronto.
    instant = datetime.combine(date.today(), time(21), timezone.utc)
    today = sidebar._today_in_timezone
    monkeypatch.setattr(sidebar, "_DEFAULT_TZ", "America/Toronto")
    monkeypatch.setattr(sidebar, "_today_in_timezone", lambda zone: today(zone, instant))

    def start(path="app.py", **query_params):
        app = AppTest.from_file(str(STREAMLIT_DIR / path), default_timeout=20)
        app.session_state["provider"] = DemoProvider()
        app.query_params.update(query_params)
        app.run()
        assert not app.exception
        return app

    return start


def _picker(app, label):
    return next(box for box in app.sidebar.selectbox if box.label == label)


def test_body_limits_algorithm_changes_to_the_selected_window(demo_app):
    app = demo_app("pages/5_Body.py")
    assert sum("v1 → v2" in caption.value for caption in app.caption) == 2

    _picker(app, "Time Range").select("Last 7 days").run()
    assert not app.exception
    assert not any("→" in caption.value for caption in app.caption)
    assert sum(caption.value == "Algorithm version: v2" for caption in app.caption) == 2


@pytest.mark.parametrize(
    ("picker", "choice"),
    [("Time Range", "Last 90 days"), ("Timezone", "Asia/Tokyo")],
)
def test_sleep_keeps_an_available_night_when_options_change(demo_app, picker, choice):
    app = demo_app("pages/2_Sleep.py")
    night = app.session_state["end_date"] - timedelta(days=4)
    _picker(app, "Night").select(night).run()
    assert _picker(app, "Night").value == night
    options = _picker(app, "Night").options

    _picker(app, picker).select(choice).run()

    assert not app.exception
    assert _picker(app, "Night").options != options
    assert str(night) in _picker(app, "Night").options
    assert _picker(app, "Night").value == night


def test_custom_dates_cover_full_past_weeks_across_pages(demo_app):
    app = demo_app()
    end = app.session_state["end_date"] - timedelta(days=12)
    start = end - timedelta(days=13)
    _picker(app, "Time Range").select("Custom dates").run()
    app.sidebar.date_input[0].set_value((start,)).run()
    assert app.sidebar.info and not app.get("plotly_chart")
    app.sidebar.date_input[0].set_value((start, end)).run()
    assert not app.exception
    assert f"Which scores are available on {end}?" in [t.label for t in app.toggle]
    app.switch_page("pages/1_Overview.py").run()
    assert not app.exception
    assert app.session_state["start_date"] == start and app.session_state["end_date"] == end
    assert any(f"{end - timedelta(days=6)} to {end}, compared with {start}" in c.value for c in app.caption)
    assert not any("today" in c.value.lower() for c in app.caption)
    assert sum(c.value == "Days with data: 7 of 7, previously 7 of 7" for c in app.caption) == 3
    _picker(app, "Time Range").select("Last 7 days").run()
    assert not app.session_state["period_end_complete"]
    assert app.session_state["end_date"] == end + timedelta(days=12)


@pytest.mark.parametrize("page", PAGE_ICONS)
def test_one_day_and_all_history_render_on_every_page(demo_app, page):
    app = demo_app()
    _picker(app, "Time Range").select("Custom dates").run()
    day = app.session_state["end_date"] - timedelta(days=4)
    app.sidebar.date_input[0].set_value((day, day)).run()
    if page != "app.py":
        app.switch_page(page).run()
    assert not app.exception
    assert app.session_state["start_date"] == app.session_state["end_date"] == day
    _picker(app, "Time Range").select("All history").run()
    assert not app.exception
    assert app.session_state["start_date"] == app.session_state["provider"].first_recorded_day("America/Toronto")


def test_sleep_falls_back_to_latest_night_when_range_excludes_selection(demo_app):
    app = demo_app("pages/2_Sleep.py")
    latest = _picker(app, "Night").value
    night = latest - timedelta(days=14)
    _picker(app, "Night").select(night).run()
    assert _picker(app, "Night").value == night

    _picker(app, "Time Range").select("Last 7 days").run()

    assert not app.exception
    assert str(night) not in _picker(app, "Night").options
    assert _picker(app, "Night").value == latest


def test_navigation_keeps_the_sidebar_in_place_up_to_the_timezone_picker(demo_app, monkeypatch):
    # Browser navigation drops page-local elements before the new page arrives.
    # Losing a header moves the shared widgets and can drop tz from the next URL.
    app = demo_app(tz="Asia/Tokyo")
    sidebar_items = []
    enqueue = ScriptRunContext.enqueue

    def record(ctx, msg):
        enqueue(ctx, msg)
        if msg.HasField("delta") and msg.metadata.delta_path[:1] == [RootContainer.SIDEBAR]:
            label = msg.delta.new_element.selectbox.label
            sidebar_items.append((label, msg.metadata.active_script_hash == ctx.pages_manager.main_script_hash))

    monkeypatch.setattr(ScriptRunContext, "enqueue", record)
    app.switch_page("pages/7_Context.py").run()
    assert not app.exception
    end = sidebar_items.index(("Timezone", True)) + 1
    assert ("Time Range", True) in sidebar_items[:end]
    assert all(shared for _, shared in sidebar_items[:end]), sidebar_items[:end]


def test_sidebar_keeps_the_same_date_window_across_pages(demo_app):
    app = demo_app(tz="Asia/Tokyo")
    tokyo_day = app.session_state["end_date"]
    _picker(app, "Time Range").select("Last 90 days").run()

    for page in ("pages/7_Context.py", "pages/8_Ring.py", "pages/1_Overview.py"):
        app.switch_page(page).run()
        assert not app.exception
        assert _picker(app, "Time Range").value == "Last 90 days"
        assert _picker(app, "Timezone").value == "Asia/Tokyo"
        assert app.query_params == {"tz": "Asia/Tokyo"}
        assert app.session_state["user_timezone"] == "Asia/Tokyo"
        assert app.session_state["end_date"] == tokyo_day
        assert app.session_state["start_date"] == app.session_state["end_date"] - timedelta(days=90)


def test_sidebar_restores_only_the_timezone_on_reload(demo_app):
    app = demo_app(tz="Asia/Tokyo")
    _picker(app, "Time Range").select("Last 7 days").run()
    app.switch_page("pages/8_Ring.py").run()

    fresh = demo_app("pages/8_Ring.py", **app.query_params)
    assert _picker(fresh, "Time Range").value == "Last 30 days"
    assert _picker(fresh, "Timezone").value == "Asia/Tokyo"
    assert fresh.session_state["user_timezone"] == "Asia/Tokyo"


def test_sidebar_discards_an_invalid_timezone_without_dropping_other_params(demo_app):
    app = demo_app(tz="Mars/Olympus", other="keep")
    assert _picker(app, "Timezone").value == "America/Toronto"
    assert app.query_params == {"other": "keep"}


def test_streamlit_validator_covers_root_console_errors_and_scroll_container():
    source = VALIDATOR_PATH.read_text()

    assert 'route: "", slug: "root"' in source
    assert 'page.on("console"' in source
    assert 'message.type() === "error"' in source
    assert "page.locator('[data-testid=\"stMain\"]')" in source
    assert "element.scrollTo" in source
    assert "-scroll-" in source


def test_home_shows_only_todays_scores_and_dates_the_rest(demo_app):
    from unittest.mock import Mock

    import pandas as pd

    app = demo_app(tz="Asia/Tokyo")
    today = app.session_state["end_date"]
    yesterday = today - timedelta(days=1)
    provider = app.session_state["provider"]
    provider.scores_trend = Mock(
        return_value=pd.DataFrame(
            {
                "day": [today, today + timedelta(days=1), yesterday],
                "sleep_score": [None, 93, 82],
                "readiness_score": [76, 97, 84],
            }
        )
    )
    provider.activity_trend = Mock(return_value=pd.DataFrame())
    app.run()
    provider.scores_trend.assert_not_called()
    app.toggle(key="check_scores").set_value(True).run()
    assert not app.exception
    assert [(m.label, m.value) for m in app.metric] == [
        ("Sleep", "Pending"),
        ("Readiness", "76"),
        ("Activity", "Pending"),
    ]
    messages = [c.value for c in app.caption]
    assert f"Last score: 82 on {yesterday}" in messages
    assert f"Scores for {today} · Asia/Tokyo" in messages
    assert "No score in this range" in messages
    provider.scores_trend.assert_called_once_with(app.session_state["start_date"], today)
    provider.activity_trend.side_effect = ValueError("private data")
    app.run()
    assert not app.exception and "private" not in app.warning[0].value
    assert app.metric[1].value == "76"
    assert app.metric[2].value == "Unavailable"
