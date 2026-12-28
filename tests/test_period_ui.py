"""Overview: incomplete days and the comparison of two finished periods."""

import csv
import io
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import Mock
from xml.etree import ElementTree

import pandas as pd
import pytest
from components import periods, sidebar
from components.periods import comparison_rows, default_periods, incomplete_days, period_problem
from data import providers
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.oura_files import ExportProvider
from data.periods import FIELDS, compare
from streamlit.testing.v1 import AppTest

STREAMLIT_DIR = Path(__file__).parents[1] / "streamlit"
OVERVIEW = str(STREAMLIT_DIR / "pages/1_Overview.py")
SECTION = "Check missing days or compare periods"
TODAY = date(2026, 12, 26)
START = TODAY - timedelta(days=30)
FULL = {
    "sleep_score": 80,
    "readiness_score": 75,
    "steps": 8000,
    "sleep_seconds": 25200,
    "hrv_ms": 50.0,
    "main_session": True,
    "off_all_day": False,
}
NOTHING = {**dict.fromkeys(FIELDS), "main_session": False, "off_all_day": None}


def _ago(days):
    return TODAY - timedelta(days=days)


def _days(start, end, changes=None):
    """One complete record per calendar day, except for the given changes."""
    days = [start + timedelta(days=i) for i in range((end - start).days + 1)]
    return [{"day": day.isoformat(), **FULL, **(changes or {}).get(day, {})} for day in days]


# -- Dates --


@pytest.mark.parametrize(
    ("finished", "length"),
    [(1, None), (2, 1), (7, 3), (30, 15), (365, 182), (732, 366), (2000, 366)],
)
def test_default_periods_are_equal_adjacent_and_end_on_the_last_finished_day(finished, length):
    last = date(2026, 12, 25)
    start = last - timedelta(days=finished - 1)
    defaults = default_periods(start, last)
    if length is None:
        assert defaults is None
        return
    first, second = defaults
    assert second[1] == last and second[0] == first[1] + timedelta(days=1)
    assert [(ends - begins).days + 1 for begins, ends in defaults] == [length, length]
    assert period_problem(first, second, start, last) is None


EARLY, LATE = date(2023, 1, 1), date(2026, 12, 25)


@pytest.mark.parametrize(
    ("first", "second", "problem"),
    [
        # One day each, side by side, then unequal lengths with a gap between them.
        (("2026-12-24", "2026-12-24"), ("2026-12-25", "2026-12-25"), None),
        (("2026-01-01", "2026-01-07"), ("2026-11-01", "2026-12-25"), None),
        # 366 days are accepted, with or without February 29.
        (("2024-01-01", "2024-12-31"), ("2025-01-01", "2026-01-01"), None),
        (("2023-01-01", "2024-01-02"), ("2026-12-01", "2026-12-25"), "The first period has 367 days"),
        (("2024-01-01", "2024-01-01"), ("2025-01-01", "2026-01-02"), "The second period has 367 days"),
        (("2026-12-01", "2026-12-10"), ("2026-12-10", "2026-12-20"), "overlap. Start the second one after 2026-12-10"),
        (("2026-12-01", "2026-12-20"), ("2026-12-05", "2026-12-10"), "overlap"),
        (("2026-12-10", "2026-12-20"), ("2026-12-01", "2026-12-09"), "Swap the two periods"),
        (("2026-12-05", "2026-12-01"), ("2026-12-10", "2026-12-20"), "The first period ends before it starts"),
        (("2022-12-31", "2023-01-05"), ("2026-12-10", "2026-12-20"), "The first period must stay between 2023-01-01"),
        (("2026-12-01", "2026-12-05"), ("2026-12-10", "2026-12-26"), "The second period must stay between"),
        (("2026-12-01",), ("2026-12-10", "2026-12-20"), "Choose a start date and an end date"),
        (("2026-12-01", "2026-12-05"), (), "Choose a start date and an end date"),
    ],
)
def test_periods_are_checked_before_any_comparison(first, second, problem):
    dates = [tuple(map(date.fromisoformat, period)) for period in (first, second)]
    message = period_problem(*dates, EARLY, LATE)
    assert message is None if problem is None else problem in message


# -- Text --


def test_each_incomplete_day_names_what_is_absent():
    days = _days(
        _ago(6),
        _ago(1),
        {
            _ago(6): {"sleep_score": None, "hrv_ms": None},
            _ago(5): NOTHING,
            _ago(4): {**NOTHING, "steps": 0, "off_all_day": True},
            _ago(3): {"steps": 0},  # A recorded zero is a reading.
            _ago(2): {"off_all_day": True},
        },
    )
    assert incomplete_days(days, FIELDS) == [
        (f"<time>{_ago(2)}</time>", "Nothing<small>Ring off for 24+ hours</small>"),
        (
            f"<time>{_ago(4)}</time>",
            "Sleep score, Readiness, Time asleep, HRV<small>No main sleep · Ring off for 24+ hours</small>",
        ),
        (f"<time>{_ago(5)}</time>", "All readings<small>No main sleep</small>"),
        (f"<time>{_ago(6)}</time>", "Sleep score, HRV"),
    ]


def test_unopened_files_never_make_a_day_incomplete():
    days = _days(_ago(3), _ago(1), {_ago(3): {"readiness_score": None}, _ago(1): {"steps": None, "hrv_ms": None}})
    fields = ("sleep_score", "sleep_seconds", "hrv_ms")
    assert incomplete_days(days, fields) == [(f"<time>{_ago(1)}</time>", "HRV")]


def test_comparison_counts_each_measure_and_keeps_a_missing_reading_apart_from_zero():
    first = _days(_ago(4), _ago(3), {_ago(4): {"hrv_ms": None, "sleep_seconds": 3000}, _ago(3): {"steps": 0}})
    second = _days(_ago(2), _ago(1), {_ago(1): {"sleep_score": 83, "steps": 0}})
    for day in second:
        day["readiness_score"] = None
    rows = {row[0]: row[1:] for row in comparison_rows(compare(first, second), FIELDS)}
    assert rows == {
        "Sleep score": (
            "<strong>80.0</strong><small>2 of 2 days</small>",
            "<strong>81.5</strong><small>2 of 2 days</small>",
            "+1.5",
        ),
        "Readiness": (
            "<strong>75.0</strong><small>2 of 2 days</small>",
            "No readings<small>0 of 2 days</small>",
            "Not available",
        ),
        "Steps": (
            "<strong>4,000</strong><small>2 of 2 days</small>",
            "<strong>4,000</strong><small>2 of 2 days</small>",
            "No change",
        ),
        "Time asleep": (
            "<strong>3 h 55 min</strong><small>2 of 2 days</small>",
            "<strong>7 h 00 min</strong><small>2 of 2 days</small>",
            "+3 h 05 min",
        ),
        "HRV": (
            "<strong>50.0 ms</strong><small>1 of 2 days</small>",
            "<strong>50.0 ms</strong><small>2 of 2 days</small>",
            "0.0 ms",
        ),
    }


@pytest.mark.parametrize(
    ("before", "after", "shown"),
    [
        (25229, 25231, ("7 h 00 min", "7 h 01 min", "+1 min")),  # Two seconds, but one displayed minute.
        (25171, 25229, ("7 h 00 min", "7 h 00 min", "No change")),
        (3600, 3540, ("1 h 00 min", "59 min", "\N{MINUS SIGN}1 min")),
        (28800, 24900, ("8 h 00 min", "6 h 55 min", "\N{MINUS SIGN}1 h 05 min")),
    ],
)
def test_sleep_difference_matches_the_displayed_minutes(before, after, shown):
    groups = [_days(day, day, {day: {"sleep_seconds": value}}) for day, value in ((_ago(2), before), (_ago(1), after))]
    (row,) = comparison_rows(compare(*groups), ("sleep_seconds",))
    assert tuple(cell.split("</strong>")[0].removeprefix("<strong>") for cell in row[1:]) == shown


# -- The page --


@pytest.fixture
def report(monkeypatch):
    """Record what the printable report receives."""
    download = Mock()
    monkeypatch.setattr("components.period_report.download_report", download)
    return download


@pytest.fixture
def open_page(monkeypatch, report):
    """Run Overview alone on synthetic days, as after opening the section."""

    def start(
        changes=None, *, view=None, period=(START, TODAY), end_complete=False, mode="demo", provider=None, section=True
    ):
        provider = provider or DemoProvider()
        read = Mock(side_effect=lambda _, first, last: _days(first, last, changes))
        monkeypatch.setattr(periods, "read_days", read)
        monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
        monkeypatch.setattr(providers, "get_provider", lambda: provider)
        page = AppTest.from_file(OVERVIEW, default_timeout=20)
        page.session_state["provider_mode"] = mode
        page.session_state["user_timezone"] = "America/Toronto"
        page.session_state["period_end_complete"] = end_complete
        page.session_state["start_date"], page.session_state["end_date"] = period
        if section:
            page.session_state["period_review"] = True
        if view:
            page.session_state["period_view"] = view
        return _run(page), read

    return start


def _run(page):
    page.run()
    assert not page.exception, [error.value for error in page.exception]
    return page


def _section(page):
    return next(block for block in page.expander if block.label == SECTION)


def _tables(page):
    """Read each table as assistive technology would: a caption, the headers, then the cells."""
    tables = {}
    for block in _section(page).get("html"):
        body = block.proto.body
        table = ElementTree.fromstring(body[body.index("<table") : body.index("</table>") + len("</table>")])
        assert all(cell.get("scope") == "col" for cell in table.iterfind("thead/tr/th"))
        rows = [["|".join(cell.itertext()) for cell in row] for row in table.iter("tr")]
        tables[table.findtext("caption")] = rows
    return tables


def _comparison(page):
    header, *rows = _tables(page)["Daily averages and days with a reading"]
    assert header == ["Measure", "First period", "Second period", "Difference"]
    return {row[0]: row[1:] for row in rows}


def _texts(page, kind="caption"):
    return [item.value for item in getattr(_section(page), kind)]


def _pick(page, first, second):
    page.date_input(key="first_period").set_value(first)
    page.date_input(key="second_period").set_value(second)
    return _run(page)


def test_closed_section_is_optional_and_reads_nothing(open_page, report):
    page, read = open_page(section=False)
    assert not _section(page).proto.expanded
    assert not _section(page).children
    read.assert_not_called()
    report.assert_not_called()


def test_missing_days_lists_dates_and_counts_for_each_measure(open_page, report):
    page, read = open_page(
        {_ago(1): NOTHING, _ago(9): {"hrv_ms": None}, _ago(10): {"steps": 0}, TODAY: NOTHING},
    )
    assert _texts(page, "markdown") == ["**2 of 30 days are incomplete**"]
    assert _texts(page)[0] == f"{START} to {_ago(1)} · America/Toronto. Today is not included."
    assert _tables(page) == {
        "Days with a reading, out of 30": [
            ["Sleep score", "Readiness", "Steps", "Time asleep", "HRV"],
            ["29", "29", "29", "29", "28"],
        ],
        "Incomplete days, newest first": [
            ["Date", "Missing"],
            [str(_ago(1)), "All readings|No main sleep"],
            [str(_ago(9)), "HRV"],
        ],
    }
    read.assert_called_once()
    report.assert_not_called()


def test_complete_range_has_no_empty_list(open_page):
    page, _ = open_page()
    assert _texts(page, "markdown") == ["**No missing readings in 30 days**"]
    assert list(_tables(page)) == ["Days with a reading, out of 30"]


def test_days_before_the_first_reading_are_explained_and_a_long_list_can_scroll(open_page):
    page, _ = open_page({_ago(n): NOTHING for n in range(12, 31)})
    assert f"The first reading in this range is on {_ago(11)}. Earlier days are listed too." in _texts(page)
    assert len(_tables(page)["Incomplete days, newest first. Scroll to see them all"]) == 20
    assert 'role="region"' in _section(page).get("html")[1].proto.body
    assert 'tabindex="0"' in _section(page).get("html")[1].proto.body


def test_default_comparison_splits_the_range_and_feeds_the_report(open_page, report):
    page, read = open_page(
        {**{_ago(n): {"hrv_ms": 60.0} for n in range(1, 16)}, _ago(3): NOTHING, TODAY: {"steps": 90000}},
        view="Compare periods",
    )
    assert page.date_input(key="first_period").value == (_ago(30), _ago(16))
    assert page.date_input(key="second_period").value == (_ago(15), _ago(1))
    rows = _comparison(page)
    assert list(rows) == ["Sleep score", "Readiness", "Steps", "Time asleep", "HRV"]
    assert rows["HRV"] == ["50.0 ms|15 of 15 days", "60.0 ms|14 of 15 days", "+10.0 ms"]
    assert rows["Steps"] == ["8,000|15 of 15 days", "8,000|14 of 15 days", "No change"]
    assert "It does not show a cause." in _texts(page)[-1]

    read.assert_called_once()
    report.assert_called_once()
    first, second = report.call_args.args
    assert [first[0]["day"], first[-1]["day"]] == [str(_ago(30)), str(_ago(16))]
    assert [second[0]["day"], second[-1]["day"]] == [str(_ago(15)), str(_ago(1))]
    assert len(first) == len(second) == 15 and all(day.keys() == {"day", *FULL} for day in first + second)


def test_chosen_periods_can_differ_in_length_and_use_a_single_day(open_page, report):
    page, _ = open_page({_ago(2): {"sleep_score": 90}}, view="Compare periods")
    _pick(page, (_ago(20), _ago(11)), (_ago(2), _ago(2)))
    assert _comparison(page)["Sleep score"] == ["80.0|10 of 10 days", "90.0|1 of 1 day", "+10.0"]
    assert [len(group) for group in report.call_args.args] == [10, 1]


@pytest.mark.parametrize(
    ("first", "second", "problem"),
    [
        ((_ago(20), _ago(10)), (_ago(10), _ago(2)), "The two periods overlap"),
        ((_ago(10), _ago(2)), (_ago(20), _ago(12)), "Swap the two periods"),
        ((_ago(20),), (_ago(10), _ago(2)), "Choose a start date and an end date"),
    ],
)
def test_unusable_periods_are_explained_without_a_read_or_a_report(open_page, report, first, second, problem):
    page, read = open_page(view="Compare periods")
    read.reset_mock()
    report.reset_mock()
    _pick(page, first, second)
    assert len(_section(page).warning) == 1 and problem in _section(page).warning[0].value
    assert not _tables(page)
    read.assert_not_called()
    report.assert_not_called()


def test_calendars_only_offer_finished_days_and_explain_how_to_reach_others(open_page):
    page, _ = open_page(view="Compare periods")
    for key in ("first_period", "second_period"):
        picker = page.date_input(key=key)
        assert (picker.min, picker.max) == (START, _ago(1))
        assert "Up to 366 days" in picker.help
    assert _texts(page)[0] == (
        f"Available: {START} to {_ago(1)} · America/Toronto. Today is not included. "
        "For other dates, use Custom dates or All history in the sidebar."
    )
    # A past range is over, so its last day counts.
    page, _ = open_page(view="Compare periods", period=(_ago(40), _ago(10)), end_complete=True)
    assert page.date_input(key="second_period").value[1] == _ago(10)
    assert "Today" not in _texts(page)[0]


@pytest.mark.parametrize("view", ["Missing days", "Compare periods"])
def test_a_day_in_progress_is_never_reviewed(open_page, report, view):
    page, read = open_page(view=view, period=(TODAY, TODAY))
    assert "No finished day in this selection yet." in _section(page).info[0].value
    read.assert_not_called()
    report.assert_not_called()


def test_one_finished_day_can_be_checked_but_not_compared(open_page, report):
    page, _ = open_page(period=(_ago(1), TODAY))
    assert _texts(page, "markdown") == ["**No missing readings in 1 day**"]
    page, read = open_page(view="Compare periods", period=(_ago(1), TODAY))
    assert "at least two finished days" in _section(page).info[0].value
    assert not page.date_input
    read.assert_not_called()
    report.assert_not_called()


def test_empty_periods_do_not_produce_a_report(open_page, report):
    page, _ = open_page({_ago(n): NOTHING for n in range(31)}, view="Compare periods")
    assert [note.value for note in _section(page).info] == ["No readings in either period."]
    report.assert_not_called()


@pytest.mark.parametrize("view", ["Missing days", "Compare periods"])
def test_a_failed_read_keeps_the_page_and_can_be_retried(open_page, report, view):
    page, read = open_page(view=view)
    working = read.side_effect
    report.reset_mock()
    read.side_effect = ValueError("password in the driver message")
    _run(page)
    assert "Could not load these days." in _section(page).warning[0].value
    assert "password" not in str(page.main)
    assert page.get("plotly_chart") and not _tables(page)
    report.assert_not_called()

    read.side_effect = working
    next(button for button in page.button if button.label == "Try again").click()
    _run(page)
    assert not _section(page).warning and _tables(page)


# -- Every source --


def _csv(*rows):
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=list(rows[0]))
    writer.writeheader()
    writer.writerows(rows)
    return output.getvalue().encode()


def _export(files, **columns):
    """Eleven nights in the files. The last one may still be partial."""
    days = [date(2023, 5, 1) + timedelta(days=i) for i in range(11)]
    nights = [
        {"day": day, "type": "long_sleep", "total_sleep_duration": 25200, "average_hrv": 50 + i}
        for i, day in enumerate(days)
        if i != 4
    ]
    content = {
        "dailysleep.csv": [{"day": day, "score": 80} for day in days],
        "dailyreadiness.csv": [{"day": day, "score": 70} for day in days[5:]],
        "dailyactivity.csv": [{"day": day, "steps": 0, "non_wear_time": 0} for day in days],
    }
    return ExportProvider([("sleepmodel.csv", _csv(*nights)), *((name, _csv(*content[name])) for name in files)])


def _open_files(monkeypatch, *files):
    monkeypatch.setattr("requests.Session.send", Mock(side_effect=AssertionError("unexpected network request")))
    page = AppTest.from_file(str(STREAMLIT_DIR / "app.py"), default_timeout=20)
    page.session_state["provider"] = _export(files)
    page.session_state["provider_mode"] = "export"
    page.switch_page("pages/1_Overview.py")
    page.session_state["period_review"] = True
    _run(page)
    page.sidebar.selectbox(key="time_range").select("All history")
    return _run(page)


def test_sleep_file_alone_can_compare_nights_without_scores_or_a_network_connection(monkeypatch, report):
    page = _open_files(monkeypatch)
    assert _tables(page)["Days with a reading, out of 10"] == [["Time asleep", "HRV"], ["9", "9"]]
    page.segmented_control(key="period_view").set_value("Compare periods")
    _run(page)
    assert list(_comparison(page)) == ["Time asleep", "HRV"]
    assert [len(group) for group in report.call_args.args] == [5, 5]


def test_a_partial_export_only_reviews_the_opened_files(monkeypatch, report):
    page = _open_files(monkeypatch, "dailysleep.csv")
    assert _texts(page)[0] == ("2023-05-01 to 2023-05-10. The last day in your files may be partial and is left out.")
    assert _tables(page) == {
        "Days with a reading, out of 10": [["Sleep score", "Time asleep", "HRV"], ["10", "9", "9"]],
        "Incomplete days, newest first": [["Date", "Missing"], ["2023-05-05", "Time asleep, HRV|No main sleep"]],
    }
    absent = (
        "Not in the files you opened: Readiness (dailyreadiness.csv), Steps (dailyactivity.csv). "
        "Clear files in the sidebar to add them."
    )
    assert _texts(page)[-1] == absent

    page.segmented_control(key="period_view").set_value("Compare periods")
    _run(page)
    rows = _comparison(page)
    assert list(rows) == ["Sleep score", "Time asleep", "HRV"]
    assert rows["Time asleep"] == ["7 h 00 min|4 of 5 days", "7 h 00 min|5 of 5 days", "No change"]
    assert _texts(page)[-1] == absent
    report.assert_called_once()


def test_an_opened_file_that_starts_later_does_leave_days_incomplete(monkeypatch, report):
    page = _open_files(monkeypatch, "dailysleep.csv", "dailyreadiness.csv", "dailyactivity.csv")
    assert _tables(page)["Days with a reading, out of 10"][1] == ["10", "5", "10", "9", "9"]
    assert _texts(page, "markdown") == ["**5 of 10 days are incomplete**"]
    assert not any("Not in the files" in text for text in _texts(page))


def test_a_live_connection_answers_from_the_pages_own_requests(monkeypatch, report):
    """Opening the section must not send health data requests that the charts already made."""
    provider = ApiProvider("test-token")
    records = {
        "daily_sleep": {"score": 80},
        "daily_readiness": {"score": 70},
        "daily_activity": {"steps": 5000, "non_wear_time": 0},
        "sleep": {"type": "long_sleep", "total_sleep_duration": 25200, "average_hrv": 50},
    }

    def fetch(endpoint, start=None, end=None, **_):
        first = max(start or START, START)
        days = [first + timedelta(days=i) for i in range((end - first).days + 1)] if endpoint in records else []
        return [{"day": day.isoformat(), **records[endpoint]} for day in days]

    provider._fetch = Mock(side_effect=fetch)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    page = AppTest.from_file(OVERVIEW, default_timeout=20)
    page.session_state["provider_mode"] = "api"
    page.session_state["user_timezone"] = "America/Toronto"
    page.session_state["start_date"], page.session_state["end_date"] = START, TODAY
    _run(page)
    requests = provider._fetch.call_count
    assert requests

    page.session_state["period_review"] = True
    _run(page)
    assert _texts(page, "markdown") == ["**No missing readings in 30 days**"]
    page.segmented_control(key="period_view").set_value("Compare periods")
    _run(page)
    assert _comparison(page)["HRV"] == ["50.0 ms|15 of 15 days", "50.0 ms|15 of 15 days", "0.0 ms"]
    assert _texts(page)[0].endswith("up to a year at a time with a live connection.")
    assert provider._fetch.call_count == requests
    page.toggle(key="period_hrv_history").set_value(True)
    _run(page)
    assert provider._fetch.call_count == requests + 1
    assert provider._fetch.call_args.args[:3] == ("sleep", START - timedelta(days=329), START - timedelta(days=1))
    assert "not enough nights" in report.call_args.kwargs["variation"]["text"]


def test_hrv_history_failure_preserves_comparison_and_can_be_retried(open_page, report):
    provider = DemoProvider()
    original = provider.sleep_hrv_trend

    def read(start, end):
        if end < START:
            raise RuntimeError("private account details")
        return original(start, end)

    provider.sleep_hrv_trend = read
    page, _ = open_page(view="Compare periods", provider=provider)
    page.toggle(key="period_hrv_history").set_value(True)
    _run(page)
    assert any("Earlier HRV" in warning.value and "private" not in warning.value for warning in page.warning)
    assert "HRV" in _comparison(page)
    assert report.call_args.kwargs["variation"] is None
    provider.sleep_hrv_trend = original
    page.button(key="retry_period_history").click()
    _run(page)
    assert report.call_args.kwargs["variation"]["status"] == "insufficient"


def test_subsecond_sleep_average_and_hrv_tie_match_the_report(open_page, report):
    hrv = [50] * 6 + [51, 50] + [51] * 6
    changes = {_ago(14 - i): {"sleep_seconds": 25289 + (i >= 10), "hrv_ms": value} for i, value in enumerate(hrv)}
    provider = DemoProvider()
    original = provider.sleep_hrv_trend

    def read(start, end):
        if end == _ago(15):
            assert start == _ago(167)
            return pd.DataFrame({"day": pd.date_range(start, end), "hrv": [49, 51, 50, 52, 48] * 30 + [49, 51, 50]})
        return original(start, end)

    provider.sleep_hrv_trend = read
    page, _ = open_page(changes, view="Compare periods", period=(_ago(14), TODAY), provider=provider)
    page.toggle(key="period_hrv_history").set_value(True)
    _run(page)
    rows = _comparison(page)
    assert rows["Time asleep"] == ["7 h 01 min|7 of 7 days", "7 h 01 min|7 of 7 days", "No change"]
    assert rows["HRV"] == ["50.1 ms|7 of 7 days", "50.9 ms|7 of 7 days", "+0.7 ms"]
    variation = report.call_args.kwargs["variation"]
    assert variation["status"] == "within"
    assert variation["text"] in _texts(page, "info")


def test_a_database_is_read_once_for_the_selected_range(monkeypatch, report):
    provider = DemoProvider()
    provider.period_readings = Mock(side_effect=_days)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    page = AppTest.from_file(OVERVIEW, default_timeout=20)
    page.session_state["provider_mode"] = "postgresql"
    page.session_state["start_date"], page.session_state["end_date"] = START, TODAY
    _run(page)
    provider.period_readings.assert_not_called()

    page.session_state["period_review"] = True
    page.session_state["period_view"] = "Compare periods"
    _run(page)
    provider.period_readings.assert_called_once_with(START, TODAY)
    assert _comparison(page)["Steps"][2] == "No change"


# -- With the real sidebar --


@pytest.fixture
def demo_app(monkeypatch, report):
    """At 21:00 UTC, Tokyo is one calendar day ahead of Toronto."""
    monkeypatch.setattr("data.demo_provider.date", Mock(today=lambda: TODAY))
    instant = datetime(TODAY.year, TODAY.month, TODAY.day, 21, tzinfo=timezone.utc)
    today = sidebar._today_in_timezone
    monkeypatch.setattr(sidebar, "_DEFAULT_TZ", "America/Toronto")
    monkeypatch.setattr(sidebar, "_today_in_timezone", lambda zone: today(zone, instant))
    page = AppTest.from_file(str(STREAMLIT_DIR / "app.py"), default_timeout=20)
    page.session_state["provider"] = DemoProvider()
    page.session_state["provider_mode"] = "demo"
    page.switch_page("pages/1_Overview.py")
    page.session_state["period_review"] = True
    _run(page)
    page.segmented_control(key="period_view").set_value("Compare periods")
    return _run(page)


def _range(page, choice):
    page.sidebar.selectbox(key="time_range").select(choice)
    return _run(page)


def test_the_last_finished_day_follows_the_selected_time_zone(demo_app):
    assert demo_app.date_input(key="second_period").max == _ago(1)
    demo_app.sidebar.selectbox(key="tz").select("Asia/Tokyo")
    _run(demo_app)
    assert demo_app.date_input(key="second_period").max == TODAY
    assert f"to {TODAY} · Asia/Tokyo. Today is not included." in _texts(demo_app)[0]


def test_chosen_periods_survive_a_longer_range_and_both_reset_when_one_no_longer_fits(demo_app):
    first, second = (_ago(25), _ago(20)), (_ago(5), _ago(2))
    _pick(demo_app, first, second)
    _range(demo_app, "Last 90 days")
    assert [demo_app.date_input(key=key).value for key in ("first_period", "second_period")] == [first, second]
    assert demo_app.date_input(key="first_period").min == _ago(90)

    # The second period still fits in seven days. Keeping it alone could make the two overlap.
    _range(demo_app, "Last 7 days")
    assert demo_app.date_input(key="first_period").value == (_ago(6), _ago(4))
    assert demo_app.date_input(key="second_period").value == (_ago(3), _ago(1))
    assert not _section(demo_app).warning and _comparison(demo_app)


def test_choices_come_back_after_the_other_view_and_another_page(demo_app):
    first, second = (_ago(25), _ago(20)), (_ago(5), _ago(2))
    _pick(demo_app, first, second)
    demo_app.segmented_control(key="period_view").set_value("Missing days")
    _run(demo_app)
    assert not _section(demo_app).date_input
    demo_app.segmented_control(key="period_view").set_value("Compare periods")
    _run(demo_app)
    assert demo_app.date_input(key="first_period").value == first

    demo_app.switch_page("pages/8_Ring.py")
    _run(demo_app)
    demo_app.switch_page("pages/1_Overview.py")
    demo_app.session_state["period_review"] = True
    _run(demo_app)
    assert demo_app.segmented_control(key="period_view").value == "Compare periods"
    assert [demo_app.date_input(key=key).value for key in ("first_period", "second_period")] == [first, second]


def test_the_real_report_receives_the_compared_periods(monkeypatch):
    """The whole path on synthetic data, with the shared calculations and the printable page."""
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    provider = DemoProvider()
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    page = AppTest.from_file(OVERVIEW, default_timeout=20)
    page.session_state["provider_mode"] = "demo"
    end = provider._end
    page.session_state["start_date"], page.session_state["end_date"] = end - timedelta(days=30), end
    page.session_state["period_review"] = True
    page.session_state["period_view"] = "Compare periods"
    _run(page)
    assert _comparison(page)["Steps"][0].endswith("|15 of 15 days")
    (button,) = _section(page).get("download_button")
    assert "report" in button.proto.label.lower()


def test_reported_non_wear_alone_does_not_inflate_missing_count(open_page):
    page, _ = open_page({_ago(1): {"steps": 0, "off_all_day": True}})
    assert _texts(page, "markdown") == ["**No missing readings in 30 days**"]
    assert any("at least 24 hours of non-wear on 1 day." in note for note in _texts(page))
    assert _tables(page)["Days to check, newest first"] == [
        ["Date", "Missing"],
        [str(_ago(1)), "Nothing|Ring off for 24+ hours"],
    ]


def test_day_missing_a_reading_and_reporting_non_wear_is_listed_once(open_page):
    page, _ = open_page({_ago(1): {"steps": 0, "off_all_day": True}, _ago(2): {"off_all_day": True, "steps": None}})
    assert _texts(page, "markdown") == ["**1 of 30 days is incomplete**"]
    assert any("at least 24 hours of non-wear on 2 days." in note for note in _texts(page))
    assert _tables(page)["Days to check, newest first"] == [
        ["Date", "Missing"],
        [str(_ago(1)), "Nothing|Ring off for 24+ hours"],
        [str(_ago(2)), "Steps|Ring off for 24+ hours"],
    ]
