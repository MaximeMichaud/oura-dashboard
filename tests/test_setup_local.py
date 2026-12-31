"""Exercise the first-start sequence without touching an existing stack or a real Oura app."""

import importlib
import shutil
import subprocess
from http.client import BadStatusLine
from pathlib import Path
from unittest.mock import Mock, call

import pytest

ROOT = Path(__file__).resolve().parents[1]
CONFIG = {"GRAFANA_PORT": "13366", "STREAMLIT_PORT": "18511"}
RUNNING = b"postgres\ningestion\nstreamlit\ngrafana\n"


@pytest.fixture
def setup(monkeypatch, tmp_path):
    monkeypatch.syspath_prepend(str(ROOT / "scripts"))
    module = importlib.import_module("setup_local")
    monkeypatch.setattr(module, "ROOT", tmp_path)
    (tmp_path / ".env.example").write_text("OURA_OAUTH_SCOPES=personal daily\n")
    monkeypatch.setattr(module, "prepare", Mock(return_value=CONFIG))
    monkeypatch.setattr(module, "ready", Mock(return_value=True))
    monkeypatch.setattr(module, "time", Mock())
    module.time.monotonic.return_value = 0
    # Keep the stub local to the launcher. No test ever invokes Compose or Make.
    runner = Mock(wraps=subprocess, run=Mock(return_value=subprocess.CompletedProcess([], 0, RUNNING)))
    runner.SubprocessError = subprocess.SubprocessError
    monkeypatch.setattr(module, "subprocess", runner)
    return module


def test_setup_explains_membership_and_file_access_before_creating_config(setup, capsys):
    def check_notice(root):
        notice = capsys.readouterr().out
        assert "Oura OAuth app" in notice
        assert "Gen3 and newer rings" in notice
        assert "active Oura Membership" in notice
        assert "https://maximemichaud.github.io/oura-dashboard/" in notice
        setup.subprocess.run.assert_not_called()
        raise setup.SetupError("Stopped before configuring Docker.")

    setup.prepare.side_effect = check_notice
    assert setup.main() != 0
    setup.prepare.assert_called_once_with(setup.ROOT)


def test_setup_connects_before_starting_and_shows_exact_dashboard_links(setup, capsys):
    setup.ready.side_effect = [False, True, False, True, True]
    assert setup.main() == 0
    setup.prepare.assert_called_once_with(setup.ROOT)
    assert setup.subprocess.run.call_args_list == [
        call(["make", "-s", "oauth-setup"], cwd=setup.ROOT, check=True),
        call(["make", "-s", "up-full"], cwd=setup.ROOT, check=True),
        call(
            ["docker", "compose", "--profile", "ingestion", "ps", "--services", "--status", "running"],
            cwd=setup.ROOT,
            capture_output=True,
            timeout=20,
        ),
    ]
    assert setup.ready.call_args_list[-2:] == [call("18511", "/_stcore/health"), call("13366", "/api/health")]
    output = capsys.readouterr()
    assert not output.err
    for value in (
        "http://localhost:8765/callback",
        "personal daily",
        "./oura status",
        "./oura today",
        *CONFIG.values(),
    ):
        assert value in output.out


@pytest.mark.skipif(shutil.which("make") is None, reason="Make is optional for the manual installation")
def test_make_setup_runs_the_launcher_and_does_not_start_the_stack_separately(tmp_path):
    shutil.copyfile(ROOT / "Makefile", tmp_path / "Makefile")
    result = subprocess.run(["make", "-n", "setup"], cwd=tmp_path, capture_output=True, text=True, check=True)
    assert result.stdout.rstrip().endswith("python3 scripts/setup_local.py")
    assert "docker compose" not in result.stdout


@pytest.mark.skipif(shutil.which("make") is None, reason="Make is optional for the manual installation")
def test_status_lists_stopped_importers_before_querying_the_database(tmp_path):
    shutil.copyfile(ROOT / "Makefile", tmp_path / "Makefile")
    result = subprocess.run(["make", "-n", "status"], cwd=tmp_path, capture_output=True, text=True, check=True)
    assert result.stdout.startswith("docker compose --profile ingestion ps --all\n")
    assert "FROM sync_log" in result.stdout


@pytest.mark.skipif(shutil.which("make") is None, reason="Make is optional for the manual installation")
@pytest.mark.parametrize("target, command", [("down", "down"), ("logs", "logs -f")])
def test_make_manages_the_same_services_as_guided_setup_without_removing_volumes(tmp_path, target, command):
    shutil.copyfile(ROOT / "Makefile", tmp_path / "Makefile")
    result = subprocess.run(["make", "-n", target], cwd=tmp_path, capture_output=True, text=True, check=True)
    assert result.stdout.strip() == f"docker compose --profile ingestion {command}"


def test_invalid_template_or_existing_stack_stops_before_authorization(setup, capsys):
    (setup.ROOT / ".env.example").write_text("OURA_OAUTH_SCOPES=\n")
    assert setup.main() == 1
    setup.prepare.assert_not_called()
    (setup.ROOT / ".env.example").write_text("OURA_OAUTH_SCOPES=daily\n")
    setup.prepare.side_effect = setup.SetupError("Keep the existing configuration.")
    assert setup.main() == 1
    setup.subprocess.run.assert_not_called()
    assert "Keep the existing configuration." in capsys.readouterr().err


@pytest.mark.parametrize("step,command", [(1, "make oauth-setup"), (2, "make up-full"), (3, "make status")])
def test_failed_step_keeps_configuration_and_stops(setup, step, command, capsys):
    setup.subprocess.run.side_effect = [None] * (step - 1) + [subprocess.CalledProcessError(1, "private value")]
    assert setup.main() == 1
    assert setup.subprocess.run.call_count == step
    output = capsys.readouterr()
    assert "private value" not in output.out + output.err
    assert command in output.err
    assert "127.0.0.1" not in output.out


@pytest.mark.parametrize("exc", [EOFError, KeyboardInterrupt])
def test_interrupted_setup_leaves_an_incomplete_installation_alone(setup, exc, capsys):
    setup.subprocess.run.side_effect = exc
    assert setup.main() == 130
    assert setup.subprocess.run.call_count == 1
    assert "make oauth-setup" in capsys.readouterr().err


def test_stalled_dashboard_and_stopped_importer_never_report_success(setup, capsys):
    setup.ready.return_value = False
    setup.time.monotonic.side_effect = [10, 131, 160]
    assert setup.main() == 1
    setup.time.sleep.assert_not_called()
    setup.ready.return_value = True
    setup.subprocess.run.return_value.stdout = RUNNING.replace(b"ingestion\n", b"")
    assert setup.main() == 1
    assert "127.0.0.1" not in capsys.readouterr().out


@pytest.mark.parametrize(
    "path,code,body,healthy",
    [
        ("/_stcore/health", 200, b"ok\n", True),
        ("/_stcore/health", 503, b"ok", False),
        ("/_stcore/health", 200, b"not yet", False),
        ("/api/health", 200, b'{"database":"ok"}', True),
        ("/api/health", 200, b'{"database":"unavailable"}', False),
        ("/api/health", 200, b"<html>", False),
        ("/api/health", 200, b"[]", False),
        ("/api/health", 200, TimeoutError(), False),
        ("/api/health", 200, BadStatusLine("invalid"), False),
    ],
)
def test_health_checks_are_local_and_expect_the_right_service(monkeypatch, path, code, body, healthy):
    monkeypatch.syspath_prepend(str(ROOT / "scripts"))
    module = importlib.import_module("setup_local")
    connect = Mock()
    monkeypatch.setattr(module, "HTTPConnection", connect)
    conn = connect.return_value
    response = conn.getresponse.return_value
    response.status = code
    response.read.side_effect = [body]
    assert module.ready("13200", path) is healthy
    connect.assert_called_once_with("127.0.0.1", 13200, timeout=2)
    conn.request.assert_called_once_with("GET", path)
    conn.close.assert_called_once()
