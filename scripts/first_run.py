"""Create the private .env of a new local installation. This module never starts or changes a stack."""

import errno
import json
import os
import re
import secrets
import socket
import stat
import subprocess
from collections.abc import Callable
from pathlib import Path
from zoneinfo import available_timezones

OAUTH_PORT = 8765
PORTS = {"STREAMLIT_PORT": "Streamlit", "GRAFANA_PORT": "Grafana", "POSTGRES_PORT": "PostgreSQL"}
PASSWORDS = ("POSTGRES_PASSWORD", "GRAFANA_DB_PASSWORD", "GF_ADMIN_PASSWORD")
OURA_KEYS = (
    "OURA_TOKEN",
    "OURA_CLIENT_ID",
    "OURA_CLIENT_SECRET",
    "OURA_REFRESH_TOKEN",
    "OURA_ACCESS_TOKEN",
    "OURA_ACCESS_TOKEN_EXPIRES_AT",
)
# With these, Compose can use other files or another project, or skip .env.
COMPOSE_KEYS = {
    "COMPOSE_FILE",
    "COMPOSE_PROJECT_NAME",
    "COMPOSE_PROFILES",
    "COMPOSE_ENV_FILES",
    "COMPOSE_DISABLE_ENV_FILE",
}
LOCALTIME, TIMEZONE_FILE = Path("/etc/localtime"), Path("/etc/timezone")
ENV_EXISTS = (
    ".env already exists and was left unchanged. If a new setup stopped during Oura authorization, "
    "run 'make oauth-setup', then 'make up-full' once authorized. "
    "For other interruptions, see docs/setup.md#guided-setup."
)


class SetupError(Exception):
    """A problem the user can fix. The message never contains the value of a setting."""


def _check_container_inputs(root: Path) -> None:
    # The images set read permissions on their own copies of the application.
    for name in ("streamlit/app.py", "ingestion/oura_ingest/cli.py"):
        path = root / name
        if not path.is_file() or not os.access(path, os.R_OK):
            raise SetupError(f"Cannot read {name}. Restore the project's copy and try again.")

    # Bind mounts keep the host's permissions. Check only the public configuration
    # that PostgreSQL and Grafana read under their own UIDs, never the parent checkout.
    def check_mount(name: str, *, folder: bool = False) -> None:
        try:
            mode = (root / name).stat().st_mode
        except OSError:
            mode = 0
        if not (stat.S_ISDIR(mode) if folder else stat.S_ISREG(mode)):
            raise SetupError(f"Cannot read {name}. Restore the project's copy and try again.")
        if not mode & stat.S_IROTH or (folder and not mode & stat.S_IXOTH):
            raise SetupError(
                f"The container cannot read {name} with these file permissions. "
                "No settings changed. See docs/setup.md#checkout-permissions."
            )

    for name in ("postgres/init.sql", "postgres/configure-grafana-role.sql", "grafana/grafana.ini"):
        check_mount(name)
    for directory in ("alerting", "dashboards", "dashboards-json", "datasources"):
        folder = f"grafana/provisioning/{directory}"
        check_mount(folder, folder=True)
        try:
            for path in sorted((root / folder).iterdir()):
                if path.suffix in {".json", ".yaml", ".yml"}:
                    check_mount(path.relative_to(root).as_posix())
        except OSError:
            raise SetupError(f"Cannot read {folder}. Restore the project's copy and try again.") from None


def prepare(root: Path) -> dict[str, str]:
    """Check this computer, ask for confirmation, create root/.env and return its non-secret choices."""
    env_file = root / ".env"
    if os.path.lexists(env_file):
        raise SetupError(ENV_EXISTS)
    try:
        text = (root / ".env.example").read_text(encoding="utf-8")
        example = dict(re.findall(r"^(\w+)=(.*)$", text, re.MULTILINE))
        ports = {key: int(example[key]) for key in PORTS}
        if len({*ports.values(), OAUTH_PORT}) != len(ports) + 1 or any(not 1024 <= p <= 65535 for p in ports.values()):
            raise SetupError(
                "Use three different ports from 1024 to 65535 in .env.example. Reserve port 8765 for Oura."
            )
        if not {*PASSWORDS, *OURA_KEYS, "BIND_ADDRESS", "USER_TIMEZONE"} <= example.keys():
            raise KeyError
    except (OSError, KeyError, ValueError):
        raise SetupError(".env.example is missing or incomplete. Restore the project's copy and try again.") from None

    _check_container_inputs(root)

    # Compose prefers exported variables to .env, now and in every later command.
    if inherited := sorted((example.keys() | COMPOSE_KEYS) & os.environ.keys()):
        names = " ".join(inherited)
        raise SetupError(
            f"Your terminal already sets values that would replace .env. Run unset {names}, then try again."
        )
    _check_docker(root)
    if not _port_is_free(OAUTH_PORT):
        raise SetupError(
            f"Oura needs port {OAUTH_PORT} to connect. Check what's using it or wait a minute, then try again."
        )

    choices = {"USER_TIMEZONE": _choose_timezone()} | {key: str(port) for key, port in _choose_ports(ports).items()}
    print(f"""
Ready to create {env_file}
  Time zone   {choices["USER_TIMEZONE"]}
  Streamlit   http://localhost:{choices["STREAMLIT_PORT"]}
  Grafana     http://localhost:{choices["GRAFANA_PORT"]}
  PostgreSQL  localhost:{choices["POSTGRES_PORT"]}
The services will bind to 127.0.0.1. Three random passwords will be saved in the file.
""")
    if _answer("Create this file? [y/N]: ").lower() not in ("y", "yes"):
        raise SetupError("Setup cancelled. No file was created.")

    settings = choices | dict.fromkeys(OURA_KEYS, "") | {"BIND_ADDRESS": "127.0.0.1"}
    settings |= {key: secrets.token_hex(24) for key in PASSWORDS}
    for key, value in settings.items():
        text = re.sub(rf"^{key}=.*$", f"{key}={value}", text, flags=re.MULTILINE)
    _create_private(env_file, text)
    return choices


def _check_docker(root: Path) -> None:
    """Require Docker on this computer and a Compose project that has never been used."""
    not_ready = "Docker is not ready. Start it and check that docker ps works in this terminal, then try again."
    host = _docker(root, not_ready, "context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
    if not host.startswith("unix://"):
        raise SetupError(
            "Docker is set to use another computer. Check DOCKER_HOST and docker context ls, then try again."
        )
    no_compose = "Docker Compose cannot read this project. Check that docker compose version works, then try again."
    try:
        config = json.loads(_docker(root, no_compose, "compose", "config", "--format", "json"))
        project = config["name"]
        planned = {volume["name"] for volume in config["volumes"].values()}
        if not project or not planned:
            raise SetupError(no_compose)
    except (ValueError, KeyError, TypeError, AttributeError):
        raise SetupError(no_compose) from None
    label = "com.docker.compose.project"
    containers = _docker(root, not_ready, "ps", "-aq", "--filter", f"label={label}={project}")
    # Compose also reuses a volume with the right name and no label.
    listing = _docker(root, not_ready, "volume", "ls", "--format", f'{{{{.Name}}}} {{{{.Label "{label}"}}}}')
    volumes = (line.partition(" ") for line in listing.splitlines())
    if containers.strip() or any(name in planned or owner == project for name, _, owner in volumes):
        raise SetupError(
            f"Docker already has containers or volumes for the project {project}. Nothing was changed. "
            "To keep using that installation, restore its .env. "
            "For a separate one, use a copy of this project in a folder with another name."
        )


def _docker(root: Path, problem: str, *arguments: str) -> str:
    # Docker's own errors can quote settings, so the user only sees ours.
    command = ["docker", *arguments]
    try:
        return subprocess.run(
            command, cwd=root, stdin=subprocess.DEVNULL, capture_output=True, text=True, timeout=60, check=True
        ).stdout
    except FileNotFoundError:
        raise SetupError("Docker was not found. Install Docker with Compose, then try again.") from None
    except (OSError, subprocess.SubprocessError):
        raise SetupError(problem) from None


def _choose_timezone() -> str:
    zones = available_timezones() - {"Factory", "localtime"}
    if not zones:
        raise SetupError("Python could not find local time zone data. Use the manual steps in docs/setup.md.")
    link = re.search(r"zoneinfo[^/]*/(.+)", os.path.realpath(LOCALTIME))
    candidates = [os.environ.get("TZ", "").lstrip(":"), link[1] if link else ""]
    try:
        candidates.append(TIMEZONE_FILE.read_text(encoding="utf-8").strip())
    except (OSError, ValueError):
        pass
    detected = next((name for name in candidates if name in zones), "")
    hint = "Use a time zone name such as Europe/Paris or America/Toronto."
    return _ask("Your time zone", detected, zones.__contains__, hint)


def _choose_ports(defaults: dict[str, int]) -> dict[str, int]:
    chosen = dict(defaults)
    for key, port in defaults.items():
        if _port_is_free(port):
            continue
        others = {OAUTH_PORT, *chosen.values()} - {port}

        def usable(answer: str) -> bool:
            number = int(answer) if answer.isdecimal() and len(answer) <= 5 else 0
            return 1024 <= number <= 65535 and number not in others and _port_is_free(number)

        suggestion = next((str(number) for number in range(port + 1, 65536) if usable(str(number))), "")
        print(f"Another program uses port {port}.")
        hint = "Choose a free port from 1024 to 65535 that this project does not already use."
        chosen[key] = int(_ask(f"Port for {PORTS[key]}", suggestion, usable, hint))
    return chosen


def _port_is_free(port: int) -> bool:
    # Browsers can open localhost over IPv4 or IPv6. A computer without IPv6 is fine.
    for family, address in ((socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")):
        try:
            with socket.socket(family) as probe:
                # Like Docker on Unix, allow a closed callback still in TIME_WAIT.
                if os.name == "posix":
                    probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                probe.bind((address, port))
        except OSError as error:
            if error.errno in (errno.EADDRINUSE, errno.EACCES):
                return False
    return True


def _ask(question: str, default: str, valid: Callable[[str], bool], hint: str) -> str:
    prompt = f"{question} [{default}]: " if default else f"{question}: "
    while not valid(answer := _answer(prompt) or default):
        print(hint)
    return answer


def _answer(prompt: str) -> str:
    try:
        return input(prompt).strip()
    except EOFError:
        raise SetupError("Setup needs a terminal to ask its questions. No file was created.") from None


def _create_private(path: Path, text: str) -> None:
    try:
        # O_EXCL refuses any existing path, even a broken link or a file created a moment ago.
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        try:
            with open(descriptor, "w", encoding="utf-8") as file:
                file.write(text)
        except BaseException:
            path.unlink()
            raise
    except FileExistsError:
        raise SetupError(ENV_EXISTS) from None
    except OSError as error:
        raise SetupError(
            f"Setup could not create .env ({error.strerror}). Check this folder, then try again."
        ) from None
