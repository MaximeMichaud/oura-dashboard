"""First-run settings. Every test uses a disposable copy of the project and a stub in place of Docker."""

import errno
import importlib.util
import json
import os
import shutil
import socket
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[1]
SPEC = importlib.util.spec_from_file_location("first_run", ROOT / "scripts/first_run.py")
first_run = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(first_run)
SetupError = first_run.SetupError

# A missing answer file makes the matching command fail.
STUB_DOCKER = """#!/bin/sh
printf '%s\\n' "$*" >> "$STUB_DIR/calls"
exec cat "$STUB_DIR/$1"
"""
VOLUMES = {"pgdata": {"name": "my-oura_pgdata"}, "grafana-storage": {"name": "my-oura_grafana-storage"}}


def parse(text):
    return dict(line.split("=", 1) for line in text.splitlines() if "=" in line and not line.startswith("#"))


class Computer:
    def __init__(self, path, monkeypatch):
        self.root, self.stub, self.monkeypatch = path / "my-oura", path / "stub", monkeypatch
        self.env, self.busy, self.prompts = self.root / ".env", set(), []
        self.root.mkdir()
        self.stub.mkdir()
        for name in (".env.example", "docker-compose.yaml"):
            shutil.copy(ROOT / name, self.root)
        for name in (
            "streamlit/app.py",
            "ingestion/oura_ingest/cli.py",
            "postgres/init.sql",
            "postgres/configure-grafana-role.sql",
            "grafana/grafana.ini",
            "grafana/provisioning/alerting/sync_staleness.yaml",
            "grafana/provisioning/dashboards/dashboard.yaml",
            "grafana/provisioning/datasources/postgres.yaml",
            "grafana/provisioning/dashboards-json/01-overview.json",
        ):
            entry = self.root / name
            entry.parent.mkdir(parents=True, exist_ok=True)
            entry.parent.chmod(0o755)
            entry.write_text("# Public application code\n")
            entry.chmod(0o644)
        self.docker = self.stub / "docker"
        self.docker.write_text(STUB_DOCKER)
        self.docker.chmod(0o755)
        self.reply(context="unix:///var/run/docker.sock\n", ps="", volume="other_pgdata other\nloose \n")
        self.reply(compose=json.dumps({"name": "my-oura", "volumes": VOLUMES}))
        for key in (parse((ROOT / ".env.example").read_text()).keys() | first_run.COMPOSE_KEYS) & os.environ.keys():
            monkeypatch.delenv(key)
        monkeypatch.setenv("PATH", f"{self.stub}:{os.environ['PATH']}")
        monkeypatch.setenv("STUB_DIR", str(self.stub))
        monkeypatch.setenv("TZ", "Europe/Paris")
        monkeypatch.setattr(first_run, "_port_is_free", lambda port: port not in self.busy)

    def reply(self, **files):
        for name, content in files.items():
            (self.stub / name).write_text(content)

    def prepare(self, *answers):
        """Give each answer in turn. An exception is raised and a function is called when its question appears."""
        remaining = iter(answers)

        def answer(prompt):
            self.prompts.append(prompt)
            value = next(remaining)
            if isinstance(value, BaseException):
                raise value
            return value() if callable(value) else value

        self.monkeypatch.setattr("builtins.input", answer)
        result = first_run.prepare(self.root)
        assert not list(remaining)
        return result

    def refuses(self, message, *answers):
        with pytest.raises(SetupError, match=message) as error:
            self.prepare(*answers)
        return str(error.value)


@pytest.fixture
def computer(tmp_path, monkeypatch):
    return Computer(tmp_path, monkeypatch)


@pytest.mark.parametrize(
    "name,mode",
    [
        ("postgres/init.sql", 0o640),
        ("postgres/configure-grafana-role.sql", 0o600),
        ("grafana/grafana.ini", 0o600),
        ("grafana/provisioning/alerting", 0o700),
        ("grafana/provisioning/dashboards", 0o744),
        ("grafana/provisioning/dashboards-json", 0o701),
        ("grafana/provisioning/dashboards-json/01-overview.json", 0o640),
        ("grafana/provisioning/datasources/postgres.yaml", 0o640),
    ],
)
def test_private_mount_stops_before_creating_credentials(computer, name, mode):
    entry = computer.root / name
    entry.chmod(mode)
    message = computer.refuses("docs/setup.md#checkout-permissions")
    assert name in message
    assert entry.stat().st_mode & 0o777 == mode
    assert not (computer.stub / "calls").exists()
    assert not computer.prompts
    assert not computer.env.exists()


@pytest.mark.parametrize("name", ["streamlit/app.py", "ingestion/oura_ingest/cli.py"])
@pytest.mark.parametrize("mode", [0o600, 0o640])
def test_private_build_sources_are_normalized_only_inside_the_image(computer, name, mode):
    entry = computer.root / name
    entry.parent.chmod(0o700)
    entry.chmod(mode)
    computer.prepare("", "yes")
    assert entry.stat().st_mode & 0o777 == mode
    assert entry.parent.stat().st_mode & 0o777 == 0o700


def test_private_parent_does_not_prevent_container_access_to_public_code(computer):
    computer.root.chmod(0o700)
    computer.prepare("", "yes")
    assert computer.env.stat().st_mode & 0o777 == 0o600
    assert computer.root.stat().st_mode & 0o777 == 0o700


@pytest.mark.parametrize("directory", [False, True])
def test_incomplete_checkout_does_not_request_authorization(computer, directory):
    entry = computer.root / "streamlit/app.py"
    entry.unlink()
    if directory:
        entry.mkdir()
    computer.refuses("Cannot read streamlit/app.py")
    assert not computer.env.exists()
    assert not computer.prompts
    assert not (computer.stub / "calls").exists()


def test_creates_private_settings_from_the_example(computer, capsys):
    assert computer.prepare("", "y") == {
        "USER_TIMEZONE": "Europe/Paris",
        "STREAMLIT_PORT": "8501",
        "GRAFANA_PORT": "3000",
        "POSTGRES_PORT": "5432",
    }
    text, example = computer.env.read_text(), (ROOT / ".env.example").read_text()
    settings, defaults = parse(text), parse(example)
    changed = {key for key in settings if settings[key] != defaults[key]}
    passwords = {settings[key] for key in first_run.PASSWORDS}

    assert changed == {*first_run.PASSWORDS, "USER_TIMEZONE"}
    assert [line.split("=")[0] for line in text.splitlines()] == [line.split("=")[0] for line in example.splitlines()]
    assert len(passwords) == 3 and all(len(password) == 48 and password.isalnum() for password in passwords)
    assert computer.env.stat().st_mode & 0o777 == 0o600
    output = capsys.readouterr().out
    assert "Europe/Paris" in output and not any(password in output for password in passwords)
    # Setup only reads from Docker.
    assert [call.split(" --")[0] for call in (computer.stub / "calls").read_text().splitlines()] == [
        "context inspect",
        "compose config",
        "ps -aq",
        "volume ls",
    ]


def test_an_edited_example_cannot_add_oura_keys_or_open_the_network(computer):
    example = computer.root / ".env.example"
    text = (
        example.read_text().replace("OURA_TOKEN=", "OURA_TOKEN=old").replace("BIND_ADDRESS=127.0.0.1", "BIND_ADDRESS=")
    )
    example.write_text(text.replace("SYNC_INTERVAL_MINUTES=30", "SYNC_INTERVAL_MINUTES=60"))
    computer.prepare("", "yes")
    settings = parse(computer.env.read_text())
    assert not any(settings[key] for key in first_run.OURA_KEYS)
    assert (settings["BIND_ADDRESS"], settings["SYNC_INTERVAL_MINUTES"]) == ("127.0.0.1", "60")


def test_an_incomplete_example_is_refused(computer):
    example = computer.root / ".env.example"
    example.write_text(example.read_text().replace("GF_ADMIN_PASSWORD=", "RENAMED="))
    computer.refuses("incomplete")
    example.unlink()
    computer.refuses("missing")


@pytest.mark.parametrize("port", ["1023", "8765", "5432", "70000"])
def test_a_conflicting_or_invalid_template_port_cannot_reach_docker(computer, port):
    example = computer.root / ".env.example"
    example.write_text(example.read_text().replace("STREAMLIT_PORT=8501", f"STREAMLIT_PORT={port}"))
    computer.refuses("three different ports")
    assert not (computer.stub / "calls").exists()


@pytest.mark.parametrize("kind", ["file", "link", "broken link"])
def test_existing_settings_are_never_replaced(computer, tmp_path, kind):
    target = computer.env if kind == "file" else tmp_path / "elsewhere"
    if kind != "broken link":
        target.write_text("KEEP=me\n")
    if kind != "file":
        computer.env.symlink_to(target)
    message = computer.refuses("already exists")
    assert "make oauth-setup" in message and "make up-full" in message
    assert target.exists() == (kind != "broken link")
    assert not target.exists() or target.read_text() == "KEEP=me\n"
    assert not (computer.stub / "calls").exists()


def test_settings_created_during_the_questions_are_kept(computer):
    def another_setup_finishes_first():
        computer.env.write_text("KEEP=me\n")
        return "y"

    computer.refuses("already exists", "", another_setup_finishes_first)
    assert computer.env.read_text() == "KEEP=me\n"


@pytest.mark.parametrize("answer", ["", "n", EOFError(), KeyboardInterrupt()])
def test_nothing_is_created_without_confirmation(computer, answer):
    with pytest.raises((SetupError, KeyboardInterrupt)):
        computer.prepare("", answer)
    assert not computer.env.exists()


def test_a_failed_write_leaves_no_partial_file(computer, monkeypatch):
    def full_disk(descriptor, *args, **kwargs):
        os.close(descriptor)
        raise OSError(errno.ENOSPC, "No space left on device")

    monkeypatch.setattr(first_run, "open", full_disk, raising=False)
    computer.refuses("No space left", "", "y")
    assert not computer.env.exists()


@pytest.mark.parametrize("name", ["COMPOSE_FILE", "COMPOSE_PROJECT_NAME", "POSTGRES_PASSWORD", "GRAFANA_PORT"])
@pytest.mark.parametrize("value", ["", "inherited-value"])
def test_values_from_the_terminal_are_refused_without_showing_them(computer, monkeypatch, name, value):
    monkeypatch.setenv(name, value)
    assert "inherited-value" not in computer.refuses(f"unset {name},")
    assert not (computer.stub / "calls").exists()


@pytest.mark.parametrize("host", ["tcp://127.0.0.1:2375", "ssh://user@server", ""])
def test_docker_must_be_on_this_computer(computer, host):
    computer.reply(context=host)
    computer.refuses("another computer")
    assert len((computer.stub / "calls").read_text().splitlines()) == 1


@pytest.mark.parametrize(
    "command, message",
    [("context", "not ready"), ("compose", "Compose cannot"), ("ps", "not ready"), ("volume", "not ready")],
)
def test_a_docker_failure_has_a_clear_message(computer, command, message):
    (computer.stub / command).unlink()
    computer.refuses(message)


@pytest.mark.parametrize("response", ["", "invalid", "[]", "{}", '{"name":"test"}', '{"name":"test","volumes":null}'])
def test_unrecognized_compose_config_stops_before_writing(computer, response):
    computer.reply(compose=response)
    computer.refuses("Compose cannot")
    assert not computer.env.exists()


def test_missing_time_zone_data_does_not_lead_to_an_endless_prompt(computer, monkeypatch):
    monkeypatch.setattr(first_run, "available_timezones", set)
    computer.refuses("time zone data")
    assert not computer.prompts


def test_docker_must_be_installed(computer, monkeypatch):
    monkeypatch.setenv("PATH", str(computer.root))
    computer.refuses("Install Docker")


@pytest.mark.parametrize(
    "existing",
    [{"ps": "0123456789ab\n"}, {"volume": "my-oura_old my-oura\n"}, {"volume": "other_data other\nmy-oura_pgdata \n"}],
)
def test_an_existing_installation_is_left_alone(computer, existing):
    computer.reply(**existing)
    computer.refuses("already has containers or volumes for the project my-oura")
    assert not computer.env.exists()


def test_the_oauth_port_must_be_free(computer):
    computer.busy = {8765}
    computer.refuses("port 8765")


def test_busy_ports_get_another_free_port(computer, capsys):
    computer.busy = {8501, 8502, 3000, 9000}
    # Refused for Grafana: text, a system port, the OAuth port, PostgreSQL's port, Streamlit's new port, a busy port.
    refused = ["abc", "80", "70000", "8765", "5432", "8503", "9000"]
    choices = computer.prepare("", "", *refused, "3100", "y")
    assert computer.prompts[1:3] == ["Port for Streamlit [8503]: ", "Port for Grafana [3001]: "]
    assert capsys.readouterr().out.count("Choose a free port") == len(refused)
    assert (choices["STREAMLIT_PORT"], choices["GRAFANA_PORT"], choices["POSTGRES_PORT"]) == ("8503", "3100", "5432")
    assert parse(computer.env.read_text()).items() >= choices.items()


def test_a_port_can_be_kept_once_its_program_stops(computer):
    def stop_it():
        computer.busy.clear()
        return "3000"

    computer.busy = {3000}
    assert computer.prepare("", stop_it, "y")["GRAFANA_PORT"] == "3000"


@pytest.mark.parametrize("source", ["TZ", "link", "file"])
def test_the_local_time_zone_is_suggested(computer, tmp_path, monkeypatch, source):
    zone = tmp_path / "zoneinfo.default/Asia/Tokyo"
    zone.parent.mkdir(parents=True)
    zone.touch()
    (tmp_path / "localtime").symlink_to(zone if source == "link" else tmp_path / "unknown")
    (tmp_path / "timezone").write_text("Asia/Tokyo\n" if source == "file" else "wrong\n")
    monkeypatch.setattr(first_run, "LOCALTIME", tmp_path / "localtime")
    monkeypatch.setattr(first_run, "TIMEZONE_FILE", tmp_path / "timezone")
    monkeypatch.setenv("TZ", ":Asia/Tokyo" if source == "TZ" else "JST-9")
    assert computer.prepare("", "y")["USER_TIMEZONE"] == "Asia/Tokyo"
    assert computer.prompts[0] == "Your time zone [Asia/Tokyo]: "


def test_an_unknown_time_zone_is_asked_until_valid(computer, tmp_path, monkeypatch, capsys):
    monkeypatch.setattr(first_run, "LOCALTIME", tmp_path / "missing")
    monkeypatch.setattr(first_run, "TIMEZONE_FILE", tmp_path / "missing")
    monkeypatch.delenv("TZ")
    refused = ["", "Paris", "europe/paris", "../etc/passwd"]
    assert computer.prepare(*refused, "America/Toronto", "y")["USER_TIMEZONE"] == "America/Toronto"
    assert computer.prompts[0] == "Your time zone: "
    assert capsys.readouterr().out.count("Use a time zone name") == len(refused)


@pytest.fixture
def local_port():
    # A port assigned to ::1 can already belong to a service on 127.0.0.1.
    # Check both families independently of the function under test.
    for _ in range(10):
        with socket.socket(socket.AF_INET) as ipv4:
            ipv4.bind(("", 0))
            port = ipv4.getsockname()[1]
            try:
                with socket.socket(socket.AF_INET6) as ipv6:
                    ipv6.bind(("::1", port))
            except OSError as error:
                if error.errno == errno.EADDRINUSE:
                    continue
                if error.errno not in {errno.EAFNOSUPPORT, errno.EADDRNOTAVAIL}:
                    raise
            return port
    pytest.fail("Could not find a free port on both loopback addresses")


@pytest.mark.parametrize(
    "family, address", [(socket.AF_INET, "127.0.0.1"), (socket.AF_INET, ""), (socket.AF_INET6, "::1")]
)
@pytest.mark.parametrize("reuse", [0, 1])
def test_a_listening_program_makes_its_port_busy(family, address, reuse, local_port):
    try:
        server = socket.socket(family)
        server.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, reuse)
        server.bind((address, local_port))
    except OSError as error:
        if family == socket.AF_INET6 and error.errno in {errno.EAFNOSUPPORT, errno.EADDRNOTAVAIL}:
            pytest.skip("No IPv6 loopback interface")
        raise
    with server:
        server.listen()
        assert not first_run._port_is_free(local_port)
    assert first_run._port_is_free(local_port)


@pytest.mark.skipif(os.name != "posix", reason="Docker on Unix reuses closed sockets")
@pytest.mark.parametrize("family, address", [(socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")])
def test_closed_callback_can_be_reused_immediately(family, address, local_port):
    try:
        server = socket.create_server((address, local_port), family=family)
    except OSError as error:
        if family == socket.AF_INET6 and error.errno in {errno.EAFNOSUPPORT, errno.EADDRNOTAVAIL}:
            pytest.skip("No IPv6 loopback interface")
        raise
    with server, socket.socket(family) as client:
        server.settimeout(2)
        client.settimeout(2)
        client.connect((address, local_port))
        connection, _ = server.accept()
        # Closing the callback side first leaves its port in TIME_WAIT.
        connection.close()
        assert client.recv(1) == b""
    if family == socket.AF_INET6:
        with socket.create_server(("127.0.0.1", local_port)):
            assert not first_run._port_is_free(local_port)
    assert first_run._port_is_free(local_port)
