from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path

import pytest
from components import sidebar
from data.demo_provider import DemoProvider
from streamlit.testing.v1 import AppTest

STREAMLIT_DIR = Path(__file__).parent.parent / "streamlit"
VALIDATOR_PATH = Path(__file__).parent.parent / "scripts/validate-streamlit.mjs"

PAGE_ICONS = {
    "app.py": ":material/health_metrics:",
    "pages/1_Overview.py": ":material/dashboard:",
    "pages/2_Sleep.py": ":material/bedtime:",
    "pages/3_Readiness.py": ":material/bolt:",
    "pages/4_Activity.py": ":material/directions_run:",
    "pages/5_Body.py": ":material/monitor_heart:",
    "pages/6_Heart_Rate.py": ":material/favorite:",
    "pages/7_Context.py": ":material/event_note:",
    "pages/8_Ring.py": ":material/circle:",
}


@pytest.mark.parametrize(("relative_path", "icon"), PAGE_ICONS.items())
def test_streamlit_pages_have_distinct_icons(relative_path, icon):
    source = (STREAMLIT_DIR / relative_path).read_text()

    assert f'page_icon="{icon}"' in source
    assert ":ring:" not in source


def test_sleep_contributors_do_not_require_matplotlib():
    source = (STREAMLIT_DIR / "pages/2_Sleep.py").read_text()

    assert "background_gradient" not in source
    assert "st.column_config.ProgressColumn" in source


@pytest.fixture
def sleep_page(monkeypatch):
    # At 21:00 UTC, Tokyo is one calendar day ahead of Toronto.
    instant = datetime.combine(date.today(), time(21), timezone.utc)
    today = sidebar._today_in_timezone
    monkeypatch.setattr(sidebar, "_DEFAULT_TZ", "America/Toronto")
    monkeypatch.setattr(sidebar, "_today_in_timezone", lambda zone: today(zone, instant))
    app = AppTest.from_file(str(STREAMLIT_DIR / "pages/2_Sleep.py"), default_timeout=20)
    app.session_state["provider"] = DemoProvider()
    app.run()
    assert not app.exception
    return app


def _picker(app, label):
    return next(box for box in app.sidebar.selectbox if box.label == label)


@pytest.mark.parametrize(
    ("picker", "choice"),
    [("Time Range", "Last 90 days"), ("Timezone", "Asia/Tokyo")],
)
def test_sleep_keeps_an_available_night_when_options_change(sleep_page, picker, choice):
    app = sleep_page
    night = app.session_state["end_date"] - timedelta(days=4)
    _picker(app, "Night").select(night).run()
    assert _picker(app, "Night").value == night
    options = _picker(app, "Night").options

    _picker(app, picker).select(choice).run()

    assert not app.exception
    assert _picker(app, "Night").options != options
    assert str(night) in _picker(app, "Night").options
    assert _picker(app, "Night").value == night


def test_sleep_falls_back_to_latest_night_when_range_excludes_selection(sleep_page):
    app = sleep_page
    latest = _picker(app, "Night").value
    night = latest - timedelta(days=14)
    _picker(app, "Night").select(night).run()
    assert _picker(app, "Night").value == night

    _picker(app, "Time Range").select("Last 7 days").run()

    assert not app.exception
    assert str(night) not in _picker(app, "Night").options
    assert _picker(app, "Night").value == latest


def test_streamlit_validator_covers_root_console_errors_and_scroll_container():
    source = VALIDATOR_PATH.read_text()

    assert 'route: "", slug: "root"' in source
    assert 'page.on("console"' in source
    assert 'message.type() === "error"' in source
    assert "page.locator('[data-testid=\"stMain\"]')" in source
    assert "element.scrollTo" in source
    assert "-scroll-" in source
