#!/usr/bin/env python3
"""Check the optional Home Assistant access with a real Home Assistant, disposable containers and synthetic rows.

The stack runs from a temporary copy with the shipped SQL and package. It never reads .env, publishes no port,
and its Docker network has no route to the local network or the Internet.
If Docker has no address pool left, set HOME_ASSISTANT_TEST_SUBNET to an unused local subnet.
"""

import json
import os
import re
import secrets
import shutil
import signal
import subprocess
import sys
import tempfile
import textwrap
import time
from datetime import UTC, date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OPTION = "postgres/optional-home-assistant"
COMPOSE_FILES = "docker-compose.yaml:tests/fixtures/home-assistant/compose.yaml"
PREVIOUS = {"COMPOSE_FILE": f"{COMPOSE_FILES}:postgres/compose.pg18.yaml"}
NIGHT, READY = "sensor.oura_latest_night", "binary_sensor.oura_night_ready"
HOME_ASSISTANT = "http://127.0.0.1:8123"
# The package allows five minutes without an answer, so leave some margin for a slow machine.
FROZEN_TIMEOUT = 420

# The local date always differs from the UTC date and stays at least two hours away from midnight.
OFFSET = 14 if datetime.now(UTC).hour >= 10 else -12
TIME_ZONE = f"Etc/GMT{-OFFSET:+d}"
TODAY = datetime.now(timezone(timedelta(hours=OFFSET))).date()
YESTERDAY = TODAY - timedelta(days=1)


class Stack:
    def __init__(self, work: Path):
        self.work = work
        self.project = f"oura-home-assistant-test-{secrets.token_hex(4)}"
        self.password = secrets.token_hex(24)
        self.token = ""
        # Personal settings can also be exported in the shell. Keep only what Docker itself needs.
        kept = ("PATH", "HOME", "TMPDIR", "XDG_RUNTIME_DIR", "HOME_ASSISTANT_TEST_SUBNET")
        self.env = {k: v for k, v in os.environ.items() if k in kept or k.startswith("DOCKER_")}
        self.env |= {
            "COMPOSE_DISABLE_ENV_FILE": "1",
            "COMPOSE_FILE": COMPOSE_FILES,
            "COMPOSE_PROJECT_NAME": self.project,
            "POSTGRES_USER": "ring_owner",
            "POSTGRES_DB": "ring_history",
            "TEST_TIME_ZONE": TIME_ZONE,
        }

    def run(self, *command: str, env: dict | None = None, check: bool = True, **options):
        options = {"cwd": self.work, "capture_output": True, "text": True} | options
        result = subprocess.run(command, env=self.env | (env or {}), **options)
        if check and result.returncode:
            raise RuntimeError(f"{' '.join(command)} failed\n{result.stdout}{result.stderr}")
        return result

    def compose(self, *args: str, **options):
        return self.run("docker", "compose", *args, **options)

    def start(self, *services: str, **options):
        self.compose("up", "-d", "--wait", "--wait-timeout", "240", *services, **options)

    def psql(self, statements: str, database: str = "ring_history") -> str:
        command = ("psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "ring_owner", "-d", database, "-c", statements)
        return self.compose("exec", "-T", "postgres", *command).stdout.strip()

    def option(self, name: str, password: str = "", database: str = "$POSTGRES_DB"):
        """Run install.sql or remove.sql with the command given in docs/home-assistant.md."""
        with (self.work / OPTION / f"{name}.sql").open() as script:
            shell = f'psql -X -U "$POSTGRES_USER" -d "{database}"'
            command = ("exec", "-T", "-e", "HOME_ASSISTANT_DB_PASSWORD", "postgres", "sh", "-c", shell)
            return self.compose(*command, env={"HOME_ASSISTANT_DB_PASSWORD": password}, stdin=script)

    def read_as_home_assistant(self, query: str, database: str = "ring_history", check: bool = True):
        """Connect over TCP, where the server asks for the password."""
        address = f"postgresql://oura_home_assistant@postgres/{database}"
        command = ("exec", "-T", "-e", "PGPASSWORD", "postgres", "psql", "-XqAt", address, "-c", query)
        return self.compose(*command, env={"PGPASSWORD": self.password}, check=check)

    def api(self, path: str, body: dict | None = None, **options) -> str:
        command = ["curl", "-sS", "--fail-with-body", "-H", f"Authorization: Bearer {self.token}"]
        if body is not None:
            command += ["--json", json.dumps(body)]
        return self.compose("exec", "-T", "home-assistant", *command, HOME_ASSISTANT + path, **options).stdout

    def sign_in(self):
        user = {"name": "Test", "username": "test", "password": secrets.token_hex(12), "language": "en"}
        client = f"{HOME_ASSISTANT}/"
        code = json.loads(self.api("/api/onboarding/users", user | {"client_id": client}))["auth_code"]
        form = [f"grant_type=authorization_code&client_id={client}&code={code}", f"{HOME_ASSISTANT}/auth/token"]
        answer = self.compose("exec", "-T", "home-assistant", "curl", "-sS", "--fail-with-body", "-d", *form)
        self.token = json.loads(answer.stdout)["access_token"]

    def wait(self, description: str, condition, timeout: int = 90):
        deadline = time.monotonic() + timeout
        while not condition():
            if time.monotonic() > deadline:
                raise AssertionError(f"Timed out waiting for {description}")
            time.sleep(2)

    def wait_started(self):
        def running():
            answer = self.api("/api/config", check=False)
            return answer.startswith("{") and json.loads(answer).get("state") == "RUNNING"

        self.wait("Home Assistant to start", running, timeout=180)
        # Automations that react to the start get the time to finish.
        time.sleep(3)

    def restart_home_assistant(self):
        self.compose("restart", "home-assistant")
        self.wait_started()

    def entity(self, entity: str) -> dict:
        return json.loads(self.api(f"/api/states/{entity}"))

    def refresh(self) -> dict:
        """Ask for the reading that Home Assistant otherwise repeats every 30 seconds."""
        self.api("/api/services/homeassistant/update_entity", {"entity_id": NIGHT})
        return self.entity(NIGHT)

    def check(self, *, ready: bool, changes: int):
        time.sleep(1)
        state = self.entity(READY)["state"]
        counted = int(self.entity("counter.light_changes")["state"])
        expected = ("on" if ready else "off", changes)
        assert (state, counted) == expected, f"Expected {expected}, got {(state, counted)} from {self.entity(NIGHT)}"


def night(day: date, score: int | None, readiness: int | None = 77) -> str:
    return f"""
        INSERT INTO sleep (id, day, type, total_sleep, average_hrv)
        VALUES ('night-{day}', '{day}', 'long_sleep', 26850, 42.5) ON CONFLICT (id) DO NOTHING;
        INSERT INTO daily_sleep (day, score) VALUES ('{day}', {"NULL" if score is None else score})
        ON CONFLICT (day) DO UPDATE SET score = EXCLUDED.score;
        INSERT INTO daily_readiness (day, score) VALUES ('{day}', {"NULL" if readiness is None else readiness})
        ON CONFLICT (day) DO UPDATE SET score = EXCLUDED.score;
    """


def imported(age: str) -> str:
    return f"""
        INSERT INTO sync_log (endpoint, last_success_at)
        SELECT endpoint, now() - INTERVAL '{age}' FROM unnest(ARRAY['sleep', 'daily_sleep', 'daily_readiness']) endpoint
        ON CONFLICT (endpoint) DO UPDATE SET last_success_at = EXCLUDED.last_success_at,
            last_error = NULL, consecutive_failures = 0;
    """


def earlier_primary_view() -> str:
    """The definition that postgres/init.sql replaces, as in an older or a future schema."""
    return """
        DROP MATERIALIZED VIEW sleep_primary;
        CREATE MATERIALIZED VIEW sleep_primary AS
            SELECT DISTINCT ON (day) * FROM sleep WHERE type = 'long_sleep' ORDER BY day, total_sleep DESC;
    """


def check_rule(stack: Stack):
    """Render the shipped template at its limits, with chosen attributes in place of the sensor."""
    package = (ROOT / OPTION / "oura.yaml").read_text()
    template = textwrap.dedent(re.search(r"state: >-\n(.*?)\n\n", package, flags=re.DOTALL)[1])
    template, attributes = re.subn(r"state_attr\(night, ('\w+')\)", r"night.get(\1)", template)
    assert attributes == 4, template
    usual = {"day": 0, "sleep_score": 80, "imported_at": 1, "checked_at": 0}
    cases = [
        ({}, True),
        ({"imported_at": 119}, True),
        ({"imported_at": 121}, False),
        ({"imported_at": -240}, False),
        ({"imported_at": None}, False),
        ({"checked_at": 4}, True),
        ({"checked_at": 6}, False),
        ({"checked_at": None}, False),
        ({"sleep_score": 0}, True),
        ({"sleep_score": None}, False),
        ({"day": 1}, False),
        ({"day": -1}, False),
        # Home Assistant clears the attributes after an SQL error.
        (dict.fromkeys(usual), False),
    ]
    for changes, expected in cases:
        values = usual | changes
        if values["day"] is not None:
            values["day"] = str(TODAY - timedelta(days=values["day"]))
        for name in ("imported_at", "checked_at"):
            if values[name] is not None:
                values[name] = (datetime.now(UTC) - timedelta(minutes=values[name])).isoformat()
        literal = json.dumps(values).replace("null", "none")
        rendered, replaced = re.subn(rf"'{re.escape(NIGHT)}'", lambda _: literal, template)
        assert replaced == 1, template
        answer = stack.api("/api/template", {"template": rendered})
        assert answer.strip() == str(expected), f"{changes} gave {answer}"
    return len(cases)


def validate(stack: Stack):
    step = time.monotonic()

    def done(message: str):
        nonlocal step
        now = time.monotonic()
        print(f"ok {now - step:5.0f}s  {message}", flush=True)
        step = now

    installed = "SELECT to_regrole('oura_home_assistant') IS NOT NULL, to_regnamespace('home_assistant') IS NOT NULL"
    latest = "SELECT day, sleep_score, readiness_score, sleep_hours, hrv_ms FROM home_assistant.latest_night"

    stack.start("postgres", env=PREVIOUS)
    assert stack.psql(installed) == "f|f"
    stack.psql(night(YESTERDAY, 81) + imported("0 minutes"))
    stack.option("install", stack.password)
    assert stack.read_as_home_assistant(latest).stdout.strip() == f"{YESTERDAY}|81|77|7.46|42.5"
    done("PostgreSQL 18 starts without the option, then its login reads the view")

    stack.psql(earlier_primary_view())
    stack.compose("stop", "postgres")
    stack.run("make", "upgrade-postgres")
    stack.start("postgres")
    stack.run("make", "migrate")
    assert stack.psql("SHOW server_version_num").startswith("19")
    assert stack.read_as_home_assistant(latest).stdout.strip() == f"{YESTERDAY}|81|77|7.46|42.5"
    done("The upgrade to PostgreSQL 19 keeps the view, the login and its password")

    # A nap from today must not make last night look ready.
    stack.psql(f"INSERT INTO sleep (id, day, type, total_sleep) VALUES ('nap', '{TODAY}', 'late_nap', 5400)")
    address = f"postgresql://oura_home_assistant:{stack.password}@{stack.project}-postgres-1:5432/ring_history"
    (stack.work / "secrets.yaml").write_text(f"oura_db_url: {address}\n")
    stack.start("home-assistant")
    stack.sign_in()
    stack.wait_started()
    sensor = stack.entity(NIGHT)
    assert sensor["state"] == str(YESTERDAY) and sensor["attributes"]["sleep_score"] == 81, sensor
    stack.check(ready=False, changes=0)
    done(f"Home Assistant in {TIME_ZONE} reads last night's values and waits for today's")

    done(f"The freshness rule gives the expected answer in {check_rule(stack)} cases")

    # Nothing has run yet, so the once-a-day condition cannot hide a mistake in these four steps.
    stack.compose("stop", "postgres")
    sensor = stack.refresh()
    assert sensor["state"] == str(YESTERDAY) and "sleep_score" not in sensor["attributes"], sensor
    time.sleep(65)
    stack.check(ready=False, changes=0)
    stack.restart_home_assistant()
    stack.check(ready=False, changes=0)
    done("Yesterday's night does nothing with PostgreSQL stopped, before and after a restart")

    stack.start("postgres")
    stack.restart_home_assistant()
    # Use readings that predate the stale import, so only the two-hour limit blocks them.
    older = " ".join(
        f"UPDATE {table} SET updated_at = now() - interval '3 hours' WHERE day = '{TODAY}';"
        for table in ("sleep", "daily_sleep", "daily_readiness")
    )
    stack.psql(night(TODAY, 66) + older + imported("121 minutes"))
    stale = stack.refresh()
    assert stale["state"] == str(TODAY) and stale["attributes"]["imported_at"] is not None, stale
    stack.check(ready=False, changes=0)
    stack.psql(night(TODAY, None, None) + imported("0 minutes"))
    assert stack.refresh()["attributes"]["sleep_score"] is None
    stack.check(ready=False, changes=0)
    done("Today's night does nothing after a late import or before its score arrives")

    # A batch can become visible before the importer records a success or failure.
    stack.psql(f"UPDATE daily_sleep SET score = 82, updated_at = now() WHERE day = '{TODAY}'")
    partial = stack.refresh()["attributes"]
    assert partial["sleep_score"] == 82 and partial["imported_at"] is None, partial
    stack.check(ready=False, changes=0)
    stack.psql(
        "UPDATE sync_log SET last_error = 'Interrupted', consecutive_failures = 1 WHERE endpoint = 'daily_sleep'"
    )
    assert stack.refresh()["attributes"]["imported_at"] is None
    stack.check(ready=False, changes=0)
    done("An unfinished score import cannot switch on the light, including after a failure")

    stack.psql(night(TODAY, 66) + imported("0 minutes"))
    stack.wait("the regular reading", lambda: stack.entity(READY)["state"] == "on")
    stack.check(ready=True, changes=1)
    assert int(stack.entity("counter.light_level")["state"]) == 102  # 40% of 255
    readings = {"sleep_score": 66, "readiness_score": 77, "sleep_hours": 7.46, "hrv_ms": 42.5}
    attributes = stack.entity(NIGHT)["attributes"]
    assert {name: attributes[name] for name in readings} == readings, attributes
    done("Today's complete night arrives without any request and changes the light once")

    states = stack.psql("SELECT DISTINCT state FROM pg_stat_activity WHERE usename = 'oura_home_assistant'")
    assert states == "idle", states
    stack.psql(earlier_primary_view())
    stack.compose("run", "--rm", "migrate")
    stack.option("install")
    stack.refresh()
    stack.check(ready=True, changes=1)
    stack.psql("REFRESH MATERIALIZED VIEW CONCURRENTLY sleep_primary")
    access = """SELECT has_schema_privilege('oura_grafana', 'home_assistant', 'USAGE'),
                       has_table_privilege('oura_grafana', 'sleep_primary', 'SELECT')"""
    assert stack.psql(access) == "f|t"
    done("Migrations and a new installation without a password run while Home Assistant stays connected")

    # A frozen server gives no error. Home Assistant waits and keeps every attribute.
    stack.compose("pause", "postgres")
    stack.wait("the frozen server to be noticed", lambda: stack.entity(READY)["state"] == "off", FROZEN_TIMEOUT)
    assert stack.entity(NIGHT)["attributes"]["sleep_score"] == 66
    stack.check(ready=False, changes=1)
    stack.compose("unpause", "postgres")
    stack.wait("the frozen server to answer", lambda: stack.entity(READY)["state"] == "on")
    stack.restart_home_assistant()
    stack.check(ready=True, changes=1)
    done("A frozen PostgreSQL turns the sensor off, and the recovery and a restart do not repeat the action")

    recorded = """
import sqlite3
history = sqlite3.connect("file:/config/home-assistant_v2.db?mode=ro", uri=True)
print(*(history.execute(f"SELECT count(*) FROM {table}").fetchone()[0] for table in (
    "states JOIN states_meta USING (metadata_id) WHERE states_meta.entity_id = 'sensor.oura_latest_night'",
    "state_attributes WHERE shared_attrs LIKE '%sleep_score%' OR shared_attrs LIKE '%hrv_ms%'")))
"""
    rows, with_readings = stack.compose("exec", "-T", "home-assistant", "python3", "-c", recorded).stdout.split()
    assert int(rows) > 0 and with_readings == "0", (rows, with_readings)
    done("Home Assistant's own history holds the dates without the readings")

    backups = stack.work / "backups"
    stack.run("bash", "scripts/backup.sh", env={"BACKUP_DIR": str(backups)})
    [archive] = backups.glob("*/oura.dump")
    stack.psql("CREATE DATABASE restored")
    command = ("pg_restore", "--exit-on-error", "--no-owner", "--no-acl", "-U", "ring_owner", "-d", "restored")
    with archive.open("rb") as dump:
        stack.compose("exec", "-T", "postgres", *command, stdin=dump)
    refused = stack.read_as_home_assistant(latest, "restored", check=False)
    assert "permission denied for schema home_assistant" in refused.stderr, refused
    stack.option("install", database="restored")
    assert stack.read_as_home_assistant(latest, "restored").stdout.startswith(str(TODAY))
    done("The verified backup restores, and one installation gives the restored copy its access back")

    kept = stack.option("remove")
    assert "still used elsewhere" in kept.stderr and "restored" in kept.stderr, kept
    stack.refresh()
    stack.check(ready=False, changes=1)
    assert not stack.option("remove", database="restored").stderr
    assert not stack.option("remove").stderr
    assert stack.psql(installed) == "f|f"
    assert stack.psql("SELECT count(*) FROM sleep") == "3"
    assert stack.psql("SELECT has_table_privilege('oura_grafana', 'sleep', 'SELECT')") == "t"
    done("Removal keeps a login in use, then clears everything it added and nothing else")


def main() -> int:
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    started = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="oura-home-assistant-") as directory:
        work = Path(directory)
        for name in ("docker-compose.yaml", "Makefile"):
            shutil.copy(ROOT / name, work / name)
        for name in ("postgres", "scripts", "tests/fixtures/home-assistant"):
            shutil.copytree(ROOT / name, work / name, ignore=shutil.ignore_patterns("node_modules"))
        stack = Stack(work)
        try:
            validate(stack)
        except BaseException as error:
            if isinstance(error, Exception):
                print(stack.compose("ps", "-a", check=False).stdout, file=sys.stderr)
                print(stack.compose("logs", "--no-color", "--tail", "80", check=False).stdout, file=sys.stderr)
            raise
        finally:
            stack.compose("--profile", "*", "down", "--volumes", "--rmi", "local", "--timeout", "5", check=False)
    print(f"Home Assistant access passed in {time.monotonic() - started:.0f} s.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
