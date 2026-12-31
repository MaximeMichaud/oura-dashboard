"""Read-only terminal commands, their exit codes and the shape of stdout."""

import csv
import io
import json
import os
import subprocess
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, Mock

import oura_local as cli
import psycopg2
import pytest
from data.periods import DAY_COLUMNS
from data.sync_health import ENDPOINTS, status
from oura_ingest.endpoints import ALL_ENDPOINTS
from sqlalchemy import create_engine

NOW = datetime(2025, 3, 10, 2, 30, tzinfo=timezone.utc)
TODAY = date(2025, 3, 9)


class Clock(datetime):
    @classmethod
    def now(cls, tz):
        return NOW.astimezone(tz)


@pytest.fixture
def db(monkeypatch):
    monkeypatch.setenv("USER_TIMEZONE", "America/Toronto")
    monkeypatch.setattr(cli, "datetime", Clock)
    cursor = MagicMock()
    connection = MagicMock()
    connection.cursor.return_value.__enter__.return_value = cursor
    monkeypatch.setattr(cli, "connect", Mock(return_value=connection))
    return cursor


def test_monitor_tracks_all_and_only_the_real_collections():
    assert sorted(ENDPOINTS) == sorted(field.name for field in ALL_ENDPOINTS)


def test_wrapper_leaves_the_following_dates_for_the_callers_loop(tmp_path, monkeypatch):
    # Compose can forward all of stdin to an exec session even with -T.
    docker = tmp_path / "docker"
    docker.write_text('#!/bin/sh\ncat >/dev/null\nprintf "%s\\n" "$*"\n')
    docker.chmod(0o755)
    monkeypatch.setenv("PATH", f"{tmp_path}{os.pathsep}{os.environ['PATH']}")
    wrapper = Path(__file__).resolve().parents[1] / "oura"
    days = ["2026-12-25", "2027-01-01"]
    result = subprocess.run(
        ["/bin/sh", "-ec", 'while IFS= read -r day; do "$1" week --end "$day"; done', "weeks", wrapper],
        cwd=tmp_path,
        input="".join(f"{day}\n" for day in days),
        text=True,
        capture_output=True,
        check=True,
        timeout=10,
    )
    assert result.stdout.splitlines() == [
        f"compose exec -T streamlit python -m oura_local week --end {day}" for day in days
    ]


@pytest.mark.parametrize(
    "command",
    [
        "",
        "nights --days -1",
        "nights --days 0",
        "nights --days 367",
        "nights --days=5 --days 7",
        "week --end 2025-01-01 --end 2025-02-01",
        "nights --day 5",
        "nights --json --format csv",
        "nights --end 2025-03-09",
        "today --end 2025-03-08",
        "today --days 7",
        "today --format html",
        "week --end 0001-01-05",
        "week --end 2025-02-29",
        "week --end 20250308",
        "gaps --end 2025-W10-2",
        "gaps --fail",
        "compare --first 2024-03-01 2024-04-02",
        "compare --first 2024-01-01 2024-01-31 --first 2024-02-01 2024-02-29 --second 2024-03-01 2024-03-31",
        "compare --first 2024-01-01 2025-01-01 --second 2025-01-02 2025-02-01",
        "compare --first 2025-01-10 2025-01-09 --second 2025-02-01 2025-02-26",
        "compare --first 2025-02-01 2025-02-28 --second 2025-02-28 2025-03-01",
        "compare --first 2025-02-01 2025-02-28 --second 2025-03-01 2025-03-09",
        "export daily --columns=",
        "export daily --columns steps,",
        "export daily --columns ,steps",
        "export daily --columns sleep_score,sleep_score",
        "export daily --columns steps,day",
        "export daily --columns tags",
        "export daily --columns steps --columns hrv_ms",
        "export daily --col steps",
        "export daily --columns sleep_minutes",
        "export activity --columns steps",
        "export sleep --last 3",
        "export overview --from 2025-03-07",
        "export activity --to 2025-03-09",
        "export nights --last 0",
        "export nights --last 367",
        "export overview --from 2024-01-01 --to 2025-01-01",
        "export nights --last 365 --last=7",
        "export activity --from 2025-01-01 --from 2025-01-02 --to 2025-01-03",
        "export tags --from 2025-01-01 --to 2025-01-03 --to 2025-01-04",
        "export nights --from 2025-03-06 --to 2025-03-09 --last 3",
        "export workouts --from 2025-03-07 --to 2025-03-06",
        "export tags --from 2025-03-09 --to 2025-03-10",
        "year 2026",
        "year 1999",
        "year 25",
        "year 2024-01",
        "year 2023 2024",
        "year 2024 --json",
        "year 2026 --previous",
        "year 2024 --previous 2023",
        "year 2024 --prev",
        "year 2026 --daily",
        "year 2024 --daily 2023",
        "year 2024 --dail",
        "nights --daily",
    ],
)
def test_invalid_input_never_connects(command, db, capsys):
    with pytest.raises(SystemExit) as error:
        cli.main(command.split())
    assert error.value.code == 2
    cli.connect.assert_not_called()
    output = capsys.readouterr()
    assert not output.out and output.err


@pytest.mark.parametrize(
    "command",
    [
        "year 2024 --previous --daily --stages",
        "year --daily --stages --previous 2024",
        "year --previous 2024 --stages --daily",
    ],
)
def test_year_options_combine_in_any_order_and_start_off(command):
    args = cli.build_parser().parse_args(command.split())
    assert (args.year, args.previous, args.daily, args.stages) == (2024, True, True, True)
    args = cli.build_parser().parse_args(["year"])
    assert (args.year, args.previous, args.daily, args.stages) == (None, False, False, False)


def test_invalid_timezone_does_not_pick_other_dates(db, monkeypatch):
    monkeypatch.setenv("USER_TIMEZONE", "Not/AZone")
    with pytest.raises(SystemExit) as error:
        cli.main(["week"])
    assert error.value.code == 2
    cli.connect.assert_not_called()


@pytest.mark.parametrize("role,host", [("oura", "host"), ("", "host"), ("oura_grafana", "")])
def test_login_requires_explicit_dashboard_role(role, host, monkeypatch, capsys):
    monkeypatch.setenv("POSTGRES_USER", role)
    monkeypatch.setenv("POSTGRES_HOST", host)
    monkeypatch.setattr(psycopg2, "connect", Mock())
    assert cli.main(["nights", "--json"]) == 3
    psycopg2.connect.assert_not_called()
    assert not capsys.readouterr().out


def test_database_error_never_leaks_credentials_or_partial_results(monkeypatch, capsys):
    monkeypatch.setenv("POSTGRES_USER", "oura_grafana")
    monkeypatch.setenv("POSTGRES_HOST", "private-hostname")
    monkeypatch.setattr(psycopg2, "connect", Mock(side_effect=psycopg2.OperationalError("private-hostname")))
    assert cli.main(["status", "--json"]) == 3
    output = capsys.readouterr()
    assert not output.out and output.err and "private-hostname" not in output.err
    assert psycopg2.connect.call_args.kwargs["user"] == "oura_grafana"


def test_no_partial_output_if_second_query_fails(db, capsys):
    db.execute.side_effect = [None, psycopg2.DatabaseError("sensitive input")]
    assert cli.main("compare --first 2024-01-01 2024-01-07 --second 2025-01-01 2025-01-07".split()) == 3
    output = capsys.readouterr()
    assert not output.out and output.err and "sensitive input" not in output.err
    cli.connect.return_value.set_session.assert_called_once_with(readonly=True, isolation_level="REPEATABLE READ")
    cli.connect.return_value.close.assert_called_once()


def _dates(db):
    def rows():
        start, length = db.execute.call_args.args[1]
        for offset in range(length + 1):
            yield (start + timedelta(days=offset), 70, None, 0, 24000, 44, True, None)

    db.__iter__.side_effect = rows


def test_nights_and_today_respect_local_day_and_csv_nulls(db, capsys):
    _dates(db)
    assert cli.main(["nights", "--days", "2", "--format", "csv"]) == 0
    output = capsys.readouterr()
    assert not output.err
    rows = list(csv.DictReader(io.StringIO(output.out)))
    assert list(rows[0]) == list(DAY_COLUMNS)
    assert [row["day"] for row in rows] == ["2025-03-07", "2025-03-08"]
    assert rows[1]["steps"] == "0" and rows[1]["readiness_score"] == rows[1]["off_all_day"] == ""
    assert cli.main(["today", "--json"]) == 0
    today = json.loads(capsys.readouterr().out)
    assert today["provisional"] and today["start"] == today["end"] == TODAY.isoformat()
    assert len(today["rows"]) == 1 and today["rows"][0]["day"] == TODAY.isoformat()
    assert cli.main(["today"]) == 0
    assert "provisional" in capsys.readouterr().out
    assert cli.main(["today", "--format", "csv"]) == 0
    output = capsys.readouterr()
    assert "provisional" in output.err
    rows = list(csv.DictReader(io.StringIO(output.out)))
    assert len(rows) == 1 and list(rows[0]) == list(DAY_COLUMNS)
    assert rows[0]["day"] == TODAY.isoformat() and rows[0]["steps"] == "0"


def test_gaps_optional_failure_and_empty_csv(db, capsys):
    _dates(db)
    assert cli.main(["gaps", "--days", "1", "--json", "--fail-on-gaps"]) == 5
    expected = [{"day": "2025-03-08", "missing": ["readiness_score"], "off_all_day": None}]
    assert json.loads(capsys.readouterr().out)["rows"] == expected
    assert cli.main(["gaps"]) == 0
    assert "readiness_score" in capsys.readouterr().out
    db.__iter__.side_effect = lambda: iter([(TODAY - timedelta(days=1), 80, 73, 0, 23450, 35, True, 0)])
    assert cli.main(["gaps", "--days", "1", "--format", "csv", "--fail-on-gaps"]) == 0
    assert capsys.readouterr().out == "day,missing,off_all_day\n"
    assert cli.main(["gaps", "--days", "1", "--fail-on-gaps"]) == 0
    assert "No gaps in the five selected readings." in capsys.readouterr().out


def test_week_and_explicit_comparison_match_including_printable_output(db, capsys):
    _dates(db)
    periods = "compare --first 2025-02-23 2025-03-01 --second 2025-03-02 2025-03-08".split()
    for fmt in ["table", "json", "html"]:
        assert cli.main(["week", "--format", fmt]) == 0
        week = capsys.readouterr()
        assert cli.main([*periods, "--format", fmt]) == 0
        comparison = capsys.readouterr()
        assert comparison.out == week.out and week.out
        assert not week.err and not comparison.err
        if fmt == "html":
            assert "<html" in week.out and "<script" not in week.out and "2025-02-23" in week.out
        if fmt == "json":
            rows = json.loads(week.out)["rows"]
            assert rows[1]["first_days"] == 0 and rows[1]["change"] is None
            assert rows[2]["second_days"] == 7 and rows[2]["second"] == 0


def test_optional_hrv_history_matches_the_terminal_json_and_offline_report(db, capsys):
    def rows():
        sql, (start, end) = db.execute.call_args.args
        if "generate_series" in sql:
            for offset in range(end + 1):
                yield start + timedelta(days=offset), 70, None, 0, 24000, 50 if offset < 7 else 60, True, None
        else:
            assert "average_hrv FROM sleep_primary" in sql
            assert end == TODAY - timedelta(days=15)
            assert start == end - timedelta(days=152)
            for offset in range(153):
                yield start + timedelta(days=offset), 50 + offset % 5

    db.__iter__.side_effect = rows
    assert cli.main(["week", "--json"]) == 0
    assert "hrv_variation" not in json.loads(capsys.readouterr().out)
    assert db.execute.call_count == 1
    assert cli.main(["week", "--hrv-history", "--json"]) == 0
    details = json.loads(capsys.readouterr().out)["hrv_variation"]
    assert details["change_ms"] == 10.0 and details["status"] == "outside"
    for fmt in ("table", "html"):
        assert cli.main(["week", "--hrv-history", "--format", fmt]) == 0
        assert details["text"] in capsys.readouterr().out
    assert db.execute.call_count == 7


def test_week_rounds_sleep_once_and_compares_hrv_before_rounding_in_every_format(db, capsys):
    def rows():
        sql, (start, end) = db.execute.call_args.args
        if "generate_series" in sql:
            for i, hrv in enumerate([50] * 6 + [51, 50] + [51] * 6):
                yield start + timedelta(days=i), 70, None, 0, 25289 + (i >= 10), hrv, True, None
        else:
            assert (end - start).days == 152
            for i in range(153):
                yield start + timedelta(days=i), [49, 51, 50, 52, 48][i % 5]

    db.__iter__.side_effect = rows
    assert cli.main(["week", "--hrv-history", "--json"]) == 0
    payload = json.loads(capsys.readouterr().out)
    sleep, hrv = payload["rows"][-2:]
    assert (sleep["first"], sleep["second"], sleep["change"]) == (25289, 25290, 1)
    assert (hrv["first"], hrv["second"], hrv["change"]) == (50.1, 50.9, 0.7)
    variation = payload["hrv_variation"]
    assert variation["status"] == "within" and variation["change_ms"] == 0.7
    assert cli.main(["week", "--hrv-history"]) == 0
    table = capsys.readouterr().out
    sleep_line = next(line for line in table.splitlines() if line.startswith("Time asleep"))
    assert sleep_line.count("7h 01m") == 2 and sleep_line.endswith("+0 min")
    assert variation["text"] in table
    assert cli.main(["week", "--hrv-history", "--format", "html"]) == 0
    html = capsys.readouterr().out
    assert html.count("<strong>7 h 01 min</strong>") == 2 and "No change" in html
    assert variation["text"] in html and "<strong>0.7</strong> ms" in html


def test_daily_export_of_stress_and_oxygen_is_explicit_and_independent_of_sleep(db, capsys):
    db.fetchall.return_value = [
        (date(2025, 3, 2), *[None] * 11, 0, 125, 97.5),
        (date(2025, 3, 4), *[None] * 11, 86400, 0, None),
        (date(2025, 3, 5), *[None] * 11, -1, 86401, 0),
        (date(2025, 3, 6), *[None] * 11, 0.5, None, 0.965),
        (date(2025, 3, 7), *[None] * 11, None, None, 101),
        (date(2025, 3, 8), *[None] * 11, 60, None, 100),
    ]
    fields = "spo2_average_percent,recovery_high_seconds,stress_high_seconds"
    args = ["export", "daily", "--columns", fields, "--last", "7"]
    assert cli.main(args) == 0
    output, progress = capsys.readouterr()
    assert output.splitlines() == [
        "day," + fields,
        "2025-03-02,97.5,125,0",
        "2025-03-03,,,",
        "2025-03-04,,0,86400",
        "2025-03-05,,,",
        "2025-03-06,,,",
        "2025-03-07,,,",
        "2025-03-08,100,,60",
    ]
    assert "Days with data: 3" in progress
    db.execute.assert_called_once()
    assert cli.main([*args, "--json"]) == 0
    rows = json.loads(capsys.readouterr().out)
    assert list(rows[0]) == ["day", *fields.split(",")]
    assert [list(row.values())[1:] for row in rows] == [
        [97.5, 125, 0],
        [None] * 3,
        [None, 0, 86400],
        [None] * 3,
        [None] * 3,
        [None] * 3,
        [100, None, 60],
    ]


@pytest.mark.parametrize(
    ("options", "selected", "excluded"),
    [
        ([], "daily_sleep", ("daily_stress", "daily_spo2")),
        (["--columns", "steps,hrv_ms"], "daily_activity", ("daily_stress", "daily_spo2")),
        (["--columns", "stress_high_seconds"], "daily_stress", ("daily_spo2", "sleep_primary")),
        (["--columns", "recovery_high_seconds"], "daily_stress", ("daily_spo2", "sleep_primary")),
        (["--columns", "spo2_average_percent"], "daily_spo2", ("daily_stress", "sleep_primary")),
    ],
)
def test_daily_export_only_reads_optional_collections_on_request(db, capsys, options, selected, excluded):
    db.fetchall.return_value = []
    assert cli.main(["export", "daily", "--last", "1", *options]) == 0
    db.execute.assert_called_once()
    sql = db.execute.call_args.args[0]
    assert selected in sql and all(name not in sql for name in excluded)
    output = capsys.readouterr().out
    if not options:
        assert output.splitlines()[0] == (
            "day,sleep_score,readiness_score,activity_score,steps,sleep_seconds,deep_seconds,"
            "light_seconds,rem_seconds,hrv_ms,lowest_hr_bpm"
        )


def test_custom_week_includes_blank_days_and_excludes_unchosen_fields(db, capsys):
    db.fetchall.return_value = [
        # First day has scores and a measured zero. The second has no readings.
        (date(2025, 3, 2), 87, 91, 66, 0, 60, None, None, None, None, None, None),
        # A new night after the gap. Steps are from that date, never the previous day.
        (date(2025, 3, 4), 84, 77, 70, 8134, 0, 25230, 3100, 15000, 7130, 47.125, 52),
        (date(2025, 3, 7), 80, 75, 77, 333, 86400, 24000, 0, 12000, 12000, None, 61),
        (date(2025, 3, 8), 80, 88, 81, 0, None, 0, 321, 511, 20, 99, 63),
    ]
    assert cli.main("export daily --columns hrv_ms,steps,sleep_seconds --last 7".split()) == 0
    output, progress = capsys.readouterr()
    assert output.splitlines() == [
        "day,hrv_ms,steps,sleep_seconds",
        "2025-03-02,,0,",
        "2025-03-03,,,",
        "2025-03-04,47.125,8134,25230",
        "2025-03-05,,,",
        "2025-03-06,,,",
        "2025-03-07,,,24000",
        "2025-03-08,,,",
    ]
    assert "2025-03-02 to 2025-03-08 · Days with data: 3" in progress
    db.execute.assert_called_once()
    assert db.execute.call_args.args[1] == {"start": date(2025, 3, 2), "end": date(2025, 3, 8)}
    assert cli.main(["export", "daily", "--last", "7", "--columns", "steps, hrv_ms", "--json"]) == 0
    output, progress = capsys.readouterr()
    rows = json.loads(output)
    assert len(rows) == 7
    assert all(list(row) == ["day", "steps", "hrv_ms"] for row in rows)
    assert rows[0]["steps"] == 0
    assert rows[2] == {"day": "2025-03-04", "steps": 8134, "hrv_ms": 47.125}
    assert all(row["steps"] is None for row in rows[3:])
    assert "Days with data: 2" in progress


def test_daily_export_across_new_year_and_an_entire_leap_year(db, capsys):
    db.fetchall.return_value = []
    assert cli.main("export daily --columns steps --from 2023-12-31 --to 2024-01-01".split()) == 0
    output, progress = capsys.readouterr()
    assert output == "day,steps\n2023-12-31,\n2024-01-01,\n"
    assert "Days with data: 0" in progress
    assert cli.main("export daily --from 2024-01-01 --to 2024-12-31 --json".split()) == 0
    rows = json.loads(capsys.readouterr().out)
    assert (len(rows), rows[59]["day"], rows[-1]["day"]) == (366, "2024-02-29", "2024-12-31")
    assert all(value is None for row in rows for key, value in row.items() if key != "day")


def test_export_help_explains_the_limit_for_explicit_dates(db, capsys):
    with pytest.raises(SystemExit) as error:
        cli.main(["export", "--help"])
    assert error.value.code == 0
    help_text = " ".join(capsys.readouterr().out.split())
    assert "366 days" in help_text.split("--to END")[-1]
    cli.connect.assert_not_called()


def test_export_accepts_an_entire_leap_year_including_both_endpoints(db, monkeypatch, capsys):
    export = Mock(return_value=("[]\n", 0, False))
    monkeypatch.setattr("data.local_exports.export_data", export)
    assert cli.main("export overview --from 2024-01-01 --to 2024-12-31 --json".split()) == 0
    export.assert_called_once_with(db, "overview", date(2024, 1, 1), date(2024, 12, 31), "America/Toronto", "json")
    assert capsys.readouterr().out == "[]\n"


def test_export_separates_data_progress_and_warnings(db, monkeypatch, capsys):
    export = Mock(return_value=("[]\n", 0, True))
    monkeypatch.setattr("data.local_exports.export_data", export)
    assert cli.main("export tags --from 2025-03-08 --to 2025-03-09 --json".split()) == 0
    export.assert_called_once_with(db, "tags", date(2025, 3, 8), TODAY, "America/Toronto", "json")
    out = capsys.readouterr()
    assert out.out == "[]\n"
    assert "2025-03-08 to 2025-03-09" in out.err and "provisional" in out.err and "comments" in out.err
    assert cli.main("export overview --last 7".split()) == 0
    export.assert_called_with(db, "overview", date(2025, 3, 2), date(2025, 3, 8), "America/Toronto", "csv")


@pytest.mark.parametrize(
    "hours,first,failures,ring,code",
    [
        (49, 75, 0, "silent", 4),
        (48, 75, 0, "ok", 0),
        (None, 48, 0, "waiting", 0),
        (None, 49, 0, "silent", 4),
        (None, None, 0, "unknown", 0),
        (50, 70, 2, "unknown", 0),
    ],
)
def test_status_distinguishes_no_samples_from_a_failed_import(db, capsys, hours, first, failures, ring, code):
    db.fetchone.return_value = (
        NOW,
        None if hours is None else NOW - timedelta(hours=hours),
        None if first is None else NOW - timedelta(hours=first),
        TODAY,
        False,
    )
    db.__iter__.return_value = [(n, NOW, failures if n == "heartrate" else 0) for n in ENDPOINTS]
    assert cli.main(["status", "--json"]) == code
    output = capsys.readouterr()
    result = json.loads(output.out)
    assert result["ring"] == ring and not output.err
    assert cli.main(["status", "--strict"]) == (0 if result["status"] == "ok" else 4)
    if ring == "silent":
        assert "Oura app" in capsys.readouterr().out
    if failures:
        assert "docker compose logs ingestion" in capsys.readouterr().out


@pytest.mark.parametrize("failed", [False, True])
def test_first_status_only_suggests_waiting_when_no_failure_is_known(db, capsys, failed):
    db.fetchone.return_value = (NOW, None, None, None, False)
    db.__iter__.return_value = [("sleep", None, 1)] if failed else []
    assert cli.main(["status"]) == 4
    text = capsys.readouterr().out
    assert "Check the heart rate" not in text
    if failed:
        assert "docker compose logs ingestion" in text and "permissions" in text
        assert "first import can take" not in text
    else:
        assert "make status" in text and "first import can take" in text
        assert "permissions" not in text
    assert cli.main(["status", "--json"]) == 4
    data = json.loads(capsys.readouterr().out)
    assert data["problems"] == ["no_successful_sync"]
    assert data["failed_last_attempt"] == (["sleep"] if failed else [])


@pytest.mark.parametrize("completed", [1, 3, 13, len(ENDPOINTS) - 1, len(ENDPOINTS)])
def test_status_during_first_import_distinguishes_unfinished_from_no_ring_samples(db, capsys, completed):
    db.fetchone.return_value = (NOW, None, NOW, TODAY, False)
    db.__iter__.return_value = [(name, NOW, 0) for name in ENDPOINTS[:completed]]
    assert cli.main(["status"]) == 0
    text = capsys.readouterr().out
    assert "Check the heart rate" not in text
    if completed < len(ENDPOINTS):
        assert f"No completed attempt yet for {len(ENDPOINTS) - completed} of {len(ENDPOINTS)} collections" in text
        assert "make status" in text and "first import can take" in text
        assert "Open the Oura app" not in text
    else:
        assert "No heart rate or battery readings yet" in text and "Open the Oura app" in text
        assert "make status" not in text
    assert cli.main(["status", "--strict", "--json"]) == 4
    data = json.loads(capsys.readouterr().out)
    assert data["status"] == "partial" and data["no_log"] == sorted(ENDPOINTS[completed:])


def test_status_with_late_imports_and_no_log_skips_first_start_advice(db, capsys):
    db.fetchone.return_value = (NOW, None, None, TODAY, False)
    db.__iter__.return_value = [("sleep", NOW - timedelta(hours=5), 0)]
    assert cli.main(["status"]) == 4
    text = capsys.readouterr().out
    assert "make status" in text and "first import can take" not in text


def test_partial_imports_explicitly_name_unsynced_or_missing_collections(db, capsys):
    db.fetchone.return_value = (NOW, NOW, None, None, False)
    db.__iter__.return_value = [(n, NOW, 0) for n in ENDPOINTS if n not in ("sleep", "workout")] + [
        ("workout", None, 12),
        ("PRIVATE", NOW, 3),
    ]
    assert cli.main(["status", "--json"]) == 0
    out = capsys.readouterr().out
    assert "PRIVATE" not in out
    result = json.loads(out)
    assert result["status"] == "partial"
    assert result["no_log"] == ["sleep"]
    assert result["never_succeeded"] == result["failed_last_attempt"] == ["workout"]
    assert cli.main(["status", "--strict"]) == 4


@pytest.mark.parametrize("name", ["heartrate", "ring_battery_level", "sleep"])
def test_status_flags_import_times_after_the_database_clock(db, capsys, name):
    db.fetchone.return_value = (NOW, NOW, None, TODAY, False)
    future = NOW + timedelta(hours=47)
    db.__iter__.return_value = [(endpoint, future if endpoint == name else NOW, 0) for endpoint in ENDPOINTS]
    assert cli.main(["status", "--json"]) == 4
    result = json.loads(capsys.readouterr().out)
    assert result["problems"] == ["import_in_future"]
    assert result["future_collections"] == [name]
    assert result["late_collections"] == []
    assert result["ring"] == ("ok" if name == "sleep" else "unknown")
    assert cli.main(["status", "--strict"]) == 4
    assert "clock" in capsys.readouterr().out


def test_sleep_view_delay_is_visible_to_strict_status_even_with_fresh_imports(db, capsys):
    db.fetchone.return_value = (NOW, NOW, None, TODAY - timedelta(days=1), True)
    db.__iter__.return_value = [(endpoint, NOW, 0) for endpoint in ENDPOINTS]
    assert cli.main(["status", "--json"]) == 0
    result = json.loads(capsys.readouterr().out)
    assert result["sleep_view_pending"] and result["status"] == "partial"
    assert result["ring"] == "ok" and not result["problems"]
    assert result["latest_sleep_day"] == "2025-03-08"
    assert cli.main(["status", "--strict"]) == 4
    assert "sleep_primary" in capsys.readouterr().out


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="Set TEST_DATABASE_URL for PostgreSQL")
def test_week_can_extend_a_sparse_reference_as_the_read_only_role():
    """Every fifth historical night is missing. The first 153 days give only 28 of 70 comparisons."""
    engine = create_engine(os.environ["TEST_DATABASE_URL"])
    try:
        with engine.connect() as conn, conn.connection.cursor() as cursor:
            cursor.execute("""
                CREATE TEMP TABLE daily_sleep(day date, score int);
                CREATE TEMP TABLE daily_readiness(day date, score int);
                CREATE TEMP TABLE daily_activity(day date, steps int, non_wear_time int);
                CREATE TEMP TABLE sleep_primary(day date, total_sleep int, average_hrv real);
                INSERT INTO sleep_primary
                SELECT date '2026-01-01' + (n - 1000), 25200,
                       CASE WHEN n < 1000 THEN 50 + n % 7 WHEN n < 1007 THEN 50 ELSE 52 END
                FROM generate_series(0, 1013) n WHERE n >= 1000 OR n % 5 <> 0;
                GRANT SELECT ON daily_sleep, daily_readiness, daily_activity, sleep_primary TO oura_grafana;
                SET LOCAL ROLE oura_grafana;
            """)
            args = SimpleNamespace(
                command="week", start=date(2026, 1, 1), end=date(2026, 1, 14), hrv_history=True, format="json"
            )
            result = cli.query(cursor, args, date(2026, 1, 15), "America/Toronto")
            reference = result["hrv_variation"]
            assert reference["comparisons"] == 71 and reference["comparisons_needed"] == 70
            assert reference["change_ms"] == 2 and reference["status"] == "outside"
            args.format = "html"
            assert reference["text"] in cli.query(cursor, args, date(2026, 1, 15), "America/Toronto")["output"]
    finally:
        engine.dispose()


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="Set TEST_DATABASE_URL for PostgreSQL")
def test_viewer_handles_empty_logs_future_samples_and_stale_sensors():
    engine = create_engine(os.environ["TEST_DATABASE_URL"])
    try:
        with engine.connect() as conn, conn.connection.cursor() as cursor:
            cursor.execute("""
                CREATE TEMP TABLE sync_log(endpoint text, last_success_at timestamptz, consecutive_failures int);
                CREATE TEMP TABLE sync_history(endpoint text, synced_at timestamptz, status text);
                CREATE TEMP TABLE heartrate(timestamp timestamptz);
                CREATE TEMP TABLE ring_battery_level(timestamp timestamptz);
                CREATE TEMP TABLE sleep(day date, id text, total_sleep int, type text);
                INSERT INTO sleep VALUES ('2025-03-08','recorded',25200,'long_sleep');
                CREATE TEMP TABLE sleep_primary AS SELECT * FROM sleep;
                INSERT INTO sleep VALUES ('2025-03-08','same-length',25200,'long_sleep'),
                                         ('2025-03-08','no-duration',NULL,'long_sleep'),
                                         ('2025-03-09','nap',1800,'late_nap'),
                                         ('2025-03-11','future',21600,'long_sleep');
                GRANT SELECT ON sync_log, sync_history, heartrate, ring_battery_level, sleep, sleep_primary
                    TO oura_grafana;
                INSERT INTO heartrate VALUES (now() + interval '2 hours');
                SET LOCAL ROLE oura_grafana;
            """)
            empty = status(cursor, TODAY)
            assert empty["problems"] == ["no_successful_sync"] and len(empty["no_log"]) == len(ENDPOINTS)
            assert empty["latest_sleep_day"] == "2025-03-08" and empty["last_ring_reading_at"] is None
            assert not empty["sleep_view_pending"]
            cursor.execute("""
                RESET ROLE;
                INSERT INTO sync_log VALUES ('heartrate', now(), 0), ('ring_battery_level', now(), 0);
                INSERT INTO sync_history VALUES ('heartrate', now()-interval '49 hours', 'success');
                SET LOCAL ROLE oura_grafana;
            """)
            assert status(cursor, TODAY)["problems"] == ["ring_silent"]
            cursor.execute("""
                RESET ROLE;
                UPDATE sync_log SET last_success_at=now()-interval '121 minutes' WHERE endpoint='heartrate';
                SET LOCAL ROLE oura_grafana;
            """)
            late = status(cursor, TODAY)
            assert late["problems"] == ["import_late"] and late["ring"] == "unknown"
            cursor.execute("""
                RESET ROLE;
                UPDATE sync_log SET last_success_at=now()-interval '2 hours';
                UPDATE sleep SET total_sleep=25800 WHERE id='recorded';
                SET LOCAL ROLE oura_grafana;
            """)
            correction = status(cursor, TODAY)
            assert correction["sleep_view_pending"]
            assert correction["problems"] == ["ring_silent"]
            cursor.execute("""
                RESET ROLE;
                UPDATE sleep SET type='deleted' WHERE id='recorded';
                UPDATE sync_log SET last_success_at=now()+interval '1 microsecond' WHERE endpoint='heartrate';
                SET LOCAL ROLE oura_grafana;
            """)
            replacement = status(cursor, TODAY)
            assert replacement["sleep_view_pending"]
            assert replacement["future_collections"] == ["heartrate"]
            assert replacement["problems"] == ["import_in_future"] and replacement["ring"] == "unknown"
            cursor.execute("""
                RESET ROLE;
                UPDATE sleep SET type='deleted' WHERE day='2025-03-08';
                SET LOCAL ROLE oura_grafana;
            """)
            assert status(cursor, TODAY)["sleep_view_pending"]
    finally:
        engine.dispose()


@pytest.mark.parametrize(
    ("day", "seconds", "flag"),
    [
        (date(2026, 3, 8), 82800, False),
        (date(2026, 11, 1), 86400, True),
        (date(2026, 11, 1), 90000, True),
    ],
)
def test_gaps_use_reported_seconds_across_clock_changes(db, capsys, monkeypatch, day, seconds, flag):
    class AfterBothChanges(datetime):
        @classmethod
        def now(cls, tz):
            return datetime(2026, 11, 3, tzinfo=tz)

    monkeypatch.setattr(cli, "datetime", AfterBothChanges)
    db.__iter__.side_effect = lambda: iter([(day, 0, 0, 0, 25200, 58, True, seconds)])
    options = ["--days", "1", "--end", day.isoformat(), "--json"]
    assert cli.main(["nights", *options]) == 0
    row = json.loads(capsys.readouterr().out)["rows"][0]
    assert row["sleep_score"] == row["readiness_score"] == row["steps"] == 0
    assert row["off_all_day"] is flag
    assert cli.main(["gaps", *options, "--fail-on-gaps"]) == (5 if flag else 0)
    expected = [{"day": day.isoformat(), "missing": [], "off_all_day": True}] if flag else []
    assert json.loads(capsys.readouterr().out)["rows"] == expected
