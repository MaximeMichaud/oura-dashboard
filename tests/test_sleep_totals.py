"""Daily sleep with naps must never count a minute twice, borrow time in bed or change the main night."""

import csv
import io
import json
import os
from datetime import date, timedelta
from itertools import combinations, combinations_with_replacement
from pathlib import Path
from unittest.mock import Mock

import pandas as pd
import pytest
from components.sleep_totals import average_summary, day_notes, totals_chart, totals_csv
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.oura_files import ExportProvider
from data.postgres_provider import PostgresProvider
from data.sleep_totals import COLUMNS, _Episode, _minimum_sleep, daily_totals
from sqlalchemy import create_engine, text
from streamlit.testing.v1 import AppTest

import streamlit as st

ZONE = "America/Toronto"
SLEEP_PAGE = str(Path(__file__).parents[1] / "streamlit/pages/2_Sleep.py")
DAY = date(2026, 6, 1)
NEXT = date(2026, 6, 2)


def _episode(kind="late_nap", start="14:00", end="14:40", minutes=30, day=DAY, offset="-04:00", **fields):
    """One Oura document. A bedtime from 20:00 onward belongs to the evening before its Oura day."""
    evening = day - timedelta(days=1) if start >= "20:00" else day
    return {
        "id": f"{kind}-{day}-{start}",
        "day": str(day),
        "type": kind,
        "bedtime_start": f"{evening}T{start}:00{offset}",
        "bedtime_end": f"{day}T{end}:00{offset}",
        "total_sleep_duration": None if minutes is None else minutes * 60,
        **fields,
    }


def _night(**fields):
    return _episode(**{"kind": "long_sleep", "start": "23:00", "end": "07:00", "minutes": 420, **fields})


def _api(*episodes):
    provider = ApiProvider("test-token")
    provider._fetch = Mock(return_value=list(episodes))
    return provider


def _totals(*episodes):
    return daily_totals(_api(*episodes).sleep_episodes(DAY, NEXT), ZONE)


def _day(*episodes):
    """Values of the only day, with None for an empty one."""
    row = _totals(*episodes)[COLUMNS[1:]].iloc[0]
    assert len(_totals(*episodes)) == 1
    return {name: None if pd.isna(value) else int(value) for name, value in row.items()}


# -- What counts --


def test_naps_are_added_beside_the_main_sleep():
    day = _day(_night(), _episode(), _episode("sleep", "17:00", "18:00", 45))
    assert day == dict(main=420, other=75, total=495, episodes=3, unmeasured=0, overlap=0, cross_day_overlap=0)


def test_a_day_without_a_nap_has_an_empty_nap_amount_and_not_a_zero():
    assert _day(_night()) == dict(
        main=420, other=None, total=420, episodes=1, unmeasured=0, overlap=0, cross_day_overlap=0
    )


@pytest.mark.parametrize("kind", ["rest", "deleted", None, "unknown"])
def test_rest_deleted_and_untyped_periods_never_count(kind):
    assert _day(_night(), _episode(kind)) == _day(_night())
    assert _totals(_episode(kind)).empty


def test_a_repeated_identifier_counts_once_with_its_last_version():
    nap = _episode(id="nap")
    assert _day(_night(), nap, nap)["total"] == 450
    assert _day(_night(), nap, {**nap, "total_sleep_duration": 1200})["total"] == 440
    # The wearer deleted it since the first copy.
    assert _day(_night(), nap, {**nap, "type": "deleted"}) == _day(_night())


def test_records_without_an_identifier_stay_distinct():
    naps = [_episode(id=None), _episode(start="16:00", end="16:40", id=None)]
    assert _day(_night(id=None), *naps)["total"] == 480
    # The same clock time twice is one nap, even when nothing else identifies it.
    assert _day(_night(id=None), naps[0], naps[0])["total"] == 450


# -- Split nights --


def test_a_split_night_keeps_the_longest_part_as_the_main_sleep():
    parts = [
        _night(start="22:00", end="01:30", minutes=190),
        _night(start="02:30", end="07:00", minutes=250),
        _episode("sleep", "07:30", "08:30", 50),
    ]
    day = _day(*parts)
    assert (day["main"], day["other"], day["total"]) == (250, 240, 490)
    provider = _api(*parts)
    assert provider.sleep_duration_breakdown(DAY, NEXT)["total_sleep"].tolist() == [day["main"] * 60]


def test_short_parts_alone_give_a_total_without_inventing_a_main_sleep():
    # Under three hours each, Oura calls neither of them long.
    day = _day(_episode("sleep", "23:00", "01:50", 160), _episode("sleep", "03:00", "05:45", 155))
    assert (day["main"], day["other"], day["total"]) == (None, 315, 315)


def test_parts_that_touch_do_not_overlap():
    assert _day(_night(), _episode("sleep", "07:00", "08:00", 50)) == dict(
        main=420, other=50, total=470, episodes=2, unmeasured=0, overlap=0, cross_day_overlap=0
    )


# -- Overlaps --


def test_an_episode_inside_the_main_sleep_adds_nothing():
    day = _day(_night(), _episode("sleep", "05:00", "06:30", 80))
    assert day == dict(main=420, other=0, total=420, episodes=2, unmeasured=0, overlap=90, cross_day_overlap=0)


def test_a_partial_overlap_only_removes_the_shared_time():
    # 06:40 to 08:00 with 60 minutes asleep. At least 40 of them are after 07:00.
    day = _day(_night(), _episode("sleep", "06:40", "08:00", 60))
    assert (day["other"], day["total"], day["overlap"]) == (40, 460, 20)
    # A minute in common must not cost a whole part of the night.
    parts = _night(start="22:00", end="02:01", minutes=230), _night(start="02:00", end="07:00", minutes=280)
    assert _day(*parts)["total"] == 509


def test_each_of_three_overlapping_sleep_amounts_sets_a_constraint():
    day = _day(
        _night(),
        _episode("sleep", "06:30", "08:30", 100),
        _episode("sleep", "06:45", "08:45", 90),
    )
    # The third has 90 minutes asleep but only 15 before 07:00. At least 75
    # must follow 07:00, which also accommodates the second episode's 100.
    assert (day["other"], day["overlap"], day["total"]) == (75, 30 + 105, 495)


def test_overlap_estimate_matches_exhaustive_sleep_placements_in_a_five_minute_window():
    # Each bit in a placement is one minute asleep. Enumerate every placement
    # independently of the order and allocation strategy the dashboard uses.
    possible = [
        (_Episode("", False, minutes * 60, start * 60, stop * 60), ((1 << (stop - start)) - 1) << start)
        for start, stop in combinations(range(6), 2)
        for minutes in range(1, stop - start + 1)
    ]
    placements = sorted(range(1 << 5), key=int.bit_count)
    for case in combinations_with_replacement(possible, 3):
        minimum = next(
            mask.bit_count() * 60
            for mask in placements
            if all((mask & window).bit_count() * 60 >= ep.asleep for ep, window in case)
        )
        assert _minimum_sleep([ep for ep, _ in reversed(case)]) == minimum


def test_overlap_uses_instants_when_the_clocks_go_back():
    first, second = date(2026, 11, 1), "2026-11-01T01:15:00-05:00"
    parts = [
        _night(day=first, start="21:00", end="01:45", minutes=270),
        # 01:15 comes again after the clocks go back, half an hour after 01:45.
        _night(day=first, bedtime_start=second, bedtime_end="2026-11-01T06:00:00-05:00", minutes=275, id="b"),
    ]
    row = daily_totals(_api(*parts).sleep_episodes(first, first), ZONE).iloc[0]
    assert (row["total"], row["overlap"]) == (545, 0)


def test_overlap_compares_offsets_recorded_in_different_timezones():
    # 13:00 in Paris is 07:00 in Toronto, the end of the night.
    day = _day(_night(), _episode("sleep", "13:00", "14:00", 50, offset="+02:00"))
    assert (day["total"], day["overlap"]) == (470, 0)
    day = _day(_night(), _episode("sleep", "11:00", "12:00", 50, offset="+02:00"))
    assert (day["total"], day["overlap"]) == (420, 60)


def test_times_without_an_offset_use_the_selected_timezone():
    nap = _episode("sleep", "09:00", "10:00", 50, offset="")
    assert _day(_night(), nap)["total"] == 470
    assert _day(_night(), _episode("sleep", "05:00", "06:00", 50, offset=""))["total"] == 420


def test_oura_days_stay_separate():
    # A nap that ends after 18:00 belongs to the next Oura day.
    late = _episode(start="17:30", end="18:30", minutes=50, day=DAY, id="late") | {"day": str(NEXT)}
    totals = _totals(_night(), late, _night(day=NEXT))
    assert totals["total"].tolist() == [420, 470]


def test_overlap_across_oura_days_does_not_become_extra_sleep_in_a_report():
    late = _episode(
        "sleep", minutes=140, bedtime_start="2026-06-01T21:00:00-04:00", bedtime_end="2026-06-01T23:30:00-04:00"
    )
    following = _night(day=NEXT, start="22:30", minutes=480)
    later = _night(day=NEXT + timedelta(days=1))
    frame = daily_totals(_api(late, following, later).sleep_episodes(DAY, NEXT + timedelta(days=1)), ZONE)
    assert frame.total.isna().tolist() == [True, True, False]
    assert frame.main.dropna().tolist() == [480, 420]
    assert frame.other.dropna().tolist() == [140]
    assert frame.cross_day_overlap.tolist() == [1, 1, 0]
    assert "2 days with overlapping episodes on different Oura dates (2026-06-01, 2026-06-02)" in day_notes(frame)
    assert "7 h 00 min** (1 day)" in average_summary(frame)
    rows = list(csv.DictReader(io.StringIO(totals_csv(frame).decode())))
    assert [row["cross_day_overlap"] for row in rows] == ["1", "1", "0"]
    assert [row["total_sleep_minutes"] for row in rows] == ["", "", "420"]
    assert "different Oura dates" in totals_chart(frame).data[-1].hovertext[0]
    pd.testing.assert_frame_equal(
        frame, daily_totals(_api(later, following, late).sleep_episodes(DAY, NEXT + timedelta(days=1)), ZONE)
    )


def test_cross_day_overlap_uses_instants_and_excludes_periods_that_only_touch():
    # 11:00 in Paris and 05:00 in Toronto are the same instant in June.
    other = _episode(day=NEXT, bedtime_start="2026-06-01T11:00:00+02:00", bedtime_end="2026-06-01T12:00:00+02:00")
    assert _totals(other, _night()).cross_day_overlap.tolist() == [1, 1]
    at_wake = {**other, "bedtime_start": "2026-06-01T13:00:00+02:00", "bedtime_end": "2026-06-01T14:00:00+02:00"}
    assert _totals(_night(), at_wake).total.tolist() == [420, 30]


def test_many_conflicts_name_only_the_first_four_dates_but_keep_every_flag():
    days = [DAY + timedelta(days=i) for i in range(6)]
    rows = [_night(day=day, bedtime_start="2026-06-01T00:00:00Z", bedtime_end="2026-06-01T07:30:00Z") for day in days]
    frame = daily_totals(_api(*rows).sleep_episodes(days[0], days[-1]), ZONE)
    assert "2026-06-04 and 2 more" in day_notes(frame)
    assert frame.total.isna().all() and frame.cross_day_overlap.sum() == 6


def test_a_partly_overlapping_unmeasured_nap_still_has_a_known_interval():
    day = _day(_night(), _episode("sleep", "06:00", "09:00", 0))
    assert day["overlap"] == 60
    assert day["total"] is None and day["unmeasured"] == 1
    # Adding a second unmeasured interval must not make it a measured one.
    day = _day(_night(), _episode("sleep", "06:00", "09:00", 0), _episode("sleep", "07:30", "08:00", None))
    assert day["overlap"] == 90 and day["unmeasured"] == 2


def test_disjoint_sleep_inside_a_longer_window_sets_a_lower_bound():
    # The two short episodes establish at least 300 minutes, even though both
    # fit inside the main night and that document reports just 200 minutes.
    parts = (
        _night(start="22:00", end="08:00", minutes=200),
        _episode("sleep", "22:00", "01:00", 150),
        _episode("sleep", "05:00", "08:00", 150),
    )
    for order in (parts, reversed(parts)):
        day = _day(*order)
        assert (day["main"], day["other"], day["total"]) == (200, 100, 300)


@pytest.mark.parametrize(("main", "nap", "total"), [(421.5, 31.5, 453), (420.5, 30.5, 451), (420.45, 30.45, 451)])
def test_measured_seconds_are_added_before_rounding(main, nap, total):
    day = _day(_night(minutes=main), _episode(minutes=nap))
    assert day["total"] == total == day["main"] + day["other"]
    assert day["main"] == round(main)


# -- Missing measurements --


@pytest.mark.parametrize("minutes", [None, 0])
def test_an_unmeasured_nap_makes_the_total_unknown_and_never_uses_time_in_bed(minutes):
    nap = _episode(minutes=minutes, time_in_bed=2400)
    assert _day(_night(), nap) == dict(
        main=420, other=None, total=None, episodes=2, unmeasured=1, overlap=0, cross_day_overlap=0
    )
    assert _day(nap) == dict(
        main=None, other=None, total=None, episodes=1, unmeasured=1, overlap=0, cross_day_overlap=0
    )


def test_an_unmeasured_main_sleep_keeps_the_nap_without_a_total():
    day = _day(_night(minutes=None), _episode())
    assert (day["main"], day["other"], day["total"], day["unmeasured"]) == (None, 30, None, 1)


def test_an_unmeasured_episode_inside_the_night_leaves_nothing_unknown():
    day = _day(_night(), _episode("sleep", "03:00", "04:00", None))
    assert (day["total"], day["unmeasured"], day["overlap"]) == (420, 0, 60)


@pytest.mark.parametrize(
    "times",
    [
        {"bedtime_end": None},
        {"bedtime_start": "not a time"},
        {"bedtime_end": "2026-06-01T13:00:00-04:00"},  # Before its start.
        {"bedtime_end": "2026-06-04T13:00:00-04:00"},  # Three days later.
    ],
)
def test_unusable_times_keep_the_measured_sleep_and_report_the_missing_check(times):
    day = _day(_night(), _episode(**times))
    assert (day["total"], day["overlap"]) == (450, None)
    # Nothing can overlap on a day with a single episode.
    assert _day(_episode(**times))["overlap"] == 0


@pytest.mark.parametrize("records", [pd.DataFrame(), pd.DataFrame(columns=["day", "type"])])
def test_no_record_gives_an_empty_table_with_its_columns(records):
    totals = daily_totals(records, ZONE)
    assert totals.empty and list(totals.columns) == COLUMNS


def test_a_record_without_a_day_is_ignored():
    assert len(_totals(_night(), _episode(day=DAY) | {"day": None})) == 1


# -- Text, chart and download --


def _sample():
    """A full day, a nap alone, a day without a record, an unmeasured nap, then an overlap."""
    days = [DAY + timedelta(days=i) for i in range(5)]
    return daily_totals(
        _api(
            _night(),
            _episode(),
            _episode(day=days[1]),
            _night(day=days[3], minutes=400),
            _episode(day=days[3], minutes=None),
            _night(day=days[4], minutes=440),
            _episode("sleep", "06:40", "08:00", 60, day=days[4]),
        ).sleep_episodes(days[0], days[4]),
        ZONE,
    )


def test_both_averages_use_the_same_complete_days():
    assert average_summary(_sample()) == (
        "Daily average: main sleep **7 h 10 min** · with naps **7 h 45 min** (2 days)"
    )
    assert average_summary(_totals(_episode())) == (
        "No average, because no day has both a main sleep and a complete total."
    )


def test_notes_only_name_the_days_that_differ():
    assert day_notes(_totals(_night(), _episode())) == ""
    assert day_notes(_sample()) == (
        "1 day without recorded sleep. "
        "1 day without a main sleep, left out of the average. "
        "1 day with an unmeasured episode and no total. Faded bars show the measured part. "
        "1 day with overlapping episodes (20 min of shared time in bed). "
        "Totals use the minimum distinct sleep that fits the measurements."
    )
    unchecked = _totals(_night(), _episode(bedtime_end=None))
    assert totals_chart(unchecked).data[-1].hovertext[0].endswith("<br>Overlap unknown")
    assert (
        day_notes(unchecked)
        == "1 day with missing or inconsistent times. Overlap cannot be checked, so totals may be too high."
    )


def test_daily_totals_do_not_label_the_previous_day_for_one_night():
    axis = totals_chart(_totals(_night(), _episode())).layout.xaxis
    assert list(pd.to_datetime(axis.tickvals)) == [pd.Timestamp(DAY)]
    assert axis.ticktext == (DAY.isoformat(),)


def test_daily_totals_label_years_across_new_year():
    first, last = date(2026, 12, 30), date(2027, 1, 2)
    axis = totals_chart(_totals(_night(day=first), _night(day=last))).layout.xaxis
    assert list(pd.to_datetime(axis.tickvals)) == list(pd.date_range(first, last))
    assert len(set(axis.ticktext)) == 4
    for tick, label in zip(pd.to_datetime(axis.tickvals), axis.ticktext, strict=True):
        assert str(tick.year) in label


def test_chart_stacks_naps_on_the_main_sleep_and_keeps_empty_days():
    fig = totals_chart(_sample())
    main, other, details = fig.data
    assert (main.name, other.name) == ("Main sleep", "Naps and other sleep")
    assert list(main.y[[0, 4]]) == [7, pytest.approx(440 / 60)] and pd.isna(main.y[1]) and pd.isna(main.y[2])
    assert list(other.base) == [7, 0, 0, pytest.approx(400 / 60), pytest.approx(440 / 60)]
    assert pd.isna(other.y[2]) and pd.isna(other.y[3])
    assert list(main.marker.opacity) == [1, 1, 0.45, 0.45, 1]
    assert details.hovertext == (
        "Mon, Jun 01, 2026<br><b>7 h 30 min</b><br>Main sleep: 7 h 00 min<br>Naps and other sleep: 30 min",
        "Tue, Jun 02, 2026<br><b>30 min</b><br>Naps and other sleep: 30 min",
        "Wed, Jun 03, 2026<br>No recorded sleep",
        "Thu, Jun 04, 2026<br><b>Total unknown</b><br>Main sleep: 6 h 40 min<br>Episodes without a sleep time: 1",
        "Fri, Jun 05, 2026<br><b>8 h 00 min</b><br>Main sleep: 7 h 20 min<br>Naps and other sleep: 40 min"
        "<br>Shared time in bed: 20 min",
    )
    assert fig.layout.yaxis.range[0] == 0 and fig.layout.yaxis.range[1] > 8


def test_displayed_parts_always_add_up_to_the_total():
    # 7 h 00 min 30 s and 30 min 30 s would otherwise round to a different sum.
    day = _day(_night(minutes=420.5), _episode(minutes=30.5), _episode("sleep", "17:00", "18:00", 30.2))
    assert day["total"] == day["main"] + day["other"]


def test_csv_keeps_unknown_cells_and_missing_days_empty_without_identifiers():
    assert totals_csv(_sample()).decode().splitlines() == [
        "day,main_sleep_minutes,other_sleep_minutes,total_sleep_minutes,episodes,unmeasured_episodes,overlap_minutes,cross_day_overlap",
        "2026-06-01,420,30,450,2,0,0,0",
        "2026-06-02,,30,30,1,0,0,0",
        "2026-06-03,,,,,,,",
        "2026-06-04,400,,,2,1,0,0",
        "2026-06-05,440,40,480,2,0,20,0",
    ]


# -- Providers --


def test_api_reuses_the_sleep_request_of_the_page_and_keeps_its_main_sleep():
    provider = _api(_night(), _episode(), _night(day=NEXT, minutes=390))
    main = provider.sleep_duration_breakdown(DAY, NEXT)["total_sleep"]
    totals = daily_totals(provider.sleep_episodes(DAY, NEXT), ZONE)
    assert provider._fetch.call_count == 1
    assert (totals["main"] * 60).tolist() == main.tolist()


def test_api_without_records():
    assert daily_totals(_api().sleep_episodes(DAY, NEXT), ZONE).empty


def _export(*episodes):
    fields = list(dict.fromkeys(name for episode in episodes for name in episode))
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=fields, delimiter=";")
    writer.writeheader()
    writer.writerows(episodes)
    return ExportProvider([("sleepmodel.csv", out.getvalue().encode())])


def test_export_adds_naps_from_the_selected_file():
    provider = _export(
        _night(), _episode(), _episode("rest", "18:00", "18:30", 25), _night(day=NEXT), _episode(day=NEXT, minutes=None)
    )
    totals = daily_totals(provider.sleep_episodes(DAY, NEXT), ZONE)
    assert totals["total"].fillna(-1).tolist() == [450, -1]
    assert len(daily_totals(provider.sleep_episodes(NEXT, NEXT), ZONE)) == 1


def test_older_export_without_identifiers_or_times():
    fields = ("day", "type", "total_sleep_duration")
    provider = _export(*({name: episode[name] for name in fields} for episode in (_night(), _episode())))
    row = daily_totals(provider.sleep_episodes(DAY, DAY), ZONE).iloc[0]
    assert row["total"] == 450 and pd.isna(row["overlap"])


def test_demo_matches_its_nights_and_naps_whatever_the_range():
    provider = DemoProvider()
    start, end = provider._start, provider._end
    totals = daily_totals(provider.sleep_episodes(start, end), ZONE)
    stages = provider.sleep_duration_breakdown(start, end)
    assert (totals["main"] * 60).tolist() == stages["total_sleep"].tolist()
    naps = totals[totals["other"].notna()]
    assert naps["day"].dt.date.tolist() == provider.nap_frequency(start, end)["day"].tolist()
    assert not naps.empty and set(naps["other"]) == {30} and not totals["overlap"].any()

    last = pd.Timestamp(end - timedelta(days=30))
    recent = daily_totals(provider.sleep_episodes(last.date(), end), ZONE)
    pd.testing.assert_frame_equal(recent, totals[totals["day"] >= last].reset_index(drop=True))


def test_demo_naps_match_the_latest_episode_of_the_page():
    provider = DemoProvider()
    nap = provider.nap_frequency(provider._start, provider._end)["day"].iloc[-1]
    latest = provider.latest_sleep_episode(provider._start, nap)
    episode = provider.sleep_episodes(nap, nap).iloc[-1]
    assert episode["type"] == latest["type"]
    for field in ("bedtime_start", "bedtime_end"):
        assert pd.Timestamp(episode[field]) == latest[field]


def test_postgres_adds_naps_across_a_clock_change(monkeypatch):
    if not (url := os.getenv("TEST_DATABASE_URL")):
        pytest.skip("Requires TEST_DATABASE_URL")
    st.cache_data.clear()
    engine = create_engine(url)
    try:
        with engine.connect() as conn, conn.begin():
            conn.execute(
                text("""
                INSERT INTO sleep (id, day, type, bedtime_start, bedtime_end, duration, total_sleep) VALUES
                  ('before', '2026-10-31', 'late_nap', '2026-10-31 14:00-04', '2026-10-31 14:40-04', 2400, 1800),
                  ('first', '2026-11-01', 'long_sleep', '2026-10-31 21:00-04', '2026-11-01 01:45-04', 17100, 16200),
                  ('second', '2026-11-01', 'long_sleep', '2026-11-01 01:15-05', '2026-11-01 06:00-05', 17100, 16500),
                  ('inside', '2026-11-01', 'sleep', '2026-11-01 03:00-05', '2026-11-01 04:00-05', 3600, 3300),
                  ('rest', '2026-11-01', 'rest', '2026-11-01 12:00-05', '2026-11-01 13:00-05', 3600, 3000),
                  ('deleted', '2026-11-01', 'deleted', '2026-11-01 14:00-05', '2026-11-01 15:00-05', 3600, 3000),
                  ('night', '2026-11-02', 'long_sleep', '2026-11-01 23:00-05', '2026-11-02 07:00-05', 28800, 25200),
                  ('unmeasured', '2026-11-02', 'late_nap', '2026-11-02 14:00-05', '2026-11-02 14:30-05', 1800, NULL),
                  ('no-times', '2026-11-04', 'sleep', NULL, NULL, NULL, 1500),
                  ('main', '2026-11-04', 'long_sleep', '2026-11-03 23:00-05', '2026-11-04 07:00-05', 28800, 25200)
            """)
            )
            conn.execute(text("REFRESH MATERIALIZED VIEW sleep_primary"))
            monkeypatch.setattr(
                "data.postgres_provider.query_df", lambda sql, params: pd.read_sql(text(sql), conn, params=params)
            )
            provider, start, end = PostgresProvider(), date(2026, 11, 1), date(2026, 11, 5)
            totals = daily_totals(provider.sleep_episodes(start, end), ZONE)
            assert totals_csv(totals).decode().splitlines()[1:] == [
                "2026-11-01,275,270,545,3,0,60,0",
                "2026-11-02,420,,,2,1,0,0",
                "2026-11-03,,,,,,,",
                "2026-11-04,420,25,445,2,0,,0",
            ]
            main = provider.sleep_duration_breakdown(start, end)["total_sleep"]
            assert (totals["main"] * 60).tolist() == main.tolist()
            only_nap = daily_totals(provider.sleep_episodes(date(2026, 10, 31), date(2026, 10, 31)), ZONE)
            assert only_nap["total"].tolist() == [30] and only_nap["main"].isna().all()
            assert daily_totals(provider.sleep_episodes(date(2026, 1, 1), date(2026, 1, 2)), ZONE).empty
            conn.rollback()
    finally:
        engine.dispose()
        st.cache_data.clear()


# -- Page --


def _page(monkeypatch, provider, start, end, *, opened=True):
    monkeypatch.setattr("data.providers.get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    # Use the app entrypoint so Streamlit can resolve the link to Overview.
    app = AppTest.from_file(str(Path(SLEEP_PAGE).parents[1] / "app.py"), default_timeout=20)
    app.session_state["user_timezone"] = ZONE
    app.session_state["start_date"], app.session_state["end_date"] = start, end
    app.run().switch_page("pages/2_Sleep.py").run()
    if opened:
        app.session_state["sleep_totals"] = True
        app.run()
    assert not app.exception, [str(error) for error in app.exception]
    return app


def _titles(app):
    return [json.loads(chart.proto.spec)["layout"]["title"]["text"] for chart in app.get("plotly_chart")]


def test_page_keeps_the_view_optional_and_the_main_night_unchanged(monkeypatch):
    provider = DemoProvider()
    provider.sleep_episodes = Mock(side_effect=provider.sleep_episodes)
    start, end = provider._end - timedelta(days=60), provider._end
    closed = _page(monkeypatch, provider, start, end, opened=False)
    assert "Total sleep with naps" in [item.label for item in closed.expander]
    provider.sleep_episodes.assert_not_called()
    assert "Daily Sleep With Naps" not in _titles(closed)

    opened = _page(monkeypatch, provider, start, end)
    provider.sleep_episodes.assert_called_once_with(start, end)
    titles = _titles(opened)
    assert titles.count("Daily Sleep With Naps") == 1
    assert [title for title in titles if title != "Daily Sleep With Naps"] == _titles(closed)
    cards = [[block.proto.body for block in app.get("html")] for app in (closed, opened)]
    assert cards[0] == cards[1]
    assert any(item.value.startswith("Daily average: main sleep **") for item in opened.markdown)
    assert "Download sleep with naps CSV" in [button.label for button in opened.get("download_button")]


def test_cannot_load_naps_keeps_main_night_available(monkeypatch):
    provider = DemoProvider()
    provider.sleep_episodes = Mock(side_effect=RuntimeError("private account details"))
    app = _page(monkeypatch, provider, provider._end - timedelta(days=7), provider._end)
    assert any("Could not load naps" in note.value and "private" not in note.value for note in app.warning)
    assert "Daily Sleep With Naps" not in _titles(app)
    assert _titles(app)
    assert app.button(key="retry_sleep_totals").label == "Try again"


def test_page_offers_a_period_of_naps_without_a_main_night(monkeypatch):
    provider = ApiProvider("test-token")
    records = {"sleep": [_episode(), _episode(day=NEXT, minutes=20)], "daily_sleep": []}
    provider._fetch_cached = lambda endpoint, *_: records.get(endpoint, [])
    page = _page(monkeypatch, provider, DAY, NEXT)
    assert "Daily Sleep With Naps" in _titles(page)
    assert "No average, because no day has both a main sleep and a complete total." in [i.value for i in page.markdown]
    assert any(item.value.startswith("2 days without a main sleep") for item in page.caption)


@pytest.mark.parametrize("records", [[], [_episode(minutes=None)], [_episode("rest")]])
def test_page_explains_a_period_without_measured_sleep(monkeypatch, records):
    provider = ApiProvider("test-token")
    provider._fetch_cached = lambda endpoint, *_: records if endpoint == "sleep" else []
    page = _page(monkeypatch, provider, DAY, NEXT)
    assert "No measured sleep duration in this period." in [item.value for item in page.info]
    assert "Daily Sleep With Naps" not in _titles(page)
