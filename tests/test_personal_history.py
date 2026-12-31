"""Exercise the same calendar comparisons for the home page and its CSV."""

from datetime import date, timedelta
from pathlib import Path
from unittest.mock import Mock

import pandas as pd
import pytest
from components.exports import daily_csv
from components.personal import _group_summary, _history_chart, _value
from data.personal import baseline, extra_readings, group_medians, night_readings, rolling_reference, workout_groups
from streamlit.testing.v1 import AppTest

APP = Path(__file__).parents[1] / "streamlit" / "app.py"
START = date(2026, 3, 4)
DAYS = pd.date_range(START, periods=12, name="day")


def test_latest_readings_use_one_date_and_leave_missing_days_empty():
    sleep = pd.DataFrame(
        {
            "day": [DAYS[4], DAYS[1], DAYS[0], DAYS[1], DAYS[3]],
            "total_sleep": [26000, 11111, 22000, 25200, 0],
            "deep": [1.5, 1.1, 1.0, 0, None],
        }
    )
    variability = pd.DataFrame({"day": ["2026-03-07", "2026-03-05"], "hrv": [44, 0]})
    result = night_readings(sleep, variability, DAYS[1].date(), DAYS[3].date())
    assert result.index.equals(DAYS[1:4])
    assert result["sleep_minutes"].iloc[0] == 420
    assert result["deep_minutes"].iloc[0] == 0
    assert pd.isna(result["hrv_ms"].iloc[0])
    assert result.iloc[1].isna().all()
    assert pd.isna(result["sleep_minutes"].iloc[-1])
    assert result["hrv_ms"].iloc[-1] == 44
    assert _value(result.iloc[-1].sleep_minutes, "Time asleep") == "No reading"
    assert _value(0, "Deep sleep") == "0 min"
    assert _value(479.9, "Time asleep") == "8 h 00 min"


def test_baseline_excludes_latest_night_and_does_not_look_through_a_gap():
    days = pd.date_range(START, periods=35)
    totals = pd.DataFrame({"day": days, "total_sleep": [36000] * 6 + [25200] * 28 + [18000]})
    result = night_readings(totals.drop(index=11), pd.DataFrame(), START, days[-1].date())
    ref = baseline(result.sleep_minutes)
    assert len(ref) == 27
    assert set(ref) == {420}
    fig = _history_chart(result.sleep_minutes, "Time asleep", None, ("", ""))
    assert pd.isna(fig.data[0].y[11])
    assert fig.data[0].connectgaps is False
    line = next(trace for trace in fig.data if trace.name == "Prior median")
    assert line.y[-1] == 7
    assert line.y[6] == 10
    assert pd.isna(line.y[4])
    assert line.customdata[-1] == 27


def test_rolling_reference_never_uses_the_current_night_or_a_future_night():
    days = pd.date_range(START, periods=90)
    values = pd.Series([60] * 28 + [40] * 5 + [None] * 30 + [30] * 27, index=days)
    ref = rolling_reference(values)
    for day in days:
        previous = values[(values.index >= day - pd.Timedelta(days=28)) & (values.index < day)].dropna()
        if len(previous) < 5:
            assert pd.isna(ref.loc[day, "median"])
        else:
            assert ref.loc[day, "median"] == previous.median()
            assert ref.loc[day, "lower"] == previous.quantile(0.25)
            assert ref.loc[day, "upper"] == previous.quantile(0.75)
            assert ref.loc[day, "count"] == len(previous)
    fig = _history_chart(values, "HRV", None, ("", ""), ref)
    assert len([trace for trace in fig.data if trace.fill == "toself"]) == 2
    short = _history_chart(values.tail(7), "HRV", None, ("", ""), ref)
    assert all(pd.Timestamp(min(t.x)) >= days[-7] for t in short.data)
    median = next(t for t in short.data if t.name == "Prior median")
    assert list(median.y) == list(ref["median"].tail(7))


@pytest.mark.parametrize("size", [1, 2, 3, 30, 2192])
def test_history_chart_labels_only_dates_in_the_window_and_disambiguates_years(size):
    days = pd.date_range(end="2026-12-24", periods=size)
    values = pd.Series(43.0, index=days)
    axis = _history_chart(values, "HRV", None, ("", "")).layout.xaxis
    assert axis.tickmode == "array"
    assert min(size, 2) <= len(axis.tickvals) <= min(size, 4)
    assert len(set(axis.ticktext)) == len(axis.tickvals)
    if size == 1:
        assert axis.ticktext == ("2026-12-24",)
    for tick, label in zip(pd.to_datetime(axis.tickvals), axis.ticktext, strict=True):
        assert tick in days
        if days[0].year != days[-1].year:
            assert str(tick.year) in label


def test_one_measured_night_in_a_preset_is_labelled_without_discarding_an_available_reference():
    dates = pd.date_range(end="2026-12-24", periods=31)
    values = pd.Series([None] * 30 + [47.0], index=dates)
    reference = rolling_reference(values)
    fig = _history_chart(values, "HRV", None, ("", ""), reference)
    assert fig.layout.xaxis.ticktext == ("2026-12-24",)
    # A single measurement in a short selection can still have a history preceding it.
    reference = rolling_reference(values.fillna(50))
    fig = _history_chart(values.tail(7), "HRV", None, ("", ""), reference)
    assert len(fig.layout.xaxis.ticktext) > 1
    assert len(next(t for t in fig.data if t.name == "Prior median").x) == 7


def test_readiness_can_have_negative_or_zero_deviation_but_needs_a_matching_night():
    history = pd.DataFrame({"sleep_minutes": [401, 400, None, 399]}, index=DAYS[:4])
    readings = pd.DataFrame({"day": DAYS[:4], "temp": [0, -0.15, 0.45, None]})
    result = extra_readings(history, readings, "Temperature deviation")
    assert result.dropna().tolist() == [0, -0.15]
    assert result.name == "temperature_deviation_c"
    assert _value(-0.15, "Temperature deviation") == "-0.15 °C"
    assert _value(13.57, "Breathing rate") == "13.6 br/min"
    group = pd.Series([1] * 6 + [0] * 6, index=DAYS)
    values = pd.Series([-0.15] * 6 + [0.18] * 6, index=DAYS)
    assert "-0.33 °C" in _group_summary(values, group, ("A", "B"), "Temperature deviation")


def test_no_sleep_session_does_not_create_a_measured_night():
    assert night_readings(pd.DataFrame(), pd.DataFrame(), START, DAYS[-1].date()).empty
    sleep = pd.DataFrame({"day": [START], "deep": [None], "total_sleep": [None]})
    assert night_readings(sleep, pd.DataFrame(), START, DAYS[-1].date()).empty


def test_workout_classification_uses_previous_calendar_day_across_the_clock_change():
    workouts = pd.DataFrame({"day": [START - timedelta(days=1), DAYS[3].date(), DAYS[3].date(), DAYS[-1].date()]})
    activity = pd.DataFrame({"day": DAYS[[0, 1, 5]], "steps": [0, None, None], "score": [None, None, 75]})
    group = workout_groups(DAYS, workouts, activity)
    assert group.dropna().to_dict() == {DAYS[1]: 0, DAYS[4]: 1, DAYS[6]: 0}
    assert group.name == "workout_previous_day"
    assert workout_groups(DAYS, pd.DataFrame(), pd.DataFrame()).isna().all()
    frame = group.to_frame().reset_index()
    lines = daily_csv(frame, tuple(frame.columns)).decode().splitlines()
    assert lines[0] == "day,workout_previous_day"
    assert lines[1:4] == ["2026-03-04,", "2026-03-05,0", "2026-03-06,"]
    assert lines[5] == "2026-03-08,1"


def test_medians_count_only_matched_nights_with_a_measurement():
    group = pd.Series([1] * 5 + [0] * 6 + [pd.NA], dtype="Int64", index=DAYS)
    values = pd.Series([400, 430, 450, 410, 770, 370, 410, 435, 445, 415, None, 555], index=DAYS)
    assert group_medians(values, group) == (430, 415, 5, 5)
    values.iloc[0] = None
    assert group_medians(values, group) == (None, None, 4, 5)
    values[:] = float("nan")
    assert group_medians(values, group) == (None, None, 0, 0)


def test_no_sleep_cannot_be_a_zero_deep_stage_and_negative_zero_is_normalized():
    sleep = pd.DataFrame({"day": DAYS[:2], "total_sleep": [24000, 0], "deep": [0, 0]})
    result = night_readings(sleep, pd.DataFrame(), START, DAYS[1].date())
    assert result.deep_minutes.tolist() == [0]
    assert _value(-0.004, "Temperature deviation") == "0.00 °C"


def test_nonwear_all_day_is_not_evidence_of_a_day_without_a_workout():
    activity = pd.DataFrame({"day": DAYS[:4], "steps": [0] * 4, "non_wear_time": [86400, 720, None, 86400]})
    workouts = pd.DataFrame({"day": DAYS[3:4]})
    groups = workout_groups(DAYS, workouts, activity)
    assert groups.dropna().to_dict() == {DAYS[2]: 0, DAYS[3]: 0, DAYS[4]: 1}


@pytest.fixture
def connected():
    today = date.today()
    days = pd.date_range(end=today - timedelta(days=1), periods=20, name="day")
    provider = Mock(
        spec=[
            "sleep_duration_breakdown",
            "sleep_hrv_trend",
            "sleep_resting_hr_trend",
            "sleep_breathing_trend",
            "readiness_temp_trend",
            "activity_trend",
            "workouts",
            "scores_trend",
            "sync_status",
        ]
    )
    provider.sync_status.return_value = pd.DataFrame(
        {"endpoint": ["sleep"], "status": ["Fresh"], "last_success_at": ["2026-03-08T06:00:00Z"]}
    )
    provider.sleep_duration_breakdown.return_value = pd.DataFrame(
        {"day": days, "total_sleep": [25200] * 19 + [23400], "deep": [1.5] * 20}
    )
    provider.sleep_hrv_trend.return_value = pd.DataFrame({"day": days, "hrv": [48] * 19 + [None]})
    provider.workouts.return_value = pd.DataFrame({"day": days[::2]})
    provider.activity_trend.return_value = pd.DataFrame({"day": days, "steps": [1000] * len(days)})
    app = AppTest.from_file(str(APP), default_timeout=15)
    app.session_state["provider"] = provider
    app.session_state["provider_mode"] = "postgresql"
    app.session_state["night_readings_open"] = True
    return app, provider


def test_home_prepares_no_table_or_nightly_download_before_the_section_opens(connected):
    app, _ = connected
    app.session_state["night_readings_open"] = False
    app.run()
    assert not app.exception
    assert app.get("plotly_chart") and not app.dataframe
    assert not app.get("download_button")


def test_short_window_keeps_reference_history_but_never_exports_it(connected):
    app, provider = connected
    app.run()
    app.selectbox(key="time_range").set_value("Last 7 days").run()
    assert not app.exception
    assert any("across 19 nights" in m.value for m in app.markdown)
    start = app.session_state["start_date"]
    end = app.session_state["end_date"]
    for fetch in (provider.sleep_hrv_trend, provider.sleep_duration_breakdown):
        fetch.assert_called_with(start - timedelta(days=28), end)
    assert min(app.dataframe[0].value.day) == start
    assert len(app.dataframe[0].value) <= 8
    provider.readiness_temp_trend.assert_not_called()
    provider.sleep_duration_breakdown.return_value = pd.DataFrame(
        {"day": [start - timedelta(days=1)], "total_sleep": [26000]}
    )
    provider.sleep_hrv_trend.return_value = pd.DataFrame()
    app.run()
    assert not app.get("plotly_chart")
    assert any("No main sleep readings" in msg.value for msg in app.info)
    assert any("./oura status" in msg.value for msg in app.info)


@pytest.mark.parametrize(
    ("label", "method", "field", "output", "value"),
    [
        ("Lowest heart rate", "sleep_resting_hr_trend", "hr", "lowest_hr_bpm", 46),
        ("Breathing rate", "sleep_breathing_trend", "breath", "breaths_per_minute", 12.5),
        ("Temperature deviation", "readiness_temp_trend", "temp", "temperature_deviation_c", -0.2),
    ],
)
def test_selected_measure_alone_is_fetched_and_exported(connected, label, method, field, output, value):
    app, provider = connected
    fetch = getattr(provider, method)
    days = provider.sleep_duration_breakdown.return_value.day
    fetch.return_value = pd.DataFrame({"day": days, field: [value] * len(days)})
    app.run()
    fetch.assert_not_called()
    app.selectbox(key="night_measure").set_value(label).run()
    assert not app.exception
    fetch.assert_called_once()
    assert app.dataframe[0].value[output].dropna().tolist() == [value] * len(days)
    fetch.side_effect = RuntimeError("private information")
    app.run()
    assert not app.exception and "private" not in app.warning[0].value


@pytest.mark.parametrize("view", ["Personal range", "Workouts", "Weekends"])
def test_home_lists_only_measured_dates_even_when_a_group_flag_exists(connected, view):
    app, provider = connected
    first, gap, last = provider.sleep_duration_breakdown.return_value.day.iloc[-3:]
    provider.sleep_duration_breakdown.return_value = pd.DataFrame(
        {"day": [first, gap], "total_sleep": [25200, None], "deep": [0, None]}
    )
    provider.sleep_hrv_trend.return_value = pd.DataFrame({"day": [last], "hrv": [42]})
    app.run().segmented_control(key="night_comparison").set_value(view).run()
    assert not app.exception
    rows = app.dataframe[0].value
    assert rows.day.tolist() == [last.date(), first.date()]
    assert rows.hrv_ms.iloc[0] == 42
    assert rows.deep_minutes.iloc[1] == 0


def test_first_view_needs_only_sleep_and_workout_data_is_loaded_on_demand(connected):
    app, provider = connected
    app.run()
    assert not app.exception
    provider.workouts.assert_not_called()
    provider.activity_trend.assert_not_called()
    provider.scores_trend.assert_not_called()
    assert any("Connected to PostgreSQL" in c.value for c in app.caption)
    assert not any("Synthetic" in c.value for c in app.caption)
    assert any("7 h 00 min" in text.value for text in app.markdown)
    app.segmented_control(key="night_comparison").set_value("Weekends").run()
    provider.workouts.assert_not_called()
    app.segmented_control(key="night_comparison").set_value("Workouts").run()
    assert not app.exception
    provider.workouts.assert_called_once()
    assert any("After a workout" in text.value for text in app.markdown)
    app.selectbox(key="night_measure").set_value("HRV").run()
    assert any("48 ms" in text.value for text in app.markdown)
    assert "workout_previous_day" in app.dataframe[0].value.columns


def test_connection_errors_never_create_a_chart_from_sample_data(connected):
    app, provider = connected
    provider.sleep_duration_breakdown.side_effect = RuntimeError("private information")
    app.run()
    assert not app.exception and len(app.warning) == 1
    assert "private" not in app.warning[0].value
    assert "reload" not in app.warning[0].value
    assert not app.get("plotly_chart")
    provider.sleep_duration_breakdown.side_effect = None
    app.button(key="retry_sleep_history").click().run()
    assert app.get("plotly_chart") and not app.warning
    provider.sleep_duration_breakdown.return_value = pd.DataFrame()
    provider.sleep_hrv_trend.return_value = pd.DataFrame()
    app.run()
    assert not app.exception and not app.get("plotly_chart")
    assert any("No main sleep readings" in t.value for t in app.info)


def test_workout_failure_does_not_get_reported_as_an_inactive_day(connected):
    app, provider = connected
    provider.workouts.side_effect = RuntimeError("private information")
    app.run()
    app.segmented_control(key="night_comparison").set_value("Workouts").run()
    assert not app.exception
    assert len(app.warning) == 1 and "private" not in app.warning[0].value
    assert not app.get("plotly_chart")
    assert not app.dataframe


def test_home_dates_the_sleep_sync_and_reports_stale_collections_without_error_contents(connected):
    app, provider = connected
    app.query_params["tz"] = "America/Toronto"
    provider.sync_status.return_value = pd.DataFrame(
        {
            "endpoint": ["sleep", "daily_activity", "workout"],
            "last_success_at": ["2026-03-08T06:00:00Z", None, None],
            "last_error": [None, None, "private error"],
            "status": ["Fresh", "Never synced", "Error"],
        }
    )
    app.run()
    assert not app.exception
    assert any("Mar 08, 2026 at 01:00 EST" in c.value for c in app.caption)
    assert "2 of 3" in app.warning[0].value and "private" not in app.warning[0].value
    provider.sync_status.return_value.loc[0, "status"] = "Check clock"
    app.run()
    assert not app.exception
    assert not any("Last successful sleep sync" in c.value for c in app.caption)
    assert any("clock" in warning.value for warning in app.warning)
    provider.sync_status.return_value = pd.DataFrame()
    app.run()
    assert not app.exception
    assert "No imports" in app.info[0].value and "authorize Oura" in app.info[0].value
    provider.sync_status.side_effect = RuntimeError("private error")
    app.run()
    assert not app.exception and any("Import status unavailable" in t.value for t in app.caption)
    assert app.get("plotly_chart")


@pytest.mark.parametrize("size", [1, 6])
def test_one_reference_day_has_a_visible_median_and_range_even_if_the_reading_matches(size):
    days = pd.date_range(end="2027-01-01", periods=6, name="day")
    values = pd.Series([420, 430, 440, 450, 460, 440], index=days)
    fig = _history_chart(values.tail(size), "Time asleep", None, ("", ""), rolling_reference(values))
    band = next(trace for trace in fig.data if trace.error_y.visible)
    assert list(pd.to_datetime(band.x)) == [days[-1]]
    assert band.mode == "markers" and band.marker.symbol == "line-ew"
    assert band.marker.size > fig.data[-1].marker.size
    assert band.y[0] == pytest.approx(440 / 60)
    assert band.error_y.array[0] == pytest.approx(10 / 60)
    assert band.error_y.arrayminus[0] == pytest.approx(10 / 60)
    assert not any(t.fill == "toself" for t in fig.data)


def test_isolated_reference_never_bridges_a_gap_or_symmetrizes_the_quartiles():
    dates = pd.date_range("2026-12-28", periods=7)
    values = pd.Series(48.0, index=dates)
    ref = pd.DataFrame({"median": 44, "lower": 35, "upper": 49, "count": 6}, index=dates, dtype=float)
    ref.iloc[[1, 3, 4]] = float("nan")
    fig = _history_chart(values, "HRV", None, ("", ""), ref)
    bars = [t for t in fig.data if t.error_y.visible]
    assert [date for trace in bars for date in pd.to_datetime(trace.x)] == list(dates[[0, 2]])
    for trace in bars:
        assert trace.error_y.symmetric is False
        assert set(trace.error_y.array) == {5}
        assert set(trace.error_y.arrayminus) == {9}
    assert [set(pd.to_datetime(t.x)) for t in fig.data if t.fill == "toself"] == [set(dates[-2:])]


@pytest.mark.parametrize("view", ["Personal range", "Weekends", "Workouts"])
def test_trailing_gaps_count_in_the_selected_period_but_not_the_latest_night_or_download(connected, view):
    app, provider = connected
    app.run()
    start, end = app.session_state["start_date"], app.session_state["end_date"]
    dates = pd.date_range(start, end, name="day")
    chosen = dates[:8]
    provider.sleep_duration_breakdown.return_value = pd.DataFrame({"day": chosen, "total_sleep": 25200})
    provider.sleep_hrv_trend.return_value = pd.DataFrame()
    provider.activity_trend.return_value = pd.DataFrame({"day": dates, "steps": 0})
    provider.workouts.return_value = pd.DataFrame()
    app.segmented_control(key="night_comparison").set_value(view).run()
    assert not app.exception
    assert app.subheader[0].value == f"Latest night · {chosen[-1]:%b %d, %Y}"
    assert app.dataframe[0].value.day.tolist() == list(chosen.date[::-1])
    if view == "Personal range":
        assert any(
            f"Before {chosen[-1]:%b %d} · Median" in m.value and "across 7 nights" in m.value for m in app.markdown
        )
    count = 7 if view == "Workouts" else 8
    assert any(f"{count} of {len(dates)} days included" in c.value for c in app.caption)


def test_a_single_measurement_does_not_shorten_the_calendar():
    days = pd.date_range("2026-12-20", "2027-01-05", name="day")
    values = pd.Series(float("nan"), index=days)
    values.iloc[7] = 62
    fig = _history_chart(values, "HRV", None, ("", ""))
    axis = fig.layout.xaxis
    assert axis.ticktext == ("2026-12-27",)
    assert pd.Timestamp(axis.range[0]) < days[0] and pd.Timestamp(axis.range[1]) > days[-1]
    assert list(pd.to_datetime(fig.data[0].x)) == list(days)
    assert list(pd.to_datetime(fig.data[-1].x)) == [days[7]]


@pytest.mark.parametrize(
    ("label", "method", "field", "column"),
    [
        ("Lowest heart rate", "sleep_resting_hr_trend", "hr", "lowest_hr_bpm"),
        ("Breathing rate", "sleep_breathing_trend", "breath", "breaths_per_minute"),
    ],
)
@pytest.mark.parametrize("partial", [True, False])
def test_optional_sleep_measure_can_be_the_only_record_for_a_night(connected, label, method, field, column, partial):
    app, provider = connected
    dates = provider.sleep_duration_breakdown.return_value.day.iloc[-7:].tolist()
    provider.sleep_duration_breakdown.return_value = pd.DataFrame(
        {"day": dates, "total_sleep": [25200] * 4 + [None, 25200, None] if partial else [None] * 7}
    )
    provider.sleep_hrv_trend.return_value = pd.DataFrame()
    getattr(provider, method).return_value = pd.DataFrame({"day": dates, field: [11, 12, 13, 14, 15, 16, 17]})
    app.run()
    assert not app.exception
    assert app.subheader[0].value == f"Latest night · {dates[-1]:%b %d, %Y}"
    app.selectbox(key="night_measure").set_value(label).run()
    assert not app.exception
    assert any("across 6 nights" in m.value for m in app.markdown)
    daily = app.dataframe[0].value
    assert daily[column].tolist() == list(range(17, 10, -1))
    assert pd.isna(daily.sleep_minutes.iloc[0])
    assert daily.day.iloc[0] == dates[-1].date()


def test_one_night_per_group_is_singular():
    values = pd.Series([450, 455, None], index=DAYS[:3])
    group = pd.Series([1, 0, 0], index=values.index)
    assert "Weekend · 1 night. Weekday · 1 night." in _group_summary(
        values, group, ("Weekend", "Weekday"), "Time asleep"
    )


def test_the_first_night_in_january_does_not_leave_a_chart_labelled_only_with_the_previous_year():
    days = pd.date_range(end="2027-01-01", periods=31)
    axis = _history_chart(pd.Series(43, index=days), "HRV", None, ("", "")).layout.xaxis
    assert axis.ticktext[-1] == "Jan 01<br>2027"
    assert pd.Timestamp(axis.tickvals[-1]) == days[-1]
