"""Integration tests that write to the disposable database selected by TEST_DATABASE_URL."""

import os
from pathlib import Path

import pytest
from sqlalchemy import create_engine, event, text
from sqlalchemy.exc import DBAPIError

pytestmark = pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="Set TEST_DATABASE_URL for PostgreSQL tests")


@pytest.fixture(scope="module")
def pg_engine():
    engine = create_engine(os.environ["TEST_DATABASE_URL"])
    try:
        yield engine
    finally:
        engine.dispose()


@pytest.fixture(scope="module")
def grafana_engine(pg_engine):
    url = pg_engine.url.set(
        username="oura_grafana",
        password=os.getenv("GRAFANA_DB_PASSWORD", "oura_grafana"),
    )
    engine = create_engine(url)
    try:
        yield engine
    finally:
        engine.dispose()


@pytest.mark.parametrize("task", ["sync", "check"])
@pytest.mark.parametrize("interrupted", [False, True])
def test_ingestion_releases_lock_before_disconnect(pg_engine, tmp_path, monkeypatch, task, interrupted):
    """PostgreSQL may see a client disconnect after the next import has already started."""
    from datetime import date
    from unittest.mock import Mock

    from oura_ingest import ingest, reconcile

    monkeypatch.setattr(ingest, "_SENTINEL_PATH", tmp_path / "last-sync")
    attempts = []

    def probe():
        with pg_engine.connect() as other:
            # A transaction-level probe releases its lock as soon as this independent connection rolls back.
            return other.scalar(text("SELECT pg_try_advisory_xact_lock(hashtext('oura-dashboard.ingestion'))"))

    def work(*args, **kwargs):
        attempts.append(("during", probe()))
        if interrupted:
            raise ConnectionError("next page unavailable")
        return 0 if task == "sync" else []

    def before_disconnect(dbapi_connection):
        attempts.append(("before disconnect", probe()))

    event.listen(pg_engine.pool, "close_detached", before_disconnect)
    try:
        if task == "sync":
            monkeypatch.setattr(ingest, "sync_endpoint", work)
            monkeypatch.setattr(ingest, "_record_sync_failure", Mock())
            monkeypatch.setattr(ingest, "_record_sync_history", Mock())
            success = ingest.sync_all(pg_engine, Mock(), only_endpoint="workout")
        else:
            success = reconcile.check_missing(pg_engine, Mock(fetch_all=work), "workout", date(2025, 1, 1))
    finally:
        event.remove(pg_engine.pool, "close_detached", before_disconnect)
    assert success is not interrupted
    assert attempts == [("during", False), ("before disconnect", True)]


@pytest.fixture
def sleep_import(pg_engine, monkeypatch, tmp_path):
    """Run a complete import against private copies of the sleep tables and main-night view."""
    from datetime import date
    from uuid import uuid4

    from oura_ingest import ingest
    from oura_ingest.api_client import OuraClient
    from oura_ingest.endpoints.sleep import DAILY_SLEEP_ENDPOINT, SLEEP_ENDPOINT

    monkeypatch.setattr(ingest, "_SENTINEL_PATH", tmp_path / "last-sync")
    monkeypatch.setattr(ingest, "ALL_ENDPOINTS", [SLEEP_ENDPOINT, DAILY_SLEEP_ENDPOINT])
    monkeypatch.setattr(ingest.cfg, "local_date", lambda: date(2027, 1, 1))
    monkeypatch.setattr(ingest.cfg, "HISTORY_START_DATE", "2026-12-15")
    schema = f"test_sleep_import_{uuid4().hex}"
    engine = create_engine(pg_engine.url, connect_args={"options": f"-csearch_path={schema}"})
    with pg_engine.begin() as conn:
        view = conn.scalar(text("SELECT pg_get_viewdef('public.sleep_primary'::regclass)"))
        conn.execute(text(f"CREATE SCHEMA {schema}"))
    try:
        with engine.begin() as conn:
            for table in ("sleep", "daily_sleep", "sync_log", "sync_history"):
                conn.execute(text(f"CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)"))
            conn.exec_driver_sql("CREATE MATERIALIZED VIEW sleep_primary AS " + view.replace("public.sleep", "sleep"))
            conn.execute(text("CREATE UNIQUE INDEX test_primary_day ON sleep_primary(day)"))
        yield engine, OuraClient(token="synthetic", user_timezone="America/Toronto")
    finally:
        engine.dispose()
        with pg_engine.begin() as conn:
            conn.execute(text(f"DROP SCHEMA {schema} CASCADE"))


@pytest.mark.parametrize("overlap", [0, 8])
@pytest.mark.parametrize("retry", [False, True])
def test_multi_day_tag_closed_after_new_year_reaches_the_january_export(sleep_import, monkeypatch, overlap, retry):
    """A start-date filter can hide a new end date, even when the tag still overlaps today."""
    import json
    from datetime import date
    from unittest.mock import Mock

    from data.local_exports import export_data
    from oura_ingest import ingest
    from oura_ingest.endpoints.enhanced_tag import ENHANCED_TAG_ENDPOINT

    engine, client = sleep_import
    with engine.begin() as conn:
        for name in ("tag", "enhanced_tag"):
            conn.exec_driver_sql(f"CREATE TABLE {name} (LIKE public.{name} INCLUDING ALL)")
    monkeypatch.setattr(ingest, "ALL_ENDPOINTS", [ENHANCED_TAG_ENDPOINT])
    monkeypatch.setattr(ingest.cfg, "OVERLAP_DAYS", overlap)
    events = [
        {"id": str(d), "start_day": f"2026-12-{d}", "custom_name": f"trip {d}", "comment": "private"} for d in (24, 25)
    ]
    requests = []

    def respond(url, params):
        assert url.endswith("/enhanced_tag")
        if "next_token" in params:
            assert params == {"next_token": "next"}
            rows = events[1:]
            page = {"data": rows}
        else:
            start, end = params["start_date"], params["end_date"]
            requests.append(start)
            rows = [r for r in events if start <= r["start_day"] <= end]
            page = {"data": rows[:1]}
            if len(rows) > 1:
                page["next_token"] = "next"
        return Mock(json=Mock(return_value=page))

    client._get = respond
    end = date(2027, 1, 2)
    monkeypatch.setattr(ingest.cfg, "local_date", lambda: end)
    assert ingest.sync_all(engine, client, scheduled=True)
    # The user closes both events after the last successful import on January 2.
    monkeypatch.setattr(ingest.cfg, "local_date", lambda: date(2027, 1, 3))
    for row in events:
        row["end_day"] = end.isoformat()
    if retry:
        client._get = Mock(side_effect=RuntimeError("offline"))
        assert not ingest.sync_all(engine, client, scheduled=True)
        client._get = respond
    assert ingest.sync_all(engine, client, scheduled=True)
    with engine.connect() as conn, conn.connection.cursor() as cursor:
        body, days, private = export_data(cursor, "tags", date(2027, 1, 1), end, "America/Toronto", "json")
        assert [(r["start_day"], r["end_day"]) for r in json.loads(body)] == [
            ("2026-12-24", "2027-01-02"),
            ("2026-12-25", "2027-01-02"),
        ]
        assert days == 2 and private and "private" not in body
    # A second import that day should request only the normal overlap.
    assert ingest.sync_all(engine, client, scheduled=True)
    assert requests == ["2026-12-15", "2026-12-15", "2026-12-26" if overlap else "2027-01-03"]


@pytest.mark.parametrize("overlap", [0, 8])
@pytest.mark.parametrize(
    "origin,destination,instant",
    [
        ("Europe/Paris", "America/Toronto", "2027-01-01T01:31:00Z"),
        ("Asia/Tokyo", "America/Toronto", "2026-12-31T20:00:00Z"),
        ("Pacific/Kiritimati", "Pacific/Pago_Pago", "2027-01-01T10:30:00Z"),
    ],
)
def test_westward_time_zone_change_preserves_progress_but_records_success(
    sleep_import, monkeypatch, overlap, origin, destination, instant
):
    """A newer calendar day in the log must not mask successful imports after a move."""
    from datetime import datetime, timedelta
    from unittest.mock import Mock
    from zoneinfo import ZoneInfo

    from oura_ingest import ingest

    engine, client = sleep_import
    now = datetime.fromisoformat(instant)
    today = now.astimezone(ZoneInfo(destination)).date()
    ahead = now.astimezone(ZoneInfo(origin)).date()
    assert today.year == 2026 and ahead.year == 2027
    monkeypatch.setattr(ingest.cfg, "local_date", lambda: today)
    monkeypatch.setattr(ingest.cfg, "OVERLAP_DAYS", overlap)
    with engine.begin() as conn:
        ingest._update_sync_log(conn, "daily_sleep", 42, ahead)
        conn.execute(text("UPDATE sync_log SET last_success_at=now()-interval '3 hours'"))
    ingest._record_sync_failure(engine, "daily_sleep", "temporary error", 0)
    client.fetch_all = Mock(return_value=iter([{"day": today.isoformat(), "score": 82}]))
    assert ingest.sync_all(engine, client, only_endpoint="daily_sleep")
    with engine.connect() as conn:
        state = conn.execute(
            text("""
            SELECT last_sync_date, record_count, last_error, consecutive_failures,
                   last_success_at > now()-interval '2 minutes', updated_at = last_success_at
            FROM sync_log WHERE endpoint = 'daily_sleep'
        """)
        ).one()
        assert tuple(state) == (ahead, 42, None, 0, True, True)
        assert conn.execute(text("SELECT status, record_count FROM sync_history")).one() == ("success", 1)
        assert conn.execute(text("SELECT day, score FROM daily_sleep")).one() == (today, 82)
    assert client.fetch_all.call_args.args[1:3] == ((today - timedelta(days=overlap)).isoformat(), today.isoformat())

    # Once the configured zone catches up, the count follows the latest attempt again.
    monkeypatch.setattr(ingest.cfg, "local_date", lambda: ahead)
    client.fetch_all.return_value = iter([])
    assert ingest.sync_all(engine, client, only_endpoint="daily_sleep")
    with engine.connect() as conn:
        assert conn.execute(text("SELECT last_sync_date, record_count FROM sync_log")).one() == (ahead, 0)


@pytest.mark.parametrize("retry_view", [False, True])
def test_main_nights_are_visible_before_the_next_collection(sleep_import, monkeypatch, retry_view):
    """Opening the dashboard during a long first import should already show the completed nights."""
    from oura_ingest import ingest

    engine, client = sleep_import
    sentinel = ingest._SENTINEL_PATH
    published, statements = [], []

    @event.listens_for(engine, "before_cursor_execute")
    def note_refresh(conn, cursor, statement, *args):
        if statement.startswith("REFRESH MATERIALIZED VIEW"):
            statements.append(statement)

    if retry_view:
        with engine.begin() as conn:
            conn.exec_driver_sql("DROP INDEX test_primary_day")

    def fetch(endpoint, *args, **kwargs):
        if endpoint == "sleep":
            return [
                {"day": "2026-12-30", "id": "first", "type": "long_sleep", "total_sleep_duration": 24000},
                {"day": "2026-12-30", "id": "nap", "type": "sleep", "total_sleep_duration": 1200},
            ]
        assert endpoint == "daily_sleep"
        # A second connection must see the view, but ingestion is still in progress.
        with engine.begin() as observer:
            published.append((observer.scalar(text("SELECT total_sleep FROM sleep_primary")), sentinel.exists()))
            if retry_view:
                observer.exec_driver_sql("CREATE UNIQUE INDEX test_primary_day ON sleep_primary(day)")
        return [{"day": "2026-12-30", "score": 75}]

    monkeypatch.setattr(client, "fetch_all", fetch)
    assert ingest.sync_all(engine, client, scheduled=True)
    assert published == [(None if retry_view else 24000, False)]
    assert len(statements) == (2 if retry_view else 1)
    assert sentinel.exists()
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT total_sleep FROM sleep_primary")) == 24000


def test_strict_status_recovers_when_a_later_sync_publishes_the_nights(sleep_import):
    """A successful HTTP response and a committed night do not imply the view was refreshed."""
    from datetime import date
    from unittest.mock import Mock

    from data.sync_health import ENDPOINTS, status
    from oura_ingest import ingest

    engine, client = sleep_import
    today = date(2027, 1, 1)
    with engine.begin() as conn:
        for table in ("heartrate", "ring_battery_level"):
            conn.exec_driver_sql(f"CREATE TABLE {table} (LIKE public.{table} INCLUDING ALL)")
        conn.exec_driver_sql("INSERT INTO heartrate(timestamp, bpm, source) VALUES (now(), 60, 'awake')")
        for name in ENDPOINTS:
            ingest._update_sync_log(conn, name, 1, today)
        conn.exec_driver_sql("DROP INDEX test_primary_day")
        schema = conn.scalar(text("SELECT current_schema()"))
        assert schema.startswith("test_sleep_import_")
        conn.exec_driver_sql(f"GRANT USAGE ON SCHEMA {schema} TO oura_grafana")
        conn.exec_driver_sql(f"GRANT SELECT ON ALL TABLES IN SCHEMA {schema} TO oura_grafana")

    def monitored():
        with engine.connect() as conn:
            conn.exec_driver_sql("SET LOCAL ROLE oura_grafana")
            with conn.connection.cursor() as cursor:
                return status(cursor, today)

    assert monitored()["status"] == "ok"
    client.fetch_all = Mock(
        return_value=iter(
            [{"id": "new-year", "day": today.isoformat(), "type": "long_sleep", "total_sleep_duration": 24000}]
        )
    )
    assert not ingest.sync_all(engine, client, only_endpoint="sleep")
    delayed = monitored()
    assert delayed["status"] == "partial"
    assert delayed["sleep_view_pending"] and not delayed["failed_last_attempt"]
    assert delayed["latest_sleep_day"] is None and delayed["ring"] == "ok"

    # Even a different collection's next scheduled run tries to repair the view.
    with engine.begin() as conn:
        conn.exec_driver_sql("CREATE UNIQUE INDEX test_primary_day ON sleep_primary(day)")
    client.fetch_all.return_value = iter([])
    assert ingest.sync_all(engine, client, only_endpoint="daily_sleep", scheduled=True)
    ready = monitored()
    assert ready["status"] == "ok" and not ready["sleep_view_pending"]
    assert ready["latest_sleep_day"] == "2027-01-01"


@pytest.mark.parametrize("when", ["next-page", "next-collection"])
@pytest.mark.parametrize("failure", ["oauth", "401"])
def test_authorization_loss_still_exposes_committed_main_nights(sleep_import, failure, when):
    from unittest.mock import Mock

    import requests
    from oura_ingest import ingest
    from oura_ingest.auth import OAuthError

    engine, client = sleep_import
    denied = OAuthError("expired") if failure == "oauth" else requests.HTTPError(response=Mock(status_code=401))
    night = {"id": "a", "day": "2026-12-31", "type": "long_sleep", "total_sleep_duration": 25200}
    first = {"data": [night], "next_token": "again" if when == "next-page" else None}
    client._get = Mock(side_effect=[Mock(json=lambda: first), denied])
    with pytest.raises(ingest.TokenExpiredError):
        ingest.sync_all(engine, client, scheduled=True)
    assert client._get.call_count == 2
    assert not ingest._SENTINEL_PATH.exists()
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT total_sleep FROM sleep")) == 25200
        assert conn.scalar(text("SELECT total_sleep FROM sleep_primary")) == 25200
        history = conn.execute(text("SELECT endpoint, status, record_count FROM sync_history ORDER BY id")).all()
        if when == "next-page":
            assert history == [("sleep", "error", 1)]
        else:
            assert history == [("sleep", "success", 1), ("daily_sleep", "error", 0)]


@pytest.mark.parametrize(
    "damage",
    [
        {"day": None},
        {"day": "2026-02-30"},
        {"type": "future-type"},
        {"efficiency": 101},
        {"efficiency": True},
        {"bedtime_end": "2026-12-31T06:30:00"},
        {"bedtime_start": "2026-12-30T23:20:00"},
        {"id": None},
    ],
)
def test_bad_sleep_document_keeps_valid_nights_on_both_sides(sleep_import, damage, caplog):
    from unittest.mock import Mock

    from oura_ingest import ingest

    engine, client = sleep_import
    a = {"id": "a", "day": "2026-12-31", "type": "long_sleep"}
    b = {"id": "b", "day": "2027-01-01", "type": "long_sleep"}
    bad = {**a, "id": "private-night", **damage}
    pages = [{"data": [a, bad], "next_token": "next"}, {"data": [b]}]
    client._get = Mock(side_effect=[Mock(json=Mock(return_value=page)) for page in pages])
    assert not ingest.sync_all(engine, client, only_endpoint="sleep")
    assert "private-night" not in caplog.text
    assert "1 record(s) failed transformation for sleep" in caplog.text
    assert "Traceback" not in caplog.text
    with engine.connect() as conn:
        assert conn.scalars(text("SELECT id FROM sleep_primary ORDER BY day")).all() == ["a", "b"]
        assert conn.execute(text("SELECT last_sync_date, consecutive_failures FROM sync_log")).one() == (None, 1)
        assert conn.execute(text("SELECT status, record_count FROM sync_history")).one() == ("error", 2)
    # The next attempt can fill the hole and advance the cursor.
    client._get = Mock(return_value=Mock(json=lambda: {"data": [a, {**a, "id": "fixed", "type": "sleep"}, b]}))
    assert ingest.sync_all(engine, client, only_endpoint="sleep")
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT count(*) FROM sleep")) == 3
        assert conn.scalar(text("SELECT last_sync_date::text FROM sync_log")) == "2027-01-01"


def test_oxygen_export_after_travel_keeps_the_last_average_and_original_wake_instant(sleep_import, monkeypatch):
    import json
    from datetime import UTC, date, datetime
    from unittest.mock import Mock

    import pandas as pd
    from components.spo2_export import export_nights
    from data.postgres_provider import PostgresProvider
    from oura_ingest import ingest
    from oura_ingest.endpoints.sleep import SLEEP_ENDPOINT
    from oura_ingest.endpoints.spo2 import DAILY_SPO2_ENDPOINT

    import streamlit as st

    engine, client = sleep_import
    with engine.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE daily_spo2 (LIKE public.daily_spo2 INCLUDING ALL)")
    day = date(2027, 1, 1)
    sleep = {
        "day": str(day),
        "id": "tokyo",
        "type": "long_sleep",
        "bedtime_end": "2027-01-01T07:10:00+09:00",
        "total_sleep_duration": 25200,
    }
    averages = [{"day": str(day), "spo2_percentage": {"average": n}} for n in [91, 97]]
    monkeypatch.setattr(ingest, "ALL_ENDPOINTS", [SLEEP_ENDPOINT, DAILY_SPO2_ENDPOINT])
    client._get = Mock(side_effect=[Mock(json=Mock(return_value={"data": rows})) for rows in ([sleep], averages)])
    assert ingest.sync_all(engine, client)

    st.cache_data.clear()
    monkeypatch.setattr(
        "data.postgres_provider.query_df", lambda sql, params: pd.read_sql(text(sql), engine, params=params)
    )
    try:
        provider = PostgresProvider()
        values = provider.spo2_trend(day, day)
        ends = provider.primary_sleep_ends(day, day)
        assert values.spo2.tolist() == [97]
        now = datetime(2027, 1, 2, tzinfo=UTC)
        output, skipped = export_nights(values, ends, "America/Toronto", now=now, demo=False, include_adjacent=True)
        assert skipped == 0
        assert json.loads(output)["nights"] == [
            {"day": "2027-01-01", "sleep_end": "2026-12-31T17:10:00-05:00", "spo2_percent": 97}
        ]
    finally:
        st.cache_data.clear()


def test_stop_during_last_write_keeps_the_night_without_advancing_the_cursor(sleep_import, monkeypatch):
    from unittest.mock import Mock

    from oura_ingest import cli, ingest

    engine, client = sleep_import
    night = {"id": "a", "day": "2026-12-31", "type": "long_sleep"}
    client._get = Mock(return_value=Mock(json=lambda: {"data": [night]}))
    write = ingest._upsert_batch

    def interrupt(*args):
        cli._stop.set()
        return write(*args)

    monkeypatch.setattr(ingest, "_upsert_batch", interrupt)
    try:
        assert not ingest.sync_all(engine, client, only_endpoint="sleep")
    finally:
        cli._stop.clear()
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT id FROM sleep_primary")) == "a"
        assert conn.execute(text("SELECT last_sync_date, record_count FROM sync_log")).one() == (None, 1)


@pytest.mark.parametrize("operation", ["once", "check"])
@pytest.mark.parametrize("shutdown", ["SIGINT", "SIGTERM"])
def test_manual_shutdown_stops_before_the_next_page(sleep_import, monkeypatch, operation, shutdown, capsys):
    import signal
    from unittest.mock import Mock

    from oura_ingest import cli, ingest

    engine, client = sleep_import
    cli._load_ingestion_dependencies()
    monkeypatch.setattr(cli.cfg, "OURA_CLIENT_ID", "")
    monkeypatch.setattr(cli.cfg, "validate", Mock())
    monkeypatch.setattr(cli, "wait_for_db", Mock(return_value=engine))
    monkeypatch.setattr(cli, "OuraClient", Mock(return_value=client))
    monkeypatch.setattr(cli.signal, "signal", Mock())
    args = ["--once", "--endpoint", "sleep"]
    if operation == "check":
        args = ["--check-missing-from", "2026-12-31", "--endpoint", "workout"]
        with engine.begin() as conn:
            conn.execute(text("CREATE TABLE workout (LIKE public.workout INCLUDING ALL)"))
    monkeypatch.setattr("sys.argv", ["cli", *args])
    night = {"id": "a", "day": "2026-12-31", "type": "long_sleep"}

    def response(*args, **kwargs):
        if client.session.get.call_count == 1:
            cli._shutdown(getattr(signal, shutdown), None)
            return Mock(status_code=200, json=lambda: {"data": [night], "next_token": "next"})
        return Mock(status_code=200, json=lambda: {"data": []})

    client.session.get = Mock(side_effect=response)
    try:
        with pytest.raises(SystemExit) as stopped:
            cli.main()
        assert stopped.value.code == 1
        assert client.session.get.call_count == 1
        assert not ingest._SENTINEL_PATH.exists()
        assert not capsys.readouterr().out
        with engine.connect() as conn:
            if operation == "once":
                assert conn.scalar(text("SELECT id FROM sleep_primary")) == "a"
                assert conn.execute(text("SELECT last_sync_date, record_count FROM sync_log")).one() == (None, 1)
                assert conn.scalar(text("SELECT status FROM sync_history")) == "error"
            else:
                assert conn.scalar(text("SELECT count(*) FROM sync_history")) == 0
    finally:
        cli._stop.clear()
    # An immediate retry can take the lock without waiting for a connection to time out.
    with ingest.ingestion_guard(engine) as guard:
        assert guard is not None


class TestGrafanaRoleIsolation:
    def test_role_is_restricted_and_read_only_by_default(self, pg_engine):
        with pg_engine.connect() as conn:
            role = (
                conn.execute(
                    text(
                        """
                    SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole,
                           rolinherit, rolreplication, rolbypassrls,
                           COALESCE(rolconfig, ARRAY[]::text[]) AS settings
                    FROM pg_catalog.pg_roles
                    WHERE rolname = 'oura_grafana'
                    """
                    )
                )
                .mappings()
                .one()
            )

        assert role["rolcanlogin"] is True
        assert role["rolsuper"] is False
        assert role["rolcreatedb"] is False
        assert role["rolcreaterole"] is False
        assert role["rolinherit"] is False
        assert role["rolreplication"] is False
        assert role["rolbypassrls"] is False
        assert "default_transaction_read_only=on" in role["settings"]

    def test_table_grants_exclude_oauth_state_and_writes(self, pg_engine):
        with pg_engine.connect() as conn:
            privileges = (
                conn.execute(
                    text(
                        """
                    SELECT
                        has_table_privilege('oura_grafana', 'public.daily_sleep', 'SELECT') AS can_select,
                        has_table_privilege('oura_grafana', 'public.daily_sleep', 'INSERT') AS can_insert,
                        has_table_privilege('oura_grafana', 'public.oauth_token_state', 'SELECT') AS can_read_oauth
                    """
                    )
                )
                .mappings()
                .one()
            )

        assert privileges == {"can_select": True, "can_insert": False, "can_read_oauth": False}

    def test_future_tables_are_not_granted_by_default(self, pg_engine):
        with pg_engine.connect() as conn:
            has_default_select = conn.execute(
                text(
                    """
                    SELECT EXISTS (
                        SELECT 1
                        FROM pg_catalog.pg_default_acl AS defaults
                        JOIN pg_catalog.pg_namespace AS namespace
                          ON namespace.oid = defaults.defaclnamespace
                        CROSS JOIN LATERAL pg_catalog.aclexplode(
                            COALESCE(
                                defaults.defaclacl,
                                pg_catalog.acldefault(defaults.defaclobjtype, defaults.defaclrole)
                            )
                        ) AS privilege
                        JOIN pg_catalog.pg_roles AS grantee ON grantee.oid = privilege.grantee
                        WHERE namespace.nspname = 'public'
                          AND defaults.defaclobjtype = 'r'
                          AND grantee.rolname = 'oura_grafana'
                          AND privilege.privilege_type = 'SELECT'
                    )
                    """
                )
            ).scalar_one()

        assert has_default_select is False

    def test_select_is_allowed(self, grafana_engine):
        with grafana_engine.connect() as conn:
            assert conn.execute(text("SELECT count(*) FROM public.daily_sleep")).scalar_one() >= 0

    def test_insert_is_refused(self, grafana_engine):
        with grafana_engine.connect() as conn:
            with pytest.raises(DBAPIError):
                conn.execute(text("INSERT INTO public.daily_sleep (day) VALUES ('1900-01-01')"))

    def test_oauth_state_is_inaccessible(self, grafana_engine):
        with grafana_engine.connect() as conn:
            with pytest.raises(DBAPIError):
                conn.execute(text("SELECT provider FROM public.oauth_token_state LIMIT 1"))


class TestSleepPrimaryView:
    @pytest.mark.parametrize("order", ["DESC", "DESC NULLS LAST"])
    def test_upgrade_preserves_grafana_access_and_rebuilds_only_once(self, pg_engine, order):
        # Run the schema in our own transaction so the entire upgrade rolls back.
        schema = (Path(__file__).parents[1] / "postgres/init.sql").read_text()
        migration = text(schema.split("BEGIN;", 1)[1].rsplit("COMMIT;", 1)[0])
        with pg_engine.connect() as conn:
            conn.exec_driver_sql(f"""
                CREATE SCHEMA test_sleep_upgrade;
                SET LOCAL search_path = test_sleep_upgrade;
                CREATE TABLE sleep (LIKE public.sleep);
                CREATE INDEX idx_sleep_type_day_total ON sleep(type, day, total_sleep {order});
                INSERT INTO sleep (id, day, type, total_sleep) VALUES
                    ('missing', '2026-10-01', 'long_sleep', NULL),
                    ('short', '2026-10-01', 'long_sleep', 4000),
                    ('long', '2026-10-01', 'long_sleep', 25000);
                CREATE MATERIALIZED VIEW sleep_primary AS
                    SELECT DISTINCT ON (day) * FROM sleep WHERE type = 'long_sleep'
                    ORDER BY day, total_sleep {order};
                CREATE UNIQUE INDEX idx_sleep_primary_day ON sleep_primary(day);
                GRANT SELECT ON sleep_primary TO oura_grafana;
            """)
            prior = "missing" if order == "DESC" else "long"
            assert conn.exec_driver_sql("SELECT id FROM sleep_primary").scalar_one() == prior
            conn.exec_driver_sql("""
                INSERT INTO sleep (id, day, type, total_sleep) VALUES ('equal', '2026-10-01', 'long_sleep', 25000)
            """)

            conn.exec_driver_sql("CREATE VIEW custom_report AS SELECT id FROM sleep_primary")
            with pytest.raises(DBAPIError) as blocked, conn.begin_nested():
                conn.execute(migration)
            assert (getattr(blocked.value.orig, "sqlstate", None) or blocked.value.orig.pgcode) == "2BP01"
            assert "custom_report" in blocked.value.orig.diag.message_detail
            assert "recreate" in blocked.value.orig.diag.message_hint
            assert conn.exec_driver_sql("SELECT id FROM custom_report").scalar_one() == prior
            conn.exec_driver_sql("DROP VIEW custom_report")

            conn.execute(migration)
            assert conn.exec_driver_sql("SELECT id FROM sleep_primary").scalar_one() == "equal"
            assert conn.exec_driver_sql(
                "SELECT has_table_privilege('oura_grafana', 'sleep_primary', 'SELECT')"
            ).scalar()
            assert conn.exec_driver_sql(
                "SELECT pg_index_column_has_property('idx_sleep_type_day_total'::regclass, 3, 'nulls_last')"
            ).scalar()
            objects = (
                "SELECT 'sleep_primary'::regclass::oid, 'idx_sleep_primary_day'::regclass::oid, "
                "'idx_sleep_type_day_total'::regclass::oid"
            )
            upgraded = conn.exec_driver_sql(objects).one()
            conn.execute(migration)
            assert conn.exec_driver_sql(objects).one() == upgraded
            conn.exec_driver_sql("REFRESH MATERIALIZED VIEW CONCURRENTLY sleep_primary")
            assert conn.exec_driver_sql("SELECT id FROM sleep_primary").scalar_one() == "equal"

    def test_view_exists(self, pg_engine):
        """sleep_primary materialized view should exist."""
        with pg_engine.connect() as conn:
            result = conn.execute(text("SELECT count(*) FROM pg_matviews WHERE matviewname = 'sleep_primary'"))
            assert result.scalar() == 1

    def test_distinct_on_picks_longest(self, pg_engine):
        """sleep_primary should keep only the longest sleep session per day."""
        with pg_engine.connect() as conn:
            # Insert test data
            conn.execute(
                text("""
                INSERT INTO sleep (id, day, type, total_sleep)
                VALUES ('test-short-1', '1999-01-01', 'long_sleep', 20000)
                ON CONFLICT (id) DO UPDATE SET total_sleep = EXCLUDED.total_sleep
            """)
            )
            conn.execute(
                text("""
                INSERT INTO sleep (id, day, type, total_sleep)
                VALUES ('test-long-1', '1999-01-01', 'long_sleep', 30000)
                ON CONFLICT (id) DO UPDATE SET total_sleep = EXCLUDED.total_sleep
            """)
            )
            conn.commit()

            # Refresh the view
            conn.execute(text("REFRESH MATERIALIZED VIEW CONCURRENTLY sleep_primary"))
            conn.commit()

            # Verify the view picks the longest
            result = conn.execute(text("SELECT total_sleep FROM sleep_primary WHERE day = '1999-01-01'"))
            row = result.fetchone()
            assert row is not None
            assert row[0] == 30000

            # Cleanup test data
            conn.execute(text("DELETE FROM sleep WHERE id IN ('test-short-1', 'test-long-1')"))
            conn.commit()
            conn.execute(text("REFRESH MATERIALIZED VIEW CONCURRENTLY sleep_primary"))
            conn.commit()

    def test_unique_index_on_day(self, pg_engine):
        """sleep_primary should have a unique index on day."""
        with pg_engine.connect() as conn:
            result = conn.execute(
                text("""
                    SELECT count(*) FROM pg_indexes
                    WHERE tablename = 'sleep_primary' AND indexname = 'idx_sleep_primary_day'
                """)
            )
            assert result.scalar() == 1


class TestSyncLogSchema:
    def test_sync_log_columns(self, pg_engine):
        """sync_log should have all expected columns."""
        with pg_engine.connect() as conn:
            result = conn.execute(
                text("""
                    SELECT column_name FROM information_schema.columns
                    WHERE table_name = 'sync_log'
                    ORDER BY ordinal_position
                """)
            )
            columns = {row[0] for row in result}
            expected = {
                "endpoint",
                "last_sync_date",
                "record_count",
                "updated_at",
                "last_error",
                "consecutive_failures",
                "last_success_at",
            }
            assert expected.issubset(columns)

    def test_sync_history_table_exists(self, pg_engine):
        """sync_history table should exist."""
        with pg_engine.connect() as conn:
            result = conn.execute(
                text("""
                    SELECT count(*) FROM information_schema.tables
                    WHERE table_name = 'sync_history' AND table_schema = 'public'
                """)
            )
            assert result.scalar() == 1

    def test_extended_api_tables_exist(self, pg_engine):
        expected = {
            "heartrate",
            "ring_battery_level",
            "ring_configuration",
            "session",
            "tag",
            "enhanced_tag",
            "rest_mode_period",
            "personal_info",
            "oauth_token_state",
        }
        with pg_engine.connect() as conn:
            rows = conn.execute(text("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'"))
            assert expected.issubset({row[0] for row in rows})

    def test_personal_info_does_not_store_email(self, pg_engine):
        with pg_engine.connect() as conn:
            rows = conn.execute(
                text("SELECT column_name FROM information_schema.columns WHERE table_name = 'personal_info'")
            )
            assert "email" not in {row[0] for row in rows}

    def test_oauth_token_store_encrypts_and_restores_state(self, pg_engine):
        from oura_ingest.token_store import PostgresOAuthTokenStore

        store = PostgresOAuthTokenStore(pg_engine, "test-encryption-key", provider="test-suite")
        payload = {
            "access_token": "test-access-token",
            "refresh_token": "test-refresh-token",
            "expires_at": 2_000_000_000,
            "scope": "daily",
        }
        try:
            store.save(payload)
            assert store.load() == payload
            with pg_engine.connect() as conn:
                ciphertext = conn.execute(
                    text("SELECT encode(encrypted_payload, 'hex') FROM oauth_token_state WHERE provider = 'test-suite'")
                ).scalar_one()
            assert payload["access_token"].encode().hex() not in ciphertext
            assert payload["refresh_token"].encode().hex() not in ciphertext
        finally:
            with pg_engine.begin() as conn:
                conn.execute(text("DELETE FROM oauth_token_state WHERE provider = 'test-suite'"))


class TestUpsertBatchRealDb:
    """Validates the production UPSERT path (_upsert_batch) against a real PostgreSQL instead
    of only asserting on the generated SQL string: real INSERT, real ON CONFLICT UPDATE,
    no duplicate rows, NULL handling for optional columns, and the updated_at bump.
    A query that looks correct but is rejected by PostgreSQL, or that duplicates/overwrites
    rows during overlap sync, would slip past the string-matching unit tests but fails here."""

    @pytest.fixture
    def upsert_table(self, pg_engine):
        # A regular (non-temporary) table: _upsert_batch opens its own pooled connection via
        # engine.begin(), so a TEMPORARY table created on another connection would be invisible.
        with pg_engine.begin() as conn:
            conn.execute(text("DROP TABLE IF EXISTS _test_upsert_batch"))
            conn.execute(
                text(
                    "CREATE TABLE _test_upsert_batch ("
                    "day date PRIMARY KEY, score integer, note text, "
                    "updated_at timestamptz DEFAULT now())"
                )
            )
        try:
            yield "_test_upsert_batch"
        finally:
            with pg_engine.begin() as conn:
                conn.execute(text("DROP TABLE IF EXISTS _test_upsert_batch"))

    def test_insert_then_conflicting_update(self, pg_engine, upsert_table):
        from datetime import datetime, timezone

        from oura_ingest.ingest import _upsert_batch

        # Initial insert.
        assert _upsert_batch(pg_engine, upsert_table, "day", [{"day": "2025-01-01", "score": 85}]) == 1
        with pg_engine.connect() as conn:
            row = conn.execute(text(f"SELECT score FROM {upsert_table} WHERE day = '2025-01-01'")).fetchone()
        assert row.score == 85

        # Pin updated_at to a known-old value so the bump is provable rather than incidental:
        # if the ON CONFLICT clause stopped setting updated_at = now(), the row would keep this
        # timestamp and the strict assertion below would fail.
        pinned = datetime(2000, 1, 1, tzinfo=timezone.utc)
        with pg_engine.begin() as conn:
            conn.execute(
                text(f"UPDATE {upsert_table} SET updated_at = :ts WHERE day = '2025-01-01'"),
                {"ts": pinned},
            )

        # Conflicting upsert on the same PK must UPDATE in place, never create a duplicate.
        assert _upsert_batch(pg_engine, upsert_table, "day", [{"day": "2025-01-01", "score": 99}]) == 1
        with pg_engine.connect() as conn:
            rows = conn.execute(
                text(f"SELECT score, updated_at FROM {upsert_table} WHERE day = '2025-01-01'")
            ).fetchall()
        assert len(rows) == 1
        assert rows[0].score == 99
        # Strictly newer than the pinned value -> ON CONFLICT really executed updated_at = now().
        assert rows[0].updated_at > pinned

    def test_interrupted_sync_counts_committed_rows_in_status_and_history(
        self, pg_engine, upsert_table, monkeypatch, tmp_path, caplog
    ):
        from unittest.mock import Mock

        from oura_ingest import ingest
        from oura_ingest.endpoint import simple_endpoint

        endpoint = simple_endpoint(upsert_table, "day", lambda record: record)
        monkeypatch.setattr(ingest, "ALL_ENDPOINTS", [endpoint])
        monkeypatch.setattr(ingest, "BATCH_SIZE", 2)
        monkeypatch.setattr(ingest, "_SENTINEL_PATH", tmp_path / "last-sync")
        rows = [{"day": f"2025-01-0{day}", "score": 80} for day in (1, 2, 3)]

        def interrupted(records):
            yield from records
            raise ConnectionError("next page unavailable")

        client = Mock()
        today = ingest.cfg.local_date()
        monkeypatch.setattr(ingest.cfg, "local_date", lambda: today)
        caplog.set_level("INFO", logger="oura_ingest.ingest")
        try:
            # With a successful cursor the summary keeps that run's count.
            # History always records the rows committed by each attempt.
            attempts = [
                (interrupted(rows[:2]), 2, 2, None, "error"),
                (interrupted(rows), 3, 3, None, "error"),
                (iter(rows), 3, 3, today, "success"),
                (interrupted([]), 0, 3, today, "error"),
            ]
            for stream, committed, summary_count, cursor, result in attempts:
                client.fetch_all.return_value = stream
                caplog.clear()
                ingest.sync_all(pg_engine, client)
                successes = int(result == "success")
                assert f"endpoints={successes}/1, committed_rows={committed}" in caplog.text
                with pg_engine.connect() as conn:
                    status = conn.execute(
                        text("SELECT record_count, last_sync_date FROM sync_log WHERE endpoint = :ep"),
                        {"ep": endpoint.name},
                    ).one()
                    assert tuple(status) == (summary_count, cursor)
                    history = conn.execute(
                        text("SELECT record_count, status FROM sync_history WHERE endpoint = :ep ORDER BY id DESC"),
                        {"ep": endpoint.name},
                    ).first()
                    assert tuple(history) == (committed, result)
            with pg_engine.connect() as conn:
                assert conn.scalar(text(f"SELECT count(*) FROM {upsert_table}")) == len(rows)
        finally:
            with pg_engine.begin() as conn:
                conn.execute(text("DELETE FROM sync_history WHERE endpoint = :ep"), {"ep": endpoint.name})
                conn.execute(text("DELETE FROM sync_log WHERE endpoint = :ep"), {"ep": endpoint.name})

    def test_duplicate_keys_count_all_rows_and_last_partial_row_wins(self, pg_engine, upsert_table):
        from oura_ingest.ingest import _upsert_batch

        rows = [
            {"day": "2025-01-01", "score": 70, "note": "old"},
            {"day": "2025-01-02", "note": "100% O'Brien"},
            {"day": "2025-01-01", "score": 80},
        ]
        assert _upsert_batch(pg_engine, upsert_table, "day", rows) == 3
        with pg_engine.connect() as conn:
            stored = conn.execute(text(f"SELECT score, note FROM {upsert_table} ORDER BY day")).all()
        assert stored == [(80, None), (None, "100% O'Brien")]

    def test_cardiovascular_version_follows_the_daily_measurements(self, pg_engine, grafana_engine):
        from oura_ingest.endpoints.cardiovascular import DAILY_CARDIOVASCULAR_AGE_ENDPOINT as ep
        from oura_ingest.ingest import _upsert_batch

        day = "1900-01-02"
        query = text(
            "SELECT vascular_age, pulse_wave_velocity, algorithm_version FROM daily_cardiovascular_age WHERE day = :day"
        )
        try:
            for version, age, velocity in [(None, 32, None), ("v1", 33, 6.5), ("v2", None, 6.75)]:
                row = ep.transform(
                    {"day": day, "vascular_age": age, "pulse_wave_velocity": velocity, "version": version}
                )
                assert _upsert_batch(pg_engine, ep.table, ep.pk, [row]) == 1
                with grafana_engine.connect() as conn:
                    assert conn.execute(query, {"day": day}).one() == (age, velocity, version)
        finally:
            with pg_engine.begin() as conn:
                conn.execute(text("DELETE FROM daily_cardiovascular_age WHERE day = :day"), {"day": day})

    def test_heartrate_conflicts_on_instant_even_with_different_sources_and_offsets(self, pg_engine):
        from oura_ingest.endpoints.heartrate import HEARTRATE_ENDPOINT as ep
        from oura_ingest.ingest import _upsert_batch

        instant = "1900-01-02T00:00:00.123456Z"
        first = ep.transform({"timestamp": instant, "bpm": 65, "source": "awake"})
        last = ep.transform({"timestamp": "1900-01-01T19:00:00.123456-05:00", "bpm": 55, "source": "sleep"})
        try:
            assert _upsert_batch(pg_engine, ep.table, ep.pk, [first]) == 1
            assert _upsert_batch(pg_engine, ep.table, ep.pk, [first, last]) == 2
            with pg_engine.connect() as conn:
                stored = conn.execute(
                    text("SELECT bpm, source FROM heartrate WHERE timestamp = :ts"), {"ts": instant}
                ).one()
            assert tuple(stored) == (55, "sleep")
        finally:
            with pg_engine.begin() as conn:
                conn.execute(text("DELETE FROM heartrate WHERE timestamp = :ts"), {"ts": instant})

    @pytest.mark.parametrize("duplicate", [False, True])
    def test_invalid_row_rolls_back_entire_batch(self, pg_engine, upsert_table, duplicate):
        from oura_ingest.ingest import _upsert_batch

        rows = [{"day": "2025-01-01", "score": 70}]
        if duplicate:
            rows.append({"day": "2025-01-01", "score": 80})
        rows.append({"day": None, "score": 90})
        with pytest.raises(DBAPIError) as error:
            _upsert_batch(pg_engine, upsert_table, "day", rows)
        assert (getattr(error.value.orig, "sqlstate", None) or error.value.orig.pgcode) == "23502"  # NOT NULL violation
        with pg_engine.connect() as conn:
            assert conn.scalar(text(f"SELECT count(*) FROM {upsert_table}")) == 0

    @pytest.mark.parametrize("backfill_first", [True, False])
    def test_backfill_and_scheduled_jobs_exclude_each_other(
        self, pg_engine, upsert_table, monkeypatch, tmp_path, backfill_first
    ):
        import threading
        from datetime import date
        from unittest.mock import Mock

        from oura_ingest import ingest
        from oura_ingest.endpoint import simple_endpoint

        endpoint = simple_endpoint(upsert_table, "day", lambda record: record)
        monkeypatch.setattr(ingest, "ALL_ENDPOINTS", [endpoint])
        monkeypatch.setattr(ingest, "_SENTINEL_PATH", tmp_path / "last-sync")
        day = date(2025, 4, 1)
        monkeypatch.setattr(ingest.cfg, "local_date", lambda: day)
        primary, competing = Mock(), Mock()
        competing.fetch_all.return_value = iter([{"day": day, "score": 91}])
        backfill = {"only_endpoint": endpoint.name, "backfill_from": date(2024, 1, 1)}
        first, second = (backfill, {}) if backfill_first else ({}, backfill)
        attempts = []

        def fetching():
            # Independent processes have different thread locks and share only the database.
            with monkeypatch.context() as other:
                other.setattr(ingest, "_sync_lock", threading.Lock())
                attempts.append(ingest.sync_all(pg_engine, competing, **second))
            yield {"day": day, "score": 72}

        primary.fetch_all.return_value = fetching()
        try:
            assert ingest.sync_all(pg_engine, primary, **first)
            assert attempts == [False]
            competing.fetch_all.assert_not_called()
            assert ingest.sync_all(pg_engine, competing, **second)
            with pg_engine.connect() as conn:
                assert conn.scalar(text(f"SELECT score FROM {upsert_table}")) == 91
                assert (
                    conn.scalar(text("SELECT count(*) FROM sync_history WHERE endpoint=:ep"), {"ep": endpoint.name})
                    == 2
                )
        finally:
            with pg_engine.begin() as conn:
                conn.execute(text("DELETE FROM sync_history WHERE endpoint=:ep"), {"ep": endpoint.name})
                conn.execute(text("DELETE FROM sync_log WHERE endpoint=:ep"), {"ep": endpoint.name})

    def test_rejected_success_history_rolls_back_the_cursor(self, pg_engine, upsert_table, monkeypatch, tmp_path):
        from datetime import date
        from unittest.mock import Mock

        from oura_ingest import ingest
        from oura_ingest.endpoint import simple_endpoint
        from sqlalchemy.exc import SQLAlchemyError

        endpoint = simple_endpoint(upsert_table, "day", lambda record: record)
        client = Mock()
        client.fetch_all.return_value = iter([{"day": "2025-03-25", "score": 87}])
        monkeypatch.setattr(ingest, "ALL_ENDPOINTS", [endpoint])
        monkeypatch.setattr(ingest, "_SENTINEL_PATH", tmp_path / "last-sync")
        monkeypatch.setattr(ingest.cfg, "local_date", lambda: date(2025, 4, 1))
        record_history = ingest._record_sync_history

        def reject_success(connection, name, count, duration, status, error=None):
            if status == "success":
                raise SQLAlchemyError("history unavailable")
            record_history(connection, name, count, duration, status, error)

        monkeypatch.setattr(ingest, "_record_sync_history", reject_success)
        params = {"ep": endpoint.name}
        try:
            with pg_engine.begin() as conn:
                conn.execute(
                    text(
                        "INSERT INTO sync_log (endpoint, last_sync_date, record_count) VALUES (:ep, '2025-03-22', 42)"
                    ),
                    params,
                )
            assert not ingest.sync_all(pg_engine, client)
            with pg_engine.connect() as conn:
                summary = conn.execute(
                    text(
                        "SELECT last_sync_date, record_count, last_success_at, last_error "
                        "FROM sync_log WHERE endpoint=:ep"
                    ),
                    params,
                ).one()
                assert tuple(summary) == (date(2025, 3, 22), 42, None, "history unavailable")
                attempt = conn.execute(
                    text("SELECT status, record_count FROM sync_history WHERE endpoint=:ep"), params
                ).one()
                assert tuple(attempt) == ("error", 1)
            assert not ingest._SENTINEL_PATH.exists()
        finally:
            with pg_engine.begin() as conn:
                conn.execute(text("DELETE FROM sync_history WHERE endpoint=:ep"), params)
                conn.execute(text("DELETE FROM sync_log WHERE endpoint=:ep"), params)

    def test_backfill_retries_in_place_and_preserves_newer_cursors(
        self, pg_engine, upsert_table, monkeypatch, tmp_path
    ):
        from datetime import date
        from unittest.mock import Mock

        from oura_ingest import ingest
        from oura_ingest.endpoint import simple_endpoint

        endpoint = simple_endpoint(upsert_table, "day", lambda record: record)
        monkeypatch.setattr(ingest, "ALL_ENDPOINTS", [endpoint])
        monkeypatch.setattr(ingest, "_SENTINEL_PATH", tmp_path / "last-sync")
        today = date(2025, 4, 1)
        monkeypatch.setattr(ingest.cfg, "local_date", lambda: today)
        previous = date(2025, 3, 20)
        newer = date(2025, 4, 2)
        start = date(2024, 1, 1)
        record = {"day": start, "score": 90, "note": "recovered"}
        client = Mock()

        def interrupted():
            yield record
            raise ConnectionError("next page unavailable")

        def concurrent_sync():
            with pg_engine.begin() as conn:
                ingest._update_sync_log(conn, endpoint.name, 42, newer)
            yield record

        try:
            ingest._upsert_batch(pg_engine, upsert_table, "day", [{"day": start, "score": 85}])
            with pg_engine.begin() as conn:
                ingest._update_sync_log(conn, endpoint.name, 3, previous)
            for stream, backfill, success, cursor, count in [
                (interrupted(), start, False, previous, 3),
                (iter([record]), start, True, today, 1),
                (concurrent_sync(), start, True, newer, 42),
                (iter([]), None, True, newer, 42),
            ]:
                client.fetch_all.return_value = stream
                assert (
                    ingest.sync_all(pg_engine, client, only_endpoint=endpoint.name, backfill_from=backfill) is success
                )
                with pg_engine.connect() as conn:
                    status = conn.execute(
                        text("SELECT last_sync_date, record_count FROM sync_log WHERE endpoint = :ep"),
                        {"ep": endpoint.name},
                    ).one()
                    assert tuple(status) == (cursor, count)
                    stored = conn.execute(text(f"SELECT score, note FROM {upsert_table}")).one()
                    assert tuple(stored) == (90, "recovered")
        finally:
            with pg_engine.begin() as conn:
                conn.execute(text("DELETE FROM sync_history WHERE endpoint = :ep"), {"ep": endpoint.name})
                conn.execute(text("DELETE FROM sync_log WHERE endpoint = :ep"), {"ep": endpoint.name})

    def test_multi_row_batch_normalises_missing_columns_to_null(self, pg_engine, upsert_table):
        from oura_ingest.ingest import _upsert_batch

        rows = [{"day": "2025-02-01", "score": 70}, {"day": "2025-02-02", "note": "rest day"}]
        assert _upsert_batch(pg_engine, upsert_table, "day", rows) == 2
        with pg_engine.connect() as conn:
            stored = {
                r.day.isoformat(): (r.score, r.note)
                for r in conn.execute(text(f"SELECT day, score, note FROM {upsert_table} ORDER BY day"))
            }
        # Within one batch, every row carries the full column union; the column absent from a
        # given row is written as NULL.
        assert stored["2025-02-01"] == (70, None)
        assert stored["2025-02-02"] == (None, "rest day")

    def test_upsert_batch_only_updates_columns_present_in_the_batch(self, pg_engine, upsert_table):
        """Primitive-level contract of _upsert_batch itself: a column absent from the whole
        batch's key union is left out of the UPDATE SET clause and therefore preserved on
        conflict. NOTE: this preservation path is NOT reached by the real sync - production
        transforms emit a fixed key set (rec.get(...) -> None), so omitted API fields arrive as
        explicit NULLs instead of absent keys. See
        test_overlap_resync_through_transform_overwrites_omitted_fields for what actually happens
        end to end."""
        from oura_ingest.ingest import _upsert_batch

        # Seed a row with both columns populated.
        _upsert_batch(pg_engine, upsert_table, "day", [{"day": "2025-03-01", "score": 50, "note": "keep me"}])

        # Upsert the same PK with 'note' absent from the entire batch -> not in UPDATE SET.
        _upsert_batch(pg_engine, upsert_table, "day", [{"day": "2025-03-01", "score": 51}])

        with pg_engine.connect() as conn:
            row = conn.execute(text(f"SELECT score, note FROM {upsert_table} WHERE day = '2025-03-01'")).fetchone()
        assert row.score == 51  # updated
        assert row.note == "keep me"  # preserved: column was not part of the batch

    @pytest.fixture
    def sleep_probe_id(self, pg_engine):
        probe = "_test_overlap_resync_probe"
        with pg_engine.begin() as conn:
            conn.execute(text("DELETE FROM sleep WHERE id = :i"), {"i": probe})
        try:
            yield probe
        finally:
            with pg_engine.begin() as conn:
                conn.execute(text("DELETE FROM sleep WHERE id = :i"), {"i": probe})

    def test_overlap_resync_through_transform_overwrites_omitted_fields(self, pg_engine, sleep_probe_id):
        """The REAL overlap-sync path, end to end (real _transform_sleep + _upsert_batch against
        the real sleep table). Because the transform always emits the heart_rate/hrv keys (None
        when the API omits them), a re-fetch that drops those fields overwrites the previously
        stored intra-night JSONB with NULL. This documents and guards the actual behaviour - the
        API is treated as source of truth on every conflict - so the data-loss surface is explicit
        instead of hidden behind a primitive-level test that production never exercises."""
        from oura_ingest.endpoints.sleep import _transform_sleep
        from oura_ingest.ingest import _upsert_batch

        full = {
            "id": sleep_probe_id,
            "day": "1999-12-31",
            "type": "long_sleep",
            "heart_rate": {"items": [60, 61]},
            "hrv": {"items": [40]},
        }
        _upsert_batch(pg_engine, "sleep", "id", [_transform_sleep(full)])
        with pg_engine.connect() as conn:
            stored = conn.execute(text("SELECT heart_rate FROM sleep WHERE id = :i"), {"i": sleep_probe_id}).scalar()
        assert stored is not None  # intra-night HR persisted on first sync

        # Overlap re-fetch of the same session, this time with heart_rate/hrv absent from the payload.
        omitted = {"id": sleep_probe_id, "day": "1999-12-31", "type": "long_sleep"}
        _upsert_batch(pg_engine, "sleep", "id", [_transform_sleep(omitted)])
        with pg_engine.connect() as conn:
            after = conn.execute(
                text("SELECT heart_rate, hrv FROM sleep WHERE id = :i"), {"i": sleep_probe_id}
            ).fetchone()
        # Overwritten with NULL. If preserving fields across overlap sync ever becomes a required
        # invariant, this is the test that must change, together with the transform/upsert learning
        # to distinguish an absent field from an explicit NULL.
        assert after.heart_rate is None
        assert after.hrv is None


@pytest.mark.parametrize("phase", ["first_response", "second_batch", "empty_response"])
def test_lost_import_session_never_overwrites_a_newer_import(sleep_import, monkeypatch, caplog, phase):
    """While the first API call waits, another importer can take over after a restart."""
    import threading
    from unittest.mock import Mock

    from oura_ingest import db, ingest

    engine, client = sleep_import
    acquired = []
    requests = []
    handover = []
    day = "2026-12-31"
    current = {"id": "latest", "day": day, "type": "long_sleep", "total_sleep_duration": 27000}
    older = dict(current, total_sleep_duration=20000)

    def locked(conn, cursor, statement, *args):
        if statement == str(db.SYNC_LOCK):
            acquired.append(cursor.connection.info.backend_pid)

    def fetch(collection, *args, **kwargs):
        requests.append(collection)
        if collection != "sleep":
            return
        if phase == "second_batch":
            yield dict(current, id="committed", day="2026-12-30")
        # Disconnect only this test's session. No dangling transaction may wait on the HTTP response.
        with engine.connect() as control:
            pid = acquired[0]
            assert control.scalar(text("SELECT state FROM pg_stat_activity WHERE pid=:pid"), {"pid": pid}) == "idle"
            assert control.scalar(text("SELECT pg_terminate_backend(:pid, 5000)"), {"pid": pid})
        other = Mock()
        other.fetch_all.return_value = iter([current])
        with monkeypatch.context() as replacement:
            replacement.setattr(ingest, "_sync_lock", threading.Lock())
            assert ingest.sync_all(engine, other, only_endpoint="sleep")
        handover.append(True)
        if phase != "empty_response":
            yield older

    monkeypatch.setattr(ingest, "BATCH_SIZE", 1)
    monkeypatch.setattr(client, "fetch_all", fetch)
    event.listen(engine, "after_cursor_execute", locked)
    try:
        restarted = ingest.sync_all(engine, client)
    finally:
        event.remove(engine, "after_cursor_execute", locked)
    assert handover == [True]
    assert not restarted
    assert requests == ["sleep"]
    assert "lock" in caplog.text.lower()
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT total_sleep FROM sleep WHERE id='latest'")) == 27000
        assert conn.scalar(text("SELECT count(*) FROM sleep")) == 1 + (phase == "second_batch")
        assert conn.scalar(text("SELECT count(*) FROM sync_history")) == 1
        assert conn.scalar(text("SELECT consecutive_failures FROM sync_log WHERE endpoint='sleep'")) == 0
    monkeypatch.setattr(client, "fetch_all", Mock(return_value=[]))
    assert ingest.sync_all(engine, client)


def test_stop_between_collections_does_not_claim_a_complete_sync(sleep_import, monkeypatch, caplog):
    from oura_ingest import ingest

    engine, client = sleep_import
    calls = []
    real_sync = ingest.sync_endpoint

    def stop_after_commit(*args, **kwargs):
        result = real_sync(*args, **kwargs)
        ingest.stop_requested.set()
        return result

    def fetch(endpoint, *args, **kwargs):
        calls.append(endpoint)
        return [{"day": "2026-12-30", "id": "n", "type": "long_sleep", "total_sleep_duration": 24000}]

    monkeypatch.setattr(client, "fetch_all", fetch)
    monkeypatch.setattr(ingest, "sync_endpoint", stop_after_commit)
    try:
        with caplog.at_level("INFO"):
            assert not ingest.sync_all(engine, client)
    finally:
        ingest.stop_requested.clear()
    assert calls == ["sleep"]
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT total_sleep FROM sleep_primary")) == 24000
    assert "Stopped" in caplog.text
    assert "Sync complete" not in caplog.text
    assert not ingest._SENTINEL_PATH.exists()
