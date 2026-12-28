import base64
import json
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import Mock

import numpy as np
import pandas as pd
import pytest
from components.exports import night_json
from components.sleep import READINGS, latency_comparison, phase_breakdown, sleep_analysis_details, sleep_timeline
from components.theme import RED, SLEEP_PHASE_COLORS
from data import providers
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.oura_files import ExportProvider
from data.postgres_provider import PostgresProvider
from streamlit.testing.v1 import AppTest

import streamlit as st

SLEEP_PAGE = str(Path(__file__).parents[1] / "streamlit/pages/2_Sleep.py")
HEART_RATE, HRV = READINGS["Heart rate"], READINGS["HRV"]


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
    assert timeline["layout"]["xaxis"]["range"] == ["2026-07-07T23:59:00", "2026-07-08T00:11:15"]
    assert timeline["data"][-1]["hovertext"] == ["00:10:30 EDT - 00:11:15 EDT"]
    assert [(trace["name"], pd.Timestamp(trace["base"][0])) for trace in timeline["data"]] == [
        ("Awake", pd.Timestamp("2026-07-07 23:59:00")),
        ("Deep", pd.Timestamp("2026-07-07 23:59:30")),
        ("Light", pd.Timestamp("2026-07-08 00:05:30")),
        ("REM", pd.Timestamp("2026-07-08 00:10:30")),
    ]
    assert timeline["data"][0]["hovertext"] == ["23:59:00 EDT - 23:59:30 EDT", "00:04:30 EDT - 00:05:30 EDT"]
    for title, initial, times in [
        ("Heart Rate in Bed", "23:59:00", ["00:04:00", "00:09:00"]),
        ("HRV in Bed", "23:59:15", ["00:02:15", "00:05:15", "00:08:15"]),
    ]:
        plot = next(plot for plot in plots if plot["layout"]["title"]["text"].startswith(title))
        assert plot["layout"]["xaxis"]["range"] == timeline["layout"]["xaxis"]["range"]
        assert [pd.Timestamp(t) for t in plot["data"][0]["x"]] == [
            pd.Timestamp(f"2026-07-07 {initial}"),
            *(pd.Timestamp(f"2026-07-08 {t}") for t in times),
        ]


def test_fine_phases_are_grouped_before_rendering_and_clipped_at_wake():
    bedtime = pd.Timestamp("2026-07-07 23:00:00+00:00")
    session = {
        "bedtime_start": bedtime,
        "bedtime_end": bedtime + pd.Timedelta(hours=8, seconds=15),
        "sleep_phase_30_sec": "44" + "2" * 958 + "13",
    }
    timeline = sleep_timeline(session, "UTC")

    assert timeline.start == bedtime
    assert timeline.end == session["bedtime_end"]
    assert timeline.segments["state"].tolist() == ["Awake", "Light", "Deep"]
    chart = timeline.phase_chart()
    assert [list(trace.x) for trace in chart.data] == [[60_000], [958 * 30_000], [15_000]]


@pytest.mark.parametrize("fine", [None, pd.NA, "", "444", "2x1", "120", 123])
def test_invalid_or_awake_only_fine_phases_fall_back_to_five_minutes(fine):
    session = {"bedtime_start": "2026-11-12T23:50:00Z", "sleep_phase_30_sec": fine, "sleep_phase_5_min": "41"}
    timeline = sleep_timeline(session, "UTC")

    assert timeline.resolution == "5 min"
    assert timeline.start == pd.Timestamp("2026-11-12T23:50:00Z")
    assert timeline.between_sleep_stages().start == pd.Timestamp("2026-11-12T23:55:00Z")


def test_legacy_night_can_focus_on_sleep_and_uses_five_minute_samples():
    session = {
        "bedtime_start": "2026-11-12T23:50:00",
        "sleep_phase_5_min": "441141334",
    }
    timeline = sleep_timeline(session, "America/Toronto")

    assert timeline.segments["state"].tolist() == ["Awake", "Deep", "Awake", "Deep", "REM", "Awake"]
    timeline = timeline.between_sleep_stages()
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
            # Isolate the sleep-duration check from the check for missing stages at wake-up.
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


@pytest.mark.parametrize("reading", [HEART_RATE, HRV])
def test_invalid_samples_leave_gaps_without_moving_the_rest_across_the_repeated_hour(reading):
    series = {"interval": 300, "items": [58, -1, True, "57", None, float("inf"), 68, 62]}
    session = {
        "bedtime_start": "2026-11-01T01:55:00-04:00",
        "sleep_phase_5_min": "41122233",
        reading.samples: series,
    }
    timeline = sleep_timeline(session, "America/Toronto")
    table = timeline.sample_table(session, reading)
    assert table["Time"].iloc[[0, 6]].tolist() == ["01:55:00 EDT", "01:25:00 EST"]
    assert table["Stage"].iloc[6] == "REM"
    assert table[reading.unit].iloc[1:6].isna().all()
    for chart in (
        timeline.night_chart(session, reading),
        timeline.sample_chart(series, reading.color, reading.title, reading.unit),
    ):
        trace = chart.data[0]
        assert pd.isna(trace.y[1:6]).all()
        assert list(trace.y[6:]) == [68, 62]
        assert trace.connectgaps is False
    summary = timeline.night_summary(session, reading)
    assert f"Lowest 58 {reading.unit} at 01:55 EDT (Awake)" in summary
    assert f"Mean 63 {reading.unit}" in summary
    assert f"Highest 68 {reading.unit} at 01:25 EST (REM)" in summary
    assert "5 of 8 samples missing" in summary
    assert series["items"][1] == -1


@pytest.mark.parametrize("interval", [0, -1, True, float("nan"), "30"])
def test_invalid_sampling_intervals_do_not_produce_a_curve(interval):
    session = {"bedtime_start": "2026-11-12T23:00:00Z", "sleep_phase_5_min": "12"}
    session["hrv"] = {"interval": interval, "items": [58, 52]}
    timeline = sleep_timeline(session, "UTC")
    assert timeline.night_chart(session, HRV) is None
    assert timeline.night_summary(session, HRV) is None


def test_file_samples_keep_their_slots_and_distinguish_a_zero_from_a_negative_value():
    raw = (
        b"day;type;total_sleep_duration;bedtime_start;sleep_phase_5_min;hrv\n"
        b'2027-01-01;long_sleep;1200;2026-12-31T23:55:00-05:00;2211;{"items":[0,-1,54.5,70],"interval":300}\n'
    )
    session = ExportProvider([("sleepmodel.csv", raw)]).sleep_session(date(2027, 1, 1))
    timeline = sleep_timeline(session, "America/Toronto")
    table = timeline.sample_table(session, HRV)
    assert table["ms"].iloc[[0, 2, 3]].tolist() == [0, 54.5, 70]
    assert pd.isna(table["ms"].iloc[1])
    assert table["Time"].iloc[2] == "00:05:00 EST"
    assert timeline.night_chart({"hrv": {"items": [-1, -2]}}, HRV) is None


def test_analysis_details_only_include_information_reported_by_oura():
    assert not sleep_analysis_details({})
    assert not sleep_analysis_details({"sleep_algorithm_version": None, "low_battery_alert": False})
    assert not sleep_analysis_details({"sleep_analysis_reason": "unknown"})
    assert sleep_analysis_details({"sleep_algorithm_version": "v1"}) == "Sleep algorithm v1"
    assert sleep_analysis_details({"sleep_analysis_reason": "background_sleep_analysis"}) == "Background analysis"


def _open_page(monkeypatch, provider, start=None, end=None, timezone="America/Toronto"):
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    st.cache_data.clear()
    page = AppTest.from_file(SLEEP_PAGE, default_timeout=20)
    page.session_state["user_timezone"] = timezone
    if start:
        page.session_state["start_date"], page.session_state["end_date"] = start, end
    page.run()
    assert not page.exception, [str(error) for error in page.exception]
    return page


def _plots(block):
    specs = [json.loads(chart.proto.spec) for chart in block.get("plotly_chart")]
    return {spec["layout"]["title"]["text"].split("<br>")[0]: spec for spec in specs}


def _values(raw):
    """Plotly ships numeric arrays as base64. Return plain numbers, with None for gaps."""
    if isinstance(raw, dict):
        raw = np.frombuffer(base64.b64decode(raw["bdata"]), dtype=raw["dtype"])
    return [None if pd.isna(value) else float(value) for value in raw]


def _separate_charts(page):
    return next(block for block in page.expander if block.label == "Separate charts")


NIGHT = date(2026, 7, 8)
NIGHT_RECORD = {
    "id": "night",
    "day": NIGHT.isoformat(),
    "type": "long_sleep",
    "bedtime_start": "2026-07-08T03:59:00+00:00",
    "bedtime_end": "2026-07-08T04:15:00+00:00",
    # Asleep from 23:59:30, with 30-second phases and slower samples.
    "sleep_phase_30_sec": "4" + "1" * 10 + "44" + "2" * 10 + "3" * 9,
    "sleep_phase_5_min": "414",
    "heart_rate": {"interval": 300, "items": [49, 51, None, 53]},
    "hrv": {"timestamp": "2026-07-08T03:59:30+00:00", "interval": 240, "items": [34, 35, 33, 37]},
    "average_heart_rate": 52.4,
    "average_hrv": 35,
}


def _api_night(record):
    provider = ApiProvider("test-token")
    provider._fetch_cached = lambda endpoint, *_args, **_kwargs: [record] if endpoint == "sleep" else []
    return provider


def _postgres_night(monkeypatch, record):
    """Return rows as psycopg2 does: parsed dates and JSONB, NaN for a NULL number."""
    row = record | {name: pd.Timestamp(record[name]) for name in ("bedtime_start", "bedtime_end")}
    row |= {"day": NIGHT, "total_sleep": float("nan"), "latency": float("nan")}

    def query(sql, params=None):
        if "SELECT * FROM sleep" in sql:
            return pd.DataFrame([row])
        if "SELECT DISTINCT day FROM sleep" in sql:
            return pd.DataFrame({"day": [NIGHT]})
        return pd.DataFrame()

    monkeypatch.setattr("data.postgres_provider.query_df", query)
    return PostgresProvider()


def test_night_removed_between_the_picker_and_detail_read_does_not_show_another_night(monkeypatch):
    provider = _api_night(NIGHT_RECORD)
    monkeypatch.setattr(provider, "sleep_session", lambda _day: {})
    page = _open_page(monkeypatch, provider, NIGHT, NIGHT)
    assert "No sleep data for this night." in [warning.value for warning in page.warning]
    assert "Total Sleep" not in [metric.label for metric in page.metric]
    assert "Compare with another device" in [section.label for section in page.expander]
    assert not any("JSON" in button.label for button in page.get("download_button"))


@pytest.fixture(params=["api", "postgres"])
def open_night(request, monkeypatch):
    def start(**changes):
        record = NIGHT_RECORD | changes
        provider = _api_night(record) if request.param == "api" else _postgres_night(monkeypatch, record)
        return _open_page(monkeypatch, provider, NIGHT, NIGHT)

    return start


def test_nightly_low_is_separate_from_the_visible_points(open_night):
    page = open_night(lowest_heart_rate=42, heart_rate={"interval": 300, "items": [58, -1, 62, 68]})
    assert not page.exception
    assert any("Lowest 58 bpm" in c.value and "Mean 63 bpm" in c.value for c in page.caption)
    assert any("Lowest HR" in c.value and "30-second" in c.value for c in page.caption)
    page.segmented_control[0].select("HRV").run()
    assert not any("Lowest HR" in c.value and "30-second" in c.value for c in page.caption)


def test_awake_edges_keep_both_peaks_and_can_be_hidden(open_night):
    page = open_night(
        bedtime_start="2026-07-08T03:00:00Z",
        bedtime_end="2026-07-08T03:50:00Z",
        sleep_phase_30_sec="4" * 20 + "2" * 40 + "4" * 40,
        heart_rate={"items": [80, 82, 55, 54, 53, 52, 70, 85, 90, 88, 99]},
        hrv={"items": [72, 65, 48, 51, None, 49, 41, 42, 44, 40, 0]},
    )
    title = "Heart Rate (bpm) by Sleep Phase"
    points = _plots(page)[title]["data"][0]
    assert _values(points["y"]) == [80, 82, 55, 54, 53, 52, 70, 85, 90, 88]
    assert points["customdata"] == ["Awake"] * 2 + ["Light"] * 4 + ["Awake"] * 4
    assert any("Highest 90 bpm at 23:40 EDT (Awake)" in cap.value for cap in page.caption)
    assert any("America/Toronto" in cap.value and "sample" in cap.value for cap in page.caption)

    page.toggle(key="sleep_hide_outer_awake").set_value(True).run()
    assert not page.exception
    assert _values(_plots(page)[title]["data"][0]["y"]) == [55, 54, 53, 52]
    assert any("Highest 55 bpm at 23:10 EDT (Light)" in cap.value for cap in page.caption)
    assert not any("Highest 90 bpm" in cap.value for cap in page.caption)
    page.segmented_control[0].select("HRV").run()
    assert _values(_plots(page)["HRV (ms) by Sleep Phase"]["data"][0]["y"]) == [48, 51, None, 49]
    page.toggle(key="sleep_hide_outer_awake").set_value(False).run()
    assert _values(_plots(page)["HRV (ms) by Sleep Phase"]["data"][0]["y"]) == [
        72,
        65,
        48,
        51,
        None,
        49,
        41,
        42,
        44,
        40,
    ]


def test_fallback_uses_time_asleep_and_keeps_a_low_after_prolonged_wake():
    session = {
        "bedtime_start": "2026-10-09T23:00:00-04:00",
        "sleep_phase_30_sec": "2" * 40 + "4" * 50 + "2" * 30,
        "sleep_phase_5_min": "222244444" + "2" * 9,
        "total_sleep": 3900,
        "heart_rate": {"items": [55] * 4 + [70] * 5 + [55] * 3 + [48, 47, 46, 47, 48, 49]},
    }
    timeline = sleep_timeline(session, "America/Toronto")
    assert timeline.resolution == "5 min"
    assert "Lowest 46 bpm at 00:10 EDT (Light)" in timeline.night_summary(session, HEART_RATE)
    assert len(timeline.samples(session["heart_rate"])) == 18


def test_a_short_recording_without_a_complete_alternative_has_an_explicit_note(open_night):
    page = open_night(
        sleep_phase_30_sec="1" * 10 + "4" * 2,
        sleep_phase_5_min=None,
        total_sleep_duration=900,
        total_sleep=900,
    )
    assert any("stage recording is incomplete" in item.value for item in page.caption)
    assert "Heart Rate (bpm) by Sleep Phase" in _plots(page)


def test_time_table_preserves_partial_intervals_and_uses_the_stage_at_the_timestamp(open_night):
    page = open_night(
        bedtime_start="2026-07-08T03:00:00Z",
        bedtime_end="2026-07-08T03:30:00Z",
        sleep_phase_30_sec="2" * 22 + "4" * 7 + "2" * 31,
        heart_rate={"items": [55, None, 69, 55, 54, 55, 90]},
    )
    assert not any("bpm" in table.value for table in page.dataframe)
    page.session_state["sleep_sample_table"] = True
    page.run()
    assert not page.exception
    samples = next(table.value for table in page.dataframe if "bpm" in table.value)
    assert len(samples) == 6
    assert list(samples.iloc[2]) == ["23:10:00 EDT", "Light", 69]
    assert pd.isna(samples["bpm"].iloc[1])
    assert samples["Time"].iloc[-1] == "23:25:00 EDT"


def test_night_chart_joins_time_phase_value_and_unit_at_each_recorded_sample(open_night):
    page = open_night()
    chart = _plots(page)["Heart Rate (bpm) by Sleep Phase"]
    points = chart["data"][0]

    # Four measurements including the one before falling asleep, each on its own clock.
    assert [pd.Timestamp(x) for x in points["x"]] == [
        pd.Timestamp("2026-07-07 23:59:00"),
        *(pd.Timestamp(f"2026-07-08 {clock}") for clock in ["00:04:00", "00:09:00", "00:14:00"]),
    ]
    assert _values(points["y"]) == [49, 51, None, 53]
    assert points["customdata"] == ["Awake", "Deep", "Light", "REM"]
    assert points["hovertext"] == ["23:59:00 EDT", "00:04:00 EDT", "00:09:00 EDT", "00:14:00 EDT"]
    assert points["marker"]["color"] == [SLEEP_PHASE_COLORS[phase] for phase in points["customdata"]]
    assert points["hovertemplate"] == "<b>%{y} bpm</b><br>%{customdata} · %{hovertext}<extra></extra>"
    assert points["connectgaps"] is False

    page.segmented_control[0].select("HRV").run()
    assert not page.exception
    plots = _plots(page)
    assert "Heart Rate (bpm) by Sleep Phase" not in plots
    points = plots["HRV (ms) by Sleep Phase"]["data"][0]
    assert _values(points["y"]) == [34, 35, 33, 37]
    assert points["customdata"] == ["Deep", "Deep", "Light", "REM"]
    assert points["hovertext"][0] == "23:59:30 EDT"
    assert "ms</b>" in points["hovertemplate"]


def test_night_chart_draws_each_phase_in_its_own_lane_on_the_same_clock(open_night):
    page = open_night()
    chart = _plots(page)["Heart Rate (bpm) by Sleep Phase"]
    timeline = _plots(page)["Sleep Phase Timeline (30 s)"]
    lanes = chart["data"][1:]

    assert {lane["name"] for lane in lanes} == {"Deep", "Awake", "Light", "REM"}
    for lane, bar in zip(lanes, timeline["data"]):
        assert lane["yaxis"] == "y2" and set(lane["y"]) == {lane["name"]}
        assert lane["hovertext"] == bar["hovertext"]
        assert lane["base"] == bar["base"]
    assert chart["layout"]["yaxis2"]["categoryarray"] == ["Deep", "Light", "REM", "Awake"]
    assert chart["layout"]["xaxis"]["range"] == timeline["layout"]["xaxis"]["range"]


def test_night_chart_follows_the_theme_and_leaves_swipes_to_the_page(open_night):
    layout = _plots(open_night())["Heart Rate (bpm) by Sleep Phase"]["layout"]

    assert "color" not in layout.get("font", {})
    assert "paper_bgcolor" not in layout and "plot_bgcolor" not in layout
    assert layout["dragmode"] is False
    # Unlike -1, a finite distance keeps Plotly from matching a phase bar far from the pointer.
    assert layout["hovermode"] == "closest" and layout["hoverdistance"] > 0


def test_night_summary_names_the_phase_of_each_extreme_and_counts_gaps(open_night):
    page = open_night()
    summary = (
        "Lowest 49 bpm at 23:59 EDT (Awake) · Mean 51 bpm · Highest 53 bpm at 00:14 EDT (REM)"
        " · Gaps: 1 of 4 samples missing"
    )
    assert summary in [caption.value for caption in page.caption]
    assert not page.info or all("samples" not in info.value for info in page.info)

    timeline = sleep_timeline({"bedtime_start": "2026-07-08T03:00:00Z", "sleep_phase_5_min": "1223"}, "UTC")
    repeated = timeline.night_summary({"heart_rate": {"items": [52, 48, 48, 60.5]}}, HEART_RATE)
    assert repeated == "Lowest 48 bpm first at 03:05 UTC (Light) · Mean 52 bpm · Highest 60.5 bpm at 03:15 UTC (REM)"


def test_separate_charts_stay_available_behind_the_combined_one(open_night):
    block = _separate_charts(open_night())
    assert not block.proto.expanded
    assert list(_plots(block)) == ["Sleep Phase Timeline (30 s)", "Heart Rate in Bed", "HRV in Bed"]


@pytest.mark.parametrize(
    "samples",
    [
        pytest.param(None, id="absent"),
        pytest.param({"interval": 300, "items": [None, None, None, None]}, id="all-missing"),
        pytest.param({"timestamp": "2026-07-08T09:00:00+00:00", "interval": 300, "items": [50, 51]}, id="outside"),
    ],
)
@pytest.mark.parametrize("average", [52.4, None])
def test_a_reading_without_a_curve_is_explained_next_to_the_phases(open_night, samples, average):
    page = open_night(heart_rate=samples, average_heart_rate=average)
    note = "Heart Rate: no valid samples between 23:59 EDT and 00:15 EDT, so there is no curve for this night."
    if average is not None:
        note += " Oura reports the nightly average (52 bpm) separately."

    assert note in [info.value for info in page.info]
    block = _separate_charts(page)
    assert block.proto.expanded
    assert list(_plots(block)) == ["Sleep Phase Timeline (30 s)", "HRV in Bed"]
    assert not any("by Sleep Phase" in title for title in _plots(page))

    page.segmented_control[0].select("HRV").run()
    assert not page.exception
    assert "HRV (ms) by Sleep Phase" in _plots(page)
    assert note not in [info.value for info in page.info]


@pytest.mark.parametrize("average", [35, None])
def test_unusable_phases_are_explained_instead_of_leaving_a_blank(open_night, average):
    page = open_night(sleep_phase_30_sec=None, sleep_phase_5_min="444", average_hrv=average)
    (note,) = [info.value for info in page.info if "sleep timeline" in info.value]

    assert note.startswith("The sleep phases or bedtime for this night are missing or incomplete")
    assert note.endswith("Oura reports the summary values above separately.") is (average is not None)
    assert not page.segmented_control
    assert not any("Sleep Phase Timeline" in title for title in _plots(page))


@pytest.mark.parametrize(
    ("bedtime", "clocks"),
    [
        ("2026-11-01T05:50:00Z", ["01:50 EDT", "01:55 EDT", "01:00 EST", "01:05 EST"]),
        ("2026-03-08T06:50:00Z", ["01:50 EST", "01:55 EST", "03:00 EDT", "03:05 EDT"]),
    ],
)
def test_night_chart_separates_the_repeated_hour(bedtime, clocks):
    session = {"bedtime_start": bedtime, "sleep_phase_5_min": "1223", "hrv": {"items": [40, 41, 42, 43]}}
    timeline = sleep_timeline(session, "America/Toronto")
    chart = timeline.night_chart(session, HRV)
    points = chart.data[0]

    assert list(points.hovertext) == [clock.replace(" ", ":00 ") for clock in clocks]
    assert list(points.customdata) == ["Deep", "Light", "Light", "REM"]
    assert set(pd.Series(pd.to_datetime(points.x)).diff().dropna()) == {pd.Timedelta(minutes=5)}
    assert chart.layout.xaxis.ticktext[0] == clocks[0]
    summary = timeline.night_summary(session, HRV)
    assert f"Lowest 40 ms at {clocks[0]} (Deep)" in summary
    assert f"Highest 43 ms at {clocks[-1]} (REM)" in summary


def test_demo_night_matches_its_phase_codes_and_keeps_the_chosen_reading(monkeypatch):
    provider = DemoProvider()
    end = date.today() - timedelta(days=1)
    page = _open_page(monkeypatch, provider, end - timedelta(days=5), end)
    page.segmented_control[0].select("HRV").run()
    page.sidebar.selectbox[0].select(end - timedelta(days=3)).run()

    assert not page.exception
    assert page.segmented_control[0].value == "HRV"
    session = provider.sleep_session(end - timedelta(days=3))
    codes, values = session["sleep_phase_5_min"], session["hrv"]["items"]
    points = _plots(page)["HRV (ms) by Sleep Phase"]["data"][0]
    names = {"1": "Deep", "2": "Light", "3": "REM", "4": "Awake"}
    assert points["customdata"] == [names[code] for code in codes]
    assert _values(points["y"]) == values


WEEK = pd.date_range("2026-11-09", periods=7)  # Monday to Sunday.


@pytest.mark.parametrize(
    ("minutes", "expected"),
    [
        pytest.param(
            [10, 0, None, 7, 30, 4, 6],
            "Median latency: Mon-Fri **8.5 min** (4 nights) · Sat-Sun **5 min** (2 nights)"
            " · **3.5 min shorter** on Sat-Sun",
            id="missing-skipped-zero-kept",
        ),
        pytest.param(
            [5, None, None, None, None, None, 9.25],
            "Median latency: Mon-Fri **5 min** (1 night) · Sat-Sun **9.2 min** (1 night)"
            " · **4.2 min longer** on Sat-Sun",
            id="single-nights",
        ),
        pytest.param(
            [0, 1 / 60, None, None, None, 0.5, 0.5],
            "Median latency: Mon-Fri **0.01 min** (2 nights) · Sat-Sun **0.5 min** (2 nights)"
            " · **0.49 min longer** on Sat-Sun",
            id="positive-median-under-one-second",
        ),
        pytest.param(
            [8, 8, 8, 8, 8, 8, 8],
            "Median latency: Mon-Fri **8 min** (5 nights) · Sat-Sun **8 min** (2 nights) · No difference",
            id="equal",
        ),
        pytest.param(
            [8, 9, 10, None, None, None, None],
            "Median latency: Mon-Fri **9 min** (3 nights) · Sat-Sun no reading",
            id="one-group",
        ),
        pytest.param([None] * 7, None, id="all-missing"),
    ],
)
def test_latency_comparison_uses_recorded_nights_only(minutes, expected):
    assert latency_comparison(pd.DataFrame({"day": WEEK, "latency_min": minutes})) == expected
    # PostgreSQL returns dates and may leave a column of objects.
    rows = pd.DataFrame({"day": WEEK.date, "latency_min": pd.Series(minutes, dtype=object)})
    assert latency_comparison(rows) == expected


def test_latency_comparison_only_counts_the_selected_dates(monkeypatch):
    provider = DemoProvider()
    end = date.today() - timedelta(days=1)
    start = end - timedelta(days=13)
    page = _open_page(monkeypatch, provider, start, end)

    comparison = latency_comparison(provider.sleep_latency_trend(start, end))
    assert "(10 nights)" in comparison and "(4 nights)" in comparison
    assert comparison in [element.value for element in page.markdown]


def test_latency_chart_places_a_single_zero_in_the_selected_period_and_exports_the_missing_days(monkeypatch):
    source = (
        "day;type;total_sleep_duration;latency\n"
        "2025-12-30;long_sleep;25200;\n"
        "2026-01-01;long_sleep;25200;0\n"
        "2026-01-01;sleep;1800;600\n"
    )
    provider = ExportProvider([("sleepmodel.csv", source.encode())])
    published = {}
    monkeypatch.setattr("components.exports.download_csv", lambda name, content: published.update({name: content}))
    page = _open_page(monkeypatch, provider, date(2025, 12, 29), date(2026, 1, 2))
    plot = _plots(page)["Sleep Latency Trend"]
    dates = pd.date_range("2025-12-29", "2026-01-02")
    measured, average = plot["data"]
    assert [pd.Timestamp(x) for x in measured["x"]] == list(dates)
    assert _values(measured["y"]) == [None, None, None, 0, None]
    assert "markers" in measured["mode"] and measured["cliponaxis"] is False
    assert measured["zorder"] > average.get("zorder", 0)
    assert plot["layout"]["yaxis"]["range"][0] == 0
    assert plot["layout"]["hovermode"] == "x unified"
    assert plot["layout"]["xaxis"]["hoverformat"] == "%Y-%m-%d"
    assert all(" min" in trace["hovertemplate"] for trace in (measured, average))
    assert any("1 of 5 days" in c.value and "4 without a reading" in c.value for c in page.caption)
    assert published["sleep-latency"] == (
        b"day,latency_seconds,latency_minutes\n2025-12-29,,\n2025-12-30,,\n2025-12-31,,\n2026-01-01,0,0\n2026-01-02,,\n"
    )


def test_latency_csv_distinguishes_seconds_from_contributor_points_and_drops_prior_dates(monkeypatch):
    nights = (
        "day;type;total_sleep_duration;latency\n"
        "2026-12-13;long_sleep;25200;600\n"
        "2026-12-14;long_sleep;25200;30\n"
        "2026-12-15;long_sleep;25200;61\n"
    )
    provider = ExportProvider(
        [
            ("sleepmodel.csv", nights.encode()),
            ("dailysleep.csv", b'day;score;contributors\n2026-12-14;80;{"latency":92}\n'),
        ]
    )
    published = {}
    monkeypatch.setattr("components.exports.download_csv", lambda name, content: published.update({name: content}))
    page = _open_page(monkeypatch, provider, date(2026, 12, 14), date(2026, 12, 15))
    assert "latency_score" in published["sleep"].decode().splitlines()[0]
    assert "92" in published["sleep"].decode().splitlines()[1]
    assert published["sleep-latency"] == (
        b"day,latency_seconds,latency_minutes\n2026-12-14,30,0.5\n2026-12-15,61,1.0167\n"
    )
    assert _values(_plots(page)["Sleep Latency Trend"]["data"][1]["y"])[0] == 5.25


def test_contributors_table_shows_the_overall_score_beside_a_pinned_date(monkeypatch):
    provider = DemoProvider()
    table = pd.DataFrame({"Date": ["2026-11-10", "2026-11-09"], "Score": [81, None], "Timing": [70, 0]})
    monkeypatch.setattr(provider, "sleep_contributors_table", lambda *_: table)
    page = _open_page(monkeypatch, provider)

    (shown,) = page.dataframe
    columns = json.loads(shown.proto.columns)
    assert columns["Date"]["pinned"] is True
    for name in ("Score", "Timing"):
        assert columns[name]["type_config"]["type"] == "progress"
        assert (columns[name]["type_config"]["min_value"], columns[name]["type_config"]["max_value"]) == (0, 100)
    assert pd.isna(shown.value["Score"].iloc[1]) and shown.value["Timing"].iloc[1] == 0


# Each phase with its field in Oura's API and export, its database column and its key in the night JSON.
PHASE_FIELDS = {
    "Deep": ("deep_sleep_duration", "deep_sleep", "deep_seconds"),
    "Light": ("light_sleep_duration", "light_sleep", "light_seconds"),
    "REM": ("rem_sleep_duration", "rem_sleep", "rem_seconds"),
    "Awake": ("awake_time", "awake_time", "awake_seconds"),
}
FULL_NIGHT = {"Deep": 3600, "Light": 14400, "REM": 7200, "Awake": 3600}


def _phase_source(kind, monkeypatch, nights, **extra):
    """The same nights read from an Oura export, the API or PostgreSQL. None is a blank cell, a null or a NULL."""
    records = [
        {"id": day.isoformat(), "day": day.isoformat(), "type": "long_sleep", "total_sleep_duration": 25200}
        | {PHASE_FIELDS[phase][0]: seconds for phase, seconds in phases.items()}
        for day, phases in nights.items()
    ]
    if kind == "file":
        return ExportProvider([("sleepmodel.csv", pd.DataFrame(records, dtype=object).to_csv(index=False).encode())])
    if kind == "api":
        provider = ApiProvider("test-token")
        payloads = {"sleep": records} | extra

        def fetch(endpoint, start=None, end=None, **_kwargs):
            return [row for row in payloads.get(endpoint, []) if start.isoformat() <= row["day"] <= end.isoformat()]

        provider._fetch_cached = fetch
        return provider

    def query(sql, params=None):
        if "FROM sleep_time" in sql:
            return pd.DataFrame(extra.get("sleep_time", []))
        if "SELECT DISTINCT day FROM sleep" in sql:
            return pd.DataFrame({"day": sorted(nights, reverse=True)})
        if "SELECT * FROM sleep" in sql:
            row = {PHASE_FIELDS[phase][1]: seconds for phase, seconds in nights[params["night"]].items()}
            return pd.DataFrame([{"day": params["night"], "total_sleep": 25200} | row])
        for unit in (60, 3600):
            if "AS deep" in sql and f"{unit}.0 AS deep" in sql.replace(" / ", "/"):
                days = [params["night"]] if "night" in params else sorted(nights)
                rows = [
                    {"day": day} | {phase.lower(): None if s is None else s / unit for phase, s in nights[day].items()}
                    for day in days
                ]
                return pd.DataFrame(rows)
        return pd.DataFrame()

    monkeypatch.setattr("data.postgres_provider.query_df", query)
    return PostgresProvider()


def _phase_json(provider, night):
    summary = json.loads(night_json(night, provider.sleep_session(night), pd.DataFrame()))["primary_sleep"]
    return {phase: summary[fields[2]] for phase, fields in PHASE_FIELDS.items()}


def _texts(elements):
    return [element.value for element in elements]


@pytest.mark.parametrize("kind", ["file", "api", "postgres"])
def test_a_missing_phase_keeps_the_known_minutes_without_percentages(monkeypatch, kind):
    previous = NIGHT - timedelta(days=1)
    nights = {previous: FULL_NIGHT | {"REM": 0}, NIGHT: FULL_NIGHT | {"REM": None}}
    provider = _phase_source(kind, monkeypatch, nights)
    page = _open_page(monkeypatch, provider, previous, NIGHT)

    plots = _plots(page)
    assert "Sleep Phases (minutes)" not in plots
    bars = plots["Recorded Sleep Phases (minutes)"]["data"][0]
    assert dict(zip(bars["y"], _values(bars["x"]), strict=True)) == {"Deep": 60, "Light": 240, "Awake": 60}
    assert bars["marker"]["color"] == [SLEEP_PHASE_COLORS[phase] for phase in bars["y"]]
    assert "Duration missing for this night: REM. Percentages need all four phases." in _texts(page.caption)
    assert _phase_json(provider, NIGHT) == nights[NIGHT]

    # Only the other night has percentages, and its recorded zero is one of them.
    shares = {
        trace["name"]: (trace["x"], _values(trace["customdata"]))
        for trace in plots["Sleep Phases Stacked (%)"]["data"]
        if "customdata" in trace
    }
    assert {name: values for name, (_, values) in shares.items()} == {
        "deep": [pytest.approx(100 / 6)],
        "light": [pytest.approx(400 / 6)],
        "rem": [0],
        "awake": [pytest.approx(100 / 6)],
    }
    assert {pd.Timestamp(day).date() for days, _ in shares.values() for day in days} == {previous}
    assert "Nights without the phase durations needed for percentages: 1 of 2." in _texts(page.caption)

    page.sidebar.selectbox[0].select(previous).run()
    assert not page.exception
    plots = _plots(page)
    pie = plots["Sleep Phases (minutes)"]["data"][0]
    assert "REM · 0 min" in pie["labels"]
    assert dict(zip(pie["customdata"], _values(pie["values"]), strict=True)) == {
        "Deep": 60,
        "Light": 240,
        "REM": 0,
        "Awake": 60,
    }
    assert "Recorded Sleep Phases (minutes)" not in plots
    assert not any("Duration missing" in text for text in _texts(page.caption))
    assert _phase_json(provider, previous) == nights[previous]


@pytest.mark.parametrize("kind", ["file", "api", "postgres"])
def test_a_night_without_any_phase_duration_says_so_and_keeps_its_total(monkeypatch, kind):
    nights = {NIGHT: dict.fromkeys(FULL_NIGHT)}
    provider = _phase_source(kind, monkeypatch, nights)
    page = _open_page(monkeypatch, provider, NIGHT, NIGHT)

    assert not any("Sleep Phases" in title for title in _plots(page))
    assert "Deep, light, REM and awake durations are all missing for this night." in _texts(page.info)
    assert "No night in this period has the phase durations needed for percentages." in _texts(page.info)
    assert any(">Total Sleep<" in text and "7.0h" in text for text in _texts(page.markdown))
    assert _phase_json(provider, NIGHT) == nights[NIGHT]


@pytest.mark.parametrize("kind", ["file", "api", "postgres"])
def test_a_single_night_with_a_missing_phase_has_no_blank_percentage_chart(monkeypatch, kind):
    provider = _phase_source(kind, monkeypatch, {NIGHT: FULL_NIGHT | {"Deep": None, "Awake": None}})
    page = _open_page(monkeypatch, provider, NIGHT, NIGHT)

    assert "Sleep Phases Stacked (%)" not in _plots(page)
    assert "No night in this period has the phase durations needed for percentages." in _texts(page.info)
    assert "Duration missing for this night: Deep, Awake. Percentages need all four phases." in _texts(page.caption)


def test_four_recorded_zeros_are_shown_as_minutes_instead_of_an_empty_donut():
    fig, note = phase_breakdown({"deep": 0, "light": 0.0, "rem": 0, "awake": 0})
    assert (fig.data[0].type, list(fig.data[0].x), note) == ("bar", [0, 0, 0, 0], None)
    # In any other position, Plotly leaves out the "0 min" label.
    assert (fig.data[0].textposition, fig.data[0].texttemplate) == ("outside", "%{x:.0f} min")


@pytest.mark.parametrize("missing", [None, float("nan"), pd.NA])
def test_every_kind_of_missing_duration_is_left_out(missing):
    fig, note = phase_breakdown({"deep": 60, "light": missing, "rem": 0})
    assert dict(zip(fig.data[0].y, fig.data[0].x, strict=True)) == {"Deep": 60, "REM": 0}
    assert note.startswith("Duration missing for this night: Light, Awake.")
    assert phase_breakdown({"deep": missing})[0] is None


@pytest.mark.parametrize("kind", ["api", "postgres"])
@pytest.mark.parametrize(
    ("window", "recommendation", "cards"),
    [
        ((-3600, 1800), "follow_optimal_bedtime", {"Optimal Bedtime": "23:00 - 00:30", "Recommendation": "Follow"}),
        ((-3600, 1800), None, {"Optimal Bedtime": "23:00 - 00:30"}),
        ((None, None), "earlier_bedtime", {"Bedtime": "Earlier Bedtime"}),
        ((None, None), None, {}),
        (None, None, {}),
    ],
)
def test_bedtime_cards_only_show_what_oura_reported(monkeypatch, kind, window, recommendation, cards):
    rows = []
    if window and kind == "api":
        offsets = {"start_offset": window[0], "end_offset": window[1]}
        rows = [{"day": NIGHT.isoformat(), "optimal_bedtime": offsets, "recommendation": recommendation}]
    elif window:
        names = ("optimal_bedtime_start", "optimal_bedtime_end", "recommendation")
        rows = [dict(zip(names, (*window, recommendation), strict=True))]
    if rows:
        rows[0]["day"] = "2026-07-01"
    provider = _phase_source(kind, monkeypatch, {NIGHT: FULL_NIGHT}, sleep_time=rows)
    page = _open_page(monkeypatch, provider, NIGHT, NIGHT)

    shown = {
        title: text
        for title in ("Optimal Bedtime", "Bedtime", "Recommendation")
        for text in _texts(page.markdown)
        if f">{title}</div>" in text
    }
    assert shown.keys() == cards.keys()
    assert all(value in shown[title] for title, value in cards.items())
    assert ("Oura recommendation for 2026-07-01." in _texts(page.caption)) is bool(cards)
    assert ("No bedtime recommendation is available up to 2026-07-08." in _texts(page.info)) is (not cards)
