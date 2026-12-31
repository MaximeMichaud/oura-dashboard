"""Guide a new local installation through the same OAuth and Compose steps as the manual setup."""

import json
import subprocess
import sys
import time
from http.client import HTTPConnection, HTTPException
from pathlib import Path

from first_run import SetupError, prepare

ROOT = Path(__file__).resolve().parents[1]


def ready(port: str, path: str) -> bool:
    # A local health check must not go through a configured HTTP proxy.
    conn = HTTPConnection("127.0.0.1", int(port), timeout=2)
    try:
        conn.request("GET", path)
        response = conn.getresponse()
        if response.status != 200:
            return False
        body = response.read(4096)
        if path == "/api/health":
            data = json.loads(body)
            return isinstance(data, dict) and data.get("database") == "ok"
        return body.strip() == b"ok"
    except (HTTPException, OSError, ValueError):
        return False
    finally:
        conn.close()


def wait_for_stack(config: dict[str, str]) -> None:
    deadline = time.monotonic() + 120
    while not (ready(config["STREAMLIT_PORT"], "/_stcore/health") and ready(config["GRAFANA_PORT"], "/api/health")):
        if time.monotonic() >= deadline:
            raise SetupError("Still waiting for the dashboards. Keep .env and check 'make status'.")
        time.sleep(2)
    ps = subprocess.run(
        ["docker", "compose", "--profile", "ingestion", "ps", "--services", "--status", "running"],
        cwd=ROOT,
        capture_output=True,
        timeout=20,
    )
    if ps.returncode or not {b"postgres", b"grafana", b"streamlit", b"ingestion"}.issubset(ps.stdout.splitlines()):
        raise SetupError("Could not verify all four services. Check 'make status' before retrying 'make up-full'.")


def main() -> int:
    retry = "See docs/setup.md for the manual steps."
    try:
        print("To sync Oura Dashboard, register an Oura OAuth app during setup or use one you already have.")
        print("Gen3 and newer rings need an active Oura Membership for API access.")
        print("To read an export locally, open https://maximemichaud.github.io/oura-dashboard/ in your browser.\n")
        sample = (ROOT / ".env.example").read_text(encoding="utf-8")
        scopes = next((s.partition("=")[2] for s in sample.splitlines() if s.startswith("OURA_OAUTH_SCOPES=")), "")
        if not scopes.strip():
            raise SetupError("Missing OURA_OAUTH_SCOPES in .env.example. Check your copy of the project.")
        config = prepare(ROOT)
        retry = "Keep .env. Continue with 'make oauth-setup' and then 'make up-full'."
        print("\nConnect your ring on this computer")
        print("1. Create an app at https://developer.ouraring.com/ or use an existing app.")
        print("2. Add this exact redirect URI     http://localhost:8765/callback")
        print(f"3. Enable the requested scopes     {scopes.strip()}")
        print("4. Enter the client ID and secret in the terminal and open the consent link in your browser.")
        print("The local helper saves the application credentials and tokens in .env. Keep it private.\n", flush=True)
        subprocess.run(["make", "-s", "oauth-setup"], cwd=ROOT, check=True)
        retry = "Keep .env. Continue with 'make up-full' and check 'make status'."
        print("\nStarting the dashboards and the background importer…", flush=True)
        subprocess.run(["make", "-s", "up-full"], cwd=ROOT, check=True)
        wait_for_stack(config)
    except SetupError as error:
        print(error, file=sys.stderr)
        return 1
    except (EOFError, KeyboardInterrupt):
        print(f"\nSetup interrupted. {retry}", file=sys.stderr)
        return 130
    except (OSError, subprocess.SubprocessError):
        print(f"Setup stopped. {retry}", file=sys.stderr)
        return 1
    print(f"\nStreamlit   http://127.0.0.1:{config['STREAMLIT_PORT']}")
    print(f"Grafana     http://127.0.0.1:{config['GRAFANA_PORT']}")
    print("Run './oura status' to check the first import and './oura today' to see today's readings.")
    print("If no collection finishes, check 'make status' and 'docker compose logs ingestion'.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
