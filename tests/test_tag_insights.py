import json
import os
from datetime import date, datetime, timedelta
from pathlib import Path
from unittest.mock import Mock

import pandas as pd
import pytest
from data import providers, tag_insights
from data.api_provider import ApiProvider, InvalidResponse
from data.demo_provider import DemoProvider
from data.postgres_provider import PostgresProvider
from data.tag_insights import Entry, Measure
from sqlalchemy import create_engine, text
from streamlit.testing.v1 import AppTest

import streamlit as st

PAGE = Path(__file__).parent.parent / "streamlit/pages/7_Context.py"
START, END = date(2026, 3, 2), date(2026, 3, 20)
PRIVATE_TEXTS = ("private note", "secret thought", "hidden comment", "text only")
LEGACY_TAGS = [
    {
        "id": "1",
        "day": "2026-03-05",
        "timestamp": "2026-03-05T23:30:00-05:00",
        "text": "private note",
        "tags": ["coffee, black", "late meal"],
    },
    {"id": "2", "day": "2026-03-12", "timestamp": "2026-03-12T09:00:00-04:00", "text": "secret thought", "tags": []},
]
ENHANCED_TAGS = [
    {
        "id": "3",
        "tag_type_code": "custom",
        "custom_name": "travel",
        "start_time": "2026-03-10T08:00:00-04:00",
        "start_day": "2026-03-10",
        "end_day": "2026-03-12",
        "comment": "hidden comment",
    },
    {
        "id": "4",
        "tag_type_code": "late meal",
        "start_time": "2026-03-05T21:00:00-05:00",
        "start_day": "2026-03-05",
        "end_day": None,
    },
    # Logged after midnight, still part of the Oura day that started on the 16th.
    {
        "id": "5",
        "tag_type_code": "late meal",
        "start_time": "2026-03-17T00:30:00-04:00",
        "start_day": "2026-03-16",
    },
    {
        "id": "6",
        "tag_type_code": None,
        "start_time": "2026-03-17T12:00:00-04:00",
        "start_day": "2026-03-17",
        "comment": "text only",
    },
]


# Mar 6 and 17 follow a late meal. Mar 9 to 11 miss one reading, most readings and the whole night.
NIGHTS = {
    date(2026, 3, 6): (30, 56, 23400, 1200),
    date(2026, 3, 9): (None, 50, 25200, 600),
    date(2026, 3, 10): (0, 0, 0, 0),
    date(2026, 3, 11): None,
    date(2026, 3, 17): (30, 56, 23400, 1200),
}
NIGHT_FIELDS = ("average_hrv", "lowest_heart_rate", "total_sleep_duration", "latency")


def _main_sleep():
    """One main sleep a day, except on March 11."""
    nights = {day: NIGHTS.get(day, (40, 50, 25200, 600)) for day in _daily_records()}
    return [
        {"id": f"main-{day}", "day": str(day), "type": "long_sleep", **dict(zip(NIGHT_FIELDS, values))}
        for day, values in nights.items()
        if values
    ]


def _mentions(*rows):
    return pd.DataFrame(rows, columns=["name", "code", "start_day", "end_day"])


def _scores(sleep, readiness=None, start=date(2026, 3, 1)):
    days = [start + timedelta(days=offset) for offset in range(len(sleep))]
    return tag_insights.daily_scores(
        pd.DataFrame({"day": days, "sleep_score": sleep, "readiness_score": readiness or [None] * len(sleep)})
    )


def _daily_records():
    """Three weeks and more on both sides of the range, without a sleep score on March 8."""
    special = {date(2026, 3, 5): 60, date(2026, 3, 6): 90, date(2026, 3, 16): 70, date(2026, 3, 17): 80}
    days = [date(2026, 2, 10) + timedelta(days=offset) for offset in range(60)]
    return {day: (None if day == date(2026, 3, 8) else special.get(day, 80), 70) for day in days}


# -- Calculations --


def test_names_keep_commas_and_stay_separate():
    entries, unnamed = tag_insights.named_entries(
        _mentions(
            ("coffee, black", None, "2026-03-05", None),
            ("late meal", None, "2026-03-05", None),
            ("late meal", None, "2026-03-09", None),
        ),
        START,
        END,
    )

    assert entries == {
        "late meal": [Entry(date(2026, 3, 9), date(2026, 3, 9)), Entry(date(2026, 3, 5), date(2026, 3, 5))],
        "coffee, black": [Entry(date(2026, 3, 5), date(2026, 3, 5))],
    }
    assert not unnamed


def test_custom_name_comes_before_the_type_code():
    entries, _ = tag_insights.named_entries(
        _mentions((" sauna ", "custom", START, None), (None, "tag_generic_alcohol", START, None)), START, END
    )
    assert list(entries) == ["sauna", "tag_generic_alcohol"]


@pytest.mark.parametrize("name,code", [(None, None), (None, "custom"), ("  ", None), ("", "custom")])
def test_entries_without_a_tag_name_are_reported_but_not_offered(name, code):
    assert tag_insights.named_entries(_mentions((name, code, START, None)), START, END) == ({}, True)


def test_entries_must_touch_the_range_and_repeats_count_once():
    entries, unnamed = tag_insights.named_entries(
        _mentions(
            ("trip", None, "2026-02-26", "2026-03-03"),
            ("trip", None, "2026-02-01", "2026-03-01"),
            ("trip", None, "2026-03-21", None),
            ("trip", None, "2026-03-09", "2026-03-09"),
            ("trip", None, "2026-03-09", None),
            ("trip", None, "2026-03-15", "2026-03-14"),
            ("trip", None, None, None),
            (None, None, "2026-04-01", None),
        ),
        START,
        END,
    )

    assert entries["trip"] == [
        Entry(date(2026, 3, 15), date(2026, 3, 15)),
        Entry(date(2026, 3, 9), date(2026, 3, 9)),
        Entry(date(2026, 2, 26), date(2026, 3, 3)),
    ]
    assert not unnamed
    assert {day.date() for day in tag_insights.tagged_days(entries["trip"], START, END)} == {
        date(2026, 3, 2),
        date(2026, 3, 3),
        date(2026, 3, 9),
        date(2026, 3, 15),
    }


def test_no_mention_gives_no_entry():
    assert tag_insights.named_entries(_mentions(), START, END) == ({}, False)


def test_comparison_reports_means_groups_and_missing_scores():
    scores = _scores([70, 80, 80, 90, None])
    repeated = [Entry(date(2026, 3, day), date(2026, 3, day)) for day in (1, 1, 2)]

    sleep, readiness = tag_insights.compare(scores, repeated, date(2026, 3, 1), date(2026, 3, 5))

    assert sleep == (Measure("Sleep score"), 75, 2, 85, 2, -10, 1)
    assert readiness == (Measure("Readiness score"), None, 0, None, 0, None, 5)


def test_comparison_hides_the_difference_for_a_single_day():
    sleep, _ = tag_insights.compare(
        _scores([70, 80, 90]), [Entry(date(2026, 3, 1), date(2026, 3, 1))], date(2026, 3, 1), date(2026, 3, 3)
    )
    assert (sleep.tagged_mean, sleep.tagged_days, sleep.other_days) == (70, 1, 2)
    assert sleep.difference is None


def test_difference_matches_the_displayed_averages():
    # 78.44 and 77.46 read as 78.4 and 77.5, so the difference has to read 0.9 and not 1.0.
    entry = Entry(date(2026, 3, 1), date(2026, 3, 2))
    sleep, _ = tag_insights.compare(_scores([78.44, 78.44, 77.46, 77.46]), [entry], date(2026, 3, 1), date(2026, 3, 4))
    assert (sleep.tagged_mean, sleep.other_mean, sleep.difference) == (78.4, 77.5, 0.9)


def test_each_measure_counts_its_own_days_and_keeps_its_digits():
    readings = pd.DataFrame(
        {"lowest_hr_bpm": [52.44, 53.04, 50, 50, None], "sleep_minutes": [400.4, None, 430.6, 431, 432]},
        index=pd.date_range(START, periods=5),
    )
    entry = Entry(START, START + timedelta(days=1))
    heart_rate, asleep = tag_insights.compare(readings, [entry], START, START + timedelta(days=4))

    assert heart_rate == (Measure("Lowest heart rate", "bpm"), 52.7, 2, 50, 2, 2.7, 1)
    # A single night with the tag has an average to read, but nothing to compare.
    assert asleep == (Measure("Time asleep", "min", 0), 400, 1, 431, 3, None, 1)


def test_next_day_comparison_keeps_both_days_inside_the_range():
    scores = _scores([10, 71, 72, 73, 74, 10])
    entries = [Entry(date(2026, 3, 1), date(2026, 3, 2)), Entry(date(2026, 3, 5), date(2026, 3, 5))]

    sleep, _ = tag_insights.compare(scores, entries, date(2026, 3, 1), date(2026, 3, 5), lag=1)

    # March 1 and 2 read the scores of March 2 and 3. The tag of March 5 has no next day in the range.
    assert sleep[1:] == (71.5, 2, 73.5, 2, -2, 0)


def test_next_day_comparison_of_a_single_day_is_empty():
    entry = Entry(START, START)
    for result in tag_insights.compare(_scores([70, 80]), [entry], START, START, lag=1):
        assert result[1:] == (None, 0, None, 0, None, 0)


def test_window_keeps_seven_days_on_each_side_and_leaves_gaps():
    scores = _scores([80, None, 82], start=date(2026, 3, 7))

    frame = tag_insights.around(scores, Entry(date(2026, 3, 8), date(2026, 3, 8)))
    assert frame["day"].dt.date.tolist() == [date(2026, 3, 1) + timedelta(days=offset) for offset in range(15)]
    assert frame.dropna(subset=["Sleep"])["day"].dt.day.tolist() == [7, 9]

    lasting = tag_insights.around(scores, Entry(date(2026, 3, 8), date(2026, 3, 10)))
    assert (lasting["day"].iloc[0].date(), lasting["day"].iloc[-1].date()) == (date(2026, 3, 1), date(2026, 3, 17))


@pytest.mark.parametrize("day", ["2026-03-08", date(2026, 3, 8), pd.Timestamp(2026, 3, 8), datetime(2026, 3, 8)])
def test_scores_are_indexed_by_day_for_every_date_type(day):
    raw = pd.DataFrame({"day": [day, day], "sleep_score": [70, 75], "readiness_score": [None, None], "steps": [1, 2]})
    scores = tag_insights.daily_scores(raw)
    assert scores.index.tolist() == [pd.Timestamp(2026, 3, 8)]
    assert scores["sleep_score"].tolist() == [75]
    assert scores["readiness_score"].isna().all()


@pytest.mark.parametrize("frame", [pd.DataFrame(), pd.DataFrame(columns=["day", "sleep_score", "readiness_score"])])
def test_missing_scores_leave_an_empty_window_and_comparison(frame):
    scores = tag_insights.daily_scores(frame)
    entry = Entry(date(2026, 3, 8), date(2026, 3, 8))
    assert tag_insights.around(scores, entry)[["Sleep", "Readiness"]].isna().all(axis=None)
    assert [result.missing for result in tag_insights.compare(scores, [entry], START, END)] == [19, 19]


def test_score_range_covers_every_window_without_requesting_days_to_come():
    before = {"trip": [Entry(START - timedelta(days=3), START)]}
    assert tag_insights.score_range(before, START, END) == (START - timedelta(days=10), END + timedelta(days=7))

    today = date.today()
    recent = {"trip": [Entry(today, today)]}
    first, last = tag_insights.score_range(recent, today - timedelta(days=30), today)
    assert first == today - timedelta(days=37)
    assert last == today + timedelta(days=1)


# -- Providers --


def test_demo_tags_do_not_move_when_the_range_changes():
    provider = DemoProvider()
    end = date.today()
    history = provider.tags(end - timedelta(days=90), end)
    assert set(history["label"]) == {"late_meal", "caffeine"}

    for days in (7, 30, 60):
        start = end - timedelta(days=days)
        expected = history[history["time"] >= pd.Timestamp(start)].reset_index(drop=True)
        assert not expected.empty
        pd.testing.assert_frame_equal(provider.tags(start, end), expected)
        mentions = provider.tag_mentions(start, end)
        assert mentions["start_day"].tolist() == [time.date() for time in expected["time"]]
        assert mentions["name"].tolist() == expected["label"].tolist()


def test_demo_tags_keep_their_columns_outside_the_history():
    provider = DemoProvider()
    past = date.today() - timedelta(days=400)
    assert provider.tags(past, past).columns.tolist() == ["time", "kind", "label", "comment"]
    assert provider.tag_mentions(past, past).columns.tolist() == ["name", "code", "start_day", "end_day"]


@pytest.fixture
def api_provider():
    provider = ApiProvider("test-token")
    # Neither a nap nor a shorter sleep on the same day may replace the main sleep.
    other_sleep = [
        {"id": "nap", "day": "2026-03-06", "type": "late_nap", **dict(zip(NIGHT_FIELDS, (99, 99, 30000, 9)))},
        {"id": "short", "day": "2026-03-06", "type": "long_sleep", **dict(zip(NIGHT_FIELDS, (99, 99, 9000, 9)))},
    ]
    feeds = {
        "sleep": other_sleep + _main_sleep(),
        "tag": LEGACY_TAGS,
        "enhanced_tag": ENHANCED_TAGS,
        "daily_sleep": [{"day": str(day), "score": sleep} for day, (sleep, _) in _daily_records().items()],
        "daily_readiness": [{"day": str(day), "score": readiness} for day, (_, readiness) in _daily_records().items()],
    }

    def fetch(endpoint, start=None, end=None, **_):
        return [row for row in feeds.get(endpoint, []) if str(start) <= row.get("day", str(start)) <= str(end)]

    provider._fetch = Mock(side_effect=fetch)
    provider.reads = lambda: [call.args[0] for call in provider._fetch.call_args_list]
    return provider


@pytest.fixture
def postgres_provider(monkeypatch):
    """Answer each query like the database would, with date objects and NULL values."""
    st.cache_data.clear()
    named = [(name, None, tag["day"], None) for tag in LEGACY_TAGS for name in tag["tags"] or [None]]
    enhanced = [
        (tag.get("custom_name"), tag["tag_type_code"], tag["start_day"], tag.get("end_day")) for tag in ENHANCED_TAGS
    ]
    mentions = _mentions(
        *(
            (name, code, date.fromisoformat(first), last and date.fromisoformat(last))
            for name, code, first, last in named + enhanced
        )
    )
    listed = ApiProvider("test-token")
    listed._fetch = Mock(side_effect=lambda endpoint, *_, **__: {"tag": LEGACY_TAGS}.get(endpoint, ENHANCED_TAGS))
    reads = []

    def query(sql, params=None):
        if "daily_sleep" in sql:
            reads.append("scores")
            rows = [(day, *scores, None) for day, scores in _daily_records().items()]
            frame = pd.DataFrame(rows, columns=["day", "sleep_score", "readiness_score", "steps"])
            return frame[frame["day"].between(params["start"], params["end"])]
        if "sleep_primary" in sql:
            reads.append("nights")
            columns = ["day", "hrv", "hr", "total_sleep", "latency_min"]
            rows = [
                (date.fromisoformat(night["day"]), hrv, hr, asleep, latency / 60)
                for night in _main_sleep()
                for hrv, hr, asleep, latency in [[night[field] for field in NIGHT_FIELDS]]
            ]
            frame = pd.DataFrame(rows, columns=columns)
            return frame[frame["day"].between(params["start"], params["end"])]
        if "enhanced_tag" in sql and "comment" in sql:
            reads.append("tags")
            return listed.tags(START, END)
        if "enhanced_tag" in sql:
            reads.append("mentions")
            return mentions
        reads.append("other")
        return pd.DataFrame()

    monkeypatch.setattr("data.postgres_provider.query_df", query)
    provider = PostgresProvider()
    provider.reads = lambda: list(reads)
    yield provider
    st.cache_data.clear()


def test_api_mentions_separate_names_and_leave_comments_out(api_provider):
    api_provider.tags(START, END)
    mentions = api_provider.tag_mentions(START, END)

    assert api_provider.reads() == ["tag", "enhanced_tag"]
    assert mentions.columns.tolist() == ["name", "code", "start_day", "end_day"]
    assert mentions["name"].dropna().tolist() == ["coffee, black", "late meal", "travel"]
    assert not any(private in mentions.to_csv() for private in PRIVATE_TEXTS)


def test_api_mentions_of_an_empty_account(api_provider):
    api_provider._fetch.side_effect = lambda *_, **__: []
    mentions = api_provider.tag_mentions(START, END)
    assert tag_insights.named_entries(mentions, START, END) == ({}, False)


def test_main_sleep_readings_use_displayed_units_and_one_api_request(api_provider):
    nights = tag_insights.main_sleep_readings(api_provider, START, END)

    assert api_provider.reads() == ["sleep"]
    assert api_provider._fetch.call_args.args == ("sleep", START, END)
    assert nights.columns.tolist() == ["hrv_ms", "lowest_hr_bpm", "sleep_minutes", "latency_minutes"]
    assert nights.loc["2026-03-05"].tolist() == [40, 50, 420, 10]
    assert nights.loc["2026-03-06"].tolist() == [30, 56, 390, 20]
    assert nights.loc["2026-03-09"].isna().tolist() == [True, False, False, False]
    # Zero is only a reading for the time needed to fall asleep.
    assert nights.loc["2026-03-10"].isna().tolist() == [True, True, True, False]
    assert pd.Timestamp("2026-03-11") not in nights.index


def test_main_sleep_readings_of_an_empty_account(api_provider):
    api_provider._fetch.side_effect = lambda *_, **__: []
    nights = tag_insights.main_sleep_readings(api_provider, START, END)
    assert nights.empty
    results = tag_insights.compare(_scores([]).join(nights, how="outer"), [Entry(START, START)], START, END)
    assert [(result.tagged_days, result.other_days, result.missing) for result in results] == [(0, 0, 19)] * 6


def test_demo_main_sleep_readings_match_the_sleep_page():
    provider = DemoProvider()
    day = date.today() - timedelta(days=3)
    night = provider.sleep_session(day)
    assert tag_insights.main_sleep_readings(provider, day, day).loc[pd.Timestamp(day)].tolist() == [
        night["average_hrv"],
        night["lowest_heart_rate"],
        night["total_sleep"] / 60,
        night["latency"] / 60,
    ]


def test_postgres_main_sleep_readings_match_the_api(api_provider):
    """Run the real queries against a transaction-local synthetic table."""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL is required for PostgreSQL provider tests")
    engine = create_engine(url)
    st.cache_data.clear()
    try:
        with engine.connect() as connection, connection.begin(), pytest.MonkeyPatch.context() as patch:
            connection.exec_driver_sql("""
                CREATE TEMP TABLE sleep_primary (
                    day date, average_hrv real, lowest_heart_rate integer, total_sleep integer, latency integer,
                    deep_sleep integer, light_sleep integer, rem_sleep integer, awake_time integer
                ) ON COMMIT DROP;
            """)
            connection.execute(
                text("""
                    INSERT INTO sleep_primary (day, average_hrv, lowest_heart_rate, total_sleep, latency)
                    VALUES (:day, :average_hrv, :lowest_heart_rate, :total_sleep_duration, :latency)
                """),
                [{key: night[key] for key in ("day", *NIGHT_FIELDS)} for night in _main_sleep()],
            )
            patch.setattr(
                "data.postgres_provider.query_df",
                lambda sql, params=None: pd.read_sql(text(sql), connection, params=params),
            )
            stored = tag_insights.main_sleep_readings(PostgresProvider(), START, END)
    finally:
        engine.dispose()
        st.cache_data.clear()

    assert len(stored) == 18
    expected = tag_insights.main_sleep_readings(api_provider, START, END)
    pd.testing.assert_frame_equal(stored, expected, check_index_type=False, check_dtype=False)


def test_postgres_mentions_match_the_other_providers():
    """Run the real query against transaction-local synthetic tables."""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL is required for PostgreSQL provider tests")
    engine = create_engine(url)
    try:
        with engine.connect() as connection, connection.begin(), pytest.MonkeyPatch.context() as patch:
            connection.exec_driver_sql("""
                CREATE TEMP TABLE tag (id text, day date, timestamp timestamptz, text text, tags jsonb) ON COMMIT DROP;
                CREATE TEMP TABLE enhanced_tag (
                    id text, tag_type_code text, custom_name text, start_time timestamptz,
                    start_day date, end_day date, comment text
                ) ON COMMIT DROP;
            """)
            for tag in LEGACY_TAGS:
                connection.execute(
                    text("INSERT INTO tag VALUES (:id, :day, :timestamp, :text, CAST(:tags AS jsonb))"),
                    # Ingestion stores an empty list as NULL.
                    {**tag, "tags": json.dumps(tag["tags"]) if tag["tags"] else None},
                )
            outside = {"id": "7", "tag_type_code": "late meal", "start_time": None, "start_day": "2026-03-21"}
            for tag in [*ENHANCED_TAGS, outside]:
                connection.execute(
                    text("""
                        INSERT INTO enhanced_tag
                        VALUES (:id, :tag_type_code, :custom_name, :start_time, :start_day, :end_day, :comment)
                    """),
                    {"custom_name": None, "end_day": None, "comment": None, **tag},
                )
            patch.setattr(
                "data.postgres_provider.query_df",
                lambda sql, params=None: pd.read_sql(text(sql), connection, params=params),
            )
            mentions = PostgresProvider.tag_mentions.__wrapped__(PostgresProvider(), START, END)
    finally:
        engine.dispose()

    assert mentions.columns.tolist() == ["name", "code", "start_day", "end_day"]
    assert len(mentions) == 7
    assert not any(private in mentions.to_csv() for private in PRIVATE_TEXTS)
    entries, unnamed = tag_insights.named_entries(mentions, START, END)
    assert unnamed
    assert entries == {
        "travel": [Entry(date(2026, 3, 10), date(2026, 3, 12))],
        "late meal": [Entry(date(2026, 3, 16), date(2026, 3, 16)), Entry(date(2026, 3, 5), date(2026, 3, 5))],
        "coffee, black": [Entry(date(2026, 3, 5), date(2026, 3, 5))],
    }


# -- Context page --


@pytest.fixture
def open_context(monkeypatch):
    def start(provider, first=START, last=END):
        monkeypatch.setattr(providers, "get_provider", lambda: provider)
        monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
        app = AppTest.from_file(str(PAGE), default_timeout=20)
        app.session_state["start_date"], app.session_state["end_date"] = first, last
        app.run()
        assert not app.exception
        return app

    return start


@pytest.fixture(params=["api_provider", "postgres_provider"])
def account(request):
    return request.getfixturevalue(request.param)


def _charts(app):
    return [json.loads(element.proto.spec) for element in app.get("plotly_chart")]


def _window(app):
    return next(chart for chart in _charts(app) if "within 7 days" in chart["layout"]["title"]["text"])


def _captions(app):
    return " ".join(caption.value for caption in app.caption)


def _table(app):
    """Rows by measure, with the no-break spaces that keep a reading on one line read as spaces."""
    rows = app.table[0].value.replace("\N{NO-BREAK SPACE}", " ", regex=True)
    return {name: cells for name, *cells in rows.itertuples(index=False)}


def test_readings_are_not_requested_until_the_view_is_open(open_context, account):
    app = open_context(account)
    table = app.dataframe[0].value
    closed = account.reads()
    assert not {"sleep", "daily_sleep", "daily_readiness", "daily_activity", "scores", "mentions", "nights"} & set(
        closed
    )
    if "other" in closed:
        needed = ["mentions", *["nights"] * 4, "scores"]
    else:
        needed = ["daily_readiness", "daily_sleep", "sleep"]
    assert not app.selectbox and not app.table

    app.toggle(key="explore_tags").set_value(True).run()

    assert not app.exception and not app.warning
    assert sorted(account.reads()[len(closed) :]) == needed
    pd.testing.assert_frame_equal(app.dataframe[0].value, table)

    # Changing the tag, the entry or the score day works on the data already read.
    opened = account.reads()
    app.selectbox(key="tag_name").select("travel").run()
    app.radio(key="tag_score_day").set_value("Next day").run()
    assert not app.exception
    assert account.reads() == opened


@pytest.mark.parametrize("select_by_start", [True, False])
@pytest.mark.parametrize("exclusive_end", [True, False])
def test_context_retains_tags_crossing_new_year(open_context, select_by_start, exclusive_end):
    """Exercise the HTTP date filters, pagination and the two groups on the rendered page."""
    first, last = date(2026, 1, 1), date(2026, 1, 20)
    calls = []
    periods = [
        ("2025-12-01", "2025-12-31", "old"),
        ("2025-12-28", "2026-01-04", "travel"),
        ("2026-01-10", "2026-01-11", "travel"),
        ("2026-01-20", None, "last day"),
        ("2026-01-21", "2026-01-23", "future"),
    ]

    def respond(url, params):
        endpoint = url.rsplit("/", 1)[-1]
        calls.append(endpoint)
        data, cursor = [], None
        if endpoint == "enhanced_tag":
            if "next_token" in params:
                data = json.loads(params["next_token"])
            else:
                for start, end, name in periods:
                    reference = start if select_by_start else end or start
                    if reference < params["start_date"] or start > params["end_date"]:
                        continue
                    if exclusive_end and start == params["end_date"]:
                        continue
                    data.append(dict(start_day=start, end_day=end, custom_name=name, start_time=start + "T10:00:00Z"))
                cursor, data = json.dumps(data[1:]), data[:1]
        elif endpoint == "daily_sleep":
            data = [dict(day=str(first + timedelta(days=i)), score=60 if i < 4 else 90) for i in range(20)]
        elif endpoint == "daily_activity":
            raise AssertionError("A tag comparison should not need access to steps")
        response = Mock()
        response.json.return_value = {"data": data, "next_token": cursor}
        return response

    provider = ApiProvider("test-token")
    provider._request = respond
    app = open_context(provider, first, last)
    assert app.dataframe[0].value["label"].tolist() == ["last day", "travel", "travel"]
    app.toggle(key="explore_tags").set_value(True).run()
    assert not app.exception and not app.warning
    assert app.selectbox(key="tag_entry").options == ["2026-01-10 to 2026-01-11", "2025-12-28 to 2026-01-04"]
    assert _table(app)["Sleep score"][:2] == ["70.0 (6 days)", "90.0 (14 days)"]
    assert calls.count("enhanced_tag") == 2 and "daily_activity" not in calls
    cached = next(page.records for key, page in provider._cache.items() if key[0] == "enhanced_tag")
    assert [tag["custom_name"] for tag in cached] == ["travel", "travel", "last day"]


@pytest.mark.parametrize("bad_date", [{"start_day": None}, {"start_day": "2025-12-28", "end_day": "unknown"}])
def test_invalid_period_on_later_page_never_leaves_a_partial_history_in_cache(bad_date):
    provider = ApiProvider("test-token")
    first, last = Mock(), Mock()
    first.json.return_value = {"data": ENHANCED_TAGS, "next_token": "another"}
    last.json.return_value = {"data": [bad_date]}
    provider._request = Mock(side_effect=[first, last])
    with pytest.raises(InvalidResponse, match="Invalid date for enhanced_tag"):
        provider._fetch_cached("enhanced_tag", START, END)
    assert not provider._cache


def test_context_one_day_never_pairs_with_a_date_outside_the_selection(open_context, api_provider):
    day = date(2026, 3, 10)
    app = open_context(api_provider, day, day)
    app.toggle(key="explore_tags").set_value(True).run()
    assert _table(app)["Readiness score"][0] == "70.0 (1 day)"
    app.radio(key="tag_score_day").set_value("Next day").run()
    assert not app.exception and not app.table
    assert "Select at least two days" in " ".join(info.value for info in app.info)
    assert "to 2026-03-09" not in _captions(app)
    app.radio(key="tag_score_day").set_value("Same day").run()
    assert _table(app)["Readiness score"][0] == "70.0 (1 day)"


def test_activity_failure_does_not_hide_tag_comparisons(open_context, api_provider):
    fetch = api_provider._fetch.side_effect

    def respond(endpoint, *args, **kwargs):
        if endpoint == "daily_activity":
            raise RuntimeError("unavailable")
        return fetch(endpoint, *args, **kwargs)

    api_provider._fetch.side_effect = respond
    app = open_context(api_provider)
    app.toggle(key="explore_tags").set_value(True).run()
    assert not app.exception and not app.warning
    assert "daily_activity" not in api_provider.reads()
    assert len(_table(app)) == 6


def test_selectors_offer_tag_names_without_comments(open_context, account):
    app = open_context(account)
    app.toggle(key="explore_tags").set_value(True).run()

    assert app.selectbox(key="tag_name").options == ["travel", "late meal", "coffee, black"]
    assert app.selectbox(key="tag_entry").options == ["2026-03-10 to 2026-03-12"]
    app.selectbox(key="tag_name").select("late meal").run()
    assert app.selectbox(key="tag_entry").options == ["2026-03-16", "2026-03-05"]
    assert "Entries without a tag name" in _captions(app)
    exposed = json.dumps(_charts(app)) + _captions(app) + str([box.options for box in app.selectbox])
    assert not any(private in exposed for private in PRIVATE_TEXTS)


def test_comparison_follows_the_score_day(open_context, account):
    app = open_context(account)
    app.toggle(key="explore_tags").set_value(True).run()
    app.selectbox(key="tag_name").select("late meal").run()

    same = _table(app)
    # The other days hold fifteen scores of 80 and the 90 of March 6.
    assert same["Sleep score"] == ["65.0 (2 days)", "80.6 (16 days)", "\N{MINUS SIGN}15.6"]
    assert same["Readiness score"] == ["70.0 (2 days)", "70.0 (17 days)", "0.0"]
    # Nights dated March 5 and 16 end before the late meal. Those of March 6 and 17 are among the others.
    assert same["Lowest heart rate"] == ["50.0 bpm (2 days)", "50.8 bpm (15 days)", "\N{MINUS SIGN}0.8 bpm"]
    assert "Few days to compare." in _captions(app)
    assert "from 2026-03-02 to 2026-03-20 is paired with its own scores and main sleep" in _captions(app)

    app.radio(key="tag_score_day").set_value("Next day").run()

    # The other days now hold thirteen scores of 80, the 60 of March 5 and the 70 of March 16.
    assert _table(app) == {
        "Sleep score": ["85.0 (2 days)", "78.0 (15 days)", "+7.0"],
        "Readiness score": ["70.0 (2 days)", "70.0 (16 days)", "0.0"],
        "HRV": ["30.0 ms (2 days)", "40.0 ms (13 days)", "\N{MINUS SIGN}10.0 ms"],
        "Lowest heart rate": ["56.0 bpm (2 days)", "50.0 bpm (14 days)", "+6.0 bpm"],
        "Time asleep": ["6 h 30 min (2 days)", "7 h 00 min (14 days)", "\N{MINUS SIGN}30 min"],
        # Fourteen nights of 10 minutes and the zero of March 10.
        "Sleep latency": ["20 min (2 days)", "9 min (15 days)", "+11 min"],
    }
    captions = _captions(app)
    assert "from 2026-03-02 to 2026-03-19 is paired with the next day's scores and main sleep" in captions
    assert (
        "reading is missing: 1 day for Sleep score, Sleep latency; 3 days for HRV; "
        "2 days for Lowest heart rate, Time asleep." in captions
    )
    assert "Other factors can explain it" in captions


def test_the_warning_names_the_measures_with_few_days(open_context, api_provider):
    """Six tagged days have a score, but only two of the nights have HRV."""
    fetch = api_provider._fetch.side_effect
    tag = {"id": "8", "tag_type_code": "alcohol", "start_day": "2026-03-02", "end_day": "2026-03-07"}

    def respond(endpoint, *args, **kwargs):
        rows = fetch(endpoint, *args, **kwargs)
        if endpoint == "enhanced_tag":
            return [tag]
        if endpoint == "sleep":
            return [row if row["day"] < "2026-03-04" else {**row, "average_hrv": None} for row in rows]
        return rows

    api_provider._fetch.side_effect = respond
    app = open_context(api_provider)
    app.toggle(key="explore_tags").set_value(True).run()
    app.selectbox(key="tag_name").select("alcohol").run()

    assert "Few days to compare for HRV. Under 5 days" in _captions(app)
    assert "The difference needs at least 2 days in each group." in _captions(app)
    assert _table(app)["HRV"] == ["40.0 ms (2 days)", "N/A (0 days)", "N/A"]
    assert _table(app)["Time asleep"][0] == "6 h 55 min (6 days)"


def test_marker_and_window_follow_the_entry(open_context, account):
    app = open_context(account)
    app.toggle(key="explore_tags").set_value(True).run()
    app.selectbox(key="tag_name").select("late meal").run()

    for entry in (Entry(date(2026, 3, 16), date(2026, 3, 16)), Entry(date(2026, 3, 5), date(2026, 3, 5))):
        app.selectbox(key="tag_entry").select(entry).run()
        assert not app.exception
        layout = _window(app)["layout"]
        assert layout["annotations"][0]["text"] == f"late meal<br>{entry.start}"
        assert layout["shapes"][0]["x0"].startswith(f"{entry.start - timedelta(days=1)}T12:00")
        assert layout["shapes"][0]["x1"].startswith(f"{entry.start}T12:00")
        assert layout["xaxis"]["range"][0].startswith(f"{entry.start - timedelta(days=8)}T12:00")
        assert layout["xaxis"]["range"][1].startswith(f"{entry.start + timedelta(days=7)}T12:00")
    assert "Gaps are days without a score: 1 day for sleep, 0 days for readiness." in _captions(app)


def test_free_text_names_are_shortened_and_escaped_in_the_chart(open_context, api_provider):
    name = "<b>a long custom name, with details</b>"
    tag = {
        "tag_type_code": "custom",
        "custom_name": name,
        "start_time": "2026-03-10T08:00:00Z",
        "start_day": "2026-03-10",
    }
    fetch = api_provider._fetch.side_effect
    api_provider._fetch.side_effect = lambda endpoint, *args, **kwargs: (
        [tag] if endpoint == "enhanced_tag" else [] if endpoint == "tag" else fetch(endpoint, *args, **kwargs)
    )
    app = open_context(api_provider)
    app.toggle(key="explore_tags").set_value(True).run()

    assert app.selectbox(key="tag_name").options == [name]
    assert _window(app)["layout"]["annotations"][0]["text"] == "&lt;b&gt;a long custom name, …<br>2026-03-10"


def test_unavailable_scores_leave_the_tag_table_in_place(open_context, api_provider):
    fetch = api_provider._fetch.side_effect

    def fail(endpoint, *args, **kwargs):
        if endpoint == "daily_sleep":
            raise RuntimeError("missing scope")
        return fetch(endpoint, *args, **kwargs)

    api_provider._fetch.side_effect = fail
    app = open_context(api_provider)
    app.toggle(key="explore_tags").set_value(True).run()

    assert not app.exception
    assert [warning.value for warning in app.warning] == ["The scores around tags could not be loaded."]
    assert len(app.dataframe[0].value) == 6


def test_unavailable_nights_leave_the_score_comparison_in_place(open_context, api_provider):
    fetch = api_provider._fetch.side_effect

    def fail(endpoint, *args, **kwargs):
        if endpoint == "sleep":
            raise RuntimeError("missing scope")
        return fetch(endpoint, *args, **kwargs)

    api_provider._fetch.side_effect = fail
    app = open_context(api_provider)
    app.toggle(key="explore_tags").set_value(True).run()

    assert not app.exception
    assert [warning.value for warning in app.warning] == [
        "The sleep measurements could not be loaded. Only the scores are compared."
    ]
    assert list(_table(app)) == ["Sleep score", "Readiness score"]
    assert "is paired with its own scores." in _captions(app)
    assert "main sleep" not in _captions(app)


def test_tags_without_any_score_say_so(open_context, api_provider):
    fetch = api_provider._fetch.side_effect
    api_provider._fetch.side_effect = lambda endpoint, *args, **kwargs: (
        [] if endpoint.startswith("daily_") or endpoint == "sleep" else fetch(endpoint, *args, **kwargs)
    )
    app = open_context(api_provider)
    app.toggle(key="explore_tags").set_value(True).run()

    assert not app.exception and not app.warning
    assert "No sleep or readiness score within 7 days of this entry." in [info.value for info in app.info]
    assert list(_table(app).values()) == [["N/A (0 days)", "N/A (0 days)", "N/A"]] * 6
    assert "needs at least 2 days in each group" in _captions(app)
    assert "reading is missing: 19 days for every measure." in _captions(app)


def test_text_only_entries_are_not_offered(open_context, api_provider):
    api_provider._fetch.side_effect = lambda endpoint, *_, **__: [LEGACY_TAGS[1]] if endpoint == "tag" else []
    app = open_context(api_provider)
    app.toggle(key="explore_tags").set_value(True).run()

    assert not app.exception
    assert not app.selectbox
    assert "No named tag in the selected range." in [info.value for info in app.info]
    assert not {"daily_sleep", "sleep"} & set(api_provider.reads())


def test_the_view_is_not_offered_without_tags(open_context, api_provider):
    api_provider._fetch.side_effect = lambda *_, **__: []
    app = open_context(api_provider)
    assert not app.toggle
    assert "No tags in the selected range." in [info.value for info in app.info]


def test_demo_keeps_the_tag_and_entry_when_the_range_grows():
    app = AppTest.from_file(str(PAGE), default_timeout=20)
    app.session_state["provider"] = DemoProvider()
    app.run()
    app.toggle(key="explore_tags").set_value(True).run()
    app.selectbox(key="tag_name").select("late_meal").run()
    entry = app.selectbox(key="tag_entry").value
    marker = _window(app)["layout"]["annotations"][0]["text"]
    assert len(_table(app)) == 6
    assert all("(2 days)" in cells[0] and cells[2] != "N/A" for cells in _table(app).values())

    app.sidebar.selectbox(key="time_range").select("Last 90 days").run()

    assert not app.exception and not app.warning
    assert app.selectbox(key="tag_name").value == "late_meal"
    assert app.selectbox(key="tag_entry").value == entry
    assert _window(app)["layout"]["annotations"][0]["text"] == marker
    assert len(app.selectbox(key="tag_entry").options) > 2
    assert "Few days to compare" not in _captions(app)


def test_untagged_today_is_not_an_entire_day_without_a_mention(monkeypatch, open_context, account):
    monkeypatch.setattr("components.sidebar._today_in_timezone", lambda _: date(2026, 3, 20))
    app = open_context(account)
    app.toggle(key="explore_tags").set_value(True).run()
    app.selectbox(key="tag_name").select("late meal").run()
    assert "Today is still in progress" in _captions(app)
    assert "from 2026-03-02 to 2026-03-19 is paired with its own scores" in _captions(app)
    assert "(15 days)" in _table(app)["Sleep score"][1]
    app.radio(key="tag_score_day").set_value("Next day").run()
    assert "Today is still in progress" not in _captions(app)
    assert "from 2026-03-02 to 2026-03-19 is paired with the next day's score" in _captions(app)
