"""Bedtimes, wake-ups and their regularity must survive midnight, clock changes, trips and missing nights."""

import json
import os
from datetime import UTC, date, datetime, timedelta
from datetime import timezone as fixed
from pathlib import Path
from unittest.mock import Mock
from zoneinfo import ZoneInfo

import pandas as pd
import pytest
from components.sleep_schedule import (
    _shift_text,
    clock_note,
    coverage_note,
    middle_summary,
    schedule_chart,
    schedule_csv,
)
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.oura_files import ExportProvider
from data.postgres_provider import PostgresProvider
from data.sleep_calendar import sleep_events
from data.sleep_schedule import (
    COLUMNS,
    WeekendShift,
    clock_text,
    duration_text,
    missing_days,
    nightly_schedule,
    usual_time,
    weekend_shift,
    weekly_medians,
)
from sqlalchemy import create_engine, text
from streamlit.testing.v1 import AppTest

import streamlit as st

ZONE = "America/Toronto"
SLEEP_PAGE = str(Path(__file__).parents[1] / "streamlit/pages/2_Sleep.py")
MONDAY = date(2026, 6, 1)


def _night(day, bedtime, wake, offset="-04:00", recorded=True):
    """A main sleep filed under its wake-up day. A bedtime from noon onward belongs to the evening before."""
    start = day - timedelta(days=1) if bedtime >= "12:00" else day
    begin, finish = f"{start}T{bedtime}:00{offset}", f"{day}T{wake}:00{offset}"
    return dict(day=day, bedtime_start=begin, bedtime_end=finish, recorded_start=begin if recorded else None)


def _session(day, kind, start, end, seconds=27000):
    return dict(day=str(day), type=kind, bedtime_start=start, bedtime_end=end, total_sleep_duration=seconds)


def _nights(times, first=MONDAY, **options):
    return pd.DataFrame([_night(first + timedelta(days=i), *pair, **options) for i, pair in enumerate(times)])


def _clocks(nights, *columns):
    return [tuple(clock_text(value) for value in row) for row in nights[list(columns)].itertuples(index=False)]


# -- Clock times --


def test_usual_bedtime_around_midnight_is_midnight_and_not_noon():
    nights = nightly_schedule(_nights([("23:30", "07:00"), ("00:30", "08:00")] * 3), ZONE)
    usual = usual_time(nights["bedtime"])
    assert (clock_text(usual.minutes), usual.margin) == ("00:00", 30)
    assert nights["bedtime"].max() - nights["bedtime"].min() == 60


def test_weekend_nights_two_hours_later_shift_the_middle_by_two_hours():
    nights = nightly_schedule(_nights([("23:00", "07:00")] * 5 + [("01:00", "09:00")] * 2), ZONE)
    shift = weekend_shift(nights)
    assert shift.minutes == 120
    assert middle_summary(shift) == "Middle of the night: Mon-Fri **03:00** (5 nights) · Sat-Sun **05:00** (2 nights)"


@pytest.mark.parametrize(
    "start,end,hours,middle",
    [
        # Clocks go back at 02:00 on November 1, so 23:00 to 07:00 lasts nine hours.
        ("2026-10-31T23:00-04:00", "2026-11-01T07:00-05:00", 9, "02:30"),
        # And forward on March 8, when it only lasts seven.
        ("2026-03-07T23:00-05:00", "2026-03-08T07:00-04:00", 7, "03:30"),
    ],
)
@pytest.mark.parametrize("source", ["recorded", "utc", "naive"])
def test_toronto_clock_changes_keep_the_elapsed_time(start, end, hours, middle, source):
    recorded = start
    if source == "utc":
        start, end = (pd.Timestamp(stamp).tz_convert("UTC") for stamp in (start, end))
    elif source == "naive":
        start, end, recorded = start[:16], end[:16], None
    row = dict(day=pd.Timestamp(end).date(), bedtime_start=start, bedtime_end=end, recorded_start=recorded)
    nights = nightly_schedule(pd.DataFrame([row]), ZONE)
    assert _clocks(nights, "bedtime", "wake", "middle") == [("23:00", "07:00", middle)]
    assert nights["in_bed"].item() == hours * 60
    assert not nights["away"].item() and not nights["assumed"].item()
    day = pd.Timestamp(end).date()
    gap = day + timedelta(days=1)
    exported = schedule_csv(nights, pd.DatetimeIndex([gap])).decode().splitlines()
    assert exported == [
        "day,bedtime,wake_time,midpoint,minutes_in_bed,clock,clock_assumed",
        f"{day},23:00,07:00,{middle},{hours * 60},{ZONE},False",
        f"{gap},,,,,,",
    ]


def test_day_sleep_and_a_changing_shift_stay_continuous():
    # A night worker sleeps in the morning. Bedtimes on either side of noon must not split either.
    nights = nightly_schedule(_nights([("08:00", "15:00"), ("09:00", "16:30"), ("11:50", "19:00")] * 2), ZONE)
    assert clock_text(usual_time(nights["bedtime"]).minutes) == "09:00"
    around_noon = pd.DataFrame(
        [
            dict(
                day=MONDAY + timedelta(days=i),
                bedtime_start=f"{MONDAY + timedelta(days=i)}T{bedtime}:00-04:00",
                bedtime_end=f"{MONDAY + timedelta(days=i)}T{wake}:00-04:00",
            )
            for i, (bedtime, wake) in enumerate([("11:30", "18:30"), ("12:30", "19:30")] * 3)
        ]
    )
    usual = usual_time(nightly_schedule(around_noon, ZONE)["bedtime"])
    assert (clock_text(usual.minutes), usual.margin) == ("12:00", 30)


def test_wake_up_around_midnight_stays_continuous():
    evenings = pd.DataFrame(
        [
            dict(
                day=MONDAY + timedelta(days=i),
                bedtime_start=datetime(2026, 6, 1 + i, 16, tzinfo=ZoneInfo(ZONE)),
                bedtime_end=datetime(2026, 6, 1 + i, 23, 40, tzinfo=ZoneInfo(ZONE)) + timedelta(minutes=late),
            )
            for i, late in enumerate([0, 40] * 3)
        ]
    )
    usual = usual_time(nightly_schedule(evenings, ZONE)["wake"])
    assert (clock_text(usual.minutes), usual.margin) == ("00:00", 20)


def test_one_very_late_night_barely_moves_the_usual_time_or_its_margin():
    times = [("22:50", "06:50"), ("23:00", "07:00"), ("23:10", "07:10")] * 3
    calm = usual_time(nightly_schedule(_nights(times), ZONE)["bedtime"])
    late = usual_time(nightly_schedule(_nights([*times, ("05:00", "12:00")]), ZONE)["bedtime"])
    assert (clock_text(calm.minutes), calm.margin) == ("23:00", 10)
    assert abs(late.minutes - calm.minutes) <= 5 and late.margin <= 15


# -- Trips and doubtful offsets --


def test_night_abroad_keeps_its_own_clock_and_is_reported():
    records = pd.concat(
        [_nights([("23:00", "07:00")] * 3), _nights([("23:30", "07:15")] * 2, date(2026, 6, 4), offset="+02:00")]
    )
    nights = nightly_schedule(records, ZONE)
    assert _clocks(nights, "bedtime", "wake")[-1] == ("23:30", "07:15")
    assert nights["away"].tolist() == [False] * 3 + [True] * 2
    assert not nights["assumed"].any()
    assert clock_note(nights, ZONE) == (
        "Times are local to America/Toronto, except that 2 nights have another UTC offset at bedtime or wake-up "
        "(UTC+02:00) and keep their own local time."
    )


def test_postgres_instants_take_the_offset_kept_by_the_samples():
    row = dict(
        day=MONDAY,
        bedtime_start=pd.Timestamp("2026-05-31T21:30Z"),
        bedtime_end=pd.Timestamp("2026-06-01T05:00Z"),
        recorded_start="2026-05-31T23:30:00.000+02:00",
    )
    nights = nightly_schedule(pd.DataFrame([row]), ZONE)
    assert _clocks(nights, "bedtime", "wake") == [("23:30", "07:00")]
    assert nights["away"].item() and nights["clock"].item() == "UTC+02:00"


@pytest.mark.parametrize(
    "recorded",
    [
        None,
        "",
        "not a time",
        "2026-05-31T23:30:00",  # No offset at all.
        "2026-05-31T23:30:00Z",  # Local wall time wrongly marked as UTC.
        "2026-06-01T03:30:00Z",  # The right instant after a conversion to UTC.
    ],
)
def test_unproven_offset_uses_the_selected_timezone_and_says_so(recorded):
    row = dict(
        day=MONDAY,
        bedtime_start=pd.Timestamp("2026-06-01T03:30Z"),
        bedtime_end=pd.Timestamp("2026-06-01T11:00Z"),
        recorded_start=recorded,
    )
    nights = nightly_schedule(pd.DataFrame([row]), ZONE)
    assert _clocks(nights, "bedtime", "wake") == [("23:30", "07:00")]
    assert nights["assumed"].item() and not nights["away"].item()
    assert clock_note(nights, ZONE) == (
        "All times use America/Toronto because the original UTC offset is not confirmed. "
        "Nights in another timezone appear shifted."
    )


def test_zero_offset_counts_only_when_the_source_also_keeps_others():
    london = _nights([("23:00", "07:00")], offset="+00:00")
    alone = nightly_schedule(london, ZONE)
    assert _clocks(alone, "bedtime") == [("19:00",)] and alone["assumed"].item()
    mixed = nightly_schedule(pd.concat([london, _nights([("22:00", "06:00")], date(2026, 6, 2))]), ZONE)
    assert _clocks(mixed, "bedtime") == [("23:00",), ("22:00",)]
    assert mixed["away"].tolist() == [True, False] and not mixed["assumed"].any()
    # In winter London is at zero, so the recorded offset agrees with the selected timezone.
    winter = nightly_schedule(_nights([("23:00", "07:00")], date(2026, 1, 5), offset="+00:00"), "Europe/London")
    assert not winter["assumed"].item() and not winter["away"].item()


def test_partly_confirmed_period_counts_the_other_nights():
    records = pd.concat(
        [_nights([("23:00", "07:00")] * 2), _nights([("23:00", "07:00")], date(2026, 6, 3), recorded=False)]
    )
    assert clock_note(nightly_schedule(records, ZONE), ZONE) == (
        "Times are local to America/Toronto. "
        "The original UTC offset is not confirmed for 1 night, shown in America/Toronto."
    )


# -- Two offsets in one night --


def _between(bed_zone, bedtime, wake_zone, wake):
    """A night as the API and the files write it, with the offset of each place in its own text."""
    begin = datetime.fromisoformat(bedtime).replace(tzinfo=ZoneInfo(bed_zone)).isoformat()
    finish = datetime.fromisoformat(wake).replace(tzinfo=ZoneInfo(wake_zone)).isoformat()
    return _session(date.fromisoformat(wake[:10]), "long_sleep", begin, finish, 18000)


CANCUN = _between("America/Cancun", "2026-03-07T23:00", "America/Cancun", "2026-03-08T07:00")
LA_PAZ = _between("America/La_Paz", "2026-10-31T23:00", "America/La_Paz", "2026-11-01T07:00")
PARIS = _between("Europe/Paris", "2027-03-27T23:00", "Europe/Paris", "2027-03-28T07:00")
FLIGHT_EAST = _between(ZONE, "2026-06-01T22:00", "Europe/Paris", "2026-06-02T10:00")
FLIGHT_WEST = _between("Europe/Paris", "2026-06-02T23:00", ZONE, "2026-06-02T22:00")


def _api(*rows):
    provider = ApiProvider("test-token")
    provider._fetch_cached = Mock(return_value=list(rows))
    return provider


def _files(*rows):
    lines = [",".join(rows[0]), *(",".join(map(str, row.values())) for row in rows)]
    return ExportProvider([("sleepmodel.csv", "\n".join(lines).encode())])


def _records(*rows, source=_api):
    days = [date.fromisoformat(row["day"]) for row in rows]
    return source(*rows).sleep_schedule(min(days), max(days))


@pytest.mark.parametrize("source", [_api, _files])
@pytest.mark.parametrize(
    "night,times,hours,clock",
    [
        # Toronto changes its clock during these two nights, but Cancún and La Paz do not.
        pytest.param(CANCUN, ("23:00", "07:00", "03:00"), 8, "UTC-05:00", id="cancun"),
        pytest.param(LA_PAZ, ("23:00", "07:00", "03:00"), 8, "UTC-04:00", id="la-paz"),
        # Paris goes forward two weeks after Toronto.
        pytest.param(PARIS, ("23:00", "07:00", "02:30"), 7, "UTC+01:00 then UTC+02:00", id="paris"),
        pytest.param(FLIGHT_EAST, ("22:00", "10:00", "01:00"), 6, "UTC-04:00 then UTC+02:00", id="flight"),
    ],
)
def test_wake_up_keeps_its_own_offset(night, times, hours, clock, source):
    records = _records(night, source=source)
    nights = nightly_schedule(records, ZONE)
    assert _clocks(nights, "bedtime", "wake", "middle") == [times]
    assert nights["in_bed"].item() == hours * 60
    assert nights["clock"].item() == clock
    assert nights["away"].item() and not nights["assumed"].item()
    assert clock_note(nights, ZONE) == (
        "Times are local to America/Toronto, except that 1 night has another UTC offset at bedtime or wake-up "
        f"({clock}) and keeps its own local time."
    )
    bedtime, wake, middle = times
    row = schedule_csv(nights, pd.DatetimeIndex([])).decode().splitlines()[1]
    assert row == f"{night['day']},{bedtime},{wake},{middle},{hours * 60},{clock},False"
    # The calendar keeps the instants, whatever the clock.
    event = sleep_events(records, ZONE, demo=False)[0]
    assert (event.begin, event.finish) == tuple(
        datetime.fromisoformat(night[end]) for end in ("bedtime_start", "bedtime_end")
    )


@pytest.mark.parametrize(
    "night,zone", [(CANCUN, "America/Cancun"), (LA_PAZ, "America/La_Paz"), (PARIS, "Europe/Paris")]
)
def test_wake_up_does_not_depend_on_the_selected_timezone(night, zone):
    home, away = (nightly_schedule(_records(night), name) for name in (zone, ZONE))
    assert _clocks(home, "bedtime", "wake") == _clocks(away, "bedtime", "wake")
    assert home["in_bed"].item() == away["in_bed"].item()
    assert not home["away"].item() and home["clock"].item() == zone


@pytest.mark.parametrize("end", [None, "", "not a time", "2026-03-08T07:00:00", "2026-03-08T07:00:00Z"])
@pytest.mark.parametrize("night,wake,away", [(CANCUN, "08:00", False), (PARIS, "06:00", True)])
def test_unproven_wake_offset_follows_the_bedtime(night, wake, away, end):
    # PostgreSQL keeps instants and only the text of the first sample, so it never fills "recorded_end".
    records = _records(night)
    for name in ("bedtime_start", "bedtime_end"):
        records[name] = pd.to_datetime(records[name], utc=True)
    nights = [nightly_schedule(records.assign(recorded_end=end), ZONE)]
    nights.append(nightly_schedule(records.drop(columns="recorded_end"), ZONE))
    for schedule in nights:
        assert _clocks(schedule, "bedtime", "wake") == [("23:00", wake)]
        assert schedule["away"].item() == away and not schedule["assumed"].item()


def test_wake_offset_alone_does_not_confirm_the_night():
    nights = nightly_schedule(_records(CANCUN).assign(recorded_start=None), ZONE)
    assert _clocks(nights, "bedtime", "wake") == [("23:00", "08:00")]
    assert nights["assumed"].item() and not nights["away"].item()


def test_zero_wake_offset_follows_the_same_rule_as_the_bedtime():
    # London goes forward on March 29. Its offset at wake-up shows that the zero at bedtime is a local time.
    london = _between("Europe/London", "2026-03-28T23:00", "Europe/London", "2026-03-29T07:00")
    nights = nightly_schedule(_records(london), ZONE)
    assert _clocks(nights, "bedtime", "wake") == [("23:00", "07:00")]
    assert nights["clock"].item() == "UTC then UTC+01:00" and not nights["assumed"].item()

    # The same instants converted to UTC prove nothing, even when London is selected and agrees at bedtime.
    converted = _between("UTC", "2026-03-28T23:00", "UTC", "2026-03-29T06:00")
    for zone, times, assumed in (("Europe/London", ("23:00", "07:00"), False), (ZONE, ("19:00", "02:00"), True)):
        nights = nightly_schedule(_records(converted), zone)
        assert _clocks(nights, "bedtime", "wake") == [times]
        assert nights["assumed"].item() == assumed and not nights["away"].item()


def test_another_set_of_the_same_source_can_confirm_a_zero_offset():
    records = _records(_between("UTC", "2026-05-31T23:00", "UTC", "2026-06-01T07:00"))
    alone = nightly_schedule(records, ZONE)
    assert _clocks(alone, "bedtime", "wake") == [("19:00", "03:00")] and alone["assumed"].item()
    confirmed = nightly_schedule(records, ZONE, keeps_offsets=True)
    assert _clocks(confirmed, "bedtime", "wake") == [("23:00", "07:00")]
    assert confirmed["away"].item() and not confirmed["assumed"].item() and confirmed["clock"].item() == "UTC"
    # It says nothing about a night whose own text has no offset.
    unknown = nightly_schedule(records.assign(recorded_start=None, recorded_end=None), ZONE, keeps_offsets=True)
    assert _clocks(unknown, "bedtime") == [("19:00",)] and unknown["assumed"].item()
    # False only means that nothing is known yet. The records can still show it themselves.
    home = _between(ZONE, "2026-06-01T23:00", ZONE, "2026-06-02T07:00")
    mixed = pd.concat([records, _records(home)])
    pd.testing.assert_frame_equal(
        nightly_schedule(mixed, ZONE, keeps_offsets=False), nightly_schedule(mixed, ZONE, keeps_offsets=True)
    )


# -- Missing or unusable nights --


@pytest.mark.parametrize("records", [pd.DataFrame(), pd.DataFrame(columns=["day", "bedtime_start", "bedtime_end"])])
def test_empty_period_has_no_night(records):
    nights = nightly_schedule(records, ZONE)
    assert nights.empty and list(nights.columns) == COLUMNS


def test_incomplete_or_impossible_nights_are_left_out():
    good = _night(date(2026, 6, 6), "23:00", "07:00")
    bad = [
        dict(good, day=MONDAY, bedtime_end=None),
        dict(good, day=date(2026, 6, 2), bedtime_start=pd.NaT),
        dict(good, day=date(2026, 6, 3), bedtime_start=float("nan")),
        dict(good, day=date(2026, 6, 4), bedtime_end=good["bedtime_start"]),
        dict(good, day=date(2026, 6, 5), bedtime_end="2026-06-08T07:00:00-04:00"),
        dict(good, day=None),
        dict(good, day=date(2026, 6, 7), bedtime_start="yesterday"),
    ]
    nights = nightly_schedule(pd.DataFrame([*bad, good]), ZONE)
    assert nights["day"].tolist() == [pd.Timestamp("2026-06-06")]


def test_too_few_nights_give_no_usual_time_or_shift():
    nights = nightly_schedule(_nights([("23:00", "07:00")] * 4, date(2026, 6, 3)), ZONE)  # Wednesday to Saturday.
    assert usual_time(nights["bedtime"]) is None
    shift = weekend_shift(nights)
    assert shift.minutes is None and shift.weekend is None
    assert middle_summary(shift) == "Middle of the night: Mon-Fri **03:00** (3 nights) · Sat-Sun (1 night)"


def test_both_ends_of_the_selection_count_even_when_the_last_night_has_no_times():
    records = _nights([("23:00", "07:00")] * 6)
    records = records.drop(index=[1, 3])
    nights = nightly_schedule(records, ZONE)
    missing = missing_days(nights, MONDAY, date(2026, 6, 7))
    assert missing.strftime("%m-%d").tolist() == ["06-02", "06-04", "06-07"]
    assert coverage_note(nights, missing) == (
        "4 of 7 days have main sleep times. Shaded days have none. "
        "Nights use their Oura date, so Friday night counts as Saturday."
    )
    assert missing_days(nights, date(2026, 6, 6), date(2026, 6, 6)).empty
    assert missing_days(nights, date(2026, 6, 7), date(2026, 6, 7)).tolist() == [pd.Timestamp("2026-06-07")]


def test_export_keeps_unmeasured_dates_on_both_sides_of_new_year():
    start, end = date(2026, 12, 29), date(2027, 1, 4)
    records = _nights([("23:00", "07:00")] * 5, start + timedelta(days=1), offset="-05:00")
    nights = nightly_schedule(records, ZONE)
    missing = missing_days(nights, start, end)
    assert coverage_note(nights, missing).startswith("5 of 7 days")
    dates = pd.date_range(start, end)
    rows = schedule_csv(nights, missing).decode().splitlines()[1:]
    assert [line.split(",")[0] for line in rows] == dates.strftime("%Y-%m-%d").tolist()
    assert rows[0] == "2026-12-29,,,,,," and rows[-1] == "2027-01-04,,,,,,"
    assert len(sleep_events(records, ZONE, demo=False)) == 5
    fig = _chart(nights, start, end)
    assert list(pd.to_datetime(_trace(fig, "Details").x)) == list(dates)
    assert list(pd.to_datetime(_trace(fig, "No times").x)) == [dates[0], dates[-1]]


def test_displayed_margin_covers_at_least_half_the_displayed_nights_after_rounding():
    # Rounding the median and the deviation independently used to show 23:02 ± 0 min, covering only one night.
    times = [("23:00", "07:00")] * 2 + [("23:02", "07:02")] + [("23:03", "07:03")] * 3
    nights = nightly_schedule(_nights(times), ZONE)
    for column in ("bedtime", "wake"):
        typical = usual_time(nights[column])
        assert typical.margin == 1
        assert (abs(nights[column] - typical.minutes) <= typical.margin).sum() >= 3


def test_alternating_shifts_keep_every_night_without_inventing_a_typical_time():
    nights = nightly_schedule(_nights([("23:00", "07:00"), ("11:00", "19:00")] * 7), ZONE)
    assert usual_time(nights["bedtime"]) is None and usual_time(nights["wake"]) is None
    shift = weekend_shift(nights)
    assert shift.minutes is None and (shift.weekday_nights, shift.weekend_nights) == (10, 4)
    assert _shift_text(shift)[0] == "Varies"
    assert "Mon-Fri varies (10 nights)" in middle_summary(shift)
    fig = _chart(nights, MONDAY, date(2026, 6, 14))
    assert "Usual" not in {trace.name for trace in fig.data}
    assert len(_trace(fig, "Details").x) == 14


def test_usual_time_uses_the_same_three_hour_and_sixty_percent_cutoffs_as_the_annual_viewer():
    assert usual_time(pd.Series([0, 0, 0, 181, 181])) is None
    assert usual_time(pd.Series([0, 0, 0, 180, 181])).minutes == 0
    assert usual_time(pd.Series([0, 0, 0, 1, 1420])).margin == 0


def test_weekend_shift_is_the_short_way_around_the_clock():
    assert WeekendShift(23 * 60, 30, 5, 2).minutes == 90
    assert WeekendShift(30, 23 * 60, 5, 2).minutes == -90
    assert _shift_text(WeekendShift(3 * 60, 15 * 60, 5, 2)) == ("12 h", "Opposite times")


@pytest.mark.parametrize("minutes", [-5, 0, 5])
def test_two_similar_weekend_shifts_stay_together_opposite_the_weekday_schedule(minutes):
    # A difference of 20 minutes between the weekend midpoints is not 23 hours and 40 minutes.
    weekend = [(clock_text(11 * 60 + m), clock_text(19 * 60 + m)) for m in (minutes - 10, minutes + 10)]
    nights = nightly_schedule(_nights([("23:00", "07:00")] * 5 + weekend), ZONE)
    shift = weekend_shift(nights)
    assert not shift.varies
    assert clock_text(shift.weekday) == "03:00"
    assert clock_text(shift.weekend) == clock_text(15 * 60 + minutes)
    assert abs(shift.minutes) == 720 - abs(minutes)
    if minutes:
        assert (shift.minutes > 0) == (minutes < 0)
    else:
        assert _shift_text(shift) == ("12 h", "Opposite times")
    assert nights["middle"].iloc[-2:].diff().iloc[-1] == 20


def test_a_week_of_day_sleep_keeps_its_median_when_other_weeks_are_at_night():
    times = [("23:00", "07:00")] * 126 + [("10:50", "18:50"), ("11:10", "19:10")] * 3
    nights = nightly_schedule(_nights(times), ZONE)
    fig = _chart(nights, MONDAY, MONDAY + timedelta(days=len(times) - 1))
    assert "11:00 to 19:00" in _trace(fig, "Details").hovertext[-1]
    assert len(_trace(fig, "Weekly median").x) == 19
    assert _trace(fig, "Weekly median").y[-1] == 480
    assert "Times vary" not in {trace.name for trace in fig.data}


def test_clock_and_duration_text_round_across_the_hour():
    assert [clock_text(value) for value in (-0.4, -30, 59.6, 1440, 2879.7)] == [
        "00:00",
        "23:30",
        "01:00",
        "00:00",
        "00:00",
    ]
    assert [duration_text(value) for value in (0, 59.6, 485)] == ["0 min", "1 h 00 min", "8 h 05 min"]


# -- Chart --


def _chart(nights, start, end):
    missing = missing_days(nights, start, end)
    return schedule_chart(nights, missing, usual_time(nights["bedtime"]), usual_time(nights["wake"]))


def _trace(fig, name):
    return next(trace for trace in fig.data if trace.name == name)


def test_chart_places_each_night_and_keeps_an_empty_column_for_a_missing_one():
    nights = nightly_schedule(_nights([("23:30", "07:00")] * 7).drop(index=[2]), ZONE)
    fig = _chart(nights, MONDAY, date(2026, 6, 7))
    weekdays, weekend = _trace(fig, "Mon-Fri"), _trace(fig, "Sat-Sun")
    assert (len(weekdays.x), len(weekend.x)) == (4, 2)
    assert set(weekdays.base) == {-30} and set(weekdays.y) == {450}
    assert [pd.Timestamp(day).date() for day in _trace(fig, "No times").x] == [date(2026, 6, 3)]
    details = _trace(fig, "Details").hovertext
    assert len(details) == 7
    assert details[0] == "Mon, Jun 01, 2026<br><b>23:30 to 07:00</b><br>7 h 30 min in bed<br>America/Toronto"
    assert details[2] == "Wed, Jun 03, 2026<br>No main sleep times"
    assert fig.layout.title.text == "Bedtime to Wake-up"
    # Evening is at the top and both ends of the night fit on the axis.
    bottom, top = fig.layout.yaxis.range
    assert bottom > 420 and top < -30


def test_chart_axis_follows_day_sleep():
    day_sleep = nightly_schedule(_nights([("08:00", "15:30")] * 5), ZONE)
    axis = _chart(day_sleep, MONDAY, date(2026, 6, 5)).layout.yaxis
    assert {"08:00", "14:00"} <= set(axis.ticktext) or {"09:00", "15:00"} <= set(axis.ticktext)
    assert axis.range[0] - axis.range[1] <= 10 * 60 and len(axis.ticktext) <= 7


def test_one_night_has_just_its_own_date_under_the_bar():
    day = date(2026, 12, 20)
    nights = nightly_schedule(_nights([("23:00", "07:00")], day), ZONE)
    axis = _chart(nights, day, day).layout.xaxis
    assert axis.tickmode == "array"
    assert list(axis.ticktext) == ["2026-12-20"]
    assert list(pd.to_datetime(axis.tickvals)) == [pd.Timestamp(day)]


@pytest.mark.parametrize("count", [2, 4, 7, 31, 120, 121, 366, 1461])
def test_schedule_dates_match_the_nights_or_mondays_shown_on_tap(count):
    start = date(2026, 12, 31)
    nights = nightly_schedule(_nights([("23:00", "07:00")] * count, start), ZONE)
    fig = _chart(nights, start, start + timedelta(days=count - 1))
    axis = fig.layout.xaxis
    assert axis.tickmode == "array"
    assert 1 <= len(set(axis.ticktext)) == len(axis.tickvals) == len(axis.ticktext) <= 4
    details = _trace(fig, "Details")
    tips = dict(zip(pd.to_datetime(details.x), details.hovertext, strict=True))
    for marker, label in zip(pd.to_datetime(axis.tickvals), axis.ticktext, strict=True):
        day = marker - pd.Timedelta(days=3 if count > 120 else 0)
        assert label == day.strftime("%b %d<br>%Y")
        assert day.strftime("%b %d, %Y") in tips[marker]
        if count > 120:
            assert day.weekday() == 0


def test_chart_starts_with_the_first_recorded_night():
    nights = nightly_schedule(_nights([("23:00", "07:00")] * 5), ZONE)
    fig = _chart(nights, date(2026, 1, 1), date(2026, 6, 5))
    assert len(_trace(fig, "Details").x) == 5
    assert "No times" not in [trace.name for trace in fig.data]
    missing = missing_days(nights, date(2026, 1, 1), date(2026, 6, 5))
    assert len(schedule_csv(nights, missing).decode().splitlines()) == 157
    assert "chart starts on 2026-06-01" in coverage_note(nights, missing)


@pytest.mark.parametrize("skip", [7, 8])
def test_chart_only_skips_the_leading_gap_when_it_takes_up_more_than_half_the_selection(skip):
    end = MONDAY + timedelta(days=13)
    records = _nights([("23:00", "07:00")] * (14 - skip), MONDAY + timedelta(days=skip))
    nights = nightly_schedule(records, ZONE)
    missing = missing_days(nights, MONDAY, end)
    fig = _chart(nights, MONDAY, end)
    assert len(_trace(fig, "Details").x) == (14 if skip == 7 else 6)
    assert ("chart starts on" in coverage_note(nights, missing)) == (skip == 8)
    assert len(schedule_csv(nights, missing).decode().splitlines()) == 15


def test_inconsistent_weeks_are_not_drawn_as_a_single_sleep_or_marked_as_missing():
    # Six time records per week, split between day and night, followed by one week without records.
    records = _nights(([("23:00", "07:00"), ("11:00", "19:00")] * 3 + [("23:00", "07:00")]) * 18)
    nights = nightly_schedule(records.drop(index=range(6, len(records), 7)), ZONE)
    end = MONDAY + timedelta(days=132)
    fig = _chart(nights, MONDAY, end)
    details = _trace(fig, "Details").hovertext
    assert len(details) == 19 and "Times vary" in details[0] and "6 nights" in details[0]
    assert "No main sleep times" in details[-1]
    assert len(_trace(fig, "No times").x) == 1
    varying = _trace(fig, "Times vary")
    assert len(varying.x) == 18 and varying.marker.pattern.shape == "/"
    assert varying.marker.pattern.fillmode == "replace"
    assert not any(trace.name == "Weekly median" and len(trace.x) for trace in fig.data)


def test_long_period_uses_weekly_medians_and_shows_thin_and_empty_weeks():
    records = _nights([("23:00", "07:00")] * 154)
    # The third week keeps three nights and the fifth has none.
    records = records.drop(index=[*range(14, 18), *range(28, 35)])
    nights = nightly_schedule(records, ZONE)
    end = MONDAY + timedelta(days=153)
    fig = _chart(nights, MONDAY, end)
    bar = _trace(fig, "Weekly median")
    assert len(bar.x) == 21
    assert list(bar.marker.opacity).count(0.45) == 1 and bar.marker.opacity[2] == 0.45
    assert len(_trace(fig, "No times").x) == 1
    details = _trace(fig, "Details").hovertext
    assert details[2] == "Week of Jun 15, 2026<br><b>23:00 to 07:00</b><br>Median of 3 nights"
    assert details[4] == "Week of Jun 29, 2026<br>No main sleep times"
    note = coverage_note(nights, missing_days(nights, MONDAY, end))
    assert note.startswith("143 of 154 days have main sleep times. Each bar is a week")
    assert weekly_medians(nights)["nights"].tolist()[:4] == [7, 7, 3, 7]


def test_chart_ends_at_the_wake_up_clock_after_a_flight_east():
    nights = nightly_schedule(_records(FLIGHT_EAST), ZONE)
    fig = _chart(nights, date(2026, 6, 2), date(2026, 6, 2))
    bar = _trace(fig, "Mon-Fri")
    assert (bar.base[0], bar.y[0]) == (-120, 720)
    assert _trace(fig, "Details").hovertext[0] == (
        "Tue, Jun 02, 2026<br><b>22:00 to 10:00</b><br>6 h 00 min in bed<br>UTC-04:00 then UTC+02:00"
    )


@pytest.mark.parametrize("days,name", [(1, "Mon-Fri"), (150, "Weekly median")])
def test_chart_never_draws_a_night_backward_after_a_flight_west(days, name):
    # Five hours from 23:00 in Paris end at 22:00 in Toronto.
    first = date(2026, 6, 2)
    later = [
        _session(day, "long_sleep", f"{day - timedelta(days=1)}T23:00:00-04:00", f"{day}T07:00:00-04:00")
        for day in (first + timedelta(days=i) for i in range(7, days))
    ]
    nights = nightly_schedule(_records(FLIGHT_WEST, *later), ZONE)
    assert _clocks(nights, "bedtime", "wake", "middle")[0] == ("23:00", "22:00", "01:30")
    assert nights["in_bed"].iloc[0] == 300
    fig = _chart(nights, first, first + timedelta(days=days - 1))
    bar = _trace(fig, name)
    assert min(bar.y) > 0 and bar.y[0] == 300
    bottom, top = fig.layout.yaxis.range
    assert top < bar.base[0] and bar.base[0] + bar.y[0] < bottom <= 24 * 60
    assert "<b>23:00 to 22:00</b>" in _trace(fig, "Details").hovertext[0]


# -- Providers --


def _with_naps(day):
    return [
        _session(day, "late_nap", f"{day}T14:00:00-04:00", f"{day}T15:00:00-04:00", 90000),
        _session(day, "long_sleep", f"{day - timedelta(days=1)}T23:30:00-04:00", f"{day}T07:00:00-04:00"),
        _session(day, "long_sleep", f"{day}T08:00:00-04:00", f"{day}T10:00:00-04:00", 6000),
        _session(day, "rest", f"{day}T18:00:00-04:00", f"{day}T18:30:00-04:00", 95000),
    ]


def test_api_keeps_the_main_sleep_and_its_original_offset():
    provider = ApiProvider("test-token")
    provider._fetch_cached = Mock(return_value=[row for i in range(6) for row in _with_naps(MONDAY + timedelta(i))])
    records = provider.sleep_schedule(MONDAY, date(2026, 6, 6))
    provider._fetch_cached.assert_called_once_with("sleep", MONDAY, date(2026, 6, 6))
    nights = nightly_schedule(records, ZONE)
    assert _clocks(nights, "bedtime", "wake") == [("23:30", "07:00")] * 6
    assert not nights["assumed"].any()
    provider._fetch_cached = Mock(return_value=[])
    assert nightly_schedule(provider.sleep_schedule(MONDAY, MONDAY), ZONE).empty


def test_api_reuses_the_sleep_request_already_made_for_the_page():
    provider = ApiProvider("test-token")
    provider._fetch = Mock(return_value=_with_naps(MONDAY))
    provider.sleep_hrv_trend(MONDAY, MONDAY)
    provider.sleep_schedule(MONDAY, MONDAY)
    assert provider._fetch.call_count == 1


def test_a_file_provider_only_has_to_return_rows_by_day():
    class Files(ApiProvider):
        def __init__(self):
            super().__init__("")

        def _fetch(self, endpoint, start, end, **kwargs):
            rows = _with_naps(MONDAY) + _with_naps(date(2026, 6, 3))
            return [row for row in rows if start <= date.fromisoformat(row["day"]) <= end]

    nights = nightly_schedule(Files().sleep_schedule(MONDAY, date(2026, 6, 4)), ZONE)
    assert _clocks(nights, "bedtime") == [("23:30",)] * 2
    assert missing_days(nights, MONDAY, date(2026, 6, 4)).strftime("%m-%d").tolist() == ["06-02", "06-04"]


def test_demo_has_a_local_schedule_without_an_offset_warning():
    provider = DemoProvider()
    end = provider.available_nights(date(2000, 1, 1), date(2100, 1, 1))[0]
    nights = nightly_schedule(provider.sleep_schedule(end - timedelta(days=29), end), ZONE)
    assert len(nights) == len(provider.available_nights(end - timedelta(days=29), end))
    assert not nights["assumed"].any() and not nights["away"].any()
    session = provider.sleep_session(end)
    assert _clocks(nights, "bedtime", "wake")[-1] == tuple(
        pd.Timestamp(session[key]).strftime("%H:%M") for key in ("bedtime_start", "bedtime_end")
    )


def test_postgres_reads_main_sleep_with_the_offset_of_its_samples(monkeypatch):
    if not (url := os.getenv("TEST_DATABASE_URL")):
        pytest.skip("Requires TEST_DATABASE_URL")
    st.cache_data.clear()
    engine = create_engine(url)
    try:
        with engine.connect() as conn, conn.begin():
            conn.execute(
                text("""
                INSERT INTO sleep (id, day, type, bedtime_start, bedtime_end, total_sleep, heart_rate, hrv)
                VALUES
                  ('paris', '2026-06-01', 'long_sleep', '2026-05-31 21:30+00', '2026-06-01 05:00+00', 27000,
                   '{"timestamp": "2026-05-31T23:30:00.000+02:00", "interval": 300, "items": [60]}', NULL),
                  ('nap', '2026-06-01', 'late_nap', '2026-06-01 12:00+00', '2026-06-01 13:00+00', 3600, NULL, NULL),
                  ('hrv', '2026-06-02', 'long_sleep', '2026-06-02 03:00+00', '2026-06-02 11:00+00', 27000,
                   NULL, '{"timestamp": "2026-06-01T23:00:00.000-04:00", "interval": 300, "items": [40]}'),
                  ('none', '2026-06-04', 'long_sleep', '2026-06-04 03:15+00', '2026-06-04 11:00+00', 27000, NULL, NULL)
            """)
            )
            conn.execute(text("REFRESH MATERIALIZED VIEW sleep_primary"))
            monkeypatch.setattr(
                "data.postgres_provider.query_df", lambda sql, params: pd.read_sql(text(sql), conn, params=params)
            )
            records = PostgresProvider().sleep_schedule(MONDAY, date(2026, 6, 5))
            nights = nightly_schedule(records, ZONE)
            assert _clocks(nights, "bedtime", "wake") == [("23:30", "07:00"), ("23:00", "07:00"), ("23:15", "07:00")]
            assert nights["away"].tolist() == [True, False, False]
            assert nights["assumed"].tolist() == [False, False, True]
            assert missing_days(nights, MONDAY, date(2026, 6, 5)).strftime("%m-%d").tolist() == ["06-03", "06-05"]
            conn.rollback()
    finally:
        engine.dispose()
        st.cache_data.clear()


# -- Page --


def _page(monkeypatch, records, start=MONDAY, end=date(2026, 6, 14)):
    provider = DemoProvider()
    # The demo ends today, so its latest night stands in for the detailed one while the schedule keeps fixed dates.
    latest = provider.available_nights(date.today() - timedelta(days=30), date.today())[:1]
    provider.available_nights = Mock(return_value=latest)
    provider.sleep_schedule = Mock(return_value=records)
    monkeypatch.setattr("data.providers.get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    page = AppTest.from_file(SLEEP_PAGE, default_timeout=20)
    page.session_state["user_timezone"] = ZONE
    page.session_state["start_date"], page.session_state["end_date"] = start, end
    page.run()
    assert not page.exception
    return page


def _html(page):
    return next(block.proto.body for block in page.get("html") if 'class="sleep-schedule"' in block.proto.body)


def _titles(page):
    return [json.loads(chart.proto.spec)["layout"]["title"]["text"] for chart in page.get("plotly_chart")]


def test_page_shows_the_usual_times_the_shift_and_every_night(monkeypatch):
    week = [("23:00", "07:00")] * 5 + [("01:00", "09:00")] * 2
    page = _page(monkeypatch, _nights(week * 2).drop(index=[3]))
    assert "Sleep Schedule" in [item.value for item in page.subheader]
    html = _html(page)
    for label, value, note in (
        ("Usual bedtime", "23:00", "± 0 min"),
        ("Usual wake-up", "07:00", "± 0 min"),
        ("Weekend shift", "+2 h 00 min", "Later on Sat-Sun"),
    ):
        assert f"<dt>{label}</dt><dd>{value}</dd><dd>{note}</dd>" in html
    assert "Middle of the night: Mon-Fri **03:00** (9 nights) · Sat-Sun **05:00** (4 nights)" in [
        item.value for item in page.markdown
    ]
    captions = [item.value for item in page.caption]
    assert "Times are local to America/Toronto." in captions
    assert any(
        caption.startswith("13 of 14 days have main sleep times. Shaded days have none.") for caption in captions
    )
    assert "Bedtime to Wake-up" in _titles(page)

    # The table of up to a year of nights is only sent once its section opens.
    assert "See every bedtime and wake-up" in [item.label for item in page.expander]
    assert not any("Bedtime" in item.value for item in page.dataframe)
    page.session_state["sleep_schedule_nights"] = True
    page.run()
    assert not page.exception
    table = next(item.value for item in page.dataframe if "Bedtime" in item.value)
    assert table["Date"].tolist()[0] == "Sun 2026-06-14" and len(table) == 14
    gap = table[table["Date"] == "Thu 2026-06-04"].iloc[0]
    assert gap[["Bedtime", "Wake-up", "In bed", "Clock"]].isna().all()


def test_page_holds_the_two_empty_ends_in_the_table_and_only_calls_today_pending(monkeypatch):
    end = date(2026, 6, 7)
    clocks = _nights([("23:00", "07:00")] * 5, date(2026, 6, 2))
    monkeypatch.setattr("components.sleep_schedule._today_in_timezone", lambda zone: end)
    page = _page(monkeypatch, clocks, end=end)
    assert any(item.value.startswith("5 of 7 days") for item in page.caption)
    assert "Today's sleep times may still arrive." in [item.value for item in page.caption]
    page.session_state["sleep_schedule_nights"] = True
    monkeypatch.setattr("components.sleep_schedule._today_in_timezone", lambda zone: end + timedelta(days=1))
    page.run()
    assert not page.exception
    assert "Today's sleep times may still arrive." not in [item.value for item in page.caption]
    table = next(item.value for item in page.dataframe if "Bedtime" in item.value)
    assert table["Date"].tolist() == pd.date_range(MONDAY, end).strftime("%a %Y-%m-%d")[::-1].tolist()
    assert table.iloc[[0, -1]].drop(columns="Date").isna().all().all()


def test_one_variable_clock_does_not_hide_the_other_typical_time(monkeypatch):
    # Sleep starts at 18:00 or 01:00, always ending at 08:00.
    records = _nights([("18:00", "08:00"), ("01:00", "08:00")] * 7)
    page = _page(monkeypatch, records)
    html = _html(page)
    assert "<dt>Usual bedtime</dt><dd>Varies</dd>" in html
    assert "<dt>Usual wake-up</dt><dd>08:00</dd>" in html
    assert "Needs 5 nights" not in html
    assert any("60%" in item.value for item in page.caption)


def test_page_explains_a_short_or_empty_period(monkeypatch):
    short = _page(monkeypatch, _nights([("23:00", "07:00")] * 3, recorded=False))
    html = _html(short)
    assert html.count("Needs 5 nights") == 2 and "Needs 2 nights in each group" in html
    assert any(item.value.startswith("All times use America/Toronto because") for item in short.caption)
    empty = _page(monkeypatch, pd.DataFrame())
    assert "No main sleep in this period has both a bedtime and a wake-up time." in [i.value for i in empty.info]
    assert "Bedtime to Wake-up" not in _titles(empty)


@pytest.mark.parametrize(
    "weekend,expected", [(145, ("-35 min", "Earlier on Sat-Sun")), (180, ("0 min", "Same on Sat-Sun"))]
)
def test_weekend_can_be_earlier_or_the_same(weekend, expected):
    assert _shift_text(WeekendShift(180, weekend, 5, 2)) == expected


def test_offsets_accept_datetimes_from_any_source():
    paris = fixed(timedelta(hours=2))
    row = dict(
        day=MONDAY,
        bedtime_start=datetime(2026, 5, 31, 21, 30, tzinfo=UTC),
        bedtime_end=datetime(2026, 6, 1, 5, tzinfo=UTC),
        recorded_start=datetime(2026, 5, 31, 23, 30, tzinfo=paris),
    )
    assert _clocks(nightly_schedule(pd.DataFrame([row]), ZONE), "bedtime") == [("23:30",)]
