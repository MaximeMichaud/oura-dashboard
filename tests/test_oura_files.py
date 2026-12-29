"""A file session uses only the selected readings and never falls back to live data."""

import csv
import io
import json
from datetime import date
from pathlib import Path
from unittest.mock import Mock

import pandas as pd
import pytest
from data import oura_files
from data.oura_files import ExportError, ExportProvider
from streamlit.testing.v1 import AppTest

ROOT = Path(__file__).parents[1] / "streamlit"
DAY = date(2023, 11, 5)
PREV = date(2023, 11, 4)


def _csv(*records, delimiter=";"):
    out = io.StringIO()
    writer = csv.DictWriter(
        out, fieldnames=list(dict.fromkeys(key for row in records for key in row)), delimiter=delimiter
    )
    writer.writeheader()
    writer.writerows(records)
    return out.getvalue().encode("utf-8-sig")


def _sleep(**extra):
    return {"day": DAY, "type": "long_sleep", "total_sleep_duration": 25200, **extra}


def _files():
    # Clock changes from EDT to EST. Preserve both offsets and the gap in the heart rate series.
    series = {"interval": 300, "timestamp": "2023-11-04T23:00:00-04:00", "items": [51, None, 50, 48]}
    return [
        (
            "sleepmodel.csv",
            _csv(
                _sleep(
                    id="night",
                    bedtime_start="2023-11-04T23:00:00-04:00",
                    bedtime_end="2023-11-05T07:00:00-05:00",
                    deep_sleep_duration=3600,
                    light_sleep_duration=14400,
                    rem_sleep_duration=7200,
                    awake_time=7200,
                    average_hrv=45,
                    efficiency=78,
                    lowest_heart_rate=48,
                    average_breath=14.2,
                    latency=0,
                    sleep_phase_5_min="12" * 54,
                    heart_rate=json.dumps(series),
                    comment="do not keep",
                ),
                _sleep(day=PREV, average_hrv=41, id="first"),
                _sleep(type="late_nap", id="nap", total_sleep_duration=3600, average_hrv=90),
            ),
        ),
        (
            "dailysleep.csv",
            _csv({"day": DAY, "score": 83, "contributors": json.dumps({"deep_sleep": 91, "timing": None})}),
        ),
        (
            "dailyreadiness.csv",
            _csv(
                {
                    "day": DAY,
                    "score": 70,
                    "temperature_deviation": -0.17,
                    "contributors": json.dumps({"body_temperature": 0}),
                },
                delimiter=",",
            ),
        ),
        (
            "dailyactivity.csv",
            _csv({"day": PREV, "steps": 4000, "score": 71, "non_wear_time": 300}, {"day": DAY, "steps": 0}),
        ),
        (
            "workout.csv",
            _csv(
                {
                    "day": PREV,
                    "activity": "walking",
                    "calories": 125,
                    "distance": 1234,
                    "start_datetime": "2023-11-04T19:00:00-04:00",
                    "end_datetime": "2023-11-04T19:30:00-04:00",
                }
            ),
        ),
    ]


def test_load_join_filter_and_parse_the_original_units():
    p = ExportProvider(_files())
    assert (p.first_night, p.last_night, p.nights) == (PREV, DAY, 2)
    assert p.available_nights(PREV, DAY) == [DAY, PREV]
    assert p.available_nights(DAY, DAY) == [DAY]
    assert p.sleep_session(date(2023, 11, 6)) is None
    session = p.sleep_session(DAY)
    assert session["bedtime_start"].endswith("-04:00") and session["bedtime_end"].endswith("-05:00")
    assert session["heart_rate"]["items"] == [51, None, 50, 48]
    assert session["total_sleep"] == 25200 and session["latency"] == 0 and session["average_hrv"] == 45
    assert p.sleep_duration_breakdown(DAY, DAY).iloc[0]["deep"] == 1
    assert p.sleep_contributors_table(PREV, DAY).iloc[0]["Deep Sleep"] == 91
    scores = p.scores_trend(PREV, DAY)
    assert pd.isna(scores.iloc[0]["sleep_score"])
    assert scores.iloc[1][["sleep_score", "readiness_score", "steps"]].tolist() == [83, 70, 0]
    assert p.readiness_latest(DAY)["temperature_deviation"] == -0.17
    assert p.activity_latest(PREV)["non_wear_time"] == 300
    assert p.workouts(PREV, DAY).activity.tolist() == ["walking"]
    assert p.workouts(DAY, DAY).empty
    assert "do not keep" not in repr(p._records)
    assert p._fetch("personal_info") == []
    with pytest.raises(RuntimeError):
        p._request("unused", {})


@pytest.mark.parametrize("kind", ["sleep", "sleepmodel"])
@pytest.mark.parametrize("suffix", ["", "_2023-01-01_2023-12-31", "_2024-02-29_2024-02-29"])
def test_unpacked_oura_names_do_not_change_the_recorded_dates_or_expose_filename_dates(kind, suffix):
    files = [(kind.upper() + suffix + ".CSV", _csv(_sleep(), delimiter="\t"))]
    files.extend((name[:-4] + suffix + ".csv", data) for name, data in _files()[1:])
    reader = ExportProvider(files)
    assert reader.nights == reader.measured_nights == 1
    assert reader.first_night == reader.last_night == DAY
    assert reader._fetch("sleep")[0]["total_sleep_duration"] == 25200
    assert reader.filenames == set(oura_files.FILES)
    assert reader.readiness_latest(DAY)["temperature_deviation"] == -0.17
    assert reader.scores_trend(PREV, DAY).iloc[-1][["sleep_score", "steps"]].tolist() == [83, 0]
    assert reader._fetch("workout")
    assert not reader.row_issues


@pytest.mark.parametrize("separator", [";", ",", "\t"])
def test_quoted_columns_stay_aligned_after_a_negative_pulse(separator):
    text = io.StringIO()
    writer = csv.writer(text, delimiter=separator, quoting=csv.QUOTE_ALL)
    writer.writerows(
        [
            ["day", "type", "total_sleep_duration", "lowest_heart_rate", "average_hrv"],
            ["2026-12-30", "long_sleep", 23400, 55, 39],
            ["2026-12-31", "long_sleep", 25200, -1, 47],
        ]
    )
    p = ExportProvider([("sleep_2026-12-30_2026-12-31.csv", text.getvalue().encode("utf-8-sig"))])
    night = p.sleep_session(date(2026, 12, 31))
    assert night["lowest_heart_rate"] is None
    assert night["average_hrv"] == 47 and night["total_sleep"] == 25200
    assert p.row_issues


def test_unfinished_or_overlong_header_cannot_select_a_separator():
    for header in ('"day;type;total_sleep_duration', "day;type;total_sleep_duration;" + "a" * 8192):
        data = (header + "\n2026-12-31;long_sleep;25200;1\n").encode()
        with pytest.raises(ExportError, match="header"):
            ExportProvider([("sleep.csv", data)])


@pytest.mark.parametrize("separator", ["\t", ";", ","])
def test_header_selects_the_separator_and_keeps_empty_padding_and_quoted_cells(separator):
    rows = [
        ["day", "type", "total_sleep_duration", "comment;note,", "average_hrv", ""],
        [DAY, "long_sleep", 25200, "private,\t;\ntext", 49, ""],
    ]
    text = io.StringIO()
    csv.writer(text, delimiter=separator).writerows(rows)
    # The final column is padding, even when the separator is a tab.
    data = text.getvalue().encode("utf-8-sig")
    p = ExportProvider([("sleepmodel.csv", data)])
    assert p.sleep_session(DAY)["average_hrv"] == 49
    assert not p.row_issues and "private" not in str(p._records)

    padded = "day;type;total_sleep_duration\n2026-01-01;long_sleep;25200;\n".replace(";", separator)
    assert ExportProvider([("sleepmodel.csv", padded.encode())]).measured_nights == 1


@pytest.mark.parametrize("label", ["2023-02-29_2023-03-01", "2026-01-01_2025-12-31", "2026-03-31", "one_two"])
def test_incomplete_or_invalid_date_ranges_are_not_file_aliases(label):
    with pytest.raises(ExportError, match="supported CSV"):
        ExportProvider([(f"sleep_{label}.csv", _csv(_sleep()))])


@pytest.mark.parametrize("delimiter", [";", ",", "\t"])
def test_activity_can_supply_scores_without_steps(delimiter):
    files = [("sleepmodel.csv", _csv(_sleep()))]
    activity = "dailyactivity_2023-11-01_2023-11-30.csv"
    scores = _csv({"day": PREV, "score": 77}, {"day": DAY, "score": 82}, delimiter=delimiter)
    provider = ExportProvider([*files, (activity, scores)])
    assert provider.daily_export(PREV, DAY, ("activity_score", "steps")) == [
        {"day": str(PREV), "activity_score": 77, "steps": None},
        {"day": str(DAY), "activity_score": 82, "steps": None},
    ]
    assert provider.scores_trend(PREV, DAY).steps.isna().all()
    assert provider.sleep_session(DAY)["total_sleep"] == _sleep()["total_sleep_duration"]
    with pytest.raises(ExportError, match="steps or score"):
        ExportProvider([*files, (activity, _csv({"day": DAY, "distance": 1200}, delimiter=delimiter))])
    for other in ["steps", "score"]:
        header = delimiter.join(["day", other]) + "\n"
        with pytest.raises(ExportError, match="second header"):
            ExportProvider([*files, (activity, scores.rstrip() + header.encode() + scores.splitlines()[-1])])


def test_unpacked_aliases_are_the_same_file_even_if_the_date_ranges_do_not_overlap():
    for kind, data in _files():
        newer = kind.replace("sleepmodel.", "sleep.").replace(".csv", "_2026-01-01_2026-12-31.csv")
        with pytest.raises(ExportError, match="only one copy"):
            ExportProvider([*_files(), (newer, data)])
    with pytest.raises(ExportError, match="only one copy"):
        ExportProvider([("sleep.csv", _csv(_sleep())), ("sleepmodel.csv", _csv(_sleep()))])
    with pytest.raises(ExportError, match="Expected unique columns"):
        ExportProvider([("sleep.csv", b"day,score\n2026-01-02,82\n")])


def test_old_files_and_absent_columns_are_not_filled_in():
    p = ExportProvider([("SleepModel.CSV", _csv(_sleep(), delimiter=","))])
    assert p.nights == 1
    assert p.sleep_session(DAY)["average_hrv"] is None
    assert p.scores_trend(PREV, DAY).empty
    assert p.sleep_hrv_trend(PREV, DAY)["hrv"].isna().all()


@pytest.mark.parametrize(
    "files",
    [
        [],
        [("unknown-private.csv", b"private")],
        [("sleepmodel.csv", b"")],
        [("sleepmodel.csv", b"\xff")],
        [("sleepmodel.csv", b"day;day;type;total_sleep_duration")],
        [("sleepmodel.csv", b"day;type;total_sleep_duration\nprivate;long_sleep")],
        [("sleepmodel.csv", _csv(_sleep(type="late_nap")))],
        [("sleepmodel.csv", _csv(_sleep(id="1"), _sleep(id="1", average_hrv=45)))],
        [("sleepmodel.csv", _csv(_sleep())), ("SleepModel.CSV", _csv(_sleep()))],
        [
            ("sleepmodel.csv", _csv(_sleep())),
            ("dailysleep.csv", _csv({"day": DAY, "score": 11}, {"day": DAY, "score": 13})),
        ],
        [("sleepmodel.csv", _csv(_sleep())), ("dailyreadiness.csv", _csv({"day": DAY, "score": 120}))],
        [("sleepmodel.csv", _csv(_sleep())), ("dailyactivity.csv", _csv({"day": DAY, "steps": -1}))],
        [
            ("sleepmodel.csv", _csv(_sleep())),
            (
                "workout.csv",
                _csv(
                    {
                        "day": DAY,
                        "activity": "walking",
                        "start_datetime": "2023-11-05T10:30:00-05:00",
                        "end_datetime": "2023-11-05T09:00:00-05:00",
                    }
                ),
            ),
        ],
    ],
)
def test_bad_files_are_rejected_without_echoing_input(files):
    with pytest.raises(ExportError) as exc:
        ExportProvider(files)
    assert "private" not in str(exc.value)


@pytest.mark.parametrize(
    "overrides",
    [
        {"type": "private text"},
        {"day": "private"},
        {"total_sleep_duration": "NaN"},
        {"average_hrv": "inf"},
        {"bedtime_start": "2023-11-04T23:00:00"},
        {"sleep_phase_5_min": "12x4"},
        {"efficiency": -2},
        {"deep_sleep_duration": 200000},
        {"hrv": "{private"},
        {"hrv": "[]"},
        {"heart_rate": '{"items":[10],"interval":0}'},
        {"heart_rate": '{"items":[true],"interval":300}'},
    ],
)
def test_bad_cell_uses_a_safe_line_number(overrides):
    with pytest.raises(ExportError, match="sleepmodel.csv near line 2") as exc:
        ExportProvider([("sleepmodel.csv", _csv(_sleep(**overrides)))])
    assert "private" not in str(exc.value)


def test_limits_are_applied_to_the_whole_selection_and_each_file(monkeypatch):
    monkeypatch.setattr(oura_files, "MAX_ROWS", 1)
    with pytest.raises(ExportError, match="rows"):
        ExportProvider(_files())
    monkeypatch.setattr(oura_files, "MAX_MIB", 0)
    with pytest.raises(ExportError, match="total"):
        ExportProvider(_files())


@pytest.mark.parametrize(
    ("page", "absent"),
    [
        ("2_Sleep", {"Sleep Phases Stacked (%)", "HRV Trend", "Lowest HR Trend", "Sleep Latency Trend"}),
        ("3_Readiness", {"Temperature Trend", "Readiness Contributor Trends"}),
        ("4_Activity", {"Avg MET Trend", "Calories Trend", "Calories vs Target", "Walking Distance"}),
        ("1_Overview", {"Sleep Duration Breakdown (hours)", "Sleep Contributors"}),
    ],
)
def test_missing_optional_columns_do_not_generate_empty_charts(page, absent):
    files = [
        ("sleepmodel.csv", _csv(_sleep())),
        ("dailyactivity.csv", _csv({"day": DAY, "steps": 0})),
        ("dailyreadiness.csv", _csv({"day": DAY, "score": 71})),
    ]
    app = AppTest.from_file(str(ROOT / "app.py"), default_timeout=15)
    app.session_state["provider"] = ExportProvider(files)
    app.session_state["provider_mode"] = "export"
    app.switch_page(f"pages/{page}.py").run()
    assert not app.exception
    charts = {json.loads(c.proto.spec)["layout"].get("title", {}).get("text") for c in app.get("plotly_chart")}
    assert not (charts & absent)
    if page == "4_Activity":
        assert "Steps Trend" in charts
    if page == "3_Readiness":
        assert app.get("download_button")


@pytest.mark.parametrize("complete", [False, True])
def test_file_mode_explains_the_absent_bedtime_recommendation(complete):
    app = AppTest.from_file(str(ROOT / "app.py"), default_timeout=15)
    app.session_state["provider"] = ExportProvider(_files() if complete else [("sleepmodel.csv", _csv(_sleep()))])
    app.session_state["provider_mode"] = "export"
    app.switch_page("pages/2_Sleep.py").run()
    assert not app.exception
    assert any(info.value.startswith("Bedtime recommendations aren't read from export files.") for info in app.info)
    titles = (">Recommendation</div>", ">Bedtime</div>", ">Optimal Bedtime</div>")
    assert not any(title in text.value for text in app.markdown for title in titles)


def test_export_history_includes_days_before_and_after_main_sleep():
    files = [
        ("sleepmodel.csv", _csv(_sleep())),
        ("dailyactivity.csv", _csv({"day": "2022-12-31", "steps": 0}, {"day": "2023-11-06", "steps": 11})),
    ]
    app = AppTest.from_file(str(ROOT / "app.py"), default_timeout=15)
    app.session_state["provider"] = ExportProvider(files)
    app.session_state["provider_mode"] = "export"
    app.run()
    assert app.session_state["end_date"] == DAY
    app.sidebar.selectbox(key="time_range").select("All history").run()
    assert not app.exception
    assert app.session_state["start_date"] == date(2022, 12, 31)
    assert app.session_state["end_date"] == date(2023, 11, 6)
    assert not app.session_state["period_end_complete"]
    app.sidebar.selectbox(key="time_range").select("Custom dates").run()
    app.sidebar.date_input[0].set_value((PREV, DAY)).run()
    assert not app.exception and app.session_state["period_end_complete"]


@pytest.mark.parametrize("complete", [False, True])
@pytest.mark.parametrize(
    "page", ["app.py", *(p.relative_to(ROOT).as_posix() for p in sorted((ROOT / "pages").glob("*.py")))]
)
def test_every_page_stays_in_file_mode(monkeypatch, page, complete):
    # Clearing a file session must return to an unconfigured standalone app.
    for key in (
        "OURA_TOKEN",
        "OURA_ACCESS_TOKEN",
        "OURA_REFRESH_TOKEN",
        "POSTGRES_HOST",
        "OURA_SAMPLE_DATA",
        "OURA_DEMO_ONLY",
    ):
        monkeypatch.delenv(key, raising=False)
    network = Mock(side_effect=AssertionError("unexpected network request"))
    monkeypatch.setattr("requests.Session.send", network)
    app = AppTest.from_file(str(ROOT / "app.py"), default_timeout=15)
    app.session_state["provider"] = ExportProvider(_files() if complete else [("sleepmodel.csv", _csv(_sleep()))])
    app.session_state["provider_mode"] = "export"
    if page != "app.py":
        app.switch_page(page)
    app.run()
    assert not app.exception
    assert app.session_state["end_date"] == DAY
    assert app.session_state["provider_mode"] == "export"
    assert any("Oura export" in c.value for c in app.sidebar.caption)
    assert all("So far today" not in c.value for c in app.caption)
    if page.startswith(("pages/5_", "pages/6_", "pages/7_", "pages/8_")):
        assert any("live Oura connection" in note.value for note in app.info)
        assert not app.metric
    if page == "app.py":
        if complete:
            assert "83" in [m.value for m in app.metric]
        else:
            app.selectbox(key="night_measure").select("Temperature deviation").run()
            assert any("dailyreadiness.csv" in e.value for e in app.info)
            app.segmented_control(key="night_comparison").set_value("Workouts").run()
            assert any("workout.csv" in e.value for e in app.info)
        next(b for b in app.sidebar.button if b.label == "Clear files").click().run()
        assert not app.exception
        assert "provider" not in app.session_state
        assert app.main.title[0].value == "Connect your Oura Ring"
    network.assert_not_called()
