"""Read the dashboard's PostgreSQL history locally without calling Oura or starting Streamlit."""

import argparse
import csv
import json
import os
import sys
from contextlib import closing
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import psycopg2
from data import DEFAULT_TIMEZONE
from data.daily_export import MEASURES, OPTIONAL_MEASURES, checked_columns
from data.periods import DAY_COLUMNS, compare, gaps, read_dates
from data.sync_health import ENDPOINTS, status

MAX_DAYS = 366


class RangeArgument(argparse.Action):
    """Reject repeated arguments before running an export or comparison."""

    def __call__(self, parser, namespace, values, option_string=None):
        if getattr(namespace, self.dest, None) is not None:
            parser.error(f"Specify {option_string} only once.")
        setattr(namespace, self.dest, values)


def iso_day(value: str) -> date:
    try:
        parsed = date.fromisoformat(value)
        if parsed.isoformat() == value:
            return parsed
    except ValueError:
        pass
    raise argparse.ArgumentTypeError("Use a valid date in YYYY-MM-DD format.")


def calendar_year(value: str) -> int:
    if len(value) == 4 and value.isascii() and value.isdigit() and int(value) >= 2000:
        return int(value)
    raise argparse.ArgumentTypeError("Use a year in YYYY format, from 2000.")


def dataset_name(value: str) -> str:
    # Only export needs pandas. Keep other commands quick, even on a small server.
    from data.local_exports import DATASETS

    if value not in DATASETS:
        raise argparse.ArgumentTypeError("Choose one of " + ", ".join(DATASETS) + ".")
    return value


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    commands = parser.add_subparsers(required=True, dest="command")
    for name, label in [
        ("status", "Check imports and ring freshness without printing measurements"),
        ("today", "Show today's readings so far, without filling gaps from yesterday"),
        ("gaps", "Find missing readings and dates with at least 24 hours of reported non-wear"),
        ("nights", "Read daily scores, steps and primary sleep including dates without data"),
        ("week", "Compare the last 7 completed days with the previous 7"),
        ("compare", "Compare two completed periods with counts for each measure"),
        ("export", "Write daily readings, nights, overview, activity, workouts or tags to CSV or JSON"),
        ("year", "Write a calendar year of main sleeps as one private HTML page that opens offline"),
    ]:
        cmd = commands.add_parser(name, help=label, description=label + ".", allow_abbrev=False)
        if name == "year":
            cmd.add_argument(
                "year", nargs="?", type=calendar_year, metavar="YYYY", help="default: the latest year with a main sleep"
            )
            cmd.add_argument("--previous", action="store_true", help="also include the calendar year before it")
            cmd.add_argument(
                "--daily",
                action="store_true",
                help="also include sleep scores, readiness scores and the steps of the day before each night",
            )
            cmd.add_argument(
                "--stages", action="store_true", help="also include recorded light and REM sleep durations"
            )
            cmd.set_defaults(format="html")
            continue
        formats = ("table", "json")
        if name == "export":
            cmd.add_argument("dataset", type=dataset_name, help="daily, nights, overview, activity, workouts or tags")
            cmd.add_argument(
                "--columns",
                action=RangeArgument,
                metavar="NAME,NAME",
                help="daily only. Keep the date and these readings in order. Defaults: "
                + ", ".join(MEASURES)
                + ". Available on request: "
                + ", ".join(OPTIONAL_MEASURES),
            )
            cmd.add_argument("--last", type=int, action=RangeArgument, help="last 1 to 366 completed days (default 30)")
            cmd.add_argument(
                "--from", dest="start", type=iso_day, action=RangeArgument, help="first Oura day, YYYY-MM-DD"
            )
            cmd.add_argument(
                "--to",
                dest="end",
                type=iso_day,
                action=RangeArgument,
                help=f"last Oura day, no later than today (up to {MAX_DAYS} days including both dates)",
            )
            formats = ("csv", "json")
        elif name == "status":
            cmd.add_argument("--strict", action="store_true", help="exit 4 for a partial result too")
        elif name == "compare":
            for period in ("--first", "--second"):
                cmd.add_argument(
                    period, type=iso_day, action=RangeArgument, nargs=2, required=True, metavar=("START", "END")
                )
        elif name != "today":
            cmd.add_argument(
                "--end",
                type=iso_day,
                action=RangeArgument,
                help="last completed Oura day, YYYY-MM-DD (default yesterday)",
            )
            if name == "week":
                cmd.set_defaults(days=14)
            else:
                cmd.add_argument("--days", type=int, action=RangeArgument, help="1 to 366 days (default 30)")
        if name == "gaps":
            cmd.add_argument("--fail-on-gaps", action="store_true", help="exit 5 if any dates are flagged")
        if name in ("week", "compare"):
            cmd.add_argument(
                "--hrv-history", action="store_true", help="compare the HRV difference with earlier periods"
            )
            formats += ("html",)
        if name in ("nights", "gaps", "today"):
            formats += ("csv",)
        output = cmd.add_mutually_exclusive_group()
        output.add_argument("--format", choices=formats, default=formats[0])
        output.add_argument("--json", action="store_const", const="json", dest="format", help="same as --format json")
    return parser


def validate(parser, args, today: date) -> None:
    """Resolve every date before connecting. A typo must never select a different range."""
    if args.command == "status":
        return
    if args.command == "year":
        if args.year and args.year > today.year:
            parser.error("Choose a year that has already started.")
        return
    if args.command == "today":
        args.start = args.end = today
        return
    if args.command == "compare":
        for start, end in (args.first, args.second):
            if not 0 <= (end - start).days < MAX_DAYS or end >= today:
                parser.error("Use 1 to 366 completed days in each period, from oldest to newest.")
        if args.first[1] >= args.second[0]:
            parser.error("The second period must start after the first period ends.")
        return
    if args.command == "export":
        if args.columns is not None:
            if args.dataset != "daily":
                parser.error("--columns requires export daily.")
            try:
                args.columns = checked_columns(tuple(name.strip() for name in args.columns.split(",")))
            except ValueError as exc:
                parser.error(str(exc))
        if args.start or args.end:
            if args.last is not None or not (args.start and args.end):
                parser.error("Use --last alone or supply both --from and --to.")
            if not 0 <= (args.end - args.start).days < MAX_DAYS or args.end > today:
                parser.error("Use 1 to 366 days from oldest to newest, ending no later than today.")
            return
        args.days = args.last
    if args.days is None:
        args.days = 30
    if not 1 <= args.days <= MAX_DAYS:
        parser.error("Choose between 1 and 366 days.")
    args.end = args.end or today - timedelta(days=1)
    if args.end >= today or args.end.toordinal() < args.days:
        parser.error("--end must leave room for the period and be earlier than today.")
    args.start = args.end - timedelta(days=args.days - 1)


def connect():
    host = os.getenv("POSTGRES_HOST")
    if not host or os.getenv("POSTGRES_USER") != "oura_grafana":
        raise ValueError("Use the dashboard's read-only database login.")
    return psycopg2.connect(
        host=host,
        port=os.environ.get("POSTGRES_PORT", "5432"),
        user="oura_grafana",
        password=os.getenv("POSTGRES_PASSWORD"),
        dbname=os.environ.get("POSTGRES_DB", "oura"),
        connect_timeout=5,
        options="-c statement_timeout=10000 -c timezone=UTC -c search_path=pg_catalog,public",
    )


def query(cursor, args, today: date, timezone: str) -> dict:
    if args.command == "status":
        return status(cursor, today)
    if args.command == "export":
        from data.local_exports import export_data

        selection = {"columns": args.columns} if args.columns is not None else {}
        output, count, comments = export_data(
            cursor, args.dataset, args.start, args.end, timezone, args.format, **selection
        )
        return {"output": output, "days": count, "comments": comments}
    if args.command == "year":
        from data.year_report import YearNotes, YearPageError, daily_coverage, query_year, render_year, stage_coverage

        notes = YearNotes()
        year, nights = query_year(
            cursor,
            args.year,
            today,
            timezone,
            daily=args.daily,
            previous=args.previous,
            stages=args.stages,
            notes=notes,
        )
        previous = sum(n["day"] < f"{year}-01-01" for n in nights)
        demo = os.getenv("OURA_DEMO_ONLY") == "true"
        try:
            output = render_year(nights, demo=demo, notes=notes) if nights else ""
        except YearPageError as error:
            return {"page_error": str(error)}
        result = {
            "output": output,
            "year": year,
            "nights": len(nights) - previous,
            "previous": previous,
            "demo": demo,
            "notes": notes.messages(),
        }
        if args.daily:
            result["daily"] = daily_coverage(nights)
        if args.stages:
            result["stages"] = stage_coverage(nights)
        return result

    if args.command == "compare":
        first, second = read_dates(cursor, *args.first), read_dates(cursor, *args.second)
    else:
        days = read_dates(cursor, args.start, args.end)
        if args.command != "week":
            result = {
                "start": args.start.isoformat(),
                "end": args.end.isoformat(),
                "rows": gaps(days) if args.command == "gaps" else days,
            }
            if args.command == "today":
                result["provisional"] = True
            return result
        first, second = days[:7], days[7:]
    variation = None
    if args.hrv_history:
        from data.hrv_variation import compare_with_history

        def read_hrv(start, end):
            cursor.execute(
                "SELECT day, average_hrv FROM sleep_primary WHERE day BETWEEN %s AND %s ORDER BY day",
                (start, end),
            )
            return cursor

        variation = compare_with_history(first, second, read_hrv)
    if args.format == "html":
        from components.period_report import render_report

        demo = os.getenv("OURA_DEMO_ONLY") == "true"
        return {"output": render_report(first, second, demo=demo, variation=variation)}
    result = compare(first, second, whole_seconds=args.format == "json")
    if variation is not None:
        result["hrv_variation"] = variation
    return result


def cell(value):
    if value is None:
        return ""
    if isinstance(value, bool):
        return str(value).lower()
    if isinstance(value, list):
        return ", ".join(value)
    return str(value)


def _table(grid):
    widths = [max(len(value) for value in col) for col in zip(*grid)]
    for row in grid:
        print("  ".join(value.ljust(size) for size, value in zip(widths, row)).rstrip())


def _print_comparison(result):
    for key in ("first", "second"):
        span = result[key]
        print(f"{key.title()} period  {span['start']} to {span['end']} ({span['days']} calendar days)")
    print("Change is the second average minus the first. Counts show days with readings.")
    print("The HRV difference uses unrounded averages.")
    labels = {
        "sleep_score": "Sleep score",
        "readiness_score": "Readiness",
        "steps": "Steps",
        "sleep_seconds": "Time asleep",
        "hrv_ms": "HRV (ms)",
    }
    grid = [["Measure", "First", "Days", "Second", "Days", "Change"]]
    for row in result["rows"]:
        metric = row["metric"]
        columns = [labels[metric]]
        for key in ("first", "second"):
            value = row[key]
            if value is None:
                reading = "-"
            elif metric == "sleep_seconds":
                hours, minutes = divmod(round(value / 60), 60)
                reading = f"{hours}h {minutes:02d}m"
            else:
                reading = f"{value:,.0f}" if metric == "steps" else f"{value:.1f}"
            columns.extend([reading, f"{row[key + '_days']}/{result[key]['days']}"])
        delta = row["change"]
        if delta is None:
            change = "-"
        elif metric == "sleep_seconds":
            change = f"{round(row['second'] / 60) - round(row['first'] / 60):+d} min"
        else:
            change = f"{delta:+,.0f}" if metric == "steps" else f"{delta:+.1f}"
        grid.append([*columns, change])
    _table(grid)
    if variation := result.get("hrv_variation"):
        print(variation["text"])


def display(args, result, today: date):
    if args.command == "export":
        print(f"{args.start} to {args.end} · Days with data: {result['days']}", file=sys.stderr)
        if args.end == today:
            print("Today's readings are provisional.", file=sys.stderr)
        if result["comments"]:
            print("Private comments or labels were excluded.", file=sys.stderr)
        sys.stdout.write(result["output"])
        return
    if args.command == "year":
        for message in result.get("notes", ()):
            print(message, file=sys.stderr)
        if not result["nights"]:
            print(f"No measured main sleep {f'in {args.year}' if args.year else 'yet'}.", file=sys.stderr)
            return
        year, scope = result["year"], ""
        print(f"{year} · Main nights: {result['nights']}", file=sys.stderr)
        if result["previous"]:
            print(f"{year - 1} · Main nights: {result['previous']}", file=sys.stderr)
            scope = " from both years"
        elif args.previous:
            print(f"No measured main sleep in {year - 1}. The page only includes {year}.", file=sys.stderr)
        if args.stages:
            print(result["stages"], file=sys.stderr)
        if args.daily:
            print(result["daily"], file=sys.stderr)
            scope += ", with daily scores and previous-day steps"
        if result["demo"]:
            print(f"Synthetic data{scope}. The page is marked as a demo.", file=sys.stderr)
        else:
            print(f"This page contains private health data for each night{scope}. Keep it private.", file=sys.stderr)
        sys.stdout.write(result["output"])
        return
    if args.format == "html":
        print(result["output"])
        return
    if args.format == "json":
        print(json.dumps(result, allow_nan=False))
        return
    if args.command == "status":
        for key, value in result.items():
            print(f"{key:24}  {cell(value) or '-'}")
        if result["future_collections"]:
            print("A successful import is dated in the future. Check the database server's clock.")
        if result["sleep_view_pending"]:
            print("Main nights differ from the import. Retry after sync, then check importer logs for sleep_primary.")
        first_run = "no_successful_sync" in result["problems"]
        if result["failed_last_attempt"]:
            print("Check 'docker compose logs ingestion' for the failed collections.")
            print("If Oura denied access, check the app's permissions and your Oura membership.")
        elif first_run:
            print("No successful import recorded yet. Run 'make status' and check that ingestion is running.")
            print("A first import can take several minutes.")
        elif result["late_collections"]:
            print("Some imports last succeeded over two hours ago. Run 'make status' to check ingestion.")
        elif result["no_log"] and not result["future_collections"]:
            print(f"No completed attempt yet for {len(result['no_log'])} of {len(ENDPOINTS)} collections.")
            print("A first import can take several minutes. If this count stops falling, run 'make status'.")
        elif result["ring"] == "waiting":
            print("No heart rate or battery readings yet. Open the Oura app to sync and check after the next import.")
        elif result["ring"] == "unknown" and not result["future_collections"]:
            print("Check the heart rate and battery imports before drawing conclusions about the ring.")
        if result["ring"] == "silent":
            print("Open the Oura app and let the ring sync. The importer can only read what reaches Oura.")
        return
    rows = result["rows"]
    if args.format == "csv":
        if args.command == "today":
            print("Today's readings are provisional.", file=sys.stderr)
        fields = ("day", "missing", "off_all_day") if args.command == "gaps" else DAY_COLUMNS
        output = csv.DictWriter(sys.stdout, fieldnames=fields, lineterminator="\n")
        output.writeheader()
        output.writerows({k: cell(v) for k, v in row.items()} for row in rows)
        return
    if args.command in ("compare", "week"):
        _print_comparison(result)
        return
    if args.command == "today":
        print(f"{result['end']} so far · Today's readings are provisional.")
    else:
        print(f"{result['start']} to {result['end']} (complete calendar days)")
    if not rows:
        print("No gaps in the five selected readings.")
        return
    _table([list(rows[0])] + [[cell(v) or "-" for v in row.values()] for row in rows])


def main(argv=None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    timezone = os.getenv("USER_TIMEZONE") or DEFAULT_TIMEZONE
    try:
        today = datetime.now(ZoneInfo(timezone)).date()
    except (ValueError, ZoneInfoNotFoundError):
        parser.error("Invalid USER_TIMEZONE.")
    validate(parser, args, today)
    try:
        with closing(connect()) as db:
            db.set_session(readonly=True, isolation_level="REPEATABLE READ")
            with db.cursor() as cursor:
                result = query(cursor, args, today, timezone)
        if args.command == "year" and "page_error" in result:
            print(f"{result['page_error']} Update or rebuild the dashboard, then try again.", file=sys.stderr)
            return 7
        display(args, result, today)
    except (psycopg2.Error, ValueError, OverflowError):
        print("Cannot read the dashboard. Check the read-only database settings and schema.", file=sys.stderr)
        return 3
    if args.command == "status" and (result["problems"] or (args.strict and result["status"] != "ok")):
        return 4
    if args.command == "gaps" and args.fail_on_gaps and result["rows"]:
        return 5
    if args.command == "year" and not result["nights"]:
        return 6
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
