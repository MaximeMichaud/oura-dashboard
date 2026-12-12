import json
from datetime import date
from pathlib import Path
from unittest.mock import Mock

import pandas as pd
import pytest
from components.sleep import sleep_analysis_details, sleep_timeline
from components.theme import RED
from data import providers
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from streamlit.testing.v1 import AppTest


def test_api_sleep_session_keeps_both_phase_resolutions_and_sample_metadata():
    night = date(2026, 7, 8)
    fields = {
        "sleep_phase_30_sec": "4411223334",
        "sleep_phase_5_min": "2",
        "sleep_algorithm_version": "v2",
        "sleep_analysis_reason": "bedtime_edit",
        "low_battery_alert": True,
        "heart_rate": {"timestamp": "2026-07-08T01:00:00Z", "interval": 300, "items": [61]},
    }
    provider = ApiProvider("test-token")
    provider._fetch_cached = Mock(return_value=[{"type": "long_sleep", "day": night.isoformat(), **fields}])

    session = provider.sleep_session(night)

    assert {key: session[key] for key in fields} == fields


def test_sleep_page_uses_30_second_phases_and_independent_sample_clocks(monkeypatch):
    provider = DemoProvider()
    session = {
        "bedtime_start": "2026-07-08T03:59:00Z",
        "bedtime_end": "2026-07-08T04:11:15Z",
        "sleep_phase_30_sec": "4" + "1" * 10 + "44" + "2" * 10 + "333",
        "sleep_phase_5_min": "414",
        "sleep_algorithm_version": "v2",
        "sleep_analysis_reason": "bedtime_edit",
        "low_battery_alert": True,
        "heart_rate": {"interval": 300, "items": [49, 51, 52, 53]},
        "hrv": {"timestamp": "2026-07-08T03:59:15Z", "interval": 180, "items": [34, 35, None, 37, 38]},
    }
    monkeypatch.setattr(provider, "sleep_session", lambda night: session)
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    page = AppTest.from_file(str(Path(__file__).parents[1] / "streamlit/pages/2_Sleep.py"), default_timeout=10)
    page.session_state["user_timezone"] = "America/Toronto"
    page.run()

    assert not page.exception
    assert "Sleep algorithm v2 · Bedtime edited · Low battery alert" in [caption.value for caption in page.caption]
    plots = [json.loads(chart.proto.spec) for chart in page.get("plotly_chart")]
    timeline = next(plot for plot in plots if plot["layout"]["title"]["text"] == "Sleep Phase Timeline (30 s)")
    assert timeline["layout"]["xaxis"]["range"] == ["2026-07-07T23:59:30", "2026-07-08T00:11:15"]
    assert timeline["data"][-1]["hovertext"] == ["00:10:30 EDT - 00:11:15 EDT"]
    assert [(trace["name"], pd.Timestamp(trace["base"][0])) for trace in timeline["data"]] == [
        ("Deep", pd.Timestamp("2026-07-07 23:59:30")),
        ("Awake", pd.Timestamp("2026-07-08 00:04:30")),
        ("Light", pd.Timestamp("2026-07-08 00:05:30")),
        ("REM", pd.Timestamp("2026-07-08 00:10:30")),
    ]
    for title, times in [
        ("Heart Rate During Sleep", ["00:04:00", "00:09:00"]),
        ("HRV During Sleep", ["00:02:15", "00:05:15", "00:08:15"]),
    ]:
        plot = next(plot for plot in plots if plot["layout"]["title"]["text"].startswith(title))
        assert plot["layout"]["xaxis"]["range"] == timeline["layout"]["xaxis"]["range"]
        assert [pd.Timestamp(t) for t in plot["data"][0]["x"]] == [pd.Timestamp(f"2026-07-08 {t}") for t in times]


def test_fine_phases_are_grouped_before_rendering_and_clipped_at_wake():
    bedtime = pd.Timestamp("2026-07-07 23:00:00+00:00")
    session = {
        "bedtime_start": bedtime,
        "bedtime_end": bedtime + pd.Timedelta(hours=8, seconds=15),
        "sleep_phase_30_sec": "44" + "2" * 958 + "13",
    }
    timeline = sleep_timeline(session, "UTC")

    assert timeline.start == bedtime + pd.Timedelta(minutes=1)
    assert timeline.end == session["bedtime_end"]
    assert timeline.segments["state"].tolist() == ["Light", "Deep"]
    chart = timeline.phase_chart()
    assert [list(trace.x) for trace in chart.data] == [[958 * 30_000], [15_000]]


@pytest.mark.parametrize("fine", [None, pd.NA, "", "444", "2x1", "120", 123])
def test_invalid_or_awake_only_fine_phases_fall_back_to_five_minutes(fine):
    session = {"bedtime_start": "2026-11-12T23:50:00Z", "sleep_phase_30_sec": fine, "sleep_phase_5_min": "41"}
    timeline = sleep_timeline(session, "UTC")

    assert timeline.resolution == "5 min"
    assert timeline.start == pd.Timestamp("2026-11-12T23:55:00Z")


def test_legacy_night_trims_outer_awake_periods_and_uses_five_minute_samples():
    session = {
        "bedtime_start": "2026-11-12T23:50:00",
        "sleep_phase_5_min": "441141334",
    }
    timeline = sleep_timeline(session, "America/Toronto")

    assert timeline.phase_chart().layout.title.text == "Sleep Phase Timeline (5 min)"
    assert timeline.start == pd.Timestamp("2026-11-13 00:00:00-05:00")
    assert timeline.end == pd.Timestamp("2026-11-13 00:30:00-05:00")
    assert timeline.segments["state"].tolist() == ["Deep", "Awake", "Deep", "REM"]
    legacy = timeline.samples({"items": [49, 50, 51, None, 53, 54, 55, 56, 57]})
    assert legacy["value"].dropna().tolist() == [51, 53, 54, 55, 56]
    assert pd.isna(legacy["value"].iloc[1])
    assert legacy["time"].iloc[1] == timeline.start + pd.Timedelta(minutes=5)


@pytest.mark.parametrize(
    "session",
    [
        {"sleep_phase_30_sec": "12"},
        {"bedtime_start": pd.NaT, "sleep_phase_5_min": "123"},
        {"bedtime_start": "2026-11-13T00:00:00Z", "sleep_phase_30_sec": "444", "sleep_phase_5_min": None},
        {"bedtime_start": "2026-11-13T00:00:00Z", "bedtime_end": "2026-11-13T00:00:30Z", "sleep_phase_30_sec": "41"},
    ],
)
def test_no_timeline_without_a_sleep_window(session):
    assert sleep_timeline(session, "UTC") is None


@pytest.mark.parametrize(
    ("bedtime", "first", "last"),
    [
        ("2026-03-08T06:55:00Z", "01:55 EST", "03:05 EDT"),
        ("2026-11-01T05:55:00Z", "01:55 EDT", "01:05 EST"),
    ],
)
def test_clock_change_keeps_elapsed_time_and_local_labels(bedtime, first, last):
    session = {"bedtime_start": bedtime, "sleep_phase_30_sec": "1" * 10 + "2" * 10}
    timeline = sleep_timeline(session, "America/Toronto")
    phase = timeline.phase_chart()
    hr = timeline.sample_chart({"items": [50, 55]}, RED, "HR", "bpm")

    assert [list(trace.x) for trace in phase.data] == [[300_000], [300_000]]
    assert pd.Timestamp(hr.data[0].x[1]) - pd.Timestamp(hr.data[0].x[0]) == pd.Timedelta(minutes=5)
    for chart in [phase, hr]:
        assert chart.layout.xaxis.ticktext[0] == first
        assert chart.layout.xaxis.ticktext[-1] == last


@pytest.mark.parametrize(
    ("length", "coarse", "total", "label"),
    [
        (20, "2" * 96, 27000, "5 min"),
        (20, "2" * 96, None, "30 s"),
        (20, None, 27000, "30 s"),
        (20, "222", 27000, "30 s"),
        (890, "2" * 96, 27000, "30 s"),
        (889, "2" * 96, 27000, "5 min"),
    ],
)
def test_truncated_phases_only_fall_back_when_coarse_covers_reported_sleep(length, coarse, total, label):
    timeline = sleep_timeline(
        {
            "bedtime_start": "2026-11-12T23:00:00Z",
            "bedtime_end": "2026-11-13T07:00:00Z",
            "total_sleep": total,
            "sleep_phase_30_sec": "1" * length,
            "sleep_phase_5_min": coarse,
        },
        "UTC",
    )
    assert timeline.resolution == label
    if label == "5 min":
        assert len(timeline.samples({"items": [55] * 96})) == 96


def test_sleep_samples_preserve_gaps_and_only_use_recorded_values_for_stats():
    timeline = sleep_timeline({"bedtime_start": "2026-11-12T23:00:00Z", "sleep_phase_5_min": "2" * 96}, "UTC")
    series = {"items": [52] + [None] * 85 + [64]}
    chart = timeline.sample_chart(series, RED, "HR", "bpm")
    (trace,) = chart.data
    assert len(trace.y) == 87 and pd.isna(trace.y[1:-1]).all()
    assert trace.mode == "lines+markers" and trace.fill in (None, "none")
    assert trace.connectgaps is False
    assert "Min: 52  |  Mean: 58  |  Max: 64" in chart.layout.title.text
    assert timeline.sample_chart({"items": [None, None]}, RED, "HR", "bpm") is None


def test_analysis_details_only_include_information_reported_by_oura():
    assert not sleep_analysis_details({})
    assert not sleep_analysis_details({"sleep_algorithm_version": None, "low_battery_alert": False})
    assert not sleep_analysis_details({"sleep_analysis_reason": "unknown"})
    assert sleep_analysis_details({"sleep_algorithm_version": "v1"}) == "Sleep algorithm v1"
    assert sleep_analysis_details({"sleep_analysis_reason": "background_sleep_analysis"}) == "Background analysis"
