"""Calendar events must keep the recorded instants, a stable identifier per date and nothing else about the sleeper."""

import re
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from unittest.mock import Mock
from uuid import UUID

import pandas as pd
import pytest
from components import sleep_schedule
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.sleep_calendar import event_id, sleep_calendar, sleep_events
from data.sleep_schedule import nightly_schedule
from streamlit.testing.v1 import AppTest

ZONE = "America/Toronto"
MONDAY = date(2026, 6, 1)
NOW = datetime(2026, 12, 26, 15, 4, 5, 678901, tzinfo=UTC)
SLEEP_PAGE = str(Path(__file__).parents[1] / "streamlit/pages/2_Sleep.py")


def _night(day, start, end, **extra):
    return dict(day=day, bedtime_start=start, bedtime_end=end, recorded_start=start, **extra)


def _week(count=7):
    days = [MONDAY + timedelta(days=i) for i in range(count)]
    return pd.DataFrame(
        [_night(day, f"{day - timedelta(days=1)}T23:30:00-04:00", f"{day}T07:00:00-04:00") for day in days]
    )


def _export(records, zone=ZONE, demo=False, now=NOW):
    return sleep_calendar(sleep_events(records, zone, demo=demo), demo=demo, exported_at=now)


def _read(content):
    """Read the events after checking the line rules of RFC 5545 that a tolerant parser would forgive."""
    assert content.endswith(b"\r\n")
    lines = content[:-2].split(b"\r\n")
    assert all(line and len(line) <= 75 and b"\n" not in line and b"\r" not in line for line in lines)
    lines = [line.decode("ascii") for line in lines]
    assert lines[0] == "BEGIN:VCALENDAR" and lines[-1] == "END:VCALENDAR"
    assert lines[1] == "VERSION:2.0" and lines[2].startswith("PRODID:")
    events, event = [], None
    for line in lines[1:-1]:
        name, _, value = line.partition(":")
        if line == "BEGIN:VEVENT":
            assert event is None
            event = {}
        elif line == "END:VEVENT":
            events.append(event)
            event = None
        elif event is not None:
            assert name not in event
            event[name] = value
    assert event is None
    return events


def _times(content):
    return [(event["DTSTART"], event["DTEND"]) for event in _read(content)]


def test_file_holds_one_minimal_private_event_per_night():
    content = _export(_week(2))
    first, second = _read(content)
    assert first == {
        "UID": event_id(MONDAY, demo=False),
        "DTSTAMP": "20261226T150405Z",
        "DTSTART": "20260601T033000Z",
        "DTEND": "20260601T110000Z",
        "SUMMARY": "Main sleep",
        "CLASS": "PRIVATE",
        "TRANSP": "TRANSPARENT",
    }
    assert set(second) == set(first) and second["UID"] != first["UID"]


@pytest.mark.parametrize(
    "start,end,expected",
    [
        # Toronto repeats 01:00 to 02:00 on November 1, so 01:30 is two different instants.
        ("2026-10-31T22:00:00-04:00", "2026-11-01T01:30:00-04:00", ("20261101T020000Z", "20261101T053000Z")),
        ("2026-10-31T22:00:00-04:00", "2026-11-01T01:30:00-05:00", ("20261101T020000Z", "20261101T063000Z")),
        ("2026-11-01T01:30:00-05:00", "2026-11-01T09:00:00-05:00", ("20261101T063000Z", "20261101T140000Z")),
        # The wake-up reads earlier than the bedtime on the wall clock, 40 minutes later in reality.
        ("2026-11-01T01:50:00-04:00", "2026-11-01T01:30:00-05:00", ("20261101T055000Z", "20261101T063000Z")),
        # Clocks go forward on March 8, so 23:00 to 07:00 lasts seven hours.
        ("2026-03-07T23:00:00-05:00", "2026-03-08T07:00:00-04:00", ("20260308T040000Z", "20260308T110000Z")),
    ],
)
@pytest.mark.parametrize("source", ["text", "utc"])
def test_clock_changes_keep_both_instants(start, end, expected, source):
    day = date.fromisoformat(end[:10])
    if source == "utc":  # PostgreSQL returns instants without the original offset.
        start, end = (pd.Timestamp(stamp).tz_convert("UTC") for stamp in (start, end))
    assert _times(_export(pd.DataFrame([_night(day, start, end)]))) == [expected]


def test_trip_keeps_real_instants_whatever_the_selected_timezone():
    records = pd.DataFrame(
        [
            _night(MONDAY, "2026-05-31T23:30:00-04:00", "2026-06-01T07:00:00-04:00"),
            # A flight to Paris, then a night in Tokyo.
            _night(date(2026, 6, 2), "2026-06-01T22:00:00-04:00", "2026-06-02T10:00:00+02:00"),
            _night(date(2026, 6, 3), "2026-06-03T00:15:30+09:00", "2026-06-03T08:00:00+09:00"),
        ]
    )
    expected = [
        ("20260601T033000Z", "20260601T110000Z"),
        ("20260602T020000Z", "20260602T080000Z"),
        ("20260602T151530Z", "20260602T230000Z"),
    ]
    contents = {_export(records, zone) for zone in (ZONE, "Europe/Paris", "Pacific/Kiritimati", "UTC")}
    assert len(contents) == 1
    assert _times(contents.pop()) == expected


def test_corrected_night_keeps_its_identifier_with_a_newer_stamp():
    before = _read(_export(_week(3)))
    corrected = _week(3)
    corrected.loc[1, "bedtime_end"] = "2026-06-02T08:15:00-04:00"
    # Another period, order and timezone must not change the identifier of a date.
    after = _read(_export(corrected.iloc[[2, 1]], "Asia/Tokyo", now=NOW + timedelta(days=1)))
    assert [event["UID"] for event in after] == [event["UID"] for event in before[1:]]
    assert (before[1]["DTEND"], after[0]["DTEND"]) == ("20260602T110000Z", "20260602T121500Z")
    assert after[0]["DTSTAMP"] > before[1]["DTSTAMP"]


def test_identifiers_are_fixed_opaque_and_separate_for_demo_nights():
    # Users keep these values in their calendars. A change here would break updates of every imported event.
    assert event_id(MONDAY, demo=False) == "b31ee6ef-d40b-5c1d-8583-67a0986a7fed"
    assert event_id(MONDAY, demo=True) == "47a6275d-b6b7-5484-b95a-fddcde512684"
    days = [date(2020, 1, 1) + timedelta(days=i) for i in range(3000)]
    identifiers = {event_id(day, demo=demo) for day in days for demo in (False, True)}
    assert len(identifiers) == 6000
    assert all(str(UUID(identifier)) == identifier for identifier in identifiers)


def test_file_never_contains_other_fields_of_the_night():
    records = _week(1).assign(id="oura-private-id", comment="private note", score=87, average_hrv=43, type="long_sleep")
    content = _export(records).decode()
    assert not re.search("private-id|note|87|43|long_sleep|Toronto|-04", content)
    assert not re.search("^(DESCRIPTION|COMMENT|LOCATION|ORGANIZER|ATTENDEE|URL|METHOD|BEGIN:VALARM|X-)", content, re.M)


def test_events_match_the_nights_of_the_table():
    good = _night(date(2026, 6, 7), "2026-06-06T23:30:00-04:00", "2026-06-07T07:00:00-04:00")
    records = pd.DataFrame(
        [
            dict(good, day=MONDAY, bedtime_end=None),
            dict(good, day=date(2026, 6, 2), bedtime_start=pd.NaT),
            dict(good, day=date(2026, 6, 3), bedtime_end=good["bedtime_start"]),
            dict(good, day=date(2026, 6, 4), bedtime_end="2026-06-08T07:00:00-04:00"),
            dict(good, day=None),
            dict(good, day=date(2026, 6, 5), bedtime_start="yesterday"),
            good,
        ]
    )
    events = sleep_events(records, ZONE, demo=False)
    assert [event.day for event in events] == [date(2026, 6, 7)]
    assert [pd.Timestamp(event.day) for event in events] == nightly_schedule(records, ZONE)["day"].tolist()


@pytest.mark.parametrize("records", [pd.DataFrame(), pd.DataFrame(columns=["day", "bedtime_start", "bedtime_end"])])
@pytest.mark.parametrize("demo", [False, True])
def test_empty_period_has_no_event(records, demo):
    assert sleep_events(records, ZONE, demo=demo) == []


@pytest.mark.parametrize("field", ["bedtime_start", "bedtime_end"])
def test_personal_time_without_an_offset_is_never_guessed(field):
    records = _week(2)
    records.loc[0, field] = records.loc[0, field][:19]
    assert [event.day for event in sleep_events(records, ZONE, demo=False)] == [date(2026, 6, 2)]


def test_demo_nights_use_the_selected_timezone_and_say_they_are_synthetic():
    records = pd.DataFrame([_night(MONDAY, "2026-05-31T23:15:00", "2026-06-01T07:00:00")])
    (event,) = _read(_export(records, demo=True))
    assert (event["DTSTART"], event["DTEND"]) == ("20260601T031500Z", "20260601T110000Z")
    assert event["SUMMARY"] == "Demo main sleep"
    assert event["UID"] == event_id(MONDAY, demo=True)


def test_a_calendar_library_reads_the_same_events():
    icalendar = pytest.importorskip("icalendar", reason="Optional: pip install icalendar")
    records = pd.concat(
        [_week(), pd.DataFrame([_night(date(2026, 11, 1), "2026-11-01T01:50:00-04:00", "2026-11-01T01:30:00-05:00")])]
    )
    calendar = icalendar.Calendar.from_ical(_export(records))
    assert not calendar.errors
    events = calendar.walk("VEVENT")
    assert not any(event.errors for event in events)
    assert [(event.decoded("DTSTART"), event.decoded("DTEND")) for event in events] == [
        (event.begin, event.finish) for event in sleep_events(records, ZONE, demo=False)
    ]
    assert events[-1].decoded("DTEND") - events[-1].decoded("DTSTART") == timedelta(minutes=40)


# -- Page --


def _page(monkeypatch, provider, mode, start, end):
    monkeypatch.setattr("data.providers.get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    calendar = Mock(wraps=sleep_calendar)
    monkeypatch.setattr(sleep_schedule, "sleep_calendar", calendar)
    page = AppTest.from_file(SLEEP_PAGE, default_timeout=20)
    page.session_state["user_timezone"] = ZONE
    page.session_state["provider_mode"] = mode
    page.session_state["start_date"], page.session_state["end_date"] = start, end
    page.run()
    assert not page.exception
    calendar.assert_not_called()
    return page, calendar


def _open_nights(page):
    page.session_state["sleep_schedule_nights"] = True
    page.run()
    assert not page.exception
    return [button.label for button in page.get("download_button")], [caption.value for caption in page.caption]


def test_page_adds_the_calendar_beside_the_csv_without_another_request(monkeypatch):
    provider = DemoProvider()
    end = provider.available_nights(date(2000, 1, 1), date(2100, 1, 1))[0]
    provider.sleep_schedule = Mock(wraps=provider.sleep_schedule)
    page, calendar = _page(monkeypatch, provider, "demo", end - timedelta(days=13), end)
    assert "Download sleep calendar ICS" not in [button.label for button in page.get("download_button")]
    provider.sleep_schedule.reset_mock()

    labels, captions = _open_nights(page)
    assert labels.index("Download sleep calendar ICS") == labels.index("Download sleep schedule CSV") + 1
    provider.sleep_schedule.assert_called_once_with(end - timedelta(days=13), end)
    (events,), options = calendar.call_args
    assert options["demo"] and len(events) == len(provider.available_nights(end - timedelta(days=13), end))
    assert any("your app decides whether a second import updates the event or adds another" in c for c in captions)
    assert not any("leaves out" in caption for caption in captions)


@pytest.mark.parametrize("naive", [1, 3])
def test_page_counts_personal_nights_without_an_offset(monkeypatch, naive):
    records = _week(3)
    records.loc[: naive - 1, "bedtime_start"] = records.loc[: naive - 1, "bedtime_start"].str[:19]
    provider = DemoProvider()
    latest = provider.available_nights(date(2000, 1, 1), date(2100, 1, 1))[:1]
    provider.available_nights = Mock(return_value=latest)
    provider.sleep_schedule = Mock(return_value=records)
    page, calendar = _page(monkeypatch, provider, "api", MONDAY, date(2026, 6, 4))
    labels, captions = _open_nights(page)
    count = "1 night" if naive == 1 else "3 nights"
    assert f"The calendar file leaves out {count} recorded without a UTC offset." in captions
    assert "Download sleep schedule CSV" in labels
    # An empty calendar would not be a valid file.
    assert ("Download sleep calendar ICS" in labels) == calendar.called == (naive == 1)


def test_api_reuses_the_loaded_nights_without_naps():
    provider = ApiProvider("test-token")
    rows = [
        dict(row, day=str(row["day"]), type=kind, total_sleep_duration=seconds)
        for row in _week(3).to_dict("records")
        for kind, seconds in (("long_sleep", 27000), ("late_nap", 90000))
    ]
    provider._fetch = Mock(return_value=rows)
    provider.sleep_hrv_trend(MONDAY, date(2026, 6, 3))
    assert len(_read(_export(provider.sleep_schedule(MONDAY, date(2026, 6, 3))))) == 3
    assert provider._fetch.call_count == 1


def test_calendar_and_nap_totals_use_the_last_copy_of_each_sleep_record():
    from data.sleep_totals import daily_totals

    provider = ApiProvider("test-token")
    first, second, third = [
        dict(row, day=str(row["day"]), id=str(i), type="long_sleep", total_sleep_duration=27000)
        for i, row in enumerate(_week(3).to_dict("records"))
    ]
    adjusted = dict(second, bedtime_end="2026-06-02T07:15:00-04:00", total_sleep_duration=25200)
    provider._fetch = Mock(return_value=[first, second, third, dict(first, type="deleted"), adjusted])
    start, end = MONDAY, MONDAY + timedelta(days=2)
    totals = daily_totals(provider.sleep_episodes(start, end), ZONE)
    assert totals.total.tolist() == [420, 450]
    events = _read(_export(provider.sleep_schedule(start, end)))
    assert len(events) == 2
    assert events[0]["DTEND"] == "20260602T111500Z"
    assert provider.available_nights(start, end) == [end, MONDAY + timedelta(days=1)]
    assert provider.sleep_duration_breakdown(start, end).total_sleep.tolist() == [25200, 27000]
    assert provider._fetch.call_count == 1
