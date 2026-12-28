import json
import os
import re
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

EXPECTED_DASHBOARDS = {
    "01-overview.json": "oura-overview",
    "02-sleep.json": "oura-sleep",
    "03-readiness.json": "oura-readiness",
    "04-activity.json": "oura-activity",
    "05-body.json": "oura-body",
    "06-heart-rate.json": "oura-heart-rate",
    "07-context.json": "oura-context",
    "08-ring.json": "oura-ring",
}

DATASOURCE_UID = "oura-pg"


class TestDashboardFiles:
    def test_all_dashboards_exist(self, dashboard_files):
        names = {f.name for f in dashboard_files}
        for expected in EXPECTED_DASHBOARDS:
            assert expected in names, f"Missing dashboard: {expected}"

    def test_valid_json(self, dashboard_files):
        for f in dashboard_files:
            data = json.loads(f.read_text())
            assert isinstance(data, dict), f"{f.name} root is not an object"


class TestDashboardStructure:
    def test_required_fields(self, loaded_dashboards, dashboard_files):
        for dash, f in zip(loaded_dashboards, dashboard_files):
            assert "uid" in dash, f"{f.name} missing uid"
            assert "title" in dash, f"{f.name} missing title"
            assert "panels" in dash, f"{f.name} missing panels"
            assert isinstance(dash["panels"], list), f"{f.name} panels is not a list"
            assert len(dash["panels"]) > 0, f"{f.name} has no panels"

    def test_unique_uids(self, loaded_dashboards):
        uids = [d["uid"] for d in loaded_dashboards]
        assert len(uids) == len(set(uids)), f"Duplicate UIDs found: {uids}"

    def test_expected_uids(self, loaded_dashboards):
        uids = {d["uid"] for d in loaded_dashboards}
        for expected_uid in EXPECTED_DASHBOARDS.values():
            assert expected_uid in uids, f"Missing UID: {expected_uid}"


class TestDatasourceRefs:
    def test_panel_datasources(self, loaded_dashboards, dashboard_files):
        for dash, f in zip(loaded_dashboards, dashboard_files):
            for panel in dash["panels"]:
                ds = panel.get("datasource")
                if ds and isinstance(ds, dict) and ds.get("uid"):
                    assert ds["uid"] == DATASOURCE_UID, (
                        f"{f.name} panel '{panel.get('title')}' has wrong datasource UID: {ds['uid']}"
                    )

    def test_target_datasources(self, loaded_dashboards, dashboard_files):
        for dash, f in zip(loaded_dashboards, dashboard_files):
            for panel in dash["panels"]:
                for target in panel.get("targets", []):
                    ds = target.get("datasource")
                    if ds and isinstance(ds, dict) and ds.get("uid"):
                        assert ds["uid"] == DATASOURCE_UID, (
                            f"{f.name} panel '{panel.get('title')}' target has wrong datasource: {ds['uid']}"
                        )


class TestPanelIntegrity:
    def test_slice_values_are_readable_without_hover(self, loaded_dashboards):
        for dash in loaded_dashboards:
            for panel in dash["panels"]:
                if panel["type"] != "piechart":
                    continue
                legend = panel["options"]["legend"]
                assert legend["displayMode"] == "table"
                assert legend["placement"] == "bottom"
                assert {"value", "percent"} <= set(legend["values"])

    def test_panels_fit_the_grid_without_overlap(self, loaded_dashboards):
        for dash in loaded_dashboards:
            occupied = {}
            for panel in dash["panels"]:
                box = panel["gridPos"]
                x, y, width, height = (box[key] for key in ("x", "y", "w", "h"))
                label = f"{dash['uid']} panel {panel['id']}"
                assert 0 <= x < x + width <= 24 and y >= 0 and height > 0, label
                for column in range(x, x + width):
                    for row in range(y, y + height):
                        cell = (column, row)
                        assert cell not in occupied, f"{label} overlaps {occupied[cell]}"
                        occupied[cell] = label

    def test_all_panels_have_titles(self, loaded_dashboards, dashboard_files):
        for dash, f in zip(loaded_dashboards, dashboard_files):
            for panel in dash["panels"]:
                if panel.get("type") != "row":
                    assert panel.get("title"), f"{f.name} panel id={panel.get('id')} has no title"

    def test_all_panels_have_ids(self, loaded_dashboards, dashboard_files):
        for dash, f in zip(loaded_dashboards, dashboard_files):
            ids = []
            for panel in dash["panels"]:
                assert "id" in panel, f"{f.name} has panel without id"
                ids.append(panel["id"])
            assert len(ids) == len(set(ids)), f"{f.name} has duplicate panel IDs"

    def test_panel_count(self, loaded_dashboards):
        """Each dashboard should have a minimum number of panels."""
        minimums = {
            "oura-overview": 8,
            "oura-sleep": 12,
            "oura-readiness": 6,
            "oura-activity": 8,
            "oura-body": 8,
            "oura-heart-rate": 7,
            "oura-context": 7,
            "oura-ring": 8,
        }
        for dash in loaded_dashboards:
            uid = dash["uid"]
            count = len(dash["panels"])
            if uid in minimums:
                assert count >= minimums[uid], f"{uid} has {count} panels, expected at least {minimums[uid]}"


@pytest.fixture
def dashboard_connection():
    """Run dashboard SQL against temporary tables, never the stored user data."""
    database_url = os.getenv("TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("Set TEST_DATABASE_URL to run dashboard SQL regressions")
    sqlalchemy = pytest.importorskip("sqlalchemy")
    engine = sqlalchemy.create_engine(database_url)
    try:
        with engine.connect() as connection, connection.begin():
            yield connection
    finally:
        engine.dispose()


def dashboard_sql(loaded_dashboards, uid, panel_id, start="2026-10-01", end="2026-10-02", display_timezone="UTC"):
    dashboard = next(d for d in loaded_dashboards if d["uid"] == uid)
    panel = next(p for p in dashboard["panels"] if p["id"] == panel_id)
    return interpolate_dashboard_sql(panel["targets"][0]["rawSql"], start, end, display_timezone)


def interpolate_dashboard_sql(sql, start, end, display_timezone):
    zone = ZoneInfo(display_timezone)
    start_instant = datetime.combine(datetime.fromisoformat(start).date(), time.min, zone).astimezone(timezone.utc)
    end_instant = datetime.combine(datetime.fromisoformat(end).date(), time.max, zone).astimezone(timezone.utc)
    sql = sql.replace("$__timeFrom()", f"'{start_instant.isoformat()}'")
    sql = sql.replace("$__timeTo()", f"'{end_instant.isoformat()}'")
    sql = sql.replace("${__from}", str(int(start_instant.timestamp() * 1000)))
    sql = sql.replace("${__to}", str(int(end_instant.timestamp() * 1000)))
    sql = sql.replace("$__timezone", display_timezone)
    sql = sql.replace("$__url_time_range", "from=now-7d&to=now")
    return re.sub(
        r"\$__timeFilter\(([^)]+)\)",
        lambda match: f"{match[1]} BETWEEN '{start_instant.isoformat()}' AND '{end_instant.isoformat()}'",
        sql,
    )


@pytest.mark.parametrize(
    ("uid", "number", "table", "metric", "days"),
    [
        ("oura-overview", 10, "daily_activity", "steps", 30),
        ("oura-activity", 5, "daily_activity", "steps", 30),
        ("oura-readiness", 3, "daily_readiness", "score", 7),
    ],
)
@pytest.mark.parametrize(
    ("end", "zone"),
    [
        (date(2026, 3, 10), "America/Toronto"),
        (date(2026, 11, 3), "America/Toronto"),
        (date(2027, 1, 1), "Pacific/Kiritimati"),
    ],
)
def test_fixed_windows_count_local_dates_including_the_end_date(
    dashboard_connection, loaded_dashboards, uid, number, table, metric, days, end, zone
):
    # Grafana's relative range starts N days ago. Including both endpoints
    # unchanged would return N + 1 calendar dates when today has a reading.
    start = end - timedelta(days=days)
    dashboard_connection.exec_driver_sql(f"CREATE TEMP TABLE {table} (day date, {metric} int) ON COMMIT DROP")
    dashboard_connection.exec_driver_sql(
        f"INSERT INTO {table} SELECT DATE '{start}' + i, i FROM generate_series(0, {days + 1}) AS i"
    )
    sql = dashboard_sql(loaded_dashboards, uid, number, start.isoformat(), end.isoformat(), zone)
    rows = dashboard_connection.exec_driver_sql(sql).all()
    assert [(date.fromisoformat(when), value) for when, value in rows] == [
        (start + timedelta(days=i), i) for i in range(1, days + 1)
    ]
    # A narrower absolute range should stay narrow. If the end date is
    # missing, do not pull in another date to fill its place.
    yesterday = end - timedelta(days=1)
    short = dashboard_sql(loaded_dashboards, uid, number, yesterday.isoformat(), end.isoformat(), zone)
    assert [row[1] for row in dashboard_connection.exec_driver_sql(short)] == [days - 1, days]
    dashboard_connection.exec_driver_sql(f"DELETE FROM {table} WHERE day = DATE '{end}'")
    assert [row[1] for row in dashboard_connection.exec_driver_sql(sql)] == list(range(1, days))


@pytest.mark.parametrize(("uid", "number"), [("oura-overview", 10), ("oura-activity", 5), ("oura-readiness", 3)])
@pytest.mark.parametrize(
    ("zone", "today", "end", "expected"),
    [
        # Same instant on the server, a different day at each end of the Pacific.
        ("Pacific/Kiritimati", "2027-01-01 02:00+00", "2026-12-31", "1d"),
        ("America/Toronto", "2027-01-01 02:00+00", "2026-12-31", "0d"),
        ("America/Toronto", "2027-01-20 12:00+00", "2026-12-31", "20d"),
        ("America/Toronto", "2026-03-09 04:30+00", "2026-03-07", "2d"),
        ("America/Toronto", "2026-11-02 04:30+00", "2026-10-31", "1d"),
        ("Europe/Paris", "2027-01-20 12:00+00", "2027-01-31", "0d+11d"),
    ],
)
def test_relative_windows_end_on_the_selected_local_date(
    dashboard_connection, loaded_dashboards, uid, number, zone, today, end, expected
):
    board = next(d for d in loaded_dashboards if d["uid"] == uid)
    panel = next(p for p in board["panels"] if p["id"] == number)
    assert panel["timeShift"] == "$calendar_shift"
    variable = next(v for v in board["templating"]["list"] if v["name"] == "calendar_shift")
    assert variable["refresh"] == 2 and variable["skipUrlSync"] is True
    query = variable["query"].replace("statement_timestamp()", f"'{today}'::timestamptz")
    for selection, shift in (("from=now-1M/M&to=now-1M/M", expected), ("from=123&to=456", "0d")):
        sql = interpolate_dashboard_sql(query.replace("$__url_time_range", selection), end, end, zone)
        assert dashboard_connection.exec_driver_sql(sql).scalar_one() == shift


@pytest.mark.parametrize(
    ("number", "table", "field", "values", "average", "count"),
    [
        (17, "daily_sleep", "score", (65, 85), 75, 2),
        (18, "daily_readiness", "score", (70, None), 70, 1),
        (19, "daily_activity", "steps", (0, 6000), 3000, 2),
        (20, "sleep_primary", "average_hrv", (0, 37), 37, 1),
    ],
)
@pytest.mark.parametrize("zone", ["Pacific/Kiritimati", "America/Toronto", "UTC"])
def test_grafana_weeks_show_the_monday_and_actual_coverage_across_new_year(
    dashboard_connection, loaded_dashboards, number, table, field, values, average, count, zone
):
    conn = dashboard_connection
    conn.exec_driver_sql(f"CREATE TEMP TABLE {table} (day date, {field} int) ON COMMIT DROP")
    first, second = ("NULL" if v is None else str(v) for v in values)
    conn.exec_driver_sql(
        f"INSERT INTO {table} VALUES ('2026-12-30', 98), ('2026-12-31', {first}), ('2027-01-01', {second}), "
        "('2027-01-11', 45), ('2027-01-12', 68)"
    )

    def weeks(start, end):
        sql = dashboard_sql(loaded_dashboards, "oura-overview", number, start, end, zone)
        sql = sql.replace("now()", "'2027-02-28 00:00+00'::timestamptz")
        return conn.exec_driver_sql(sql).all()

    assert weeks("2026-12-31", "2027-01-11") == [
        (f"2026-12-28 · {count}/7", average),
        ("2027-01-04 · 0/7", None),
        ("2027-01-11 · 1/7", 45),
    ]
    assert weeks("2027-01-01", "2027-01-01") == ([("2026-12-28 · 1/7", values[1])] if values[1] is not None else [])
    assert weeks("2027-01-04", "2027-01-10") == []


def test_grafana_distinguishes_absent_measurements_from_zeros(loaded_dashboards):
    boards = {d["uid"]: {p["id"]: p for p in d["panels"]} for d in loaded_dashboards}
    overview, body = boards["oura-overview"], boards["oura-body"]
    assert overview[8]["type"] == "xychart"
    assert body[7]["type"] == "barchart" and body[7]["options"]["stacking"] == "none"
    for panel in (overview[8], body[7]):
        assert panel["fieldConfig"]["defaults"]["min"] == 0
    for panel in (overview[13], body[3]):
        defaults = panel["fieldConfig"]["defaults"]
        assert defaults.get("min", 0) == 0 and defaults["max"] == 100
        assert defaults["custom"]["showPoints"] == "always"
    for panel in (body[10], body[17]):
        assert any(t["id"] == "filterFieldsByName" for t in panel["transformations"])
    overrides = boards["oura-readiness"][6]["fieldConfig"]["overrides"]
    moving = next(o for o in overrides if o["matcher"]["options"] == "7d Avg")
    assert {"id": "custom.show", "value": "points+lines"} in moving["properties"]
    for panel in (overview[10], boards["oura-activity"][5]):
        assert panel["options"]["xField"] == "Oura day"
        assert panel["targets"][0]["format"] == "table"
    scores = overview[7]["fieldConfig"]["defaults"]["thresholds"]["steps"]
    assert [s["value"] for s in scores] == [None, 60, 80]


def test_grafana_stress_cards_identify_their_own_dates(dashboard_connection, loaded_dashboards):
    conn = dashboard_connection
    conn.exec_driver_sql("""
        CREATE TEMP TABLE daily_stress (day date, day_summary text, stress_high int, recovery_high int) ON COMMIT DROP;
        INSERT INTO daily_stress VALUES
            ('2026-12-30', 'restored', NULL, NULL), ('2026-12-31', NULL, 0, NULL),
            ('2027-01-01', '', NULL, 3600), ('2027-01-02', 'normal', 5400, 1800);
    """)

    def read(board, number):
        sql = dashboard_sql(loaded_dashboards, board, number, "2027-01-01", "2027-01-01", "America/Toronto")
        return conn.exec_driver_sql(sql).all()

    assert read("oura-body", 4) == read("oura-overview", 5) == [(1, "2026-12-30")]
    assert read("oura-body", 5) == [(0, "2026-12-31")]
    assert read("oura-body", 6) == [("Stress · 2027-01-01", None), ("Recovery · 2027-01-01", 3600)]


SNAPSHOT_TABLES = {
    "daily_sleep": "contributors_deep_sleep contributors_efficiency contributors_latency contributors_rem_sleep "
    "contributors_restfulness contributors_timing contributors_total_sleep",
    "daily_readiness": "contributors_activity_balance contributors_body_temperature contributors_hrv_balance "
    "contributors_previous_day_activity contributors_previous_night contributors_recovery_index "
    "contributors_resting_heart_rate contributors_sleep_balance contributors_sleep_regularity",
    "daily_activity": "equivalent_walking_distance high_activity_time medium_activity_time low_activity_time "
    "sedentary_time resting_time contributors_meet_daily_targets contributors_move_every_hour "
    "contributors_recovery_time contributors_stay_active contributors_training_frequency contributors_training_volume",
    "daily_stress": "stress_high recovery_high",
    "daily_resilience": "contributors_sleep_recovery contributors_daytime_recovery contributors_stress",
    "daily_cardiovascular_age": "vascular_age",
}


@pytest.mark.parametrize("hourly", [85, 72, 0])
def test_grafana_move_every_hour_uses_the_last_group_of_contributors(dashboard_connection, loaded_dashboards, hourly):
    from oura_ingest.endpoints.activity import _transform

    db = dashboard_connection
    db.exec_driver_sql("CREATE TEMP TABLE daily_activity (LIKE public.daily_activity INCLUDING ALL) ON COMMIT DROP")
    for day, factors in (
        ("2026-07-06", {"recovery_time": 98}),
        ("2026-07-07", {"move_every_hour": hourly}),
        ("2026-07-08", None),
        ("2026-07-09", {"move_every_hour": 100}),
    ):
        row = _transform({"day": day, "contributors": factors})
        db.exec_driver_sql(
            "INSERT INTO daily_activity (day, contributors_move_every_hour, contributors_recovery_time) "
            "VALUES (%s, %s, %s)",
            (row["day"], row["contributors_move_every_hour"], row["contributors_recovery_time"]),
        )
    sql = dashboard_sql(loaded_dashboards, "oura-activity", 12, "2026-07-07", "2026-07-08", "America/Toronto")
    result = db.exec_driver_sql(sql).mappings().one()
    assert result["Move Every Hour"] == hourly
    assert result["Recovery Time"] is None


@pytest.mark.parametrize(
    ("uid", "panel_id", "table"),
    [
        ("oura-overview", 9, "daily_sleep"),
        ("oura-readiness", 4, "daily_readiness"),
        ("oura-activity", 4, "daily_activity"),
        ("oura-activity", 6, "daily_activity"),
        ("oura-activity", 8, "daily_activity"),
        ("oura-activity", 12, "daily_activity"),
        ("oura-body", 6, "daily_stress"),
        ("oura-body", 8, "daily_resilience"),
        ("oura-body", 9, "daily_resilience"),
        ("oura-body", 11, "daily_cardiovascular_age"),
    ],
)
@pytest.mark.parametrize("display_timezone", ["UTC", "America/Toronto", "Asia/Tokyo"])
def test_historical_snapshot_does_not_use_future_records(
    dashboard_connection, loaded_dashboards, uid, panel_id, table, display_timezone
):
    columns = SNAPSHOT_TABLES[table].split()
    definitions = ", ".join(f"{column} integer" for column in columns)
    if table == "daily_resilience":
        definitions += ", level text"
    dashboard_connection.exec_driver_sql(f"CREATE TEMP TABLE {table} (day date, {definitions}) ON COMMIT DROP")
    for day, value, level in [("2026-10-02", 1000, "adequate"), ("2026-10-03", 9000, "exceptional")]:
        values = ", ".join([str(value)] * len(columns))
        if table == "daily_resilience":
            values += f", '{level}'"
        dashboard_connection.exec_driver_sql(f"INSERT INTO {table} VALUES ('{day}', {values})")

    sql = dashboard_sql(loaded_dashboards, uid, panel_id, display_timezone=display_timezone)
    with_future_records = dashboard_connection.exec_driver_sql(sql).all()
    dashboard_connection.exec_driver_sql(f"DELETE FROM {table} WHERE day > '2026-10-02'")
    historical_records_only = dashboard_connection.exec_driver_sql(sql).all()

    assert historical_records_only
    assert with_future_records == historical_records_only


def test_nightly_hrv_requires_a_positive_reading_in_both_dashboards(dashboard_connection, loaded_dashboards):
    dashboard_connection.exec_driver_sql("""
        CREATE TEMP TABLE sleep (day date, average_hrv real, type text DEFAULT 'long_sleep',
                                 total_sleep int DEFAULT 28000, id text) ON COMMIT DROP;
        INSERT INTO sleep (day, average_hrv) VALUES
            ('2026-09-30', 58), ('2026-10-01', 0), ('2026-10-02', -1), ('2026-10-03', 42);
        CREATE TEMP VIEW sleep_primary AS SELECT * FROM sleep;
        CREATE TEMP TABLE daily_readiness (day date, score int) ON COMMIT DROP;
        INSERT INTO daily_readiness VALUES ('2026-10-01', 70), ('2026-10-02', 75), ('2026-10-03', 80);
    """)

    def rows(uid, panel):
        sql = dashboard_sql(loaded_dashboards, uid, panel, "2026-09-30", "2026-10-03")
        return dashboard_connection.exec_driver_sql(sql.replace("$night", "2026-10-01")).all()

    assert rows("oura-sleep", 3) == [(None,)]
    assert [(metric, value, *details) for _, metric, value, day, *details in rows("oura-sleep", 12)] == [
        ("7d Avg", 58, "58.0 ms", "58.0 ms"),
        ("HRV · gaps", 58, "58.0 ms", "58.0 ms"),
        ("7d Avg", 58, "Missing", "58.0 ms"),
        ("7d Avg", 58, "Missing", "58.0 ms"),
        ("7d Avg", 50, "42.0 ms", "50.0 ms"),
        ("HRV · gaps", 42, "42.0 ms", "50.0 ms"),
    ]
    assert [row[1:] for row in rows("oura-overview", 15)] == [(None, None), (58, 70), (None, 75), (None, 80)]
    assert [row[1] for row in rows("oura-overview", 20)] == [50]


def test_primary_sleep_panels_ignore_missing_duration_when_measured(dashboard_connection, loaded_dashboards):
    dashboard_connection.exec_driver_sql("""
        CREATE TEMP TABLE sleep (
            day date, type text, total_sleep int, efficiency int, average_hrv real, lowest_heart_rate int,
            latency int, average_breath real, deep_sleep int, light_sleep int, rem_sleep int, awake_time int,
            bedtime_start timestamptz, sleep_phase_5_min text, heart_rate jsonb, hrv jsonb,
            sleep_phase_30_sec text, bedtime_end timestamptz, id text DEFAULT 'b'
        ) ON COMMIT DROP;
        INSERT INTO sleep VALUES (
            '2026-10-01', 'long_sleep', 25000, 90, 72, 50, 600, 15, 7200, 14000, 3800, 900,
            '2026-09-30 23:00+00', '1', '{"items":[50]}', '{"items":[72]}'
        );
    """)
    dashboard_connection.exec_driver_sql("UPDATE sleep SET id = 'a'")
    panels = {"oura-overview": {8}, "oura-sleep": {*range(1, 15), 16, 17}}
    queries = {}
    for dashboard in loaded_dashboards:
        for panel in dashboard["panels"]:
            if panel["id"] not in panels.get(dashboard["uid"], ()):
                continue
            for target in panel["targets"]:
                sql = interpolate_dashboard_sql(target["rawSql"], "2026-10-01", "2026-10-01", "UTC")
                queries[panel["title"], target["refId"]] = sql.replace("$night", "2026-10-01")

    def results(sql):
        return dashboard_connection.exec_driver_sql(sql, execution_options={"no_parameters": True}).all()

    expected = {key: results(sql) for key, sql in queries.items()}
    assert len(expected) == 20 and all(expected.values())
    assert expected["Total Sleep", "A"] == [(25000,)]
    dashboard_connection.exec_driver_sql("INSERT INTO sleep (day, type) VALUES ('2026-10-01', 'long_sleep')")
    # Put an equally long session before the selected one in physical order.
    dashboard_connection.exec_driver_sql("""
        INSERT INTO sleep (day, type, total_sleep, average_hrv) VALUES ('2026-10-01', 'long_sleep', 25000, 44);
        UPDATE sleep SET id = 'a' WHERE id = 'a';
    """)
    for key, sql in queries.items():
        assert results(sql) == expected[key], key


@pytest.mark.parametrize(
    ("uid", "panel_id", "table", "column", "scale"),
    [
        ("oura-sleep", 12, "sleep", "average_hrv", 1),
        ("oura-sleep", 16, "sleep", "latency", 60),
        ("oura-readiness", 6, "daily_readiness", "score", 1),
    ],
)
def test_seven_day_average_uses_calendar_days_and_preceding_history(
    dashboard_connection, loaded_dashboards, uid, panel_id, table, column, scale
):
    extra_columns = (
        ", id text, type text DEFAULT 'long_sleep', total_sleep integer DEFAULT 28800" if table == "sleep" else ""
    )
    dashboard_connection.exec_driver_sql(
        f"CREATE TEMP TABLE {table} (day date, {column} integer{extra_columns}) ON COMMIT DROP"
    )
    for day, value in [("2026-09-01", 10), ("2026-09-26", 20), ("2026-09-30", 80), ("2026-10-01", 100)]:
        dashboard_connection.exec_driver_sql(f"INSERT INTO {table} (day, {column}) VALUES ('{day}', {value * scale})")

    # Changing the displayed range must not change the average for the same day.
    for start in ["2026-10-01", "2026-09-01"]:
        rows = dashboard_connection.exec_driver_sql(dashboard_sql(loaded_dashboards, uid, panel_id, start=start)).all()
        latest = {row[1].split(" ·")[0]: row for row in rows if row[3] == "2026-10-01"}
        assert len(latest) == 2
        assert float(latest["7d Avg"][2]) == pytest.approx((20 + 80 + 100) / 3)
        assert latest["7d Avg"][-1].split()[0] == "66.7"
        assert {row[2] for key, row in latest.items() if key != "7d Avg"} == {100}


@pytest.mark.parametrize("display_timezone", ["UTC", "America/Toronto", "Asia/Tokyo"])
@pytest.mark.parametrize("session_timezone", ["UTC", "Pacific/Auckland"])
def test_daily_bars_use_selected_civil_dates_independent_of_session_zone(
    dashboard_connection, loaded_dashboards, display_timezone, session_timezone
):
    dashboard_connection.exec_driver_sql(f"SET LOCAL TIME ZONE '{session_timezone}'")
    dashboard_connection.exec_driver_sql("CREATE TEMP TABLE daily_readiness (day date, score integer) ON COMMIT DROP")
    dashboard_connection.exec_driver_sql(
        "INSERT INTO daily_readiness VALUES "
        "('2026-09-30', 30), ('2026-10-01', 60), ('2026-10-02', 80), ('2026-10-03', 90)"
    )
    sql = dashboard_sql(loaded_dashboards, "oura-readiness", 3, display_timezone=display_timezone)
    rows = dashboard_connection.exec_driver_sql(sql).all()

    assert [row[1] for row in rows] == [60, 80]
    assert [row[0] for row in rows] == ["2026-10-01", "2026-10-02"]


@pytest.mark.parametrize(
    ("uid", "number", "table", "column", "values", "expected"),
    [
        (
            "oura-activity",
            17,
            "workout",
            "activity",
            ("brisk_walk", "Brisk Walk", "run", "run"),
            {"Brisk Walk", "Run", "Unknown"},
        ),
        (
            "oura-context",
            4,
            "session",
            "type",
            ("meditation", "meditation", "breathing", "breathing"),
            {"meditation", "breathing", "unknown"},
        ),
    ],
)
def test_equal_counts_keep_distinct_named_slices(
    dashboard_connection, loaded_dashboards, uid, number, table, column, values, expected
):
    # Give Grafana one field per label. A single numeric field can give
    # multiple rows with the same count an identical pie slice color.
    dash = next(d for d in loaded_dashboards if d["uid"] == uid)
    panel = next(p for p in dash["panels"] if p["id"] == number)
    assert panel["transformations"][0]["id"] == "rowsToFields"
    assert panel["options"]["reduceOptions"]["values"] is False
    dashboard_connection.exec_driver_sql(f"CREATE TEMP TABLE {table} (day date, {column} text) ON COMMIT DROP")
    dashboard_connection.exec_driver_sql(
        f"INSERT INTO {table} VALUES ('2026-10-01', %s)", [(value,) for value in (*values, None, "")]
    )
    rows = dashboard_connection.exec_driver_sql(dashboard_sql(loaded_dashboards, uid, number)).all()
    assert sorted(rows) == sorted((label, 2) for label in expected)


def test_cardio_algorithm_covers_only_reported_days_in_local_time(dashboard_connection, loaded_dashboards):
    dashboard_connection.exec_driver_sql(
        "CREATE TEMP TABLE daily_cardiovascular_age (LIKE public.daily_cardiovascular_age) ON COMMIT DROP"
    )
    dashboard_connection.exec_driver_sql(
        "INSERT INTO daily_cardiovascular_age (day, vascular_age, pulse_wave_velocity, algorithm_version) VALUES "
        "('2026-10-30', 38, 6.5, 'v1'), ('2026-10-31', 39, NULL, NULL), ('2026-11-01', 40, NULL, 'v1'), "
        "('2026-11-02', NULL, NULL, 'v2'), ('2026-11-04', NULL, 6.7, 'v2'), ('2026-11-05', 41, 6.8, 'v2')"
    )
    zone = ZoneInfo("America/Toronto")
    sql = dashboard_sql(loaded_dashboards, "oura-body", 17, "2026-10-31", "2026-11-04", zone.key)
    rows = dashboard_connection.exec_driver_sql(sql).all()
    assert rows == [
        (datetime(2026, 10, 31, tzinfo=zone), datetime(2026, 11, 1, tzinfo=zone), "unknown"),
        (datetime(2026, 11, 1, tzinfo=zone), datetime(2026, 11, 2, tzinfo=zone), "v1"),
        (datetime(2026, 11, 4, tzinfo=zone), datetime(2026, 11, 5, tzinfo=zone), "v2"),
    ]


@pytest.mark.parametrize(("uid", "panel_id"), [("oura-body", 11), ("oura-overview", 12)])
def test_cardio_age_uses_the_latest_available_age_before_cutoff(dashboard_connection, loaded_dashboards, uid, panel_id):
    dashboard_connection.exec_driver_sql(
        "CREATE TEMP TABLE daily_cardiovascular_age (LIKE public.daily_cardiovascular_age) ON COMMIT DROP"
    )
    dashboard_connection.exec_driver_sql(
        "INSERT INTO daily_cardiovascular_age (day, vascular_age, pulse_wave_velocity) VALUES "
        "('2026-09-30', 32, NULL), ('2026-10-02', NULL, 6.75), ('2026-10-03', 38, 6.2)"
    )
    sql = dashboard_sql(loaded_dashboards, uid, panel_id, display_timezone="America/Toronto")
    assert dashboard_connection.exec_driver_sql(sql).scalar_one() == 32


def test_pulse_wave_velocity_only_plots_measured_local_dates(dashboard_connection, loaded_dashboards):
    dashboard_connection.exec_driver_sql(
        "CREATE TEMP TABLE daily_cardiovascular_age (LIKE public.daily_cardiovascular_age) ON COMMIT DROP"
    )
    dashboard_connection.exec_driver_sql(
        "INSERT INTO daily_cardiovascular_age (day, vascular_age, pulse_wave_velocity) VALUES "
        "('2026-09-30', 32, 6.1), ('2026-10-01', NULL, 6.75), ('2026-10-02', 31, NULL), ('2026-10-03', 32, 6.2)"
    )
    sql = dashboard_sql(loaded_dashboards, "oura-body", 16, display_timezone="Asia/Tokyo")
    assert dashboard_connection.exec_driver_sql(sql).all() == [
        (datetime(2026, 10, 1, 12, tzinfo=ZoneInfo("Asia/Tokyo")), 6.75, "PWV", "2026-10-01"),
    ]


@pytest.mark.parametrize("display_timezone", ["UTC", "America/Toronto", "Asia/Tokyo"])
def test_context_counts_only_the_selected_civil_days(dashboard_connection, loaded_dashboards, display_timezone):
    dashboard_connection.exec_driver_sql("CREATE TEMP TABLE session (day date) ON COMMIT DROP")
    dashboard_connection.exec_driver_sql(
        "INSERT INTO session VALUES ('2026-09-30'), ('2026-10-01'), ('2026-10-02'), ('2026-10-03')"
    )
    sql = dashboard_sql(loaded_dashboards, "oura-context", 1, display_timezone=display_timezone)
    assert dashboard_connection.exec_driver_sql(sql).scalar_one() == 2


@pytest.mark.parametrize("display_timezone", ["UTC", "America/Toronto", "Asia/Tokyo"])
def test_night_selector_uses_the_dashboard_timezone(dashboard_connection, loaded_dashboards, display_timezone):
    dashboard_connection.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    dashboard_connection.exec_driver_sql(
        "INSERT INTO sleep (id, day, type) SELECT d::text, DATE '2026-09-30' + d, 'long_sleep' "
        "FROM generate_series(0, 3) AS d"
    )
    dashboard = next(d for d in loaded_dashboards if d["uid"] == "oura-sleep")
    variables = {v["name"]: v["query"] for v in dashboard["templating"]["list"]}
    sql = interpolate_dashboard_sql(variables["night"], "2026-10-01", "2026-10-02", display_timezone)
    assert dashboard_connection.exec_driver_sql(sql).scalars().all() == ["2026-10-02", "2026-10-01"]
    shift_sql = interpolate_dashboard_sql(variables["night_shift"], "2026-10-01", "2026-10-02", display_timezone)
    # Freeze the server clock at 23:59:59 local, just before the next midnight.
    end = datetime(2026, 10, 2, 23, 59, 59, tzinfo=ZoneInfo(display_timezone))
    shift_sql = shift_sql.replace("statement_timestamp()", f"'{end.isoformat()}'::timestamptz")
    assert dashboard_connection.exec_driver_sql(shift_sql.replace("$night", "2026-10-01")).scalar_one() == "23h-59m-59s"


@pytest.mark.parametrize("item", [1, 2, 3, 4, 5, 6, 7, 9, 10, 11, "night_span", "night_shift"])
def test_no_main_night_is_an_empty_selection(dashboard_connection, loaded_dashboards, item):
    db = dashboard_connection
    db.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    db.exec_driver_sql("INSERT INTO sleep (id, day, type) VALUES ('nap', '2026-10-01', 'late_nap')")
    if isinstance(item, str):
        dashboard = next(d for d in loaded_dashboards if d["uid"] == "oura-sleep")
        query = next(v["query"] for v in dashboard["templating"]["list"] if v["name"] == item)
        sql = interpolate_dashboard_sql(query, "2026-10-01", "2026-10-01", "UTC")
        expected = [("2d" if item == "night_span" else "0s",)]
    else:
        sql = dashboard_sql(loaded_dashboards, "oura-sleep", item)
        expected = []
    assert db.exec_driver_sql(sql.replace("$night", "")).all() == expected


@pytest.mark.parametrize(("panel", "field"), [(10, "heart_rate"), (11, "hrv")])
@pytest.mark.parametrize("stages", [None, "444", "zzz"])
def test_bounded_samples_without_usable_stages(dashboard_connection, loaded_dashboards, panel, field, stages):
    db = dashboard_connection
    db.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    bed = datetime(2027, 1, 1, 3, 10, tzinfo=timezone.utc)
    wake = bed + timedelta(hours=8)
    series = {"timestamp": (bed - timedelta(minutes=5)).isoformat(), "interval": 300, "items": [60] * 98}
    db.exec_driver_sql(
        f"INSERT INTO sleep (id, day, type, bedtime_start, bedtime_end, sleep_phase_30_sec, {field})"
        " VALUES ('a', '2027-01-01', 'long_sleep', %s, %s, %s, %s)",
        (bed, wake, stages, json.dumps(series)),
    )
    sql = dashboard_sql(loaded_dashboards, "oura-sleep", panel).replace("$night", "2027-01-01")
    assert db.exec_driver_sql(sql).all() == [((bed.timestamp() + i * 300) * 1000, 60) for i in range(96)]
    db.exec_driver_sql("UPDATE sleep SET bedtime_end = NULL")
    assert not db.exec_driver_sql(sql).all()


def test_relative_stage_zoom_is_independent_of_the_range_end(dashboard_connection, loaded_dashboards):
    db = dashboard_connection
    db.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    db.exec_driver_sql("""
        INSERT INTO sleep (id, day, type, bedtime_start, bedtime_end, sleep_phase_5_min)
        VALUES ('last', '2026-12-31', 'long_sleep', '2026-12-30 23:30+00', '2026-12-31 07:30+00', repeat('2', 96))
    """)
    dashboard = next(d for d in loaded_dashboards if d["uid"] == "oura-sleep")
    shift = next(v["query"] for v in dashboard["templating"]["list"] if v["name"] == "night_shift")
    clock = datetime(2027, 1, 3, 7, 55, tzinfo=timezone.utc)
    # Grafana applies the relative panel shift from now, even for 'Previous month'.
    for end in ("2026-12-31", "2027-01-02", "2027-01-03"):
        sql = interpolate_dashboard_sql(shift, "2026-12-01", end, "UTC").replace("$night", "2026-12-31")
        sql = sql.replace("statement_timestamp()", f"'{clock.isoformat()}'::timestamptz")
        actual = db.exec_driver_sql(sql).scalar_one()
        assert clock - _grafana_shift(actual) == datetime(2026, 12, 31, 7, 40, tzinfo=timezone.utc)


def test_fixed_dashboard_range_is_never_shifted_again(dashboard_connection, loaded_dashboards):
    db = dashboard_connection
    db.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    db.exec_driver_sql("""
        INSERT INTO sleep (id, day, type, bedtime_start, sleep_phase_5_min)
        VALUES ('a', '2026-12-31', 'long_sleep', '2026-12-30 23:30+00', repeat('1', 96))
    """)
    dashboard = next(d for d in loaded_dashboards if d["uid"] == "oura-sleep")
    shift = next(v["query"] for v in dashboard["templating"]["list"] if v["name"] == "night_shift")
    full = "from=2026-12-30T23:00:00Z&to=2026-12-31T11:00:00Z&timezone=UTC"
    sql = interpolate_dashboard_sql(shift.replace("$__url_time_range", full), "2026-12-30", "2026-12-31", "UTC")
    sql = sql.replace("statement_timestamp()", "'2027-01-03 07:55+00'::timestamptz")
    assert db.exec_driver_sql(sql.replace("$night", "2026-12-31")).scalar_one() == "0s"


def test_sparse_naps_keep_daily_spacing_without_filling_in_counts(dashboard_connection, loaded_dashboards):
    db = dashboard_connection
    db.exec_driver_sql("CREATE TEMP TABLE sleep (day date, type text) ON COMMIT DROP")
    sql = dashboard_sql(loaded_dashboards, "oura-sleep", 20, "2026-12-18", "2027-01-03", "America/Toronto")
    db.exec_driver_sql("INSERT INTO sleep VALUES ('2026-12-26', 'rest')")
    assert db.exec_driver_sql(sql).all() == []
    db.exec_driver_sql(
        "INSERT INTO sleep VALUES ('2026-12-18', 'late_nap'), ('2026-12-31', 'sleep'), ('2026-12-31', 'late_nap')"
    )
    rows = db.exec_driver_sql(sql).all()
    assert [date.fromisoformat(row[0]) for row in rows] == [date(2026, 12, 18) + timedelta(days=i) for i in range(17)]
    assert [value for _, value in rows] == [1, *([None] * 12), 2, None, None, None]


@pytest.mark.parametrize(
    ("end", "stamp", "bedtime", "advice"),
    [
        ("2026-12-30", "2025-06-03", "23:00 - 00:15", "Earlier Bedtime"),
        ("2026-12-31", "2026-12-31", "Improve Efficiency", "Improve Efficiency"),
        ("2027-01-01", "2027-01-01", "00:00 - 00:30", "Later Bedtime"),
    ],
)
def test_grafana_bedtime_advice_has_an_issue_date_and_needs_both_times_for_a_range(
    dashboard_connection, loaded_dashboards, end, stamp, bedtime, advice
):
    db = dashboard_connection
    db.exec_driver_sql("CREATE TEMP TABLE sleep_time (LIKE public.sleep_time) ON COMMIT DROP")
    db.exec_driver_sql("""
        INSERT INTO sleep_time (id, day, optimal_bedtime_start, optimal_bedtime_end, recommendation) VALUES
        ('a', '2025-06-03', -3600, 900, 'earlier_bedtime'),
        ('b', '2026-12-31', -4500, NULL, 'improve_efficiency'),
        ('c', '2027-01-01', 0, 1800, 'later_bedtime')
    """)
    for i, value in [(18, bedtime), (19, advice)]:
        sql = dashboard_sql(loaded_dashboards, "oura-sleep", i, "2026-12-28", end, "Pacific/Kiritimati")
        assert db.exec_driver_sql(sql).all() == [(stamp, value)]


def test_sleep_panels_distinguish_absences_and_show_the_whole_scale(loaded_dashboards):
    sleep = next(d for d in loaded_dashboards if d["uid"] == "oura-sleep")
    panels = {p["id"]: p for p in sleep["panels"]}
    assert panels[1]["fieldConfig"]["defaults"]["unit"] == "dthms"
    for number in (12, 16):
        overrides = panels[number]["fieldConfig"]["overrides"]
        avg = next(o["properties"] for o in overrides if o["matcher"]["options"] == "7d Avg")
        assert not any(p["id"] == "custom.showPoints" and p["value"] == "never" for p in avg)
    for number in (14, 20):
        assert panels[number]["fieldConfig"]["defaults"]["min"] == 0
    fields = panels[15]["fieldConfig"]["defaults"]
    missing = next(m["options"]["result"] for m in fields["mappings"] if m["options"].get("match") == "null")
    assert missing["text"] == "N/A"
    assert missing["color"] != fields["thresholds"]["steps"][0]["color"]
    for number in (18, 19):
        assert panels[number]["options"]["textMode"] == "value_and_name"
        assert panels[number]["transformations"][0]["id"] == "rowsToFields"


def test_nap_panel_counts_confirmed_naps_not_rejected_rest(dashboard_connection, loaded_dashboards):
    dashboard_connection.exec_driver_sql("CREATE TEMP TABLE sleep (day date, type text) ON COMMIT DROP")
    dashboard_connection.exec_driver_sql(
        "INSERT INTO sleep VALUES "
        "('2026-10-01', 'sleep'), ('2026-10-01', 'long_sleep'), ('2026-10-02', 'rest'), "
        "('2026-10-02', 'late_nap'), ('2026-10-02', 'deleted')"
    )
    sql = dashboard_sql(loaded_dashboards, "oura-sleep", 20, "2026-10-01", "2026-10-02", "America/Toronto")
    rows = dashboard_connection.exec_driver_sql(sql).all()

    assert sorted(date.fromisoformat(row[0]) for row in rows) == [date(2026, 10, 1), date(2026, 10, 2)]
    assert sorted(int(row[1]) for row in rows) == [1, 1]


@pytest.mark.parametrize(
    ("zone", "first", "last"),
    [
        ("America/Toronto", "2026-12-31T12:17:00.123-05:00", "2026-12-31T16:17:00-05:00"),
        ("Pacific/Kiritimati", "2027-01-01T03:12:00+14:00", "2027-01-01T03:55:00+14:00"),
        # Midnight rules can vary by tzdata release. Even a short window keeps its day.
        ("America/Havana", "2027-11-07T00:00:00-04:00", "2027-11-07T00:25:00-04:00"),
    ],
)
def test_daily_series_keep_their_date_and_stay_inside_a_partial_day(
    dashboard_connection, loaded_dashboards, zone, first, last
):
    db = dashboard_connection
    db.exec_driver_sql("SET LOCAL TIME ZONE 'Pacific/Pago_Pago'")
    start = datetime.fromisoformat(first)
    end = datetime.fromisoformat(last)
    day = start.date()
    # Real column types, with only enough data to return a point from each series.
    for table in (
        "sleep",
        "sleep_primary",
        "heartrate",
        "workout",
        "daily_activity",
        "daily_sleep",
        "daily_readiness",
        "daily_spo2",
        "daily_cardiovascular_age",
        "daily_vo2_max",
        "daily_resilience",
        "daily_stress",
    ):
        db.exec_driver_sql(f"CREATE TEMP TABLE {table} ON COMMIT DROP AS TABLE public.{table} WITH NO DATA")
    for table in ("daily_activity", "daily_sleep", "daily_readiness", "daily_spo2", "daily_vo2_max", "daily_stress"):
        db.exec_driver_sql(f"INSERT INTO {table} (day) VALUES (%s)", (day,))
    db.exec_driver_sql("INSERT INTO daily_resilience (day, level) VALUES (%s, 'solid')", (day,))
    db.exec_driver_sql("INSERT INTO daily_cardiovascular_age (day, vascular_age) VALUES (%s, 40)", (day,))
    db.exec_driver_sql("INSERT INTO heartrate (timestamp, bpm) VALUES (%s, 70)", (start + timedelta(minutes=1),))
    db.exec_driver_sql("INSERT INTO workout (day, calories) VALUES (%s, 150)", (day,))
    db.exec_driver_sql("INSERT INTO sleep_primary (day, average_hrv) VALUES (%s, 48)", (day - timedelta(days=1),))
    db.exec_driver_sql(
        """
        INSERT INTO sleep (day, type, total_sleep, deep_sleep, light_sleep, rem_sleep, awake_time) VALUES
        (%s, 'long_sleep', 25200, 3600, 16900, 4700, 300), (%s, 'sleep', 1200, NULL, NULL, NULL, NULL)
    """,
        (day, day),
    )
    db.exec_driver_sql("""
        UPDATE daily_spo2 SET spo2_percentage_average = 95;
        UPDATE daily_cardiovascular_age SET pulse_wave_velocity = 6.8;
        UPDATE daily_vo2_max SET vo2_max = 43;
        UPDATE daily_readiness SET score = 84, contributors_hrv_balance = 67, temperature_deviation = 0;
        UPDATE daily_activity SET steps = 0;
        UPDATE daily_sleep SET score = 71;
        UPDATE sleep SET average_hrv = 55, efficiency = 85, average_breath = 14, lowest_heart_rate = 48, latency = 0;
    """)
    checked = 0
    for dashboard in loaded_dashboards:
        for panel in dashboard["panels"]:
            if panel["type"] not in {"timeseries", "state-timeline", "barchart", "xychart"}:
                continue
            for query in panel["targets"]:
                sql = query["rawSql"]
                if panel["type"] == "xychart" and (
                    query["refId"] != "A" or dashboard["uid"] in {"oura-heart-rate", "oura-ring"}
                ):
                    continue  # Exclude axis bounds and sub-daily samples.
                if panel["type"] == "barchart" and query["format"] == "table" and not panel["options"].get("xField"):
                    continue  # Weekly categories are Monday labels, not instants.
                if "AT TIME ZONE" not in sql or "$night" in sql:
                    continue
                sql = sql.replace("$__timezone", zone)
                sql = sql.replace("$__timeFrom()", f"'{first}'").replace("$__timeTo()", f"'{last}'")
                sql = sql.replace("$__timeFilter(timestamp)", f"timestamp BETWEEN '{first}' AND '{last}'")
                label = (dashboard["uid"], panel["title"], query["refId"])
                rows = db.exec_driver_sql(sql, execution_options={"no_parameters": True}).mappings().all()
                assert rows, label
                if panel["type"] != "xychart":
                    assert len(rows) == 1, label
                if panel["type"] != "state-timeline":
                    # The date shown must come from the measurement, even on a short range.
                    assert {r["Oura day"] for r in rows} == {day.isoformat()}, label
                if panel["type"] == "barchart":
                    assert panel["options"]["xField"] == "Oura day", label
                else:
                    times = {r["time"] for r in rows}
                    assert len(times) == 1 and start <= times.pop() <= end, label
                checked += 1
    assert checked == 34


def test_pulse_cards_keep_fractional_means_and_label_empty_windows(loaded_dashboards):
    dashboard = next(d for d in loaded_dashboards if d["uid"] == "oura-heart-rate")
    fields = {panel["id"]: panel["fieldConfig"]["defaults"] for panel in dashboard["panels"]}
    for panel in (1, 2, 3, 4):
        assert fields[panel]["noValue"] == "No data"
    assert fields[2]["decimals"] == 1


@pytest.mark.parametrize("start_time", ["14:00", "23:30"])
@pytest.mark.parametrize(
    ("first", "zone"),
    [
        (date(2026, 12, 28), "America/Toronto"),
        (date(2026, 10, 31), "America/Toronto"),
        (date(2026, 3, 7), "America/Toronto"),
        (date(2026, 12, 31), "Pacific/Kiritimati"),
    ],
)
def test_daily_pulse_keeps_empty_local_dates_after_a_partial_day(
    dashboard_connection, loaded_dashboards, start_time, first, zone
):
    # A 36-hour break rule can join 23:30 on Monday to 00:00 on Wednesday.
    # The pulse range uses only the samples between the chosen instants.
    conn = dashboard_connection
    conn.exec_driver_sql("SET LOCAL TIME ZONE 'Europe/Paris'")
    conn.exec_driver_sql("CREATE TEMP TABLE heartrate (timestamp timestamptz, bpm integer) ON COMMIT DROP")
    clock = ZoneInfo(zone)
    start = datetime.combine(first, time.fromisoformat(start_time), clock)
    days = [first + timedelta(days=offset) for offset in range(5)]
    end = datetime.combine(days[-1], time(9), clock)
    dash = next(d for d in loaded_dashboards if d["uid"] == "oura-heart-rate")
    panel = next(p for p in dash["panels"] if p["id"] == 7)
    sql = panel["targets"][0]["rawSql"].replace("$__timezone", zone)
    sql = sql.replace("$__timeFrom()", f"'{start.isoformat()}'").replace("$__timeTo()", f"'{end.isoformat()}'")
    sql = sql.replace("$__timeFilter(timestamp)", f"timestamp BETWEEN '{start.isoformat()}' AND '{end.isoformat()}'")
    assert not conn.exec_driver_sql(sql).all()
    conn.exec_driver_sql(
        "INSERT INTO heartrate VALUES (%s, 120), (%s, 57), (%s, 73), (%s, 84), (%s, 129)",
        (
            start - timedelta(seconds=1),
            start,
            datetime.combine(days[2], time(8), clock),
            datetime.combine(days[2], time(9), clock),
            end + timedelta(seconds=1),
        ),
    )
    rows = conn.exec_driver_sql(sql).all()
    assert [date.fromisoformat(row[0]) for row in rows] == days
    assert rows[0][0] == start.date().isoformat()
    empty = (None, None, None)
    assert [row[1:] for row in rows] == [(57, 57, 57), empty, (73, 78.5, 84), empty, empty]
    assert panel["type"] == "barchart"
    assert panel["options"]["fullHighlight"] is True
    assert panel["options"]["tooltip"]["mode"] == "multi"
    assert panel["fieldConfig"]["defaults"]["min"] == 0


def test_daily_heart_rate_uses_the_dashboard_timezone(dashboard_connection, loaded_dashboards):
    dashboard_connection.exec_driver_sql("SET LOCAL TIME ZONE 'UTC'")
    dashboard_connection.exec_driver_sql(
        "CREATE TEMP TABLE heartrate (timestamp timestamptz, bpm integer) ON COMMIT DROP"
    )
    dashboard_connection.exec_driver_sql(
        "INSERT INTO heartrate VALUES ('2026-11-13 17:00:00+00', 80), ('2026-11-14 02:00:00+00', 40)"
    )
    sql = dashboard_sql(loaded_dashboards, "oura-heart-rate", 7, "2026-11-13", "2026-11-13", "America/Toronto")
    rows = dashboard_connection.exec_driver_sql(sql).all()

    assert len(rows) == 1
    assert date.fromisoformat(rows[0][0]) == date(2026, 11, 13)
    assert rows[0][1] == 40
    assert rows[0][3] == 80


@pytest.mark.parametrize("zone", ["America/Toronto", "Asia/Tokyo"])
@pytest.mark.parametrize(
    ("panel_id", "expected"),
    [(16, [None, 0, 300, 150, 0, None, 90, 42]), (18, [75, 35, None, None, 0, None, 30, 5])],
)
def test_workout_totals_keep_gaps_and_count_overlaps_once(
    dashboard_connection, loaded_dashboards, zone, panel_id, expected
):
    conn = dashboard_connection
    conn.exec_driver_sql("SET LOCAL TIME ZONE 'Pacific/Pago_Pago'")
    conn.exec_driver_sql(
        "CREATE TEMP TABLE workout (day date, start_datetime timestamptz, end_datetime timestamptz, calories real)"
        " ON COMMIT DROP"
    )
    conn.exec_driver_sql("""
        INSERT INTO workout VALUES
            ('2026-10-30', '2026-10-30 10:00Z', '2026-10-30 11:00Z', 999),
            ('2026-10-31', '2026-10-31 09:00Z', '2026-10-31 10:00Z', 100),
            ('2026-10-31', '2026-10-31 09:15Z', '2026-10-31 09:25Z', 25),
            ('2026-10-31', '2026-10-31 09:45Z', '2026-10-31 10:15Z', NULL),
            ('2026-11-01', '2026-11-01 01:50-04', '2026-11-01 01:10-05', 0),
            ('2026-11-01', '2026-11-01 01:10-05', '2026-11-01 01:25-05', 0),
            ('2026-11-02', '2026-11-02 09:00Z', '2026-11-02 10:00Z', 200),
            ('2026-11-02', '2026-11-02 11:00Z', NULL, 100),
            ('2026-11-03', '2026-11-03 11:00Z', '2026-11-03 10:00Z', 150),
            ('2026-11-04', '2026-11-04 09:00Z', '2026-11-04 09:00Z', 0),
            ('2026-11-05', NULL, '2026-11-05 14:00Z', NULL),
            ('2026-11-06', '2026-11-06 23:45Z', '2026-11-07 00:15Z', 90),
            ('2026-11-07', '2026-11-07 00:00Z', '2026-11-07 00:05Z', 42),
            ('2026-11-08', '2026-11-08 10:00Z', '2026-11-08 11:00Z', 999)
    """)
    dates = [(date(2026, 10, 31) + timedelta(days=i)).isoformat() for i in range(8)]
    sql = dashboard_sql(loaded_dashboards, "oura-activity", panel_id, "2026-10-31", "2026-11-07", zone)
    rows = conn.exec_driver_sql(sql).all()
    assert rows == list(zip(dates, expected, strict=True))


@pytest.mark.parametrize(("uid", "panel_id"), [("oura-activity", 5), ("oura-overview", 10)])
@pytest.mark.parametrize("zone", ["America/Toronto", "Asia/Tokyo"])
def test_steps_keep_empty_dates_between_measured_days(dashboard_connection, loaded_dashboards, uid, panel_id, zone):
    db = dashboard_connection
    db.exec_driver_sql("CREATE TEMP TABLE daily_activity (day date, steps int) ON COMMIT DROP")
    db.exec_driver_sql("INSERT INTO daily_activity VALUES ('2026-12-31', 0), ('2027-01-03', 9996), ('2027-01-04', 15)")
    sql = dashboard_sql(loaded_dashboards, uid, panel_id, "2026-12-31", "2027-01-03", zone)
    assert [(date.fromisoformat(t), steps) for t, steps in db.exec_driver_sql(sql)] == [
        (date(2026, 12, 31), 0),
        (date(2027, 1, 1), None),
        (date(2027, 1, 2), None),
        (date(2027, 1, 3), 9996),
    ]


@pytest.mark.parametrize(("panel_id", "value"), [(16, 428), (18, 45)])
@pytest.mark.parametrize(
    ("start", "zone"),
    [
        (date(2026, 12, 29), "America/Toronto"),
        (date(2026, 3, 1), "America/Toronto"),
        (date(2026, 10, 19), "Europe/Paris"),
    ],
)
def test_single_workout_has_one_slot_per_local_date(
    dashboard_connection, loaded_dashboards, panel_id, value, start, zone
):
    db = dashboard_connection
    db.exec_driver_sql("CREATE TEMP TABLE workout (LIKE public.workout) ON COMMIT DROP")
    dates = [start + timedelta(days=i) for i in range(30)]
    query = dashboard_sql(loaded_dashboards, "oura-activity", panel_id, str(start), str(dates[-1]), zone)
    assert not db.exec_driver_sql(query).all()
    instant = datetime.combine(dates[8], time(14, 30), ZoneInfo(zone))
    db.exec_driver_sql(
        "INSERT INTO workout (id, day, start_datetime, end_datetime, calories) VALUES ('ski', %s, %s, %s, 428)",
        (dates[8], instant, instant + timedelta(minutes=45)),
    )
    # Grafana derives a bar's width from adjacent timestamps, even when just one day has a workout.
    rows = db.exec_driver_sql(query).all()
    assert [(date.fromisoformat(t), v) for t, v in rows] == [(day, value if day == dates[8] else None) for day in dates]


@pytest.mark.parametrize(
    ("zone", "start"),
    [
        ("America/Toronto", date(2026, 3, 6)),
        ("America/Toronto", date(2026, 10, 30)),
        ("Asia/Tokyo", date(2026, 12, 30)),
    ],
)
def test_activity_bars_keep_a_slot_for_each_date_including_gaps(dashboard_connection, loaded_dashboards, zone, start):
    # In Grafana's time series a missing value can borrow a nearby day's
    # reading on hover. Category bars take both fields from the same row.
    panels = next(d for d in loaded_dashboards if d["uid"] == "oura-activity")["panels"]
    by_id = {p["id"]: p for p in panels}
    db = dashboard_connection
    db.exec_driver_sql("CREATE TEMP TABLE daily_activity (LIKE public.daily_activity) ON COMMIT DROP")
    days = [start + timedelta(days=i) for i in range(6)]
    db.exec_driver_sql(
        """
        INSERT INTO daily_activity (day, steps, average_met_minutes, score, active_calories, total_calories,
                                    equivalent_walking_distance, target_meters, target_calories)
        VALUES (%s, 0, 1, 0, 0, 1900, 0, 8000, 500), (%s, 9000, 2, 71, 502, 2530, 8010, NULL, 525)
        """,
        (days[1], days[4]),
    )
    for number, (first, second) in {
        7: ((1,), (2,)),
        9: ((0, 0), (502, 9000)),
        10: ((1900, 0), (2530, 502)),
        11: ((0,), (8.01,)),
        14: ((None,), (71,)),
        19: ((0, 500), (502, 525)),
        20: ((0, 0, 8000), (9000, 8010, None)),
    }.items():
        sql = dashboard_sql(loaded_dashboards, "oura-activity", number, str(start), str(days[-1]), zone)
        rows = db.exec_driver_sql(sql).all()
        assert [date.fromisoformat(row[0]) for row in rows] == days
        for i, row in enumerate(rows):
            expected = {1: first, 4: second}.get(i, (None,) * len(first))
            for value, expected_value in zip(row[1:], expected, strict=True):
                if expected_value is None:
                    assert value is None
                else:
                    assert float(value) == pytest.approx(expected_value)
    for number in (5, 7, 9, 10, 11, 14, 16, 18, 19, 20):
        panel = by_id[number]
        assert panel["type"] == "barchart"
        assert panel["fieldConfig"]["defaults"]["min"] == 0
        # A recorded zero has no height. Hovering its slot must still work.
        assert panel["options"]["fullHighlight"] is True


def test_activity_snapshot_dates_and_units(dashboard_connection, loaded_dashboards):
    db = dashboard_connection
    db.exec_driver_sql("CREATE TEMP TABLE daily_activity (LIKE public.daily_activity) ON COMMIT DROP")
    db.exec_driver_sql("""
        INSERT INTO daily_activity (day, steps, score, active_calories, total_calories, equivalent_walking_distance)
        VALUES ('2026-12-29', NULL, 88, 555, NULL, NULL), ('2026-12-31', 9996, 0, NULL, 2622, 9949),
               ('2027-01-08', 50, 67, 0, 1001, 10)
    """)
    panels = next(d for d in loaded_dashboards if d["uid"] == "oura-activity")["panels"]
    by_id = {p["id"]: p for p in panels}
    for number, expected, day in [
        (1, 555, "2026-12-29"),
        (2, 9996, "2026-12-31"),
        (3, 2622, "2026-12-31"),
        (4, 9.949, "2026-12-31"),
        (13, 88, "2026-12-29"),
    ]:
        sql = dashboard_sql(loaded_dashboards, "oura-activity", number, "2027-01-01", "2027-01-07", "America/Toronto")
        value, label = db.exec_driver_sql(sql).one()
        assert float(value) == pytest.approx(expected)
        assert label == day
        assert by_id[number]["type"] == "stat"
        assert by_id[number]["options"]["textMode"] == "value_and_name"
        assert by_id[number]["transformations"][0]["id"] == "rowsToFields"
    assert by_id[2]["fieldConfig"]["defaults"]["unit"] == "locale"
    assert by_id[4]["fieldConfig"]["defaults"]["decimals"] == 2
    assert by_id[11]["fieldConfig"]["defaults"]["min"] == 0


def test_context_tables_keep_dates_labels_and_unknown_durations(dashboard_connection, loaded_dashboards):
    db = dashboard_connection
    for name in ("session", "enhanced_tag", "tag", "rest_mode_period"):
        db.exec_driver_sql(f"CREATE TEMP TABLE {name} (LIKE public.{name}) ON COMMIT DROP")
    db.exec_driver_sql("""
        INSERT INTO session (id, day, start_datetime, end_datetime)
        SELECT i::text, '2027-01-01', t, t + (CASE WHEN i = 120 THEN -5 ELSE 5 END) * INTERVAL '1 minute'
        FROM generate_series(1, 120) i,
        LATERAL (SELECT TIMESTAMPTZ '2027-01-01 02:00-05' + i * INTERVAL '7 minutes') s(t);
        INSERT INTO enhanced_tag (id, start_day, custom_name, tag_type_code) VALUES
          ('a', '2027-01-01', ' ', 'tag_generic_alcohol'), ('b', '2027-01-02', 'Home', 'coffee');
        INSERT INTO rest_mode_period (id, start_day, end_day) VALUES ('a', '2026-12-29', '2027-01-05')
    """)

    def run(number):
        sql = dashboard_sql(loaded_dashboards, "oura-context", number, "2027-01-01", "2027-01-03", "America/Toronto")
        return db.exec_driver_sql(sql).mappings().all()

    sessions = run(5)
    assert len(sessions) == 120
    assert sessions[0]["Minutes"] is None
    assert sessions[1]["Minutes"] == 5
    tags = run(6)
    # These are the two columns visible before scrolling on a phone.
    assert list(tags[0].keys())[:2] == ["Oura day", "Label"]
    assert {(row["Oura day"], row["Label"]) for row in tags} == {
        ("2027-01-01", "tag_generic_alcohol"),
        ("2027-01-02", "Home"),
    }
    assert run(7)[0]["Days in range"] == 3


def test_workout_table_shows_the_local_date_across_new_year(dashboard_connection, loaded_dashboards):
    conn = dashboard_connection
    conn.exec_driver_sql("CREATE TEMP TABLE workout (LIKE public.workout) ON COMMIT DROP")
    conn.exec_driver_sql("""
        INSERT INTO workout (id, day, activity, start_datetime, end_datetime) VALUES
            ('travel', '2027-01-01', NULL, '2027-01-01 07:00+09', '2027-01-01 07:45+09'),
            ('midnight', '2027-01-01', '  ', '2027-01-01 23:40-05', '2027-01-02 00:15-05'),
            ('invalid', '2027-01-01', 'running', '2027-01-01 10:00-05', '2027-01-01 09:30-05')
    """)
    sql = dashboard_sql(loaded_dashboards, "oura-activity", 15, "2027-01-01", "2027-01-01", "America/Toronto")
    assert [(r[0], r[1], r[4], r[5], r[6]) for r in conn.exec_driver_sql(sql)] == [
        ("2027-01-01", "Unknown", 35, "23:40", "2027-01-02 00:15"),
        ("2027-01-01", "Running", None, "10:00", "09:30"),
        ("2027-01-01", "Unknown", 45, "2026-12-31 17:00", "2026-12-31 17:45"),
    ]
    counts = dashboard_sql(loaded_dashboards, "oura-activity", 17, "2027-01-01", "2027-01-01", "America/Toronto")
    assert dict(conn.exec_driver_sql(counts).all()) == {"Unknown": 2, "Running": 1}


def test_grafana_activity_mix_needs_all_five_durations_for_the_latest_day(dashboard_connection, loaded_dashboards):
    conn = dashboard_connection
    conn.exec_driver_sql("CREATE TEMP TABLE daily_activity (LIKE public.daily_activity) ON COMMIT DROP")
    conn.exec_driver_sql("""
        INSERT INTO daily_activity
            (day, high_activity_time, medium_activity_time, low_activity_time, sedentary_time, resting_time)
        VALUES ('2026-10-01', 3600, 0, 0, 0, 0), ('2026-10-02', 0, 3600, NULL, 3600, 0)
    """)
    mix = dashboard_sql(loaded_dashboards, "oura-activity", 6)
    bars = dashboard_sql(loaded_dashboards, "oura-activity", 8)
    assert conn.exec_driver_sql(bars).one()[:5] == (0, 1, None, 1, 0)
    assert conn.exec_driver_sql(mix).all() == []
    conn.exec_driver_sql("UPDATE daily_activity SET low_activity_time = 7200 WHERE day = '2026-10-02'")
    assert conn.exec_driver_sql(mix).one() == (0, 1, 2, 1, 0)


def test_grafana_distance_target_uses_metres_and_steps_have_their_own_axis(dashboard_connection, loaded_dashboards):
    dashboard = next(d for d in loaded_dashboards if d["uid"] == "oura-activity")
    panels = {p["id"]: p for p in dashboard["panels"]}
    for panel_id in (16, 18):
        assert panels[panel_id]["fieldConfig"]["defaults"]["min"] == 0
    assert panels[19]["fieldConfig"]["defaults"]["unit"] == "kcal"
    fields = panels[20]["fieldConfig"]
    assert fields["defaults"]["unit"] == "lengthm"
    steps = next(item for item in fields["overrides"] if item["matcher"] == {"id": "byName", "options": "Steps"})
    options = {entry["id"]: entry["value"] for entry in steps["properties"]}
    assert options["unit"] == "locale"
    assert options["decimals"] == 0
    assert options["custom.axisPlacement"] == "right"
    assert panels[20]["type"] == "barchart"

    conn = dashboard_connection
    conn.exec_driver_sql("CREATE TEMP TABLE daily_activity (LIKE public.daily_activity) ON COMMIT DROP")
    conn.exec_driver_sql(
        "INSERT INTO daily_activity (day, steps, equivalent_walking_distance, target_meters) "
        "VALUES ('2026-10-01', 9481, 7340, 8000), ('2026-10-02', 0, 0, NULL)"
    )
    readings = conn.exec_driver_sql(dashboard_sql(loaded_dashboards, "oura-activity", 20)).mappings().all()
    assert [(row["Steps"], row["Distance"], row["Distance target"]) for row in readings] == [
        (9481, 7340, 8000),
        (0, 0, None),
    ]


def test_workout_clock_uses_the_dashboard_timezone(dashboard_connection, loaded_dashboards):
    dashboard_connection.exec_driver_sql("SET LOCAL TIME ZONE 'UTC'")
    dashboard_connection.exec_driver_sql(
        "CREATE TEMP TABLE workout ("
        "day date, activity text, intensity text, calories numeric, "
        "start_datetime timestamptz, end_datetime timestamptz, source text"
        ") ON COMMIT DROP"
    )
    dashboard_connection.exec_driver_sql(
        "INSERT INTO workout VALUES ("
        "'2026-10-01', 'running', 'moderate', 100, "
        "'2026-10-01 22:00:00+00', '2026-10-01 22:30:00+00', 'manual')"
    )
    sql = dashboard_sql(loaded_dashboards, "oura-activity", 15, "2026-10-01", "2026-10-01", "America/Toronto")
    row = dashboard_connection.exec_driver_sql(sql).one()

    assert row[5] == "18:00"
    assert row[6] == "18:30"


def test_open_rest_mode_days_use_the_dashboard_timezone(dashboard_connection, loaded_dashboards):
    dashboard_connection.exec_driver_sql("SET LOCAL TIME ZONE 'Pacific/Kiritimati'")
    now = dashboard_connection.exec_driver_sql("SELECT CURRENT_TIMESTAMP").scalar_one()
    local_day = now.astimezone(ZoneInfo("Pacific/Pago_Pago")).date()
    session_day = now.astimezone(ZoneInfo("Pacific/Kiritimati")).date()
    assert session_day != local_day
    dashboard_connection.exec_driver_sql(
        "CREATE TEMP TABLE rest_mode_period ("
        "start_day date, end_day date, start_time timestamptz, end_time timestamptz, episodes jsonb"
        ") ON COMMIT DROP"
    )
    dashboard_connection.exec_driver_sql(
        "INSERT INTO rest_mode_period (start_day) VALUES (%s)",
        (local_day,),
    )
    day = local_day.isoformat()
    sql = dashboard_sql(loaded_dashboards, "oura-context", 7, day, day, "Pacific/Pago_Pago")
    row = dashboard_connection.exec_driver_sql(sql).one()

    assert int(row[2]) == 1


def test_tag_labels_are_plain_names(dashboard_connection, loaded_dashboards):
    dashboard_connection.exec_driver_sql(
        "CREATE TEMP TABLE tag (timestamp timestamptz, day date, tags jsonb, text text) ON COMMIT DROP"
    )
    dashboard_connection.exec_driver_sql(
        "CREATE TEMP TABLE enhanced_tag ("
        "start_time timestamptz, start_day date, end_day date, custom_name text, tag_type_code text, comment text"
        ") ON COMMIT DROP"
    )
    dashboard_connection.exec_driver_sql(
        "INSERT INTO tag VALUES ('2026-10-01 15:00:00+00', '2026-10-01', '[\"caffeine\", \"alcohol\"]', 'after lunch')"
    )
    sql = dashboard_sql(loaded_dashboards, "oura-context", 6, "2026-10-01", "2026-10-01", "America/Toronto")
    row = dashboard_connection.exec_driver_sql(sql).mappings().one()

    assert row["Label"] == "caffeine, alcohol"


def test_enhanced_tag_duration_overlaps_the_selected_days(dashboard_connection, loaded_dashboards):
    """A tag with an end day stays visible on every day it covers.

    end_day is the last day of a duration. NULL means the tag has no duration,
    so only its start day counts. An open rest-mode period is a different rule.
    """
    dashboard_connection.exec_driver_sql(
        "CREATE TEMP TABLE tag (timestamp timestamptz, day date, tags jsonb, text text) ON COMMIT DROP"
    )
    dashboard_connection.exec_driver_sql(
        "CREATE TEMP TABLE enhanced_tag ("
        "start_time timestamptz, start_day date, end_day date, "
        "custom_name text, tag_type_code text, comment text"
        ") ON COMMIT DROP"
    )
    dashboard_connection.exec_driver_sql(
        "INSERT INTO enhanced_tag "
        "(start_time, start_day, end_day, custom_name, tag_type_code, comment) VALUES "
        "('2026-09-28 12:00+00', '2026-09-28', '2026-10-02', 'illness', NULL, NULL), "
        "('2026-09-01 12:00+00', '2026-09-01', '2026-09-15', 'travel', NULL, NULL), "
        "('2026-10-01 12:00+00', '2026-10-01', NULL, 'caffeine', NULL, NULL), "
        "('2026-09-30 12:00+00', '2026-09-30', NULL, NULL, 'alcohol', NULL), "
        "('2026-10-02 12:00+00', '2026-10-02', '2026-10-05', 'sauna', NULL, NULL), "
        "('2026-10-03 12:00+00', '2026-10-03', '2026-10-04', 'late', NULL, NULL)"
    )
    listed = dashboard_sql(loaded_dashboards, "oura-context", 6, "2026-10-01", "2026-10-02", "America/Toronto")
    labels = {row["Label"] for row in dashboard_connection.exec_driver_sql(listed).mappings()}
    assert labels == {"illness", "caffeine", "sauna"}
    counted = dashboard_sql(loaded_dashboards, "oura-context", 2, "2026-10-01", "2026-10-02", "America/Toronto")
    assert int(dashboard_connection.exec_driver_sql(counted).scalar_one()) == 3


# Grafana 13.2.4 moment subtracts h/m/s as absolute milliseconds and d as a calendar day.
# A calendar day across a DST change does not land on the next local midnight. parseDateMath
# also rejects any token longer than 5 digits, so hours past 99999 are a second h token.
_ABSOLUTE_SHIFT = re.compile(
    r"(?:\d{1,5}h)(?:-\d{1,5}h)*(?:-\d{1,5}m)?(?:-\d{1,5}s)?"
    r"|\d{1,5}m(?:-\d{1,5}s)?"
    r"|\d{1,5}s"
)
_SHIFT_SECONDS = {"h": 3600, "m": 60, "s": 1}


def _grafana_shift(value: str) -> timedelta:
    text = str(value)
    assert _ABSOLUTE_SHIFT.fullmatch(text), text
    total = 0
    for amount, unit in re.findall(r"(\d{1,5})([hms])", text):
        total += int(amount) * _SHIFT_SECONDS[unit]
    return timedelta(seconds=total)


def _apply_absolute_shift(clock: datetime, shift: timedelta) -> datetime:
    """Subtract h/m/s the way Grafana moment does: absolute milliseconds, not civil days."""
    return datetime.fromtimestamp(clock.timestamp() - shift.total_seconds(), clock.tzinfo)


def _sleep_phase_window(loaded_dashboards, clock: datetime, night: date, display_timezone: str, *, span=False):
    dashboard = next(item for item in loaded_dashboards if item["uid"] == "oura-sleep")
    panel = next(item for item in dashboard["panels"] if item["id"] == 9)
    key = "night_span" if span else "night_shift"
    variable = next(item for item in dashboard["templating"]["list"] if item["name"] == key)
    assert panel["timeFrom"] == "$night_span"
    assert panel["timeShift"] == "$night_shift"
    sql = variable["query"].replace("$__url_time_range", "from=now-30d&to=now")
    sql = sql.replace("statement_timestamp()", f"'{clock.isoformat()}'::timestamptz")
    sql = sql.replace("$__timezone", display_timezone).replace("$night", night.isoformat())
    return sql


@pytest.mark.parametrize(
    ("fine", "coarse", "seconds"),
    [
        ("4412434", "222", 30),
        ("4412434", None, 30),
        (None, "4412434", 300),
        ("", "4412434", 300),
        ("9", "4412434", 300),
        ("4444", "4412434", 300),
    ],
)
def test_phase_timeline_uses_the_finest_valid_resolution(
    dashboard_connection, loaded_dashboards, fine, coarse, seconds
):
    dashboard_connection.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    bedtime = datetime(2026, 10, 31, 23, 55, tzinfo=timezone.utc)
    dashboard_connection.exec_driver_sql(
        "INSERT INTO sleep (id, day, type, bedtime_start, sleep_phase_30_sec, sleep_phase_5_min) "
        "VALUES ('night', '2026-11-01', 'long_sleep', %s, %s, %s)",
        (bedtime, fine, coarse),
    )
    sql = dashboard_sql(loaded_dashboards, "oura-sleep", 9).replace("$night", "2026-11-01")
    rows = dashboard_connection.exec_driver_sql(sql).all()
    # The first two awake bins share one transition. Preserve both edges and the awakening inside.
    transitions = [(0, "Awake"), (2, "Deep"), (3, "Light"), (4, "Awake"), (5, "REM"), (6, "Awake"), (7, None)]
    assert rows == [(bedtime + timedelta(seconds=index * seconds), phase) for index, phase in transitions]


def test_phase_timeline_emits_only_transitions_and_the_exclusive_end(dashboard_connection, loaded_dashboards):
    dashboard_connection.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    bedtime = datetime(2026, 11, 1, tzinfo=timezone.utc)
    dashboard_connection.exec_driver_sql(
        "INSERT INTO sleep (id, day, type, bedtime_start, sleep_phase_30_sec) "
        "VALUES ('night', '2026-11-01', 'long_sleep', %s, '2222113')",
        (bedtime,),
    )
    sql = dashboard_sql(loaded_dashboards, "oura-sleep", 9).replace("$night", "2026-11-01")
    assert dashboard_connection.exec_driver_sql(sql).all() == [
        (bedtime, "Light"),
        (bedtime + timedelta(seconds=120), "Deep"),
        (bedtime + timedelta(seconds=180), "REM"),
        (bedtime + timedelta(seconds=210), None),
    ]


def test_sleep_panels_stop_at_wake_even_with_a_partial_last_stage(dashboard_connection, loaded_dashboards):
    dashboard_connection.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    bedtime = datetime(2026, 11, 1, tzinfo=timezone.utc)
    wake = bedtime + timedelta(seconds=45)
    dashboard_connection.exec_driver_sql(
        "INSERT INTO sleep (id, day, type, bedtime_start, bedtime_end, sleep_phase_30_sec, heart_rate) "
        "VALUES ('night', '2026-11-01', 'long_sleep', %s, %s, '123', %s)",
        (bedtime, wake, json.dumps({"interval": 15, "items": [51, 52, 53, 54, 55]})),
    )
    phase_sql = dashboard_sql(loaded_dashboards, "oura-sleep", 9).replace("$night", "2026-11-01")
    hr_sql = dashboard_sql(loaded_dashboards, "oura-sleep", 10).replace("$night", "2026-11-01")
    assert dashboard_connection.exec_driver_sql(phase_sql).all() == [
        (bedtime, "Deep"),
        (bedtime + timedelta(seconds=30), "Light"),
        (wake, None),
    ]
    assert [r[1] for r in dashboard_connection.exec_driver_sql(hr_sql)] == [51, 52, 53]


@pytest.mark.parametrize(("panel", "field"), [(10, "heart_rate"), (11, "hrv")])
@pytest.mark.parametrize(
    ("fine", "coarse", "series", "expected"),
    [
        # The 30-second phases cover [0, 690). The samples have their own clock.
        (
            "44" + "2" * 20 + "4",
            None,
            {"items": [51, 52, None, 54, 55], "interval": 180, "timestamp": "2026-11-01T01:55:30-04:00"},
            [(30, 51), (210, 52), (390, None), (570, 54)],
        ),
        (None, "4224", {"items": [51, 52, 53, 54]}, [(0, 51), (300, 52), (600, 53), (900, 54)]),
        (
            None,
            "422224",
            {"items": [54.5, -1, True, "57", None, 62]},
            [(0, 54.5), (300, None), (600, None), (900, None), (1200, None), (1500, 62)],
        ),
        ("4444", None, {"items": [51]}, []),
        ("2", None, {"items": [51], "interval": 0}, []),
        ("2", None, {"items": None}, []),
    ],
)
def test_sleep_samples_follow_elapsed_time_across_dst(
    dashboard_connection, loaded_dashboards, panel, field, fine, coarse, series, expected
):
    dashboard_connection.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    bedtime = datetime(2026, 11, 1, 5, 55, tzinfo=timezone.utc)
    dashboard_connection.exec_driver_sql(
        f"INSERT INTO sleep (id, day, type, bedtime_start, sleep_phase_30_sec, sleep_phase_5_min, {field}) "
        "VALUES ('night', '2026-11-01', 'long_sleep', %s, %s, %s, %s)",
        (bedtime, fine, coarse, json.dumps(series)),
    )
    sql = dashboard_sql(loaded_dashboards, "oura-sleep", panel).replace("$night", "2026-11-01")
    rows = dashboard_connection.exec_driver_sql(sql).all()
    assert rows == [((bedtime.timestamp() + seconds) * 1000, value) for seconds, value in expected]


@pytest.mark.parametrize("duration", ["deep_sleep", "light_sleep", "rem_sleep", "awake_time"])
def test_sleep_percentages_require_all_stages_of_the_main_night(dashboard_connection, loaded_dashboards, duration):
    db = dashboard_connection
    db.exec_driver_sql("SET LOCAL TIME ZONE 'America/Toronto'")
    db.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    db.exec_driver_sql(
        """INSERT INTO sleep (id, day, type, total_sleep, deep_sleep, light_sleep, rem_sleep, awake_time)
           VALUES ('split', '2026-10-01', 'long_sleep', 600, 120, 360, 120, 60),
                  ('main', '2026-10-01', 'long_sleep', 21600, 3600, 14400, 3600, 1800),
                  ('other', '2026-10-02', 'long_sleep', 22200, 3600, 15000, 3600, 1800)"""
    )
    pie = dashboard_sql(loaded_dashboards, "oura-sleep", 7).replace("$night", "2026-10-01")
    trend = dashboard_sql(loaded_dashboards, "oura-sleep", 8)
    # Never fall back to the smaller session merely because it has a full set of phases.
    db.exec_driver_sql(f"UPDATE sleep SET {duration} = NULL WHERE id = 'main'")
    assert not db.exec_driver_sql(pie).all()

    def percentages():
        return db.exec_driver_sql(trend, execution_options={"no_parameters": True}).all()

    gap, full = percentages()
    assert gap[0] == "2026-10-01" and gap[1:] == (None,) * 4 + ("Unavailable",)
    assert full[0] == "2026-10-02"
    assert [float(v) for v in full[1:5]] == pytest.approx([15, 62.5, 15, 7.5])
    assert full[-1] == "400 min"
    db.exec_driver_sql(f"UPDATE sleep SET {duration} = 0 WHERE id = 'main'")
    assert list(db.exec_driver_sql(pie).one()).count(0) == 1
    days = percentages()
    assert len(days) == 2 and days[0][1:].count(0) == 1
    assert float(sum(days[0][1:5])) == pytest.approx(100)
    label = {"rem_sleep": "REM", "deep_sleep": "Deep", "light_sleep": "Light", "awake_time": "Awake"}[duration]
    assert days[0][-1].endswith(f" · {label} 0%")


@pytest.mark.parametrize(("panel", "field"), [(10, "heart_rate"), (11, "hrv")])
def test_samples_keep_both_awake_ends_but_stop_at_bedtime_end(dashboard_connection, loaded_dashboards, panel, field):
    db = dashboard_connection
    db.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    db.exec_driver_sql(
        f"INSERT INTO sleep (id, day, type, bedtime_start, bedtime_end, sleep_phase_30_sec, {field})"
        " VALUES ('main','2026-10-10','long_sleep','2026-10-09 23:00-04','2026-10-09 23:50-04',%s,%s)",
        ("4" * 20 + "2" * 40 + "4" * 40, json.dumps({"items": [80, 82, 55, 54, 53, 52, 70, 85, 90, 88, 99]})),
    )
    statement = dashboard_sql(loaded_dashboards, "oura-sleep", panel).replace("$night", "2026-10-10")
    assert [row[1] for row in db.exec_driver_sql(statement)] == [80, 82, 55, 54, 53, 52, 70, 85, 90, 88]


@pytest.mark.parametrize(
    ("fine", "coarse", "total", "wake", "expected"),
    [
        ("2" * 40 + "4" * 50 + "2" * 30, "222244444" + "2" * 9, 3900, None, 300),
        ("2" * 10 + "4" * 40, "2" + "4" * 10, 300, 3300, 300),
        ("2" * 10 + "4" * 40, "2" + "4" * 10, 300, 1800, 30),
        ("2" * 10 + "4" * 40, "2" + "4" * 10, 301, None, 30),
        ("2" * 40, "2" * 18, None, 5400, 300),
        ("2" * 40, "2" * 3, 3600, 5400, 30),
        # Enough sleep to meet the duration tolerance, but the last 35 minutes are missing.
        ("1" * 890, "2" * 96, 27000, 28800, 300),
        # At a 5-minute shortfall keep the finer stages. One more second changes the choice.
        ("1" * 890, "2" * 96, 27000, 27000, 30),
        ("1" * 890, "2" * 96, 27000, 27001, 300),
        # Only 17 seconds of the final sleep interval fall before wake-up at either resolution.
        ("4" * 20 + "1" * 11, "1441", 660, 917, 30),
    ],
)
def test_sleep_chart_resolution_matches_streamlit(dashboard_connection, fine, coarse, total, wake, expected):
    from components.sleep import sleep_timeline

    bed = datetime(2026, 11, 1, 5, 45, tzinfo=timezone.utc)
    end = bed + timedelta(seconds=wake) if wake else None
    window = dashboard_connection.exec_driver_sql(
        "SELECT * FROM sleep_phase_window(%s, %s, %s, %s, %s)", (bed, end, fine, coarse, total)
    ).one()
    timeline = sleep_timeline(
        {
            "bedtime_start": bed,
            "bedtime_end": end,
            "total_sleep": total,
            "sleep_phase_30_sec": fine,
            "sleep_phase_5_min": coarse,
        },
        "America/Toronto",
    )
    assert window.step == timedelta(seconds=expected)
    chosen = fine if expected == 30 else coarse
    assert window.phases == (chosen if wake is None else chosen[: (wake + expected - 1) // expected])
    assert timeline.resolution == ("30 s" if expected == 30 else "5 min")
    # Compare instants even if the driver returns a ZoneInfo in the repeated hour.
    assert timeline.start.tz_convert("UTC") == window.starts_at.astimezone(timezone.utc) == bed
    assert timeline.end.tz_convert("UTC") == window.ends_at.astimezone(timezone.utc)


def test_phase_window_fits_the_actual_stages(dashboard_connection, loaded_dashboards):
    """Fit the main night including awake ends, ignoring a nap and a shorter main sleep."""
    dashboard_connection.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    dashboard_connection.exec_driver_sql(
        """
        INSERT INTO sleep (id, day, type, bedtime_start, bedtime_end, total_sleep, sleep_phase_30_sec)
        VALUES ('nap', '2026-11-01', 'sleep', '2026-11-01 13:00-05', '2026-11-01 14:00-05', 3600, repeat('1',120)),
               ('short', '2026-11-01', 'long_sleep', '2026-11-01 19:00-05', NULL, 600, repeat('2',20)),
               ('night', '2026-11-01', 'long_sleep', '2026-10-31 23:00-04', '2026-11-01 07:00-05',
                31830, repeat('4',10) || repeat('2',1061) || repeat('4',9))
        """
    )
    zone = "America/Toronto"
    night = date(2026, 11, 1)
    clock = datetime(2026, 11, 13, 7, 30, tzinfo=ZoneInfo(zone))
    shift_sql = _sleep_phase_window(loaded_dashboards, clock, night, zone)
    span_sql = _sleep_phase_window(loaded_dashboards, clock, night, zone, span=True)
    end = _apply_absolute_shift(clock, _grafana_shift(dashboard_connection.exec_driver_sql(shift_sql).scalar_one()))
    assert end == datetime(2026, 11, 1, 7, 10, tzinfo=ZoneInfo(zone))
    assert dashboard_connection.exec_driver_sql(span_sql).scalar_one() == "560m"


def test_sleep_phase_window_falls_back_without_usable_stages(dashboard_connection, loaded_dashboards):
    """Without phases the timeline still ends at the next local midnight, including across DST.

    Grafana subtracts h/m/s as absolute milliseconds. A calendar day does not.
    """
    dashboard_connection.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    dashboard_connection.exec_driver_sql("SET LOCAL TIME ZONE 'Pacific/Kiritimati'")
    zone = ZoneInfo("America/Toronto")
    bedtime = datetime(2026, 10, 31, 18, 0, tzinfo=zone)
    wake = datetime(2026, 11, 1, 12, 0, tzinfo=zone)
    cases = (
        (
            datetime(2026, 11, 13, 7, 30, tzinfo=zone),
            date(2026, 11, 1),
            "271h-30m",
            datetime(2026, 11, 2, 0, 0, tzinfo=zone),
        ),
        (
            datetime(2026, 11, 13, 22, 15, tzinfo=zone),
            date(2026, 11, 1),
            "286h-15m",
            datetime(2026, 11, 2, 0, 0, tzinfo=zone),
        ),
        (
            datetime(2026, 3, 9, 7, 30, tzinfo=zone),
            date(2026, 3, 7),
            "30h-30m",
            datetime(2026, 3, 8, 0, 0, tzinfo=zone),
        ),
        (
            datetime(2026, 3, 8, 10, 0, tzinfo=zone),
            date(2026, 3, 7),
            "9h",
            datetime(2026, 3, 8, 0, 0, tzinfo=zone),
        ),
        (
            datetime(2026, 11, 2, 7, 30, tzinfo=zone),
            date(2026, 10, 31),
            "32h-30m",
            datetime(2026, 11, 1, 0, 0, tzinfo=zone),
        ),
        (
            datetime(2026, 11, 13, 7, 30, tzinfo=zone),
            date(2015, 6, 16),
            "99999h-17h-30m",
            datetime(2015, 6, 17, 0, 0, tzinfo=zone),
        ),
    )
    for clock, night, expected, next_midnight in cases:
        fallback = _sleep_phase_window(loaded_dashboards, clock, night, "America/Toronto", span=True)
        assert dashboard_connection.exec_driver_sql(fallback).scalar_one() == "2d"
        sql = _sleep_phase_window(loaded_dashboards, clock, night, "America/Toronto")
        raw_shift = dashboard_connection.exec_driver_sql(sql).scalar_one()
        assert raw_shift == expected
        window_end = _apply_absolute_shift(clock, _grafana_shift(raw_shift))
        assert window_end == next_midnight
        if night == date(2026, 11, 1):
            window_start = datetime.fromtimestamp(window_end.timestamp() - 2 * 86400, zone)
            assert window_start <= bedtime
            assert wake <= window_end

    this_morning = datetime(2026, 11, 13, 7, 30, tzinfo=zone)
    sql = _sleep_phase_window(loaded_dashboards, this_morning, this_morning.date(), "America/Toronto")
    raw_shift = dashboard_connection.exec_driver_sql(sql).scalar_one()
    assert raw_shift == "0s"
    shift = _grafana_shift(raw_shift)
    assert shift == timedelta(0)
    window_end = _apply_absolute_shift(this_morning, shift)
    window_start = datetime.fromtimestamp(window_end.timestamp() - 2 * 86400, zone)
    assert window_start <= datetime(2026, 11, 12, 22, 0, tzinfo=zone)
    assert datetime(2026, 11, 13, 7, 0, tzinfo=zone) <= window_end


@pytest.mark.parametrize(
    ("length", "coarse", "total", "seconds"),
    [(20, "2" * 96, 27000, 300), (20, "222", 27000, 30), (890, "2" * 96, 27000, 30), (889, "2" * 96, 27000, 300)],
)
def test_short_phase_sequence_does_not_hide_complete_sleep_samples(
    dashboard_connection, loaded_dashboards, length, coarse, total, seconds
):
    dashboard_connection.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    bedtime = datetime(2026, 11, 12, 23, tzinfo=timezone.utc)
    dashboard_connection.exec_driver_sql(
        "INSERT INTO sleep (id, day, type, bedtime_start, bedtime_end, total_sleep, "
        "sleep_phase_30_sec, sleep_phase_5_min, heart_rate) "
        "VALUES ('night', '2026-11-13', 'long_sleep', %s, %s, %s, %s, %s, %s)",
        (bedtime, None, total, "1" * length, coarse, json.dumps({"items": [55] * 96})),
    )
    sql = dashboard_sql(loaded_dashboards, "oura-sleep", 9).replace("$night", "2026-11-13")
    phases = dashboard_connection.exec_driver_sql(sql).all()
    assert phases[0] == (bedtime, "Light" if seconds == 300 else "Deep")
    if seconds == 300:
        sql = dashboard_sql(loaded_dashboards, "oura-sleep", 10).replace("$night", "2026-11-13")
        assert len(dashboard_connection.exec_driver_sql(sql).all()) == 96


@pytest.mark.parametrize(
    ("uid", "panel", "table", "metric"),
    [
        ("oura-body", 12, "daily_cardiovascular_age", "vascular_age"),
        ("oura-body", 16, "daily_cardiovascular_age", "pulse_wave_velocity"),
        ("oura-body", 3, "daily_spo2", "spo2_percentage_average"),
        ("oura-overview", 13, "daily_spo2", "spo2_percentage_average"),
        ("oura-body", 14, "daily_vo2_max", "vo2_max"),
        ("oura-sleep", 13, "sleep", "lowest_heart_rate"),
        ("oura-sleep", 14, "sleep", "efficiency"),
        ("oura-sleep", 17, "sleep", "average_breath"),
    ],
)
def test_daily_measurements_leave_gaps_across_dst(dashboard_connection, loaded_dashboards, uid, panel, table, metric):
    db = dashboard_connection
    fields = ", id text, type text DEFAULT 'long_sleep', total_sleep int DEFAULT 27000" if table == "sleep" else ""
    db.exec_driver_sql(f"CREATE TEMP TABLE {table} (day date, {metric} real{fields}) ON COMMIT DROP")
    db.exec_driver_sql(f"INSERT INTO {table} VALUES ('2026-10-31', 91), ('2026-11-02', 93), ('2026-11-03', 92)")
    zone = "America/Toronto"
    sql = dashboard_sql(loaded_dashboards, uid, panel, "2026-10-31", "2026-11-03", zone)
    # The first marker is pinned to the selected start if the range begins after local noon.
    sql = sql.replace("2026-10-31T04:00:00+00:00", "2026-11-01T03:30:00+00:00")

    def points():
        return db.exec_driver_sql(sql, execution_options={"no_parameters": True}).all()

    sparse = points()
    assert [row[0].astimezone(ZoneInfo(zone)).strftime("%m-%d %H:%M") for row in sparse] == [
        "10-31 23:30",
        "11-02 12:00",
        "11-03 12:00",
    ]
    assert [row[3] for row in sparse] == ["2026-10-31", "2026-11-02", "2026-11-03"]
    assert [row[1] for row in sparse] == [91, 93, 92]
    assert all(row[2].endswith(" · gaps") for row in sparse)
    db.exec_driver_sql(f"INSERT INTO {table} VALUES ('2026-11-01', NULL)")
    assert points() == sparse
    db.exec_driver_sql(f"UPDATE {table} SET {metric}=90 WHERE day='2026-11-01'")
    dense = points()
    assert [row[1] for row in dense] == [91, 90, 93, 92]
    assert {row[2] for row in dense} == {sparse[0][2].removesuffix(" · gaps")}
    assert [row[3] for row in dense] == ["2026-10-31", "2026-11-01", "2026-11-02", "2026-11-03"]
    assert dense[1][0].astimezone(ZoneInfo(zone)).hour == 12
    # Compare two complete days. The first date is clipped to 23:30 above.
    full = dashboard_sql(loaded_dashboards, uid, panel, "2026-10-31", "2026-11-03", zone)
    days = db.exec_driver_sql(full, execution_options={"no_parameters": True}).all()
    assert days[1][0].astimezone(timezone.utc) - days[0][0].astimezone(timezone.utc) == timedelta(hours=25)


@pytest.mark.parametrize("stamp", ["2026-07-01T23:05:00", "2026-07-01T23:05:00-04:00", "2026-07-02T03:05:00Z"])
def test_naive_sleep_sample_uses_display_timezone_instead_of_db_session(dashboard_connection, loaded_dashboards, stamp):
    dashboard_connection.exec_driver_sql("SET LOCAL TIME ZONE 'Pacific/Auckland'")
    dashboard_connection.exec_driver_sql("CREATE TEMP TABLE sleep (LIKE public.sleep) ON COMMIT DROP")
    dashboard_connection.exec_driver_sql(
        "INSERT INTO sleep (id, day, type, bedtime_start, sleep_phase_5_min, heart_rate) "
        "VALUES ('night', '2026-07-02', 'long_sleep', '2026-07-01 23:00:00-04', '222', %s)",
        (json.dumps({"timestamp": stamp, "items": [56]}),),
    )
    sql = dashboard_sql(loaded_dashboards, "oura-sleep", 10, display_timezone="America/Toronto")
    instant = datetime(2026, 7, 2, 3, 5, tzinfo=timezone.utc)
    assert dashboard_connection.exec_driver_sql(sql.replace("$night", "2026-07-02")).all() == [
        (instant.timestamp() * 1000, 56)
    ]


def test_weekly_steps_exclude_the_current_local_day(dashboard_connection, loaded_dashboards):
    conn = dashboard_connection
    conn.exec_driver_sql("CREATE TEMP TABLE daily_activity (day date, steps int) ON COMMIT DROP")
    conn.exec_driver_sql("INSERT INTO daily_activity VALUES ('2026-04-06', 0), ('2026-04-07', 3000), ('2026-04-08', 1)")
    sql = dashboard_sql(loaded_dashboards, "oura-overview", 19, "2026-04-06", "2026-04-08", "America/Toronto")
    # It is already April 9 in UTC, but still the evening of April 8 in Toronto.
    sql = sql.replace("now()", "'2026-04-09 02:00+00'::timestamptz")
    assert dashboard_connection.exec_driver_sql(sql).one()._mapping["Avg Steps"] == 1500


def test_sleep_table_shows_the_daily_score_once(dashboard_connection, loaded_dashboards):
    fields = SNAPSHOT_TABLES["daily_sleep"].split()
    dashboard_connection.exec_driver_sql(
        "CREATE TEMP TABLE daily_sleep (day date, score int, "
        + ", ".join(f"{name} int" for name in fields)
        + ") ON COMMIT DROP"
    )
    dashboard_connection.exec_driver_sql("INSERT INTO daily_sleep(day, score) VALUES ('2026-10-01', 77)")
    sql = dashboard_sql(loaded_dashboards, "oura-sleep", 15)
    row = dashboard_connection.exec_driver_sql(sql).one()._mapping
    assert (row["Date"], row["Score"], row["Deep Sleep"]) == ("2026-10-01", 77, None)


def test_daily_panels_do_not_fill_missing_readings(loaded_dashboards):
    # A time series tooltip can pair a nearby day's value with a missing date.
    # Do not synthesize points between measurements, even for short ranges on phones.
    boards = {d["uid"]: {p["id"]: p for p in d["panels"]} for d in loaded_dashboards}

    def properties(p, matcher):
        rule = next(r for r in p["fieldConfig"]["overrides"] if r["matcher"]["options"] == matcher)
        return {item["id"]: item["value"] for item in rule["properties"]}

    for name, ids in (("overview", [13]), ("sleep", [13, 14, 17]), ("body", [3, 12, 14, 16])):
        for number in ids:
            panel = boards["oura-" + name][number]
            assert panel["type"] == "timeseries"
            defaults = panel["fieldConfig"]["defaults"]["custom"]
            assert "insertNulls" not in defaults
            assert defaults["showPoints"] == "always" and defaults["spanNulls"] is False
            gaps = properties(panel, "/gaps$/")
            assert gaps["custom.drawStyle"] == "points"
            # The axis uses compact dates. The tooltip must still use the full
            # date from SQL, even if the browser has different time zone rules.
            assert properties(panel, "time")["unit"] == "time:MM/DD"
            assert properties(panel, "value " + gaps["displayName"])["displayName"] == gaps["displayName"]
            mapping, fields, curves = panel["transformations"]
            assert mapping["id"] == "configFromData"
            assert mapping["options"]["configRefId"] == panel["targets"][0]["refId"]
            assert mapping["options"]["applyTo"] == {"id": "byType", "options": "time"}
            assert {pair["handlerKey"]: pair["fieldName"] for pair in mapping["options"]["mappings"]} == {
                "mappings.value": "time",
                "mappings.text": "Oura day",
            }
            assert fields["id"] == "filterFieldsByName" and fields["options"]["exclude"]["names"] == ["Oura day"]
            assert curves["id"] == "partitionByValues" and curves["options"]["fields"] == ["metric"]

    for name, ids in (("overview", [7, 8]), ("sleep", [12, 16]), ("readiness", [5, 6])):
        for number in ids:
            panel = boards["oura-" + name][number]
            assert panel["type"] == "xychart"
            assert properties(panel, "number")["custom.hideFrom"]["tooltip"]
            assert properties(panel, "time")["unit"] == "time:YYYY-MM-DD"
            assert properties(panel, "time")["custom.hideFrom"]["tooltip"]
            assert properties(panel, "Oura day")["displayName"] == "Oura day"
            assert properties(panel, "bounds")["custom.hideFrom"]["tooltip"]
            if panel["fieldConfig"]["defaults"]["custom"]["show"] == "points":
                assert properties(panel, "7d Avg")["custom.show"] == "points+lines"
            else:
                assert properties(panel, "/gaps$/")["custom.show"] == "points"

    for name, ids in (("overview", [15]), ("sleep", [8, 20]), ("readiness", [3, 7]), ("body", [7])):
        for number in ids:
            panel = boards["oura-" + name][number]
            assert panel["type"] == "barchart" and panel["options"]["xField"] == "Oura day"


def test_daily_tooltips_take_every_value_from_one_oura_date(dashboard_connection, loaded_dashboards):
    # A score, steps and a readiness value can each have a different gap.
    # Only the continuous score should have a line. A real zero is still a point.
    db = dashboard_connection
    db.exec_driver_sql("""
        CREATE TEMP TABLE daily_sleep (day date, score int) ON COMMIT DROP;
        CREATE TEMP TABLE daily_readiness (day date, score int) ON COMMIT DROP;
        CREATE TEMP TABLE daily_activity (day date, steps int) ON COMMIT DROP;
        INSERT INTO daily_sleep VALUES ('2026-12-30',66), ('2026-12-31',67), ('2027-01-01',68);
        INSERT INTO daily_readiness VALUES ('2026-12-30',76), ('2027-01-01',78);
        INSERT INTO daily_activity VALUES
            ('2026-12-30',0), ('2026-12-31',NULL), ('2027-01-01',8134), ('2027-01-02',9150);
    """)
    zone = ZoneInfo("Asia/Tokyo")
    query = dashboard_sql(loaded_dashboards, "oura-overview", 7, "2026-12-30", "2027-01-02", zone.key)
    rows = db.exec_driver_sql(query).all()
    assert len(rows) == 8
    expected = {
        "2026-12-30": ("66", "76", "0"),
        "2026-12-31": ("67", "Missing", "Missing"),
        "2027-01-01": ("68", "78", "8134"),
        "2027-01-02": ("Missing", "Missing", "9150"),
    }
    labels = ["Sleep", "Readiness · gaps", "Steps · gaps"]
    for instant, metric, value, day, *details in rows:
        assert instant.astimezone(zone).date().isoformat() == day
        assert tuple(details) == expected[day]
        assert int(details[labels.index(metric)]) == value


@pytest.mark.parametrize(
    "uid,number,table,metric",
    [
        ("oura-overview", 1, "daily_sleep", "score"),
        ("oura-overview", 2, "daily_readiness", "score"),
        ("oura-overview", 3, "daily_activity", "active_calories"),
        ("oura-overview", 4, "daily_activity", "steps"),
        ("oura-readiness", 1, "daily_readiness", "score"),
        ("oura-readiness", 2, "daily_readiness", "temperature_deviation"),
        ("oura-activity", 1, "daily_activity", "active_calories"),
        ("oura-activity", 2, "daily_activity", "steps"),
        ("oura-activity", 3, "daily_activity", "total_calories"),
        ("oura-activity", 13, "daily_activity", "score"),
        ("oura-body", 2, "daily_spo2", "breathing_disturbance_index"),
        ("oura-body", 5, "daily_stress", "stress_high"),
        ("oura-body", 13, "daily_vo2_max", "vo2_max"),
        ("oura-body", 15, "daily_vo2_max", "vo2_max"),
    ],
)
def test_grafana_falls_back_when_latest_value_is_missing(
    dashboard_connection, loaded_dashboards, uid, number, table, metric
):
    dashboard_connection.exec_driver_sql(f"CREATE TEMP TABLE {table} (day date, {metric} int) ON COMMIT DROP")
    # Activity score zero is an Oura placeholder. Steps, durations and temperature can be zero.
    value = 71 if metric == "score" else 0
    dashboard_connection.exec_driver_sql(
        f"INSERT INTO {table} VALUES ('2026-10-01', {value}), ('2026-10-02', NULL), ('2026-10-03', 91)"
    )
    sql = dashboard_sql(loaded_dashboards, uid, number, display_timezone="America/Toronto")
    assert dashboard_connection.exec_driver_sql(sql).one() == (value, "2026-10-01")


def test_grafana_uses_the_measurement_date_for_each_card(dashboard_connection, loaded_dashboards):
    db = dashboard_connection
    db.exec_driver_sql("""
        CREATE TEMP TABLE daily_spo2 (day date, spo2_percentage_average real) ON COMMIT DROP;
        CREATE TEMP TABLE daily_resilience (day date, level text) ON COMMIT DROP;
        CREATE TEMP TABLE daily_cardiovascular_age (day date, vascular_age int) ON COMMIT DROP;
        CREATE TEMP TABLE daily_vo2_max (day date, vo2_max real) ON COMMIT DROP;
        INSERT INTO daily_spo2 VALUES ('2026-12-29',94.5),('2026-12-30',0),('2027-01-01',NULL),('2027-01-02',99);
        INSERT INTO daily_resilience VALUES ('2026-12-31','solid'), ('2027-01-01',''),('2027-01-02','exceptional');
        INSERT INTO daily_cardiovascular_age VALUES ('2026-12-24',52),('2026-12-28',NULL),('2027-01-02',49);
        INSERT INTO daily_vo2_max VALUES ('2026-12-04',48.5),('2026-12-09',48.5),('2027-01-01',44), ('2027-01-02',50);
    """)
    for name, expected in [
        ("overview", {11: (94.5, "2026-12-29"), 6: (3, "2026-12-31"), 12: (52, "2026-12-24")}),
        (
            "body",
            {
                1: (94.5, "2026-12-29"),
                8: (3, "2026-12-31"),
                11: (52, "2026-12-24"),
                13: (44, "2027-01-01"),
                15: (48.5, "2026-12-09"),
            },
        ),
    ]:
        for number, row in expected.items():
            sql = dashboard_sql(loaded_dashboards, "oura-" + name, number, "2027-01-01", "2027-01-01", "Asia/Tokyo")
            assert db.exec_driver_sql(sql).one() == row


def test_grafana_cards_show_the_date_for_a_single_reading(loaded_dashboards):
    for d in loaded_dashboards:
        ids = {
            "oura-overview": {1, 2, 3, 4, 5, 6, 11, 12},
            "oura-body": {1, 2, 4, 5, 8, 11, 13, 15},
            "oura-readiness": {1, 2},
        }
        for panel in d["panels"]:
            if panel["id"] in ids.get(d["uid"], ()):
                assert panel["options"]["textMode"] == "value_and_name"
                assert panel["transformations"][0]["id"] == "rowsToFields"
                assert {"fieldName": "Date", "handlerKey": "field.name"} in panel["transformations"][0]["options"][
                    "mappings"
                ]


def test_body_and_overview_show_the_full_age_range_and_correct_units(loaded_dashboards):
    panels = {(d["uid"], p["id"]): p for d in loaded_dashboards for p in d["panels"]}
    for key in [("oura-overview", 12), ("oura-body", 11)]:
        gauge = panels[key]["fieldConfig"]["defaults"]
        assert (gauge["min"], gauge["max"]) == (18, 100)

    bdi = panels["oura-body", 2]
    assert bdi["title"] == "Breathing Disturbance Index"
    assert bdi["fieldConfig"]["defaults"]["unit"].strip() == "suffix: /100"
    assert bdi["fieldConfig"]["defaults"]["color"]["mode"] == "fixed"
    for number in (13, 14, 15):
        assert panels["oura-body", number]["fieldConfig"]["defaults"]["unit"] == "suffix: mL/kg/min"


@pytest.mark.parametrize(
    ("weekend", "hours"),
    [(date(2026, 3, 8), 23), (date(2026, 11, 1), 25)],
)
def test_resilience_stops_at_the_next_local_midnight_even_across_gaps(
    dashboard_connection, loaded_dashboards, weekend, hours
):
    zone = ZoneInfo("America/Toronto")
    start, end = weekend - timedelta(days=1), weekend + timedelta(days=3)
    dashboard_connection.exec_driver_sql("CREATE TEMP TABLE daily_resilience (day date, level text) ON COMMIT DROP")
    dashboard_connection.exec_driver_sql(
        "INSERT INTO daily_resilience VALUES (%s,'solid'), (%s,NULL), (%s,'solid'), (%s,'strong')",
        (weekend, weekend + timedelta(days=1), end, end + timedelta(days=1)),
    )
    sql = dashboard_sql(loaded_dashboards, "oura-body", 10, str(start), str(end), zone.key)
    rows = dashboard_connection.exec_driver_sql(sql).mappings().all()
    assert [row["Resilience"] for row in rows] == ["solid", "solid"]
    for day, row in zip([weekend, end], rows, strict=True):
        assert row["time"] == datetime.combine(day, time.min, zone)
        assert row["timeEnd"] == datetime.combine(day + timedelta(days=1), time.min, zone)
    elapsed = rows[0]["timeEnd"].astimezone(timezone.utc) - rows[0]["time"].astimezone(timezone.utc)
    assert elapsed == timedelta(hours=hours)


def test_pulse_axis_has_extent_for_a_single_dot(dashboard_connection, loaded_dashboards):
    conn = dashboard_connection
    conn.exec_driver_sql("CREATE TEMP TABLE heartrate (timestamp timestamptz, source text, bpm integer) ON COMMIT DROP")
    dashboard = next(d for d in loaded_dashboards if d["uid"] == "oura-heart-rate")
    panel = next(p for p in dashboard["panels"] if p["id"] == 5)
    first = "2026-11-01"
    queries = {
        target["refId"]: interpolate_dashboard_sql(target["rawSql"], first, first, "America/Toronto")
        for target in panel["targets"]
    }
    assert not conn.exec_driver_sql(queries["B"]).all()
    conn.exec_driver_sql(
        "INSERT INTO heartrate VALUES ('2026-11-01 05:15Z', 'awake', 104), ('2026-11-01 05:16Z', 'awake', 105)"
    )
    (sample,) = conn.exec_driver_sql(queries["A"]).all()
    assert sample[0].astimezone(timezone.utc) == datetime.fromisoformat("2026-11-01T05:15Z")
    assert sample[1:] == ("awake", 104.5, "2026-11-01")
    assert conn.exec_driver_sql(queries["B"]).all() == [
        (datetime.fromisoformat("2026-11-01T04:00Z"), None),
        (datetime.fromisoformat("2026-11-02T04:59:59.999999Z"), None),
    ]
    overrides = next(
        rule["properties"] for rule in panel["fieldConfig"]["overrides"] if rule["matcher"]["options"] == "bounds"
    )
    props = {entry["id"]: entry["value"] for entry in overrides}
    assert props["custom.hideFrom"]["legend"] and props["custom.hideFrom"]["tooltip"]
    assert props["custom.fillOpacity"] == props["custom.pointStrokeWidth"] == 0


def test_grafana_source_colors_match_the_dot_chart_and_donut(loaded_dashboards):
    from components.theme import HEART_RATE_COLORS

    dashboard = next(d for d in loaded_dashboards if d["uid"] == "oura-heart-rate")
    for panel_id in (5, 6):
        panel = next(p for p in dashboard["panels"] if p["id"] == panel_id)
        config = panel["fieldConfig"]
        palette = {
            rule["matcher"]["options"]: prop["value"]["fixedColor"]
            for rule in config["overrides"]
            for prop in rule["properties"]
            if prop["id"] == "color"
        }
        assert palette == HEART_RATE_COLORS
        if panel_id == 5:
            # An XY dot keeps its own time even if another source has a point a pixel away.
            assert panel["type"] == "xychart"
            assert config["defaults"]["custom"]["show"] == "points"
            assert panel["targets"][0]["format"] == "table"
            assert panel["options"]["tooltip"]["mode"] == "single"
            (transform,) = panel["transformations"]
            assert transform["id"] == "partitionByValues"
            assert transform["options"]["fields"] == ["metric"]
            assert transform["filter"] == {"id": "byRefId", "options": "A"}
            assert "15-minute" in panel["description"]
        else:
            assert panel["transformations"][0]["id"] == "rowsToFields"


def test_pulse_dots_use_the_first_actual_sample_for_each_source_across_a_repeated_hour(
    dashboard_connection, loaded_dashboards
):
    dashboard_connection.exec_driver_sql(
        "CREATE TEMP TABLE heartrate (timestamp timestamptz, bpm integer, source text) ON COMMIT DROP"
    )
    dashboard_connection.exec_driver_sql(
        """
        INSERT INTO heartrate VALUES
            ('2026-11-01 01:04:00-04', 60, 'awake'),
            ('2026-11-01 01:05:00-04', 64, 'awake'),
            ('2026-11-01 01:06:00-04', 90, 'workout'),
            ('2026-11-01 01:04:00-05', 66, 'awake'),
            ('2026-11-03 01:08:00-05', 80, 'awake')
        """
    )
    sql = dashboard_sql(loaded_dashboards, "oura-heart-rate", 5, "2026-11-01", "2026-11-03", "America/Toronto")
    rows = dashboard_connection.exec_driver_sql(sql).all()
    assert [(t.astimezone(timezone.utc).strftime("%d %H:%M"), source, bpm) for t, source, bpm, _ in rows] == [
        ("01 05:04", "awake", 62),
        ("01 05:06", "workout", 90),
        ("01 06:04", "awake", 66),
        ("03 06:08", "awake", 80),
    ]
    assert [row[3] for row in rows] == ["2026-11-01"] * 3 + ["2026-11-03"]
    hawaii = dashboard_sql(loaded_dashboards, "oura-heart-rate", 5, "2026-11-01", "2026-11-03", "Pacific/Honolulu")
    (later,) = dashboard_connection.exec_driver_sql(hawaii).all()
    assert later[3] == "2026-11-02"


@pytest.mark.parametrize("charging", [True, False, None])
@pytest.mark.parametrize("docked", [True, False, None])
def test_ring_dock_and_charging_are_independent(dashboard_connection, loaded_dashboards, charging, docked):
    conn = dashboard_connection
    conn.exec_driver_sql(
        "CREATE TEMP TABLE ring_battery_level (timestamp timestamptz, level int, charging bool, in_charger bool)"
    )
    conn.exec_driver_sql("INSERT INTO ring_battery_level VALUES ('2026-10-01 11:00Z', 40, true, true)")
    conn.exec_driver_sql("INSERT INTO ring_battery_level VALUES ('2026-10-01 12:00Z', 100, %s, %s)", (charging, docked))

    def query(panel):
        return dashboard_sql(loaded_dashboards, "oura-ring", panel)

    assert conn.exec_driver_sql(query(3)).scalar_one() == {True: 1, False: 0, None: -1}[charging]
    latest, older = conn.exec_driver_sql(query(6)).all()
    label = {True: "Yes", False: "No", None: "Unknown"}
    assert latest[1:] == (label[charging], label[docked])
    assert older[1:] == ("Yes", "Yes")


def test_ring_single_and_missing_samples(loaded_dashboards):
    dashboard = next(d for d in loaded_dashboards if d["uid"] == "oura-ring")
    panels = {panel["id"]: panel for panel in dashboard["panels"]}
    assert panels[2]["fieldConfig"]["defaults"]["noValue"] == "No data"
    status = panels[3]["fieldConfig"]["defaults"]["mappings"][0]["options"]
    assert [status[k]["text"] for k in ("-1", "0", "1")] == ["Unknown", "No", "Yes"]
    assert panels[4]["fieldConfig"]["defaults"]["noValue"] == "N/A"
    assert panels[7]["fieldConfig"]["defaults"]["noValue"] == "N/A"
    dots = panels[5]
    assert dots["type"] == "xychart"
    assert dots["fieldConfig"]["defaults"]["custom"]["show"] == "points"
    assert dots["options"]["tooltip"]["mode"] == "single"
    for panel, suffix in ((5, " ZZ"), (6, " Z")):
        time_options = panels[panel]["fieldConfig"]["overrides"][0]["properties"]
        assert any(prop["id"] == "unit" and prop["value"].endswith(suffix) for prop in time_options)


def test_battery_dates_remain_attached_to_their_own_samples_and_do_not_fill_gaps(
    dashboard_connection, loaded_dashboards
):
    conn = dashboard_connection
    conn.exec_driver_sql("SET LOCAL TIME ZONE 'Pacific/Auckland'")
    conn.exec_driver_sql("CREATE TEMP TABLE ring_battery_level (timestamp timestamptz, level int) ON COMMIT DROP")
    panel = next(
        panel
        for board in loaded_dashboards
        if board["uid"] == "oura-ring"
        for panel in board["panels"]
        if panel["id"] == 5
    )
    queries = {
        t["refId"]: interpolate_dashboard_sql(t["rawSql"], "2026-12-27", "2027-01-02", "America/Toronto")
        for t in panel["targets"]
    }
    assert all(not conn.exec_driver_sql(sql).all() for sql in queries.values())
    conn.exec_driver_sql(
        "INSERT INTO ring_battery_level VALUES ('2026-12-28 04:05Z', 67), ('2027-01-02 14:00Z', 0), "
        "('2027-01-03 05:00Z', 100)"
    )
    assert conn.exec_driver_sql(queries["A"]).all() == [
        (datetime.fromisoformat("2026-12-28T04:05Z"), 67, "2026-12-27"),
        (datetime.fromisoformat("2027-01-02T14:00Z"), 0, "2027-01-02"),
    ]
    assert conn.exec_driver_sql(queries["B"]).all() == [
        (datetime.fromisoformat("2026-12-27T05:00Z"), None),
        (datetime.fromisoformat("2027-01-03T04:59:59.999999Z"), None),
    ]


def test_ring_profile_uses_the_same_units_and_precision_as_streamlit(dashboard_connection, loaded_dashboards):
    conn = dashboard_connection
    conn.exec_driver_sql("CREATE TEMP TABLE personal_info (age int, height real, weight real, biological_sex text)")
    conn.exec_driver_sql("INSERT INTO personal_info VALUES (NULL, 1.745, 74.25, 'female')")
    assert conn.exec_driver_sql(dashboard_sql(loaded_dashboards, "oura-ring", 8)).all() == [
        ("Age", "N/A"),
        ("Height (cm)", "175"),
        ("Weight (kg)", "74.3"),
        ("Biological sex", "Female"),
    ]
