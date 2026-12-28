"""Checks for the optional Home Assistant view and login.

scripts/validate-home-assistant.py covers a real Home Assistant, the PostgreSQL upgrade and the backup.
"""

import os
import re
import subprocess
import uuid
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import Mock

import pandas as pd
import pytest
from data.postgres_provider import PostgresProvider
from sqlalchemy import create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import OperationalError, ProgrammingError

import streamlit as st

ROOT = Path(__file__).parent.parent
OPTION = ROOT / "postgres/optional-home-assistant"
PACKAGE = (OPTION / "oura.yaml").read_text()
GUIDE = (ROOT / "docs/home-assistant.md").read_text()
LOGIN = "oura_home_assistant"
TODAY = date(2026, 3, 9)

# Home Assistant users rely on these names, types and units. Record any change in the changelog.
COLUMNS = {
    "day": "date",
    "sleep_score": "integer",
    "readiness_score": "integer",
    "sleep_hours": "numeric",
    "hrv_ms": "real",
    "imported_at": "timestamp with time zone",
    "checked_at": "timestamp with time zone",
}


def test_default_stack_leaves_the_option_out():
    for name in (
        "docker-compose.yaml",
        "compose.demo.yaml",
        "postgres/init.sql",
        "postgres/configure-grafana-role.sql",
    ):
        assert "home_assistant" not in (ROOT / name).read_text().lower().replace("-", "_"), name


def test_guide_and_package_agree_with_the_view():
    documented = re.findall(r"^\| `(\w+)` \|", GUIDE, flags=re.MULTILINE)
    used = re.findall(r"state_attr\([^)]*'(\w+)'\)", PACKAGE)

    assert documented == list(COLUMNS)
    assert len(used) == 5 and set(used) <= set(COLUMNS)
    assert "entity_id: binary_sensor.oura_night_ready" in PACKAGE


class Database:
    """A database of its own on the server selected by TEST_DATABASE_URL. Logins are shared by the whole server."""

    def __init__(self):
        self.server = make_url(os.environ["TEST_DATABASE_URL"])
        self.admin = create_engine(self.server, isolation_level="AUTOCOMMIT")
        self.name = f"oura_home_assistant_{uuid.uuid4().hex[:8]}"
        self.url = self.server.set(database=self.name)
        self.engine = create_engine(self.url)

    def psql(self, *files: Path, password: str = "", check: bool = True) -> subprocess.CompletedProcess:
        # SQLAlchemy also accepts Unix sockets and ports as URL query parameters.
        _, params = self.engine.dialect.create_connect_args(self.url)
        env = os.environ | {
            "PGHOST": params.get("host", ""),
            "PGPORT": str(params.get("port", 5432)),
            "PGUSER": params.get("user", ""),
            "PGPASSWORD": params.get("password", ""),
            "PGDATABASE": self.name,
            "GRAFANA_DB_PASSWORD": os.environ.get("GRAFANA_DB_PASSWORD", "oura_grafana"),
            "HOME_ASSISTANT_DB_PASSWORD": password,
        }
        command = ["psql", "-X", "-v", "ON_ERROR_STOP=1", *(part for file in files for part in ("-f", str(file)))]
        return subprocess.run(command, env=env, check=check, capture_output=True, text=True)

    def migrate(self):
        self.psql(ROOT / "postgres/init.sql", ROOT / "postgres/configure-grafana-role.sql")

    def install(self, **options):
        return self.psql(OPTION / "install.sql", **options)

    def remove(self):
        return self.psql(OPTION / "remove.sql")

    def scalar(self, query: str):
        with self.engine.begin() as conn:
            return conn.exec_driver_sql(query).scalar()

    def execute(self, query: str):
        with self.engine.begin() as conn:
            conn.exec_driver_sql(query)

    def login(self, password: str, query: str = "SELECT count(*) FROM home_assistant.latest_night"):
        engine = create_engine(self.url.set(username=LOGIN, password=password))
        try:
            with engine.connect() as conn:
                return conn.exec_driver_sql(query).scalar()
        finally:
            engine.dispose()


@pytest.mark.parametrize(
    ("address", "host", "port"),
    [
        ("@127.0.0.1:42001/oura", "127.0.0.1", "42001"),
        ("@/oura?host=%2Fsome%2Fsocket&port=5411", "/some/socket", "5411"),
    ],
)
def test_psql_uses_the_same_test_database_as_the_driver(monkeypatch, address, host, port):
    monkeypatch.setenv("TEST_DATABASE_URL", "postgresql+psycopg2://oura" + address)
    run = Mock()
    monkeypatch.setattr(subprocess, "run", run)
    db = Database()
    try:
        db.migrate()
        connection = run.call_args.kwargs["env"]
        assert (connection["PGHOST"], connection["PGPORT"], connection["PGDATABASE"]) == (host, port, db.name)
    finally:
        db.engine.dispose()
        db.admin.dispose()


@pytest.fixture(scope="module")
def server():
    if not os.getenv("TEST_DATABASE_URL"):
        pytest.skip("Set TEST_DATABASE_URL for PostgreSQL tests")
    database = Database()
    with database.admin.connect() as conn:
        # These tests change and remove the login, so never run them next to a real installation.
        if conn.exec_driver_sql(f"SELECT to_regrole('{LOGIN}') IS NOT NULL").scalar():
            pytest.fail(f"The login {LOGIN} already exists. TEST_DATABASE_URL must point to a disposable server.")
        conn.exec_driver_sql(f"CREATE DATABASE {database.name}")
        try:
            database.migrate()
            yield database
        finally:
            database.engine.dispose()
            conn.exec_driver_sql(f"DROP DATABASE IF EXISTS {database.name} WITH (FORCE)")
            conn.exec_driver_sql(f"DROP ROLE IF EXISTS {LOGIN}")
            database.admin.dispose()


@pytest.fixture
def database(server):
    server.password = uuid.uuid4().hex
    server.install(password=server.password)
    yield server
    server.remove()


@pytest.fixture
def view(database):
    """Add rows as the owner, then read the view as the login. Nothing is committed."""
    with database.engine.connect() as conn:

        def read(rows: list[tuple[str, dict]]):
            for table, row in rows:
                values = ", ".join(f":{name}" for name in row)
                conn.execute(text(f"INSERT INTO {table} ({', '.join(row)}) VALUES ({values})"), row)
            conn.exec_driver_sql(f"SET LOCAL ROLE {LOGIN}")
            result = conn.exec_driver_sql("SELECT * FROM home_assistant.latest_night").mappings().all()
            conn.exec_driver_sql("RESET ROLE")
            return result

        read.connection = conn
        yield read


def session(id: str, day: date = TODAY, type: str = "long_sleep", total_sleep: int | None = 27000, **values):
    return "sleep", {"id": id, "day": day, "type": type, "total_sleep": total_sleep} | values


# -- What the view returns --


def test_columns_keep_their_names_types_and_order(database):
    with database.engine.connect() as conn:
        columns = conn.exec_driver_sql("""
            SELECT attname, format_type(atttypid, NULL) FROM pg_attribute
            WHERE attrelid = 'home_assistant.latest_night'::regclass AND attnum > 0 ORDER BY attnum
        """)
        assert dict(columns.all()) == COLUMNS


def test_no_night_gives_no_row(view):
    assert view([session("nap", type="late_nap"), ("daily_sleep", {"day": TODAY, "score": 80})]) == []


def test_latest_main_night_wins_over_naps_and_shorter_sessions(view):
    yesterday = TODAY - timedelta(days=1)
    [row] = view(
        [
            session("older", yesterday, total_sleep=36000),
            session("a-short", total_sleep=3600),
            session("b-tied", total_sleep=26850, average_hrv=42.5),
            session("c-tied", total_sleep=26850, average_hrv=99),
            session("d-unknown", total_sleep=None),
            session("nap", TODAY + timedelta(days=1), type="late_nap", total_sleep=40000),
            session("deleted", TODAY + timedelta(days=1), type="deleted", total_sleep=40000),
            ("daily_sleep", {"day": yesterday, "score": 11}),
            ("daily_sleep", {"day": TODAY, "score": 81}),
            ("daily_readiness", {"day": TODAY, "score": 77}),
        ]
    )

    assert (row["day"], row["sleep_score"], row["readiness_score"]) == (TODAY, 81, 77)
    assert (float(row["sleep_hours"]), row["hrv_ms"]) == (7.46, 42.5)


def test_missing_readings_stay_empty_and_zero_stays_zero(view):
    yesterday = {"day": TODAY - timedelta(days=1), "score": 90}
    [row] = view([session("night", total_sleep=None), ("daily_sleep", yesterday), ("daily_readiness", yesterday)])
    assert [row[name] for name in ("sleep_score", "readiness_score", "sleep_hours", "hrv_ms")] == [None] * 4

    [row] = view([session("next", TODAY + timedelta(days=1), total_sleep=0, average_hrv=0)])
    assert (row["sleep_hours"], row["hrv_ms"]) == (0, 0)


@pytest.mark.parametrize(
    ("ages", "expected"),
    [
        pytest.param({"sleep": 1, "daily_sleep": 2, "daily_readiness": 3, "tag": 90}, 3, id="oldest-of-the-three"),
        pytest.param({"sleep": 1, "daily_sleep": 2}, None, id="one-never-imported"),
        pytest.param({"sleep": 1, "daily_sleep": 2, "daily_readiness": None}, None, id="one-always-failed"),
        pytest.param({}, None, id="nothing-imported"),
        pytest.param({"sleep": -1, "daily_sleep": 2, "daily_readiness": 3}, None, id="future-hidden-by-older"),
        pytest.param({"sleep": 0, "daily_sleep": 0, "daily_readiness": 0}, 0, id="current-instant"),
    ],
)
def test_import_time_covers_the_three_collections(view, ages, expected):
    now = view.connection.exec_driver_sql("SELECT now()").scalar()
    synced = {name: None if age is None else now - timedelta(minutes=age) for name, age in ages.items()}
    [row] = view(
        [
            session("night", updated_at=now - timedelta(hours=1)),
            *(("sync_log", {"endpoint": n, "last_success_at": at}) for n, at in synced.items()),
        ]
    )

    assert row["imported_at"] == (None if expected is None else now - timedelta(minutes=expected))
    assert row["checked_at"] == now.replace(second=0, microsecond=0)


@pytest.mark.parametrize("failed", ["sleep", "daily_sleep", "daily_readiness", "workout"])
@pytest.mark.parametrize(
    "failure",
    [
        pytest.param({"last_error": "Interrupted import", "consecutive_failures": 1}, id="failed"),
        pytest.param({"last_error": "Interrupted import"}, id="error-only"),
        pytest.param({"consecutive_failures": 1}, id="count-only"),
    ],
)
def test_home_assistant_waits_for_a_successful_retry(view, failed, failure):
    now = view.connection.exec_driver_sql("SELECT now()").scalar()
    earlier = now - timedelta(minutes=10)
    rows = [session("night", updated_at=earlier), ("daily_sleep", {"day": TODAY, "score": 81, "updated_at": earlier})]
    for name in ("sleep", "daily_sleep", "daily_readiness", "workout"):
        entry = {"endpoint": name, "last_success_at": now - timedelta(minutes=10)}
        if name == failed:
            entry.update(failure)
        rows.append(("sync_log", entry))

    [row] = view(rows)
    assert row["sleep_score"] == 81
    assert row["imported_at"] == (now - timedelta(minutes=10) if failed == "workout" else None)

    view.connection.execute(
        text(
            "UPDATE sync_log SET last_success_at = now(), consecutive_failures = 0, last_error = NULL "
            "WHERE endpoint = :ep"
        ),
        {"ep": failed},
    )
    [restored] = view([])
    assert restored["imported_at"] == now - timedelta(minutes=10)


@pytest.mark.parametrize("unfinished", ["sleep", "daily_sleep", "daily_readiness"])
def test_a_committed_batch_waits_for_its_own_success(view, unfinished):
    # The importer commits batches separately and records a success only at the end.
    now = view.connection.exec_driver_sql("SELECT now()").scalar()
    earlier = now - timedelta(minutes=10)
    rows = [
        session("night", updated_at=now),
        ("daily_sleep", {"day": TODAY, "score": 81, "updated_at": now}),
        ("daily_readiness", {"day": TODAY, "score": 77, "updated_at": now}),
    ]
    for name in ("sleep", "daily_sleep", "daily_readiness"):
        rows.append(("sync_log", {"endpoint": name, "last_success_at": earlier if name == unfinished else now}))

    [partial] = view(rows)
    assert partial["imported_at"] is None
    assert partial["sleep_score"] == 81
    view.connection.execute(
        text("UPDATE sync_log SET last_success_at = now() WHERE endpoint = :ep"), {"ep": unfinished}
    )
    [complete] = view([])
    assert complete["imported_at"] == now


def test_a_later_correction_does_not_require_fresh_imports_of_unchanged_readings(view):
    now = view.connection.exec_driver_sql("SELECT now()").scalar()
    earlier = now - timedelta(minutes=10)
    [row] = view(
        [
            session("night", updated_at=earlier),
            ("daily_sleep", {"day": TODAY, "score": 81, "updated_at": now}),
            ("sync_log", {"endpoint": "sleep", "last_success_at": earlier}),
            ("sync_log", {"endpoint": "daily_sleep", "last_success_at": now}),
            ("sync_log", {"endpoint": "daily_readiness", "last_success_at": earlier}),
        ]
    )
    assert row["readiness_score"] is None
    assert row["imported_at"] == earlier


def test_readings_match_streamlit(view, monkeypatch):
    monkeypatch.setattr(
        "data.postgres_provider.query_df",
        lambda sql, params=None: pd.read_sql(text(sql), view.connection, params=params),
    )
    [row] = view(
        [
            session("short", total_sleep=3600, average_hrv=20),
            session("main", total_sleep=25950, average_hrv=48.3),
            ("daily_sleep", {"day": TODAY, "score": 83}),
            ("daily_readiness", {"day": TODAY, "score": 74}),
        ]
    )
    st.cache_data.clear()
    try:
        provider = PostgresProvider()
        shown, scores = provider.sleep_session(TODAY), provider.latest_scores(TODAY)
    finally:
        st.cache_data.clear()

    assert row["day"] == shown["day"]
    assert float(row["sleep_hours"]) == pytest.approx(shown["total_sleep"] / 3600, abs=0.005)
    assert row["hrv_ms"] == pytest.approx(shown["average_hrv"])
    assert (row["sleep_score"], row["readiness_score"]) == (scores["sleep_score"], scores["readiness_score"])


# -- What the login can do --


def test_login_reads_the_view_and_nothing_else(database):
    with database.engine.connect() as conn:
        relations = """
            SELECT relation.oid::regclass::text FROM pg_class AS relation
            WHERE relnamespace::regnamespace::text !~ '^(pg_|information_schema$)'
              AND relkind IN ('r', 'p', 'v', 'm', 'f')
        """
        readable = f"{relations} AND has_any_column_privilege('{LOGIN}', relation.oid, 'SELECT')"
        assert conn.exec_driver_sql(readable).scalars().all() == ["home_assistant.latest_night"]
        writes = "INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN"
        if conn.dialect.server_version_info < (17,):
            writes = writes.removesuffix(", MAINTAIN")
        assert not conn.exec_driver_sql(f"{relations} AND has_table_privilege('{LOGIN}', oid, '{writes}')").all()
        rights = f"""
            SELECT has_schema_privilege('{LOGIN}', 'public', 'CREATE'),
                   has_schema_privilege('{LOGIN}', 'home_assistant', 'CREATE'),
                   has_database_privilege('{LOGIN}', current_database(), 'CREATE'),
                   rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls,
                   EXISTS (SELECT FROM pg_auth_members WHERE member = pg_roles.oid)
            FROM pg_roles WHERE rolname = '{LOGIN}'
        """
        assert not any(conn.exec_driver_sql(rights).one())
    assert database.login(database.password) == 0


@pytest.mark.parametrize(
    "statement",
    [
        "SELECT * FROM sleep",
        "SELECT * FROM sleep_primary",
        "SELECT * FROM enhanced_tag",
        "SELECT * FROM personal_info",
        "SELECT * FROM oauth_token_state",
        "SELECT * FROM sync_log",
        "DELETE FROM daily_sleep",
        "DROP VIEW home_assistant.latest_night",
        "CREATE TABLE home_assistant.notes (note text)",
        "SET ROLE oura_grafana",
    ],
)
def test_login_is_refused_even_without_its_read_only_setting(database, statement):
    engine = create_engine(database.url.set(username=LOGIN, password=database.password))
    try:
        with engine.connect() as conn:
            assert conn.exec_driver_sql("SHOW default_transaction_read_only").scalar() == "on"
            conn.commit()
            conn.exec_driver_sql("SET default_transaction_read_only = off")
            conn.commit()
            with pytest.raises(ProgrammingError, match="permission denied|must be owner"):
                conn.exec_driver_sql(statement)
    finally:
        engine.dispose()


# -- Installing again, migrating and removing --


def test_migrations_run_with_the_option_installed(database):
    # init.sql rebuilds this earlier definition, and PostgreSQL refuses while another view uses it.
    database.execute("""
        DROP MATERIALIZED VIEW sleep_primary;
        CREATE MATERIALIZED VIEW sleep_primary AS
            SELECT DISTINCT ON (day) * FROM sleep WHERE type = 'long_sleep' ORDER BY day, total_sleep DESC;
    """)
    database.migrate()
    database.migrate()

    assert database.scalar("SELECT pg_get_viewdef('sleep_primary')").rstrip().endswith("id;")
    assert database.login(database.password) == 0
    access = "SELECT has_schema_privilege('oura_grafana', 'home_assistant', 'USAGE')"
    assert database.scalar(access) is False


def test_installing_again_repairs_access_and_keeps_the_password(database):
    database.execute(f"""
        GRANT SELECT ON sleep, personal_info TO {LOGIN};
        REVOKE SELECT ON home_assistant.latest_night FROM {LOGIN};
        ALTER ROLE {LOGIN} CREATEDB NOLOGIN;
    """)
    result = database.install()

    assert not result.stderr, result.stderr
    test_login_reads_the_view_and_nothing_else(database)


def test_a_new_password_replaces_the_previous_one(database):
    replacement = uuid.uuid4().hex
    result = database.install(password=replacement)

    assert replacement not in result.stdout + result.stderr
    assert database.login(replacement) == 0
    with pytest.raises(OperationalError, match="password authentication failed"):
        database.login(database.password)


@pytest.mark.parametrize("password", ["", "too-short", "needs/escaping@in-the-address", "quote'quote'quote"])
def test_first_installation_refuses_an_unusable_password(server, password):
    result = server.install(password=password, check=False)

    assert result.returncode == 3
    assert "HOME_ASSISTANT_DB_PASSWORD needs at least 16 characters" in result.stderr
    assert not password or password not in result.stderr
    assert server.scalar(f"SELECT to_regrole('{LOGIN}') IS NULL AND to_regnamespace('home_assistant') IS NULL")


@pytest.mark.parametrize("existing", ["role", "schema"])
def test_an_unrelated_name_is_never_taken_over_or_removed(server, existing):
    if existing == "role":
        server.execute(f"CREATE ROLE {LOGIN} NOLOGIN")
        unchanged = f"SELECT NOT rolcanlogin FROM pg_roles WHERE rolname = '{LOGIN}'"
        cleanup = f"DROP ROLE IF EXISTS {LOGIN}"
    else:
        server.execute("CREATE SCHEMA home_assistant")
        unchanged = "SELECT to_regnamespace('home_assistant') IS NOT NULL"
        cleanup = "DROP SCHEMA IF EXISTS home_assistant"
    try:
        for script in ("remove", "install"):
            result = server.psql(OPTION / f"{script}.sql", password=uuid.uuid4().hex, check=False)
            assert result.returncode == 3 and "already in use" in result.stderr
            assert server.scalar(unchanged)
    finally:
        server.execute(cleanup)


def test_removal_clears_everything_and_can_run_again(database):
    tables = "SELECT count(*) FROM pg_class WHERE relnamespace = 'public'::regnamespace"
    before = database.scalar(tables)
    for _ in range(2):
        assert not database.remove().stderr

    assert database.scalar(f"SELECT to_regrole('{LOGIN}') IS NULL AND to_regnamespace('home_assistant') IS NULL")
    assert database.scalar(tables) == before
    assert database.scalar("SELECT has_table_privilege('oura_grafana', 'sleep', 'SELECT')")


def test_removal_stops_before_an_object_that_depends_on_the_view(database):
    database.execute("CREATE VIEW my_report AS SELECT day FROM home_assistant.latest_night")
    try:
        result = database.psql(OPTION / "remove.sql", check=False)
        assert result.returncode == 3 and "my_report" in result.stderr
        assert database.login(database.password) == 0
    finally:
        database.execute("DROP VIEW my_report")
