import json
import os
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import Mock

import pandas as pd
import pytest
from components.activity_views import (
    LEVELS,
    SAMPLE_DAYS,
    Block,
    activity_blocks,
    calendar_periods,
    high_activity_summary,
    level_totals,
    sequence_chart,
    steps_calendar,
)
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.postgres_provider import PostgresProvider
from sqlalchemy import create_engine, text
from streamlit.testing.v1 import AppTest

import streamlit as st

PAGE = Path(__file__).parents[1] / "streamlit/pages/4_Activity.py"
FIRST, LAST = date(2024, 12, 23), date(2025, 1, 5)
ZERO, MISSING = date(2024, 12, 31), date(2025, 1, 1)
# Two weeks around New Year. December 31 has a recorded zero and January 1 has no record.
STEPS = {
    day: 0 if day == ZERO else 5000 + 100 * offset
    for offset in range(14)
    if (day := FIRST + timedelta(days=offset)) != MISSING
}
SUMMARY = "2024-12-23 to 2025-01-05 · Days with steps: 12 · Days at 0 steps: 1 · Days without data: 1"
SEQUENCES_TITLE = "Same Totals, Different Timing"


def _trend(steps):
    return pd.DataFrame({"day": list(steps), "steps": list(steps.values())})


def _cells(figure):
    """Return {hover date: (trace name, color, week, weekday, label, hover)} for every drawn day."""
    cells = {}
    for trace in figure["data"]:
        for row, weekday in enumerate(trace["y"]):
            for column, week in enumerate(trace["x"]):
                if trace["z"][row][column] is None:
                    assert trace["hovertext"][row][column] == trace["text"][row][column] == ""
                    continue
                hover = trace["hovertext"][row][column]
                day = date.fromisoformat(hover[-10:])
                assert day not in cells
                color = trace["colorscale"][-1][1]
                cells[day] = (trace["name"], color, week, weekday, trace["text"][row][column], hover)
    return cells


def _calendar(steps, start, end):
    fig, summary = steps_calendar(_trend(steps), start, end)
    return json.loads(fig.to_json()), summary


def _assert_new_year_cells(figure):
    cells = _cells(figure)
    assert list(sorted(cells)) == [FIRST + timedelta(days=offset) for offset in range(14)]
    # Both Mondays share a row, and New Year does not start another column.
    assert cells[FIRST][2:4] == ("2024-12-23", "Mon")
    assert cells[date(2024, 12, 30)][2:4] == ("2024-12-30", "Mon")
    assert cells[LAST][2:4] == ("2024-12-30", "Sun")
    zero, missing = cells[ZERO], cells[MISSING]
    assert (zero[0], *zero[2:]) == (
        "0 steps",
        "2024-12-30",
        "Tue",
        "0",
        "<b>0 steps recorded</b><br>Tue 2024-12-31",
    )
    assert (missing[0], *missing[2:]) == (
        "No data",
        "2024-12-30",
        "Wed",
        "-",
        "<b>No step data</b><br>Wed 2025-01-01",
    )
    assert len({zero[1], missing[1], cells[FIRST][1]}) == 3
    assert cells[FIRST][4:] == ("5,000", "<b>5,000 steps</b><br>Mon 2024-12-23")


# -- Calendar grid --


def test_calendar_aligns_mondays_and_separates_zero_from_missing():
    figure, summary = _calendar(STEPS, FIRST, LAST)

    _assert_new_year_cells(figure)
    assert summary == SUMMARY
    assert figure["layout"]["yaxis"]["categoryarray"] == ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    assert figure["layout"]["yaxis"]["autorange"] == "reversed"
    assert [trace["name"] for trace in figure["data"]] == ["Up to 6,300 steps", "0 steps", "No data"]
    assert all(trace["showlegend"] for trace in figure["data"])


def test_calendar_covers_the_selected_range_even_without_records_at_its_ends():
    wednesday, tuesday = date(2026, 7, 1), date(2026, 7, 14)
    figure, _ = _calendar({date(2026, 7, 6): 100}, wednesday, tuesday)

    cells = _cells(figure)
    assert (min(cells), max(cells), len(cells)) == (wednesday, tuesday, 14)
    assert cells[wednesday][:1] + cells[wednesday][2:4] == ("No data", "2026-06-29", "Wed")
    assert cells[tuesday][:1] + cells[tuesday][2:4] == ("No data", "2026-07-13", "Tue")


def test_a_record_without_steps_is_missing_and_never_zero():
    monday = date(2026, 7, 6)
    figure, summary = _calendar({monday: None, monday + timedelta(days=1): 0}, monday, monday + timedelta(days=1))

    assert [cells[0] for _, cells in sorted(_cells(figure).items())] == ["No data", "0 steps"]
    assert summary.endswith("Days with steps: 0 · Days at 0 steps: 1 · Days without data: 1")


def test_a_year_keeps_its_labels_sparse_and_its_details_complete():
    start, end = date(2024, 7, 1), date(2025, 7, 1)
    days = [start + timedelta(days=offset) for offset in range((end - start).days + 1)]
    figure, _ = _calendar(dict.fromkeys(days, 12345), start, end)

    (trace,) = figure["data"]
    axis = figure["layout"]["xaxis"]
    assert len(trace["x"]) == 53
    assert len(axis["tickvals"]) <= 6
    assert [label for label in axis["ticktext"] if "<br>" in label] == ["Jul 1<br>2024", "Jan 6<br>2025"]
    cells = _cells(figure)
    assert set(cells) == set(days)
    assert {cell[4] for cell in cells.values()} == {""}
    assert cells[end][5] == "<b>12,345 steps</b><br>Tue 2025-07-01"


# -- Activity page, from the three sources --


def _api_provider(steps=STEPS):
    provider = ApiProvider("test-token")
    records = [{"day": day.isoformat(), "steps": count} for day, count in steps.items()]
    provider._fetch = Mock(
        side_effect=lambda endpoint, *args, **kwargs: records if endpoint == "daily_activity" else []
    )
    return provider


@pytest.fixture
def postgres_provider(monkeypatch):
    """Answer the activity range queries with synthetic rows, as psycopg2 would type them."""

    def query_df(sql, params=None):
        if "FROM daily_activity" not in sql or "LIMIT 1" in sql:
            return pd.DataFrame()
        blank = dict.fromkeys(["active_calories", "total_calories", "score", "distance_km", "met", "target_calories"])
        return pd.DataFrame([{"day": day, "steps": count, **blank} for day, count in STEPS.items()])

    st.cache_data.clear()
    monkeypatch.setattr("data.postgres_provider.query_df", query_df)
    yield PostgresProvider()
    st.cache_data.clear()


@pytest.fixture
def activity_page(monkeypatch):
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)

    def start(provider, first, last, mode=None):
        page = AppTest.from_file(str(PAGE), default_timeout=20)
        page.session_state["provider"] = provider
        page.session_state["start_date"] = first
        page.session_state["end_date"] = last
        if mode:
            page.session_state["provider_mode"] = mode
        page.run()
        assert not page.exception
        return page

    return start


def _charts(page):
    figures = [json.loads(chart.proto.spec) for chart in page.get("plotly_chart")]
    return {figure["layout"].get("title", {}).get("text"): figure for figure in figures}


def _show_calendar(page):
    page.segmented_control(key="steps_view").select("Calendar").run()
    assert not page.exception
    charts = _charts(page)
    assert "Steps Trend" not in charts
    return charts["Steps Calendar"]


@pytest.mark.parametrize("source", ["api", "postgresql"])
def test_page_offers_the_calendar_from_connected_sources(request, activity_page, source):
    provider = _api_provider() if source == "api" else request.getfixturevalue("postgres_provider")
    page = activity_page(provider, FIRST, LAST, source)
    assert page.segmented_control(key="steps_view").value == "Trend"
    assert "Steps Trend" in _charts(page) and "Steps Calendar" not in _charts(page)

    _assert_new_year_cells(_show_calendar(page))

    assert SUMMARY in [caption.value for caption in page.caption]


@pytest.mark.parametrize("length", [1, 90, 91, 92, 365, 4100])
def test_calendar_sections_cover_every_date_once_and_keep_whole_weeks(length):
    end = date(2026, 12, 26)
    start = end - timedelta(days=length - 1)
    sections = calendar_periods(start, end)
    assert sections.pop("Entire range") == (start, end)
    if length <= 91:
        assert not sections
        return
    expected = end
    for first, last in sections.values():
        assert last == expected and 0 <= (last - first).days < 91
        assert first == start or first.weekday() == 0
        assert last == end or last.weekday() == 6
        expected = first - timedelta(days=1)
    assert expected == start - timedelta(days=1)


def test_calendar_reuses_the_trend_already_loaded(monkeypatch, activity_page):
    provider = _api_provider()
    trend = Mock(wraps=provider.activity_trend)
    monkeypatch.setattr(provider, "activity_trend", trend)
    page = activity_page(provider, FIRST, LAST)
    requests = provider._fetch.call_count

    _show_calendar(page)

    assert [call.args for call in trend.call_args_list] == [(FIRST, LAST)] * 2  # One per page run.
    assert provider._fetch.call_count == requests


def test_browsing_a_long_calendar_keeps_the_full_csv_and_date_filter(monkeypatch, activity_page):
    first, last = date(2026, 1, 1), date(2026, 8, 2)  # Sunday ends a complete 13-week page.
    steps = {first + timedelta(days=i): i for i in range((last - first).days + 1)}
    provider = _api_provider(steps)
    download = Mock()
    monkeypatch.setattr("components.exports.download_csv", download)
    page = activity_page(provider, first, last, "api")
    requests = provider._fetch.call_count
    _, original_csv = download.call_args.args
    assert len(original_csv.splitlines()) == len(steps) + 1

    recent = _cells(_show_calendar(page))
    assert len(recent) == 91 and max(recent) == last
    picker = next(box for box in page.selectbox if box.label == "Calendar period")
    picker.select(picker.options[-1]).run()
    assert not page.exception
    oldest = _cells(_charts(page)["Steps Calendar"])
    assert min(oldest) == first and max(oldest) < min(recent)
    assert oldest[first][0] == "0 steps"
    assert not any("last day may be incomplete" in label.value for label in page.caption)
    assert download.call_args.args == ("activity", original_csv)

    next(box for box in page.selectbox if box.label == "Calendar period").select("Entire range").run()
    assert not page.exception
    assert set(_cells(_charts(page)["Steps Calendar"])) == set(steps)
    assert download.call_args.args == ("activity", original_csv)
    assert (page.session_state["start_date"], page.session_state["end_date"]) == (first, last)
    assert provider._fetch.call_count == requests


def test_demo_calendar_matches_the_demo_history(activity_page):
    provider = DemoProvider()
    first, last = provider._end - timedelta(days=30), provider._end
    page = activity_page(provider, first, last, "demo")

    cells = _cells(_show_calendar(page))

    trend = provider.activity_trend(first, last)
    recorded = dict(zip(trend["day"], trend["steps"]))
    assert len(cells) == 31
    # Demo history stops the day before it is generated.
    assert last not in recorded and cells[last][0] == "No data"
    for day, steps in recorded.items():
        assert cells[day][4] == f"{steps:,}"


def test_page_without_activity_offers_no_calendar(activity_page):
    assert not activity_page(_api_provider({}), FIRST, LAST).segmented_control


def test_postgres_query_keeps_zero_and_null_steps_apart(monkeypatch):
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL is required for PostgreSQL provider tests")
    st.cache_data.clear()
    engine = create_engine(url)
    try:
        with engine.connect() as connection, connection.begin():
            connection.exec_driver_sql("""
                CREATE TEMP TABLE daily_activity (
                    day date, score int, active_calories int, total_calories int, steps int, non_wear_time int,
                    equivalent_walking_distance int, average_met_minutes real, target_calories int, target_meters int
                ) ON COMMIT DROP
            """)
            connection.exec_driver_sql("""
                INSERT INTO daily_activity (day, steps, non_wear_time)
                VALUES ('2024-12-30', 5000, 0), ('2024-12-31', 0, 86400), ('2025-01-02', NULL, NULL)
            """)
            monkeypatch.setattr(
                "data.postgres_provider.query_df",
                lambda sql, params=None: pd.read_sql(text(sql), connection, params=params),
            )
            trend = PostgresProvider().activity_trend(FIRST, LAST)
            assert trend["non_wear_time"].dropna().tolist() == [0, 86400]
            fig, _ = steps_calendar(trend, FIRST, LAST)
    finally:
        engine.dispose()
        st.cache_data.clear()

    cells = _cells(json.loads(fig.to_json()))
    assert cells[date(2024, 12, 30)][4] == "5,000"
    assert cells[ZERO][0] == "0 steps"
    assert cells[MISSING][0] == cells[date(2025, 1, 2)][0] == "No data"


# -- Activity sequences, demo prototype --


def test_equal_totals_keep_the_continuous_block_apart_from_the_separate_ones():
    continuous, separate = SAMPLE_DAYS["Day A"], SAMPLE_DAYS["Day B"]
    assert (continuous, separate) == ("035552", "053525")

    assert level_totals(continuous) == level_totals(separate)
    assert level_totals(continuous) == "High 15 min, Low 5 min, Inactive 5 min, Ring not worn 5 min"
    assert [block for block in activity_blocks(continuous) if block.code == "5"] == [Block("5", 10, 15)]
    assert [block for block in activity_blocks(separate) if block.code == "5"] == [
        Block("5", 5, 5),
        Block("5", 15, 5),
        Block("5", 25, 5),
    ]
    assert high_activity_summary(continuous) == "15 min of high activity in a single block"
    assert high_activity_summary(separate) == "15 min of high activity in 3 separate blocks, the longest 5 min"


def test_sequence_chart_labels_high_blocks_and_hatches_the_ring_being_off():
    figure = json.loads(sequence_chart(SAMPLE_DAYS).to_json())
    traces = {trace["name"]: trace for trace in figure["data"]}

    assert list(traces) == ["High", "Low", "Inactive", "Ring not worn"]
    assert list(zip(traces["High"]["y"], traces["High"]["text"])) == [
        ("Day A", "15 min"),
        ("Day B", "5 min"),
        ("Day B", "5 min"),
        ("Day B", "5 min"),
    ]
    off, inactive = traces["Ring not worn"], traces["Inactive"]
    assert off["marker"]["color"] != inactive["marker"]["color"]
    assert (off["marker"]["pattern"]["shape"], inactive["marker"]["pattern"]["shape"]) == ("/", "")
    assert off["hovertext"][0] == "<b>Ring not worn, 5 min</b><br>Day A, minutes 0 to 5"
    # The day without a sequence keeps its lane and has no bar.
    assert [(note["y"], note["text"]) for note in figure["layout"]["annotations"]] == [(2, "Data unavailable")]
    assert not any("Day C" in trace["y"] for trace in figure["data"])


@pytest.mark.parametrize("sequence", [None, "", "0359", float("nan")])
def test_a_missing_or_unreadable_sequence_is_unavailable_rather_than_inactive(sequence):
    assert activity_blocks(sequence) == []
    assert high_activity_summary(sequence) == "Data unavailable"
    fig = sequence_chart({"Day": sequence})
    assert not fig.data
    assert fig.layout.annotations[0].text == "Data unavailable"


def test_a_sequence_without_high_activity_is_not_reported_as_missing():
    assert high_activity_summary("".join(code for code in LEVELS if code != "5")) == "No high activity"


def test_both_demos_show_the_sample_sequences(activity_page, postgres_provider):
    for provider, first, last in [(DemoProvider(), FIRST, date.today()), (postgres_provider, FIRST, LAST)]:
        page = activity_page(provider, first, last, "demo")

        assert SEQUENCES_TITLE in [heading.value for heading in page.subheader]
        assert "Activity Level Every 5 Minutes" in _charts(page)
        assert any("- **Day C**: Data unavailable" in block.value for block in page.markdown)
        periods = page.table[0].value
        assert periods["Minutes"].tolist()[::5] == ["0 to 5", "25 to 30"]
        assert periods["Day A"].tolist() == ["Ring not worn", "Low", "High", "High", "High", "Inactive"]
        assert set(periods["Day C"]) == {"Data unavailable"}


@pytest.mark.parametrize("mode", ["api", "postgresql", None])
def test_real_data_never_comes_with_sample_sequences(activity_page, mode):
    page = activity_page(_api_provider(), FIRST, LAST, mode)

    assert SEQUENCES_TITLE not in [heading.value for heading in page.subheader]
    assert "Activity Level Every 5 Minutes" not in _charts(page)
    assert not page.table
