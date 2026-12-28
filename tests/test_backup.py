"""Backup command. A stub replaces Docker unless TEST_BACKUP_DOCKER=1 enables the disposable PostgreSQL tests."""

import os
import re
import shutil
import signal
import subprocess
import threading
import time
import uuid
from pathlib import Path

import pytest

ROOT = Path(__file__).parent.parent
STAMP = "20260102T030405Z"
AUDIT = "public.daily_sleep|2|2|2025-12-31|2026-01-01|77\npublic.personal_info|1|0|||88"

STUB_DOCKER = r"""#!/usr/bin/env bash
printf '%s\n' "$*" >> "$STUB_DIR/calls"
say() { [[ ! -f $STUB_DIR/$1 ]] || cat "$STUB_DIR/$1"; }
case "$*" in
    "compose ps -q postgres") say compose_error >&2; [[ ! -f $STUB_DIR/compose_error ]] || exit 1; say database ;;
    "inspect -f {{.Image}} "*) echo sha256:running-image ;;
    "inspect "*) echo my-oura ;;
    "run "*) [[ ! -f $STUB_DIR/name_collision ]] || exit 125; echo newly-created-trial ;;
    "exec -i live-database "*) cat > "$STUB_DIR/sql"; say source; printf '\nPGDMP archive'; say dump_error >&2
        [[ ! -f $STUB_DIR/dump_error ]] ;;
    "exec "*" pg_isready "*) [[ ! -f $STUB_DIR/never_ready ]] ;;
    "exec "*" pg_restore "*) cat > "$STUB_DIR/restored_archive"; say restore_error >&2
        [[ ! -f $STUB_DIR/restore_error ]] ;;
    "exec "*"SHOW server_version") echo 19.0 ;;
    "exec -i "*" psql "*) cat > /dev/null; say restored ;;
    "exec -i "*" sha256sum") cat > /dev/null; echo "abc123  -" ;;
esac
"""


class Backup:
    def __init__(self, path: Path):
        self.home, self.stub = path / "home", path / "stub"
        self.root = self.home / "oura-backups"
        self.app = path / "app"
        (self.app / "scripts").mkdir(parents=True)
        shutil.copy(ROOT / "scripts/backup.sh", self.app / "scripts")
        self.home.mkdir()
        self.stub.mkdir()
        for name, body in {"docker": STUB_DOCKER, "date": f"#!/bin/sh\necho {STAMP}\n"}.items():
            (self.stub / name).write_text(body)
            (self.stub / name).chmod(0o755)
        self.given(database="live-database\n", source=AUDIT + "\n", restored=AUDIT + "\n")
        self.env = {"PATH": f"{self.stub}:{os.environ['PATH']}", "HOME": str(self.home), "STUB_DIR": str(self.stub)}

    def given(self, **files: str):
        for name, content in files.items():
            (self.stub / name).write_text(content)

    def start(self, **env: str) -> subprocess.Popen:
        return subprocess.Popen(
            ["bash", str(self.app / "scripts/backup.sh")],
            env=self.env | env,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )

    def run(self, **env: str) -> tuple[int, str]:
        process = self.start(**env)
        self.pid = process.pid
        output, _ = process.communicate(timeout=180)
        return process.returncode, output

    @property
    def calls(self) -> str:
        path = self.stub / "calls"
        return path.read_text() if path.exists() else ""

    @property
    def saved(self) -> list[str]:
        return sorted(p.name for p in self.root.iterdir()) if self.root.exists() else []


@pytest.fixture
def backup(tmp_path):
    return Backup(tmp_path)


def mode(path: Path) -> int:
    return path.stat().st_mode & 0o777


def test_verified_backup_is_private_and_isolated(backup):
    code, output = backup.run()

    assert code == 0, output
    assert backup.saved == [f"oura-{STAMP}"]
    saved = backup.root / f"oura-{STAMP}"
    assert sorted(p.name for p in saved.iterdir()) == ["oura.dump", "report.txt"]
    assert (saved / "oura.dump").read_text() == "PGDMP archive"
    assert (backup.stub / "restored_archive").read_text() == "PGDMP archive"
    assert [mode(p) for p in (backup.root, saved, saved / "oura.dump", saved / "report.txt")] == [
        0o700,
        0o700,
        0o600,
        0o600,
    ]
    report = (saved / "report.txt").read_text()
    assert re.search(r"^daily_sleep +2 +2 +2025-12-31 +2026-01-01$", report, re.M)
    assert "SHA-256     abc123" in report
    # The digest of a row and the dates of the history stay out of the terminal and the report.
    assert "77" not in report and "88" not in report
    assert "2025-12-31" not in output and "daily_sleep" not in output

    run = next(line for line in backup.calls.splitlines() if line.startswith("run "))
    assert f"--name oura-restore-check-{STAMP}-{backup.pid} " in run
    assert "--network none" in run and "sha256:running-image" in run
    assert not re.search(r"(^| )(-p|--publish|-v|--volume|--mount) ", run)
    assert "rm -fv newly-created-trial" in backup.calls
    # The live server only receives the read-only snapshot and pg_dump.
    assert [line.split(" sh ")[0] for line in backup.calls.splitlines() if " live-database sh " in line] == [
        "exec -i live-database"
    ]
    sql = (backup.stub / "sql").read_text()
    assert sql.startswith("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;")
    assert "--exclude-table-data=public.oauth_token_state" in sql


def test_mismatch_leaves_no_archive(backup):
    backup.given(restored=AUDIT.replace("|2|2|", "|1|1|") + "\n")
    code, output = backup.run()

    assert code == 1
    assert "differs from the database in these tables: public.daily_sleep" in output
    assert "personal_info" not in output and "verified" not in output
    assert backup.saved == []
    assert "rm -fv newly-created-trial" in backup.calls


def test_failed_container_creation_does_not_remove_a_namesake(backup):
    backup.given(name_collision="")
    code, output = backup.run()

    assert code == 1 and "could not start" in output
    assert not backup.saved
    assert "rm -fv" not in backup.calls


@pytest.mark.parametrize(
    "failure, message", [("dump_error", "could not be saved"), ("restore_error", "could not be restored")]
)
def test_database_errors_stay_in_a_private_log(backup, failure, message):
    backup.given(**{failure: 'CONTEXT: COPY sleep, line 1: "private reading"\n'})
    code, output = backup.run()

    assert code == 1
    assert message in output and "private reading" not in output
    failed = backup.root / f"oura-{STAMP}.failed"
    assert backup.saved == [failed.name]
    assert [p.name for p in failed.iterdir()] == ["errors.log"]
    assert "private reading" in (failed / "errors.log").read_text()
    assert mode(failed) == 0o700


def test_failure_without_a_database_message_leaves_nothing(backup):
    backup.given(dump_error="")
    code, output = backup.run()

    assert code == 1
    assert "could not be saved" in output and "errors.log" not in output
    assert backup.saved == []


def test_compose_errors_do_not_print_settings(backup):
    backup.given(compose_error='failed to read .env: unexpected character in "OURA_CLIENT_SECRET hunter2"\n')
    code, output = backup.run()

    assert code == 1
    assert "docker compose ps" in output and "hunter2" not in output
    assert not backup.root.exists()


def test_stopped_database_and_empty_history_are_refused(backup):
    backup.given(source="public.daily_sleep|0|0|||\npublic.sync_log|19|0|||5\n")
    code, output = backup.run()
    assert code == 1 and "no dated readings" in output
    assert backup.saved == [] and "run -d" not in backup.calls

    backup.given(database="")
    code, output = backup.run()
    assert code == 1 and "PostgreSQL is not running" in output


@pytest.mark.parametrize("destination", ["repo/backups/new", "repo/link", "relative"])
def test_repository_and_relative_destinations_are_refused_before_any_docker_call(backup, tmp_path, destination):
    (tmp_path / "repo/.git").mkdir(parents=True)
    (tmp_path / "repo/sub").mkdir()
    (tmp_path / "repo/link").symlink_to(tmp_path / "repo/sub")
    target = destination if destination == "relative" else str(tmp_path / destination)
    code, output = backup.run(BACKUP_DIR=target)

    assert code == 1
    assert ("absolute path" if destination == "relative" else "inside the Git repository") in output
    assert backup.calls == ""
    assert not (tmp_path / "repo/backups").exists()


@pytest.mark.parametrize("suffix", ["", ".partial"])
def test_existing_files_are_never_replaced(backup, suffix):
    existing = backup.root / f"oura-{STAMP}{suffix}"
    existing.mkdir(parents=True)
    (existing / "oura.dump").write_text("earlier backup")
    code, _ = backup.run()

    assert code == 1
    assert backup.saved == [existing.name]
    assert (existing / "oura.dump").read_text() == "earlier backup"


def test_interruption_removes_the_copy_and_the_archive(backup):
    backup.given(never_ready="")
    process = backup.start()
    deadline = time.monotonic() + 30
    while "pg_isready" not in backup.calls and time.monotonic() < deadline:
        time.sleep(0.05)
    process.send_signal(signal.SIGTERM)
    output, _ = process.communicate(timeout=30)

    assert process.returncode == 143, output
    assert backup.saved == []
    assert "rm -fv newly-created-trial" in backup.calls


# Real PostgreSQL. The containers have no network, port or connection to another project.

COMPOSE = """
services:
  ingestion:
    image: postgres:{version}-alpine
    network_mode: none
    profiles: [ingestion]
    init: true
    command: ["sleep", "300"]
  postgres:
    image: postgres:{version}-alpine
    network_mode: none
    environment:
      POSTGRES_DB: ring_history
      POSTGRES_USER: ring_owner
      POSTGRES_HOST_AUTH_METHOD: trust
      GRAFANA_DB_PASSWORD: oura_grafana
    volumes:
      - pgdata:/var/lib/postgresql
      - {postgres}/init.sql:/docker-entrypoint-initdb.d/10-init.sql:ro
      - {postgres}/configure-grafana-role.sql:/docker-entrypoint-initdb.d/20-configure-grafana-role.sql:ro
      - {postgres}/ci-seed.sql:/docker-entrypoint-initdb.d/30-sample-data.sql:ro
    healthcheck:
      test: ["CMD", "pg_isready", "-h", "127.0.0.1"]
      interval: 1s
      retries: 120
volumes:
  pgdata:
"""


class Stack(Backup):
    def __init__(self, path: Path, version: str):
        super().__init__(path)
        for name in ("docker", "date"):
            (self.stub / name).unlink()
        self.project = f"oura-backup-test-{uuid.uuid4().hex[:8]}"
        compose = path / "compose.yaml"
        compose.write_text(COMPOSE.format(version=version, postgres=ROOT / "postgres"))
        self.env |= {k: v for k, v in os.environ.items() if k.startswith("DOCKER_")}
        self.env |= {
            "COMPOSE_DISABLE_ENV_FILE": "1",
            "COMPOSE_ENV_FILES": os.devnull,
            "COMPOSE_FILE": str(compose),
            "COMPOSE_PROJECT_NAME": self.project,
        }

    def docker(self, *args: str, **kwargs) -> str:
        # Let pytest show Compose's diagnostic on failure. Only stdout carries query results.
        options = {"env": self.env, "check": True, "stdout": subprocess.PIPE, "text": True} | kwargs
        return subprocess.run(["docker", *args], **options).stdout

    def sql(self, query: str, database: str = "ring_history") -> str:
        return self.docker(
            *("compose", "exec", "-T", "postgres", "psql", "-XqAt", "-v", "ON_ERROR_STOP=1"),
            *("-U", "ring_owner", "-d", database, "-c", query),
        ).strip()

    def restore_as(self, archive: Path, database: str, *options: str):
        self.docker("compose", "exec", "-T", "postgres", "createdb", "-U", "ring_owner", database)
        with archive.open("rb") as dump:
            self.docker(
                *("compose", "exec", "-T", "postgres", "pg_restore", "--exit-on-error"),
                *options,
                "-U",
                "ring_owner",
                "-d",
                database,
                stdin=dump,
            )

    def restore_containers(self) -> str:
        # The script names the trial with its shell PID. Another concurrent
        # backup can still be using its own isolated copy when ours finishes.
        return self.docker("ps", "-aq", "--filter", f"name=^/oura-restore-check-.*-{self.pid}$")


def backup_versions():
    version = os.getenv("TEST_BACKUP_POSTGRES")
    if version is None:
        return ["18", "19"]
    if version not in {"18", "19"}:
        raise ValueError("TEST_BACKUP_POSTGRES must be 18 or 19")
    return [version]


@pytest.fixture(scope="module", params=backup_versions())
def stack(request, tmp_path_factory):
    if os.getenv("TEST_BACKUP_DOCKER") != "1":
        pytest.skip("Set TEST_BACKUP_DOCKER=1 to test backups with disposable PostgreSQL containers")
    stack = Stack(tmp_path_factory.mktemp(f"pg{request.param}"), request.param)
    try:
        stack.docker("compose", "up", "-d", "--wait", "--wait-timeout", "180")
        stack.sql("""
            INSERT INTO oauth_token_state VALUES ('oura', pgp_sym_encrypt('synthetic', 'key'));
            CREATE ROLE reporting;
            GRANT SELECT ON sleep TO reporting;
            CREATE SCHEMA mine;
            CREATE TABLE mine."My notes" ("timestamp" timestamptz, note text);
            INSERT INTO mine."My notes" VALUES ('2024-01-02 03:04+05', E'two\\nlines | "quoted"');
        """)
        yield stack
    finally:
        stack.docker("compose", "--profile", "ingestion", "down", "--volumes")


def test_upgrade_instructions_preserve_the_authorization_and_refuse_another_project(stack, tmp_path):
    guide = (ROOT / "docs/operations.md").read_text()

    def example(section):
        return guide.split(f"### {section}\n", 1)[1].split("```bash\n", 1)[1].split("\n```", 1)[0]

    backup = example("Back up and test the restore")
    check = example("Update the code and check the database")
    assert "stop --timeout 90 ingestion" in backup
    old, new = tmp_path / "old", tmp_path / "from-zip"
    old.mkdir()
    new.mkdir()
    (old / ".env").write_text("POSTGRES_DB=ring_history\n")
    stack.docker("compose", "up", "-d", "ingestion")
    assert stack.docker("compose", "ps", "-q", "ingestion")
    subprocess.run(["bash", "-c", backup], cwd=old, env=stack.env, check=True)
    assert not stack.docker("compose", "ps", "-q", "ingestion")
    saved = tmp_path / "oura-backup"
    assert (saved / ".env").read_bytes() == (old / ".env").read_bytes()
    assert (saved / "postgres.id").read_text().strip() == stack.docker("compose", "ps", "-q", "postgres").strip()
    assert all(path.stat().st_mode & 0o077 == 0 for path in (saved, *saved.iterdir()))
    assert not stack.sql("SELECT datname FROM pg_database WHERE datname = 'oura_restore_check'")
    stack.restore_as(saved / "oura.dump", "before_upgrade")
    assert stack.sql("SELECT count(*) FROM sleep_primary", "before_upgrade") == "90"
    assert (
        stack.sql("SELECT pgp_sym_decrypt(encrypted_payload, 'key') FROM oauth_token_state", "before_upgrade")
        == "synthetic"
    )

    other = stack.env | {"COMPOSE_PROJECT_NAME": stack.project + "-from-zip"}
    result = subprocess.run(["bash", "-c", check], cwd=new, env=other, capture_output=True, text=True)
    assert result.returncode == 1 and "Stop here" in result.stderr
    subprocess.run(["bash", "-c", check], cwd=new, env=stack.env, check=True)
    (saved / "postgres.id").write_text("different-container\n")
    result = subprocess.run(["bash", "-c", check], cwd=new, env=stack.env, capture_output=True, text=True)
    assert result.returncode == 1 and "Stop here" in result.stderr


def test_real_backup_during_an_import_restores_into_a_new_database(stack):
    stop = threading.Event()

    def importer():
        while not stop.is_set():
            stack.sql(
                "INSERT INTO sync_history (endpoint, status) VALUES ('sleep', 'success');"
                "UPDATE daily_sleep SET score = 100 - score"
            )

    writes = threading.Thread(target=importer)
    writes.start()
    try:
        code, output = stack.run()
    finally:
        stop.set()
        writes.join()

    assert code == 0, output
    [saved] = stack.root.iterdir()
    report = (saved / "report.txt").read_text()
    assert re.search(r"^sleep +100 +90 ", report, re.M)
    assert re.search(r'^mine\."My notes" +1 +1 +2024-01-01 +2024-01-01$', report, re.M)
    assert "oauth_token_state" not in report
    assert not stack.restore_containers()

    # Run the guide verbatim apart from the timestamp and the reader's chosen name.
    guide = (ROOT / "docs/backup.md").read_text().split("## Restore into a new database", 1)[1]
    example = guide.split("```bash\n", 1)[1].split("\n```", 1)[0].replace(f"oura-{STAMP}", saved.name)
    stack.docker("compose", "exec", "-T", "postgres", "createdb", "-U", "ring_owner", "oura_restored")
    # A name collision must stop the whole block before any archive content is written.
    refused = subprocess.run(["bash", "-c", example], env=stack.env, text=True, capture_output=True)
    assert refused.returncode != 0 and "POSTGRES_DB=" not in refused.stdout
    assert stack.sql("SELECT to_regclass('public.sleep') IS NULL", "oura_restored") == "t"

    example = example.replace("database=oura_restored", "database=my_history")
    result = subprocess.run(["bash", "-c", example], env=stack.env, text=True, capture_output=True, check=True)
    assert result.stdout.splitlines()[-1] == "POSTGRES_DB=my_history"
    counts = "SELECT (SELECT count(*) FROM sleep_primary), (SELECT count(*) FROM oauth_token_state)"
    assert stack.sql(counts, "my_history") == "90|0"
    assert stack.sql(counts) == "90|1"


def test_real_archive_damage_is_detected(stack):
    saved = set(stack.saved)
    docker = shutil.which("docker")
    shim = stack.stub / "docker"
    shim.write_text(
        f'#!/bin/sh\ncase "$*" in *pg_restore*) head -c 40000 | {docker} "$@" ;; *) {docker} "$@" ;; esac\n'
    )
    shim.chmod(0o755)
    try:
        code, output = stack.run()
    finally:
        shim.unlink()

    assert code == 1 and "could not be restored" in output
    [failed] = set(stack.saved) - saved
    assert failed.endswith(".failed")
    assert [p.name for p in (stack.root / failed).iterdir()] == ["errors.log"]
    assert not stack.restore_containers()
