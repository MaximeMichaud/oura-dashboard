"""Terminal exports repeat the page downloads and never include private text."""

import csv
import io
import json
import os
import subprocess
import sys
from contextlib import nullcontext
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path
from unittest.mock import Mock
from zoneinfo import ZoneInfoNotFoundError

import pandas as pd
import pytest
from components import exports
from data import providers
from data.demo_provider import DemoProvider
from data.local_exports import DATASETS, daily_csv, daily_file, export_data
from data.personal import night_readings
from data.postgres_provider import PostgresProvider
from sqlalchemy import create_engine, text
from streamlit.testing.v1 import AppTest

STREAMLIT = Path(__file__).parents[1] / "streamlit"
ZONE = "America/Toronto"
# No other suite writes to these dates of the disposable database.
START, END = date(2001, 10, 24), date(2001, 10, 31)
PRIVATE_NOTE = "PRIVATE-NOTE"

HEADERS = {
    "daily": (
        "day,sleep_score,readiness_score,activity_score,steps,sleep_seconds,deep_seconds,"
        "light_seconds,rem_seconds,hrv_ms,lowest_hr_bpm"
    ),
    "nights": "day,sleep_minutes,deep_minutes,hrv_ms",
    "overview": "day,sleep_score,readiness_score,steps",
    "activity": "day,steps,active_calories,total_calories,distance_km,score",
    "workouts": "day,start_time,end_time,duration_minutes,activity,intensity,source,calories_kcal,distance_km",
    "tags": "start_day,end_day,start_time,end_time,name,collection",
}


def day(number):
    return date(2001, 10, number)


def utc(number, hour, minute=0):
    return datetime(2001, 10, number, hour, minute, tzinfo=UTC)


class Cursor:
    """Return the given tuples and check that the query accepts its two named parameters."""

    def __init__(self, *rows):
        self.rows = list(rows)
        self.executed = 0

    def execute(self, sql, params):
        assert params == {"start": START, "end": END}
        assert sql % {name: f"'{value}'" for name, value in params.items()}
        self.executed += 1

    def fetchall(self):
        return self.rows


def export(cursor, dataset, fmt="csv", start=START, end=END, zone=ZONE):
    return export_data(cursor, dataset, start, end, zone, fmt)


def strict_json(output):
    def reject(constant):
        raise AssertionError(f"{constant} is not valid JSON")

    return json.loads(output, parse_constant=reject)


def rows_of(output):
    return list(csv.DictReader(io.StringIO(output, newline="")))


def test_import_stays_silent_and_does_not_load_streamlit():
    check = "import sys, data.local_exports; sys.exit('streamlit' in sys.modules)"
    result = subprocess.run([sys.executable, "-c", check], cwd=STREAMLIT, capture_output=True, text=True, timeout=60)
    assert (result.returncode, result.stdout, result.stderr) == (0, "", "")
    assert exports.daily_csv is daily_csv
    assert tuple(HEADERS) == DATASETS


def test_daily_export_keeps_measured_zeros_and_leaves_out_of_range_cells_blank():
    rows = [
        (day(24), 91, 0, 70, 0, 86399, 25201, 0, 21100, 4101, Decimal("47.125"), 51),
        (day(25), 99, 65, 100, 743, 86400, 86400, None, 0, 0, 0, 301),
        (day(26), -1, 102, 3.5, 0, None, 86401, 20, 120, 1, 9, 99),
        (day(27), None, 1, 94, 4500, None, None, 666, 33, 50, 44, 61),
        (day(28), 0, 0, 0, 70, 90000.5, 3100, -1, 3101, 1.1, 1001, 0),
        (day(29), 50, 80, 72, 0, 0, 3600, 800, 2800, 0, float("inf"), float("nan")),
        (day(31), 75, 50, 86, 120, 1, 7200, 45, 6600, 555, 33, 46),
    ]
    result, days, comments = export(Cursor(*rows), "daily")
    assert (days, comments) == (6, False)
    assert result.splitlines() == [
        HEADERS["daily"],
        "2001-10-24,91,,70,0,25201,0,21100,4101,47.125,51",
        "2001-10-25,99,65,100,,86400,,0,0,,",
        "2001-10-26,,,,,,,,,,",
        "2001-10-27,,1,94,4500,,,,,,",
        "2001-10-28,,,,,3100,,,,,",
        "2001-10-29,50,80,72,0,3600,800,2800,0,,",
        "2001-10-30,,,,,,,,,,",
        "2001-10-31,75,50,86,120,7200,45,6600,555,33,46",
    ]
    body = strict_json(export(Cursor(*rows), "daily", "json")[0])
    assert [str(x) if x is not None else "" for row in body for x in row.values()] == [
        cell for row in rows_of(result) for cell in row.values()
    ]


def test_daily_export_dates_remain_even_when_no_measurement_is_available():
    header = HEADERS["daily"]
    result, days, _ = export(Cursor(), "daily")
    assert days == 0 and result.splitlines() == [
        header,
        *(day(n).isoformat() + "," * header.count(",") for n in range(24, 32)),
    ]


@pytest.mark.parametrize(
    "dataset,columns",
    [
        ("activity", ("steps",)),
        ("daily", ()),
        ("daily", ("steps", "steps")),
        ("daily", ("private_note",)),
    ],
)
def test_column_errors_never_read_from_the_database(dataset, columns):
    cursor = Cursor()
    with pytest.raises(ValueError):
        export_data(cursor, dataset, START, END, ZONE, "csv", columns=columns)
    assert cursor.executed == 0


@pytest.mark.parametrize("dataset", [name for name in DATASETS if name != "daily"])
def test_empty_period_keeps_the_header_or_an_empty_list(dataset, capfd):
    assert export(Cursor(), dataset) == (HEADERS[dataset] + "\n", 0, False)
    assert export(Cursor(), dataset, "json") == ("[]\n", 0, False)
    assert capfd.readouterr() == ("", "")


@pytest.mark.parametrize(
    ("dataset", "fmt", "zone", "error"),
    [
        ("profile", "csv", ZONE, ValueError),
        ("nights", "table", ZONE, ValueError),
        ("nights", "csv", "Not/AZone", ZoneInfoNotFoundError),
    ],
)
def test_invalid_request_never_reaches_the_database(dataset, fmt, zone, error):
    cursor = Cursor()
    with pytest.raises(error):
        export(cursor, dataset, fmt, zone=zone)
    assert cursor.executed == 0


@pytest.mark.parametrize(("page", "dataset"), [("1_Overview", "overview"), ("4_Activity", "activity")])
def test_daily_columns_and_bytes_match_the_page_download(monkeypatch, page, dataset):
    provider = DemoProvider()
    download = Mock()
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    monkeypatch.setattr("components.exports.download_daily_csv", download)
    app = AppTest.from_file(str(STREAMLIT / f"pages/{page}.py"), default_timeout=20)
    app.session_state["start_date"] = provider._end - timedelta(days=30)
    app.session_state["end_date"] = provider._end
    app.run()
    assert not app.exception

    download.assert_called_once()
    frame, name, columns = download.call_args.args
    assert name == dataset
    stored = frame[list(columns)].astype(object).where(frame[list(columns)].notna(), None)
    output, days, private = export(Cursor(*stored.itertuples(index=False, name=None)), dataset)
    assert output.encode("utf-8") == daily_csv(frame, columns)
    assert days == len(frame) > 25
    assert not private


def test_daily_json_has_the_csv_figures_and_separates_zero_from_missing():
    rows = [
        (day(24), 0, 0, 2400, Decimal("5.0123"), None),
        (day(25), None, None, None, None, None),
        (day(26), 9000, 310, None, Decimal("0"), 80),
    ]
    output, days, _ = export(Cursor(*rows), "activity")
    # A stored day without readings keeps its line, as on the page, but it is not a day with data.
    assert output.splitlines()[1:] == ["2001-10-24,0,0,2400,5.0123,", "2001-10-25,,,,,", "2001-10-26,9000,310,,0.0,80"]
    assert days == 2

    text_json, json_days, _ = export(Cursor(*rows), "activity", "json")
    assert json_days == 2
    assert strict_json(text_json) == [
        dict(zip(HEADERS["activity"].split(","), row))
        for row in [
            ("2001-10-24", 0, 0, 2400, 5.0123, None),
            ("2001-10-25", None, None, None, None, None),
            ("2001-10-26", 9000, 310, None, 0, 80),
        ]
    ]
    assert '"steps": 0,' in text_json and '"score": 80\n' in text_json


NIGHTS = [
    (day(24), 25200, Decimal("1.3888888888888889"), 45.3),
    (day(26), 24000, Decimal("0"), None),
    (day(27), None, None, None),
    (day(28), 0, Decimal("0"), 0.0),
    (day(29), None, None, float("inf")),
    (day(30), None, None, float("nan")),
    (day(31), None, Decimal("1.5"), 52.0),
]


def test_nights_repeat_the_home_page_readings_without_empty_dates():
    output, days, private = export(Cursor(*NIGHTS), "nights")
    assert (days, private) == (3, False)
    assert [row["day"] for row in rows_of(output)] == ["2001-10-24", "2001-10-26", "2001-10-31"]
    assert output.splitlines()[2:] == ["2001-10-26,400,0.0,", "2001-10-31,,90.0,52.0"]

    # The home page downloads the same frame, blank dates included.
    finite = [night for night in NIGHTS if night[0] != day(29)]
    frame = pd.DataFrame(finite, columns=["day", "total_sleep", "deep", "hrv"])
    home = night_readings(frame, frame, START, END).reset_index()
    lines = daily_csv(home, tuple(home.columns)).decode().splitlines()
    assert output.splitlines() == [line for line in lines if not line.endswith(",,,")]

    records = strict_json(export(Cursor(*NIGHTS), "nights", "json")[0])
    assert [record["hrv_ms"] for record in records] == [45.3, None, 52]
    assert records[1] == {"day": "2001-10-26", "sleep_minutes": 400, "deep_minutes": 0, "hrv_ms": None}


def test_nights_recover_deep_sleep_seconds_before_exporting_minutes():
    # The providers supply deep sleep in hours. Converting straight to minutes
    # can turn 31 min into 31.000000000000004 and change the whole CSV column.
    rows = [
        (day(24), 25200, Decimal(31) / 60, 38),
        (day(25), 25200, Decimal(62) / 60, 41),
    ]
    whole = rows_of(export(Cursor(*rows), "nights")[0])
    assert [row["deep_minutes"] for row in whole] == ["31", "62"]
    rows.append((day(26), 25200, Decimal(1861) / 3600, 42))
    expected = [31, 62, 1861 / 60]
    saved = rows_of(export(Cursor(*rows), "nights")[0])
    assert [float(row["deep_minutes"]) for row in saved] == expected
    records = strict_json(export(Cursor(*rows), "nights", "json")[0])
    assert [row["deep_minutes"] for row in records] == expected


def test_workouts_keep_every_row_with_local_offsets_and_known_durations():
    rows = [
        (day(24), utc(24, 11), utc(24, 11, 45), "running", "hard", "manual", 312.5, 5012.0, None),
        (day(24), utc(24, 22), utc(24, 22), "cycling", None, "confirmed", 0.0, 0.0, False),
        # 01:30 occurs twice when the clocks go back.
        (day(28), utc(28, 5, 30), utc(28, 6, 30), "walking", "easy", "manual", float("nan"), None, None),
        (day(29), utc(29, 12), None, None, None, None, None, None, None),
        (day(30), utc(30, 12), utc(30, 11), "yoga", None, None, None, None, None),
    ]
    output, days, private = export(Cursor(*rows), "workouts")
    assert (days, private) == (4, False)
    assert output.splitlines() == [
        HEADERS["workouts"],
        "2001-10-24,2001-10-24T07:00:00-04:00,2001-10-24T07:45:00-04:00,45,running,hard,manual,312.5,5.012",
        "2001-10-24,2001-10-24T18:00:00-04:00,2001-10-24T18:00:00-04:00,0,cycling,,confirmed,0,0",
        "2001-10-28,2001-10-28T01:30:00-04:00,2001-10-28T01:30:00-05:00,60,walking,easy,manual,,",
        "2001-10-29,2001-10-29T07:00:00-05:00,,,,,,,",
        "2001-10-30,2001-10-30T07:00:00-05:00,2001-10-30T06:00:00-05:00,,yoga,,,,",
    ]
    records = strict_json(export(Cursor(*rows), "workouts", "json", zone="Asia/Kolkata")[0])
    assert list(records[0]) == HEADERS["workouts"].split(",")
    assert records[0]["start_time"] == "2001-10-24T16:30:00+05:30"
    assert (records[1]["calories_kcal"], records[2]["calories_kcal"]) == (0, None)


def tag(name=None, code=None, first=24, last=None, private=None):
    return (day(first), last, None, None, name, code, "enhanced_tag", private)


def test_tag_names_are_safe_in_a_spreadsheet_and_exact_in_json():
    names = {
        '=HYPERLINK("http://x")': '\'=HYPERLINK("http://x")',
        "+1 coffee": "'+1 coffee",
        "-2 h": "'-2 h",
        "@home": "'@home",
        "＝1+1": "'＝1+1",
        '"late", café': '"late", café',
        "family 👨‍👩‍👧": "family 👨‍👩‍👧",
    }
    rows = [tag(name) for name in names]
    assert [row["name"] for row in rows_of(export(Cursor(*rows), "tags")[0])] == list(names.values())
    output = export(Cursor(*rows), "tags", "json")[0]
    assert [record["name"] for record in strict_json(output)] == list(names)
    assert "café" in output

    # Formulas hidden behind blanks, and control codes that a terminal would run.
    unsafe = [tag("\t\r\n=1+1"), tag("red\x1b[31m\nnext line\x9b2J"), tag("\x07")]
    output = export(Cursor(*unsafe), "tags")[0]
    assert [row["name"] for row in rows_of(output)] == ["'=1+1", "red [31m next line 2J", ""]
    assert len(output.splitlines()) == 4
    assert [r["name"] for r in strict_json(export(Cursor(*unsafe), "tags", "json")[0])] == [
        "=1+1",
        "red [31m next line 2J",
        None,
    ]


def test_tags_keep_original_dates_and_count_only_covered_days_of_the_period():
    rows = [
        tag("travel", first=22, last=day(25)),
        tag(code="tag_generic_coffee", first=25),
        tag("custom", "custom", first=30, last=date(2001, 11, 4)),
        tag(None, "custom", first=28, last=day(27), private=True),
    ]
    output, days, private = export(Cursor(*rows), "tags")
    assert [tuple(row.values())[:2] + (row["name"],) for row in rows_of(output)] == [
        ("2001-10-22", "2001-10-25", "travel"),
        ("2001-10-25", "", "tag_generic_coffee"),
        ("2001-10-30", "2001-11-04", "custom"),
        ("2001-10-28", "2001-10-27", ""),
    ]
    # 24, 25, 28, 30 and 31 October.
    assert (days, private) == (5, True)


# -- Real queries --


@pytest.fixture
def database(monkeypatch):
    """Fill the real schema, then read as the dashboard role. Everything is rolled back."""
    url = os.environ.get("TEST_DATABASE_URL")
    if not url:
        pytest.skip("TEST_DATABASE_URL is required for PostgreSQL export tests")
    engine = create_engine(url)
    try:
        with engine.connect() as connection:
            transaction = connection.begin()
            try:
                _insert(connection)
                connection.exec_driver_sql("REFRESH MATERIALIZED VIEW sleep_primary")
                connection.exec_driver_sql("SET LOCAL ROLE oura_grafana")
                connection.exec_driver_sql("SET LOCAL transaction_read_only = on")
                connection.exec_driver_sql("SET LOCAL TIME ZONE 'UTC'")
                monkeypatch.setattr(
                    "data.postgres_provider.query_df",
                    lambda sql, params=None: pd.read_sql(text(sql), connection, params=params),
                )
                yield connection
            finally:
                transaction.rollback()
    finally:
        engine.dispose()


def _insert(connection):
    def add(table, columns, rows):
        values = ", ".join(f"CAST(:{name} AS jsonb)" if name == "tags" else f":{name}" for name in columns)
        connection.execute(
            text(f"INSERT INTO {table} ({', '.join(columns)}) VALUES ({values})"),
            [dict(zip(columns, row)) for row in rows],
        )

    before, after = START - timedelta(days=1), END + timedelta(days=1)
    outside = [(before, 50), (after, 50)]
    add("daily_sleep", ("day", "score"), [(day(24), 80), (day(26), None), *outside])
    add("daily_readiness", ("day", "score"), [(day(25), 75), *outside])
    add(
        "daily_stress",
        ("day", "stress_high", "recovery_high"),
        [(day(24), 0, 122), (day(28), 3631, 0), (day(30), None, 86400), (day(31), -1, 86401), (before, 30, 60)],
    )
    add(
        "daily_spo2",
        ("day", "spo2_percentage_average"),
        [(day(24), 97.25), (day(25), 0), (day(26), 0.97), (day(29), 98), (day(30), 96.5), (after, 99)],
    )
    add(
        "daily_activity",
        ("day", "steps", "active_calories", "total_calories", "equivalent_walking_distance", "score"),
        [
            (day(24), 0, 300, 2400, 5012, 0),
            (day(27), None, None, None, None, None),
            (END, 9001, 0, 2100, 0, 88),
            (before, 1, 1, 1, 1, 1),
            (after, 1, 1, 1, 1, 1),
        ],
    )
    add(
        "sleep",
        ("id", "day", "type", "total_sleep", "deep_sleep", "average_hrv"),
        [
            ("export-short", day(24), "long_sleep", 9000, 600, 20.5),
            ("export-main", day(24), "long_sleep", 25200, 5000, 45.3),
            ("export-nap", day(24), "late_nap", 36000, 9000, 99.0),
            ("export-nap-only", day(25), "late_nap", 3600, 600, 50.0),
            ("export-unmeasured", day(26), "long_sleep", None, None, None),
            ("export-last", END, "long_sleep", 24000, 0, None),
            ("export-before", before, "long_sleep", 24000, 600, 40.0),
            ("export-after", after, "long_sleep", 24000, 600, 40.0),
        ],
    )
    add(
        "workout",
        (
            "id",
            "day",
            "start_datetime",
            "end_datetime",
            "activity",
            "calories",
            "distance",
            "intensity",
            "source",
            "label",
        ),
        [
            ("export-3", END, None, None, "=2+3", None, None, "easy", "manual", f"{PRIVATE_NOTE} label"),
            ("export-2", day(24), utc(24, 22), utc(24, 22, 30), "cycling", 0, 0, None, "manual", " \n"),
            ("export-1", day(24), utc(24, 11), utc(24, 11, 45), "running", 312.5, 5012.5, "hard", "confirmed", None),
            ("export-0", before, utc(23, 11), utc(23, 12), "outside", 1, 1, None, None, PRIVATE_NOTE),
        ],
    )
    add(
        "tag",
        ("id", "day", "timestamp", "text", "tags"),
        [
            ("export-1", day(25), utc(25, 12), f"{PRIVATE_NOTE} text", '["late meal", "coffee, black"]'),
            ("export-2", day(26), None, PRIVATE_NOTE, None),
            ("export-3", before, utc(23, 12), None, '["outside"]'),
        ],
    )
    add(
        "enhanced_tag",
        ("id", "tag_type_code", "custom_name", "start_time", "end_time", "start_day", "end_day", "comment"),
        [
            ("export-1", "custom", "=travel", utc(20, 12), utc(24, 12), day(20), day(24), PRIVATE_NOTE),
            ("export-2", "tag_generic_alcohol", None, utc(25, 1), None, day(25), None, None),
            ("export-3", "outside", None, None, None, day(20), day(23), None),
            ("export-4", "outside", None, None, None, after, None, None),
        ],
    )


def sql_export(connection, dataset, fmt="csv"):
    # The driver cursor returns tuples, like the terminal connection.
    with connection.connection.cursor() as cursor:
        output, days, private = export(cursor, dataset, fmt)
    assert PRIVATE_NOTE not in output and "export-" not in output
    return output, days, private


@pytest.mark.parametrize(("dataset", "method"), [("overview", "scores_trend"), ("activity", "activity_trend")])
def test_postgres_daily_exports_equal_the_page_query(database, dataset, method):
    provider = PostgresProvider()
    # Skip the page cache, which outlives this transaction.
    frame = getattr(PostgresProvider, method).__wrapped__(provider, START, END)
    output, days, private = sql_export(database, dataset)
    assert output.encode("utf-8") == daily_csv(frame, tuple(HEADERS[dataset].split(",")))
    expected = {
        "overview": ["2001-10-24,80,,0", "2001-10-25,,75,", "2001-10-26,,,", "2001-10-27,,,", "2001-10-31,,,9001"],
        "activity": ["2001-10-24,0,300,2400,5.012,", "2001-10-27,,,,,", "2001-10-31,9001,0,2100,0.0,88"],
    }
    assert output.splitlines() == [HEADERS[dataset], *expected[dataset]]
    assert (days, private) == ({"overview": 3, "activity": 2}[dataset], False)
    records = strict_json(sql_export(database, dataset, "json")[0])
    assert [record["day"] for record in records] == [row["day"] for row in rows_of(output)]


def test_postgres_daily_export_uses_one_main_night_and_keeps_activity_on_its_own_date(database):
    output, days, private = sql_export(database, "daily")
    assert (days, private) == (3, False)
    assert output.splitlines() == [
        HEADERS["daily"],
        "2001-10-24,80,,,,25200,5000,,,45.3,",
        "2001-10-25,,75,,,,,,,,",
        *(day(n).isoformat() + ",,,,,,,,,," for n in range(26, 31)),
        "2001-10-31,,,88,9001,24000,0,,,,",
    ]
    with database.connection.cursor() as cursor:
        subset, count, _ = export_data(cursor, "daily", START, END, ZONE, "json", columns=("steps", "deep_seconds"))
    assert count == 2
    assert strict_json(subset)[-1] == {"day": "2001-10-31", "steps": 9001, "deep_seconds": 0}


def test_postgres_optional_daily_fields_keep_their_own_dates_and_do_not_change_default_exports(database):
    def chosen(*names, fmt="csv"):
        with database.connection.cursor() as cursor:
            return export_data(cursor, "daily", START, END, ZONE, fmt, columns=names)

    stress, recovery, oxygen = "stress_high_seconds", "recovery_high_seconds", "spo2_average_percent"
    out, count, private = chosen(oxygen, "sleep_seconds", stress, recovery)
    assert (count, private) == (5, False)
    assert out.splitlines() == [
        "day,spo2_average_percent,sleep_seconds,stress_high_seconds,recovery_high_seconds",
        "2001-10-24,97.25,25200,0,122",
        "2001-10-25,,,,",
        "2001-10-26,,,,",
        "2001-10-27,,,,",
        "2001-10-28,,,3631,0",
        "2001-10-29,98,,,",
        "2001-10-30,96.5,,,86400",
        "2001-10-31,,24000,,",
    ]
    assert [chosen(key)[1] for key in (oxygen, stress, recovery)] == [3, 2, 3]
    assert chosen(oxygen, recovery, stress)[1] == 4
    payload, count, _ = chosen(stress, oxygen, fmt="json")
    assert count == 4
    assert strict_json(payload)[4:6] == [
        {"day": "2001-10-28", stress: 3631, oxygen: None},
        {"day": "2001-10-29", stress: None, oxygen: 98},
    ]
    default, days, _ = sql_export(database, "daily", fmt="json")
    assert days == 3
    assert all(list(row) == HEADERS["daily"].split(",") for row in strict_json(default))


def test_postgres_daily_picker_matches_the_terminal_bytes_and_column_order(database, monkeypatch):
    columns = ("steps", "sleep_seconds", "hrv_ms", "readiness_score")
    monkeypatch.setattr("data.postgres_provider.get_engine", lambda: Mock(connect=lambda: nullcontext(database)))
    rows = PostgresProvider.daily_export.__wrapped__(PostgresProvider(), START, END, columns)
    with database.connection.cursor() as cursor:
        output, count, _ = export_data(cursor, "daily", START, END, ZONE, "csv", columns=columns)
    assert count == 3
    assert daily_file(rows, columns) == output
    assert output.splitlines()[0] == "day,steps,sleep_seconds,hrv_ms,readiness_score"
    assert output.splitlines()[1] == "2001-10-24,,25200,45.3,"
    assert output.splitlines()[-1] == "2001-10-31,9001,24000,,"


def test_postgres_nights_use_the_main_sleep_only(database):
    output, days, private = sql_export(database, "nights")
    provider = PostgresProvider()
    sleep = PostgresProvider.sleep_duration_breakdown.__wrapped__(provider, START, END)
    hrv = PostgresProvider.sleep_hrv_trend.__wrapped__(provider, START, END)
    home = night_readings(sleep, hrv, START, END).reset_index()
    lines = daily_csv(home, tuple(home.columns)).decode().splitlines()
    assert output.splitlines() == [line for line in lines if not line.endswith(",,,")]
    first, last = rows_of(output)
    assert first["day"] == "2001-10-24" and first["sleep_minutes"] == "420" and first["hrv_ms"] == "45.3"
    assert float(first["deep_minutes"]) == pytest.approx(5000 / 60)
    assert last == {"day": "2001-10-31", "sleep_minutes": "400", "deep_minutes": "0.0", "hrv_ms": ""}
    assert (days, private) == (2, False)


def test_postgres_workouts_keep_both_sessions_of_a_day(database):
    output, days, private = sql_export(database, "workouts")
    assert output.splitlines() == [
        HEADERS["workouts"],
        "2001-10-24,2001-10-24T07:00:00-04:00,2001-10-24T07:45:00-04:00,45,running,hard,confirmed,312.5,5.0125",
        "2001-10-24,2001-10-24T18:00:00-04:00,2001-10-24T18:30:00-04:00,30,cycling,,manual,0,0",
        "2001-10-31,,,,'=2+3,easy,manual,,",
    ]
    assert (days, private) == (2, True)


def test_postgres_tags_keep_dates_names_and_entries_without_a_name(database):
    output, days, private = sql_export(database, "tags")
    assert output.splitlines() == [
        HEADERS["tags"],
        "2001-10-20,2001-10-24,2001-10-20T08:00:00-04:00,2001-10-24T08:00:00-04:00,'=travel,enhanced_tag",
        "2001-10-25,,2001-10-24T21:00:00-04:00,,tag_generic_alcohol,enhanced_tag",
        "2001-10-25,,2001-10-25T08:00:00-04:00,,late meal,tag",
        '2001-10-25,,2001-10-25T08:00:00-04:00,,"coffee, black",tag',
        "2001-10-26,,,,,tag",
    ]
    assert (days, private) == (3, True)
    records = strict_json(sql_export(database, "tags", "json")[0])
    assert [record["name"] for record in records] == [
        "=travel",
        "tag_generic_alcohol",
        "late meal",
        "coffee, black",
        None,
    ]


def test_postgres_empty_period_and_blank_labels_are_not_private_text(database):
    with database.connection.cursor() as cursor:
        for dataset in DATASETS:
            empty = date(2001, 6, 1)
            result = HEADERS[dataset] + "\n"
            if dataset == "daily":
                result += empty.isoformat() + ",,,,,,,,,,\n"
            assert export(cursor, dataset, start=empty, end=empty) == (result, 0, False)
        assert export(cursor, "workouts", start=day(24), end=day(24))[2] is False
