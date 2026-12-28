"""The printed page must match the compared readings and never carry more than its summary."""

import re
import runpy
import sys
from datetime import date, timedelta
from statistics import mean
from unittest.mock import Mock

import pytest
from components import period_report
from components.period_report import MEASURES, download_report, render_report
from data import demo_provider
from data.periods import FIELDS, read_days

READINGS = {"sleep_score": 80, "readiness_score": 75, "steps": 8000, "sleep_seconds": 25200, "hrv_ms": 42.5}


def _period(start, count, **changes):
    """Make consecutive days. A list gives one value per day."""
    first = date.fromisoformat(start)
    days = []
    for offset in range(count):
        values = {
            key: value[offset] if isinstance(value, list) else value
            for key, value in {**READINGS, "main_session": True, "off_all_day": False, **changes}.items()
        }
        days.append({"day": (first + timedelta(days=offset)).isoformat(), **values})
    return days


def _text(html):
    body = html.split("</style>")[1].replace("</td>", " | ")
    return " ".join(re.sub(r"<[^>]+>", " ", body).split())


def _row(html, metric):
    return next(part for part in html.split("<tbody>")[1:] if MEASURES[metric].name in part).split("</tbody>")[0]


def test_every_compared_measurement_has_a_name_and_a_unit():
    assert set(MEASURES) == set(FIELDS)
    assert all(measure.unit for measure in MEASURES.values())


def test_singular_units_apply_to_the_average_and_to_either_sign_of_change():
    first = _period("2026-12-18", 7, steps=1, sleep_score=82, hrv_ms=46)
    second = _period("2026-12-25", 7, steps=2, sleep_score=81, hrv_ms=47)
    text = _text(render_report(first, second))
    assert "1 step |" in text and "2 steps |" in text
    assert "+ 1 step |" in text and "\N{MINUS SIGN} 1.0 point |" in text
    assert "+ 1.0 ms |" in text


def test_printed_example_uses_the_original_hrv_values_before_rounding(monkeypatch):
    """Reproduce the README report, including the two means explained in docs/exports.md."""
    monkeypatch.setattr(demo_provider, "date", Mock(today=lambda: date(2026, 12, 27)))
    days = read_days(demo_provider.DemoProvider(), date(2026, 11, 27), date(2026, 12, 26))
    first, second = days[:15], days[15:]
    assert round(mean(day["hrv_ms"] for day in first), 3) == 49.32
    assert round(mean(day["hrv_ms"] for day in second), 3) == 44.753

    text = _text(render_report(first, second, demo=True))
    assert text.count("15 of 15 days") == 10
    assert "6 h 56 min" in text and "7 h 05 min" in text and "+9 min" in text
    # Subtracting the displayed averages would give -4.5 ms.
    assert "49.3 ms" in text and "44.8 ms" in text and "\N{MINUS SIGN} 4.6 ms" in text


def test_averages_show_units_counts_and_the_second_minus_the_first():
    first = _period("2026-10-01", 14, steps=[0, 9000] * 7, sleep_score=[None, 80] * 7)
    second = _period("2026-10-15", 14, steps=12_345, sleep_score=78, hrv_ms=40.04, readiness_score=75)
    html = render_report(first, second)
    text = _text(html)
    assert "First period Oct 1 to Oct 14, 2026 14 days" in text
    assert "Second period Oct 15 to Oct 28, 2026 14 days" in text
    assert "80.0 points | 7 of 14 days" in _text("</style>" + _row(html, "sleep_score"))
    assert "\N{MINUS SIGN} 2.0 points" in _text("</style>" + _row(html, "sleep_score"))
    assert "No change" in _row(html, "readiness_score")
    steps = _text("</style>" + _row(html, "steps"))
    assert "4,500 steps | 14 of 14 days | 0 9,000 | + 7,845 steps" in steps
    assert "12,345 steps | 14 of 14 days" in steps
    hrv = _text("</style>" + _row(html, "hrv_ms"))
    assert "42.5 ms" in hrv and "40.0 ms" in hrv and "\N{MINUS SIGN} 2.5 ms" in hrv


@pytest.mark.parametrize(
    "before, after, averages, change",
    [
        (27_029, 27_031, ("7 h 30 min", "7 h 31 min"), "+1 min"),
        (27_031, 27_089, ("7 h 31 min", "7 h 31 min"), "No change"),
        (3_000, 7_500, ("50 min", "2 h 05 min"), "+1 h 15 min"),
        (25_200, 23_400, ("7 h 00 min", "6 h 30 min"), "\N{MINUS SIGN}30 min"),
    ],
)
def test_sleep_change_matches_the_printed_minutes(before, after, averages, change):
    html = render_report(_period("2026-10-01", 7, sleep_seconds=before), _period("2026-10-08", 7, sleep_seconds=after))
    text = _text("</style>" + _row(html, "sleep_seconds"))
    assert all(f"{average} | 7 of 7 days" in text for average in averages)
    assert f"| {change} |" in text


def test_missing_readings_are_never_printed_as_zero():
    first = _period("2026-10-01", 7, hrv_ms=None, readiness_score=None)
    second = _period("2026-10-08", 7, readiness_score=None)
    html = render_report(first, second)
    hrv = _text("</style>" + _row(html, "hrv_ms"))
    assert "First | No readings | 0 of 7 days | | No data |" in hrv
    assert "42.5 ms | 7 of 7 days" in hrv
    # Nothing in either period can also mean that the collection was never opened.
    assert "No readings in either period: Readiness." in _text(html)
    assert html.count("<tbody>") == 4


@pytest.mark.parametrize(
    "readings, days, few", [(6, 7, True), (7, 7, False), (7, 14, False), (14, 30, True), (15, 30, False), (0, 7, False)]
)
def test_averages_from_few_readings_are_flagged_and_explained(readings, days, few):
    values = [70] * readings + [None] * (days - readings)
    html = render_report(_period("2026-09-01", days, sleep_score=values), _period("2026-10-08", 7))
    assert ("Few readings" in _row(html, "sleep_score")) == few
    assert ("marks an average from fewer than 7 days" in html) == few


def test_sleep_mean_marker_keeps_fractional_seconds_on_a_narrow_range():
    html = render_report(
        _period("2026-10-01", 7, sleep_seconds=25289),
        _period("2026-10-08", 7, sleep_seconds=[25289] * 3 + [25290] * 4),
    )
    sleep = _row(html, "sleep_seconds")
    assert sleep.count("<strong>7 h 01 min</strong>") == 2 and "No change" in sleep
    assert re.findall(r'<circle cx="([^"]+)%"', sleep) == ["0.0", "57.1"]


def test_both_periods_share_one_scale_and_a_constant_value_stays_centered():
    html = render_report(
        _period("2026-10-01", 7, sleep_score=[50, 60, 60, 60, 60, 60, 70]),
        _period("2026-10-08", 7, sleep_score=[70, 80, 80, 80, 80, 80, 90]),
    )
    marks = r'<line x1="([\d.]+)%" x2="([\d.]+)%"[^>]*/><circle cx="([\d.]+)%"'
    assert re.findall(marks, _row(html, "sleep_score")) == [("0.0", "50.0", "25.0"), ("50.0", "100.0", "75.0")]
    assert re.findall(marks, _row(html, "steps")) == [("50.0", "50.0", "50.0")] * 2


def test_ring_off_days_and_nights_without_hrv_are_explained():
    first = _period("2026-10-01", 7, steps=[0, None] + [8000] * 5, off_all_day=[True, True] + [None] * 5)
    second = _period("2026-10-08", 7, hrv_ms=[None, None] + [40] * 5, main_session=[False] + [True] * 6)
    text = _text(render_report(first, second))
    assert "Days counted with at least 24 hours of reported non-wear: 1 first, 0 second." in text
    assert "Main sleeps without an HRV value: 0 first, 1 second." in text
    unchanged = _text(render_report(_period("2026-10-01", 7), _period("2026-10-08", 7)))
    assert "ring off" not in unchanged and "without an HRV" not in unchanged


def test_dates_name_both_years_and_a_single_day_once():
    text = _text(render_report(_period("2025-12-20", 14), _period("2026-01-03", 1)))
    assert "Dec 20, 2025 to Jan 2, 2026 14 days" in text
    assert "Second period Jan 3, 2026 1 day " in text


def test_the_file_is_self_contained_and_holds_no_daily_series_or_identifier():
    first = _period(
        "2026-10-01", 7, steps=[1000, 4321, 5000, 5000, 5000, 5000, 9000], id="private-id", email="a@b.test"
    )
    html = render_report(first, _period("2026-10-08", 7, comment="private note"))
    assert "default-src 'none'" in html
    assert not re.search(r"https?:|//\w|\bsrc=|\bhref=|url\(|@import|<link", html)
    assert "private" not in html.replace("Keep this file private", "") and "a@b.c" not in html
    assert set(re.findall(r"\d{4}-\d\d-\d\d", html)) == {"2026-10-01", "2026-10-14"}
    assert "4,321" not in html and "4321" not in html


def test_real_and_synthetic_reports_cannot_be_confused():
    periods = _period("2026-10-01", 7), _period("2026-10-08", 7)
    real, demo = render_report(*periods), render_report(*periods, demo=True)
    assert "Private health data" in real and "Keep this file private." in real
    assert "synthetic" not in real.lower() and "demo" not in _text(real).lower()
    assert "<title>Demo Oura" in demo and "Synthetic data only" in demo and "Every reading is synthetic." in demo
    assert "Private health data" not in demo


def test_the_page_renders_without_streamlit(monkeypatch):
    monkeypatch.setitem(sys.modules, "streamlit", None)
    # Execute a fresh module without replacing the object used by other pages in this process.
    render = runpy.run_path(period_report.__file__)["render_report"]
    assert "Two periods compared" in render(_period("2026-10-01", 7), _period("2026-10-08", 7))


@pytest.mark.parametrize(
    "mode, label, name, note",
    [
        ("demo", "Download demo report", "oura-demo-comparison", "Synthetic data."),
        ("postgresql", "Download printable report", "oura-comparison", "Keep it private."),
        ("export", "Download printable report", "oura-comparison", "Keep it private."),
    ],
)
def test_download_names_the_source_and_both_period_bounds(monkeypatch, mode, label, name, note):
    button, caption = Mock(), Mock()
    monkeypatch.setattr("streamlit.session_state", {"provider_mode": mode})
    monkeypatch.setattr("streamlit.download_button", button)
    monkeypatch.setattr("streamlit.caption", caption)
    periods = _period("2026-10-01", 7), _period("2026-10-08", 7)
    download_report(*periods)
    assert button.call_args.args == (label,)
    options = button.call_args.kwargs
    assert options["file_name"] == f"{name}-2026-10-01-to-2026-10-14.html"
    assert options["mime"] == "text/html" and options["on_click"] == "ignore"
    assert options["data"] == render_report(*periods, demo=mode == "demo")
    assert note in caption.call_args.args[0]
