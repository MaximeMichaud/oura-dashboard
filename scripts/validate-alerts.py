#!/usr/bin/env python3
"""Check that the optional Grafana alerts are delivered, with disposable containers and synthetic rows.

The stack runs from a temporary copy with shorter alert delays. It never reads .env or a real webhook
address, and its Docker network has no route to the local network or the Internet.
If Docker has no address pool left, set ALERTS_TEST_SUBNET to an unused local subnet.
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
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FIXTURE = "tests/fixtures/alerts/compose.yaml"
ENABLED = "compose.alerts.yaml"
REMOVED = "grafana/optional-alerts/compose.remove.yaml"
WEBHOOK = {"ALERT_WEBHOOK_URL": "http://receiver:8080/synthetic-topic", "ALERT_WEBHOOK_TOKEN": "synthetic-token"}
SYNC, RING = "oura-webhook-sync", "oura-webhook-ring"
TIMEOUT = 150

# Grafana evaluates rules every ten seconds at most. Each pattern must match the shipped file.
SHORTER_DELAYS = [
    (r"^    interval: 5m$", "    interval: 10s", 1),
    (r"^        for: 10m$", "        for: 10s", 2),
    (r"^          group_wait: 30s$", "          group_wait: 1s", 1),
    (r"^          group_interval: 5m$", "          group_interval: 10s", 1),
]


def prepare(work: Path):
    for name in ("docker-compose.yaml", ENABLED):
        shutil.copy(ROOT / name, work / name)
    for name in ("grafana", "postgres", "tests/fixtures/alerts"):
        shutil.copytree(ROOT / name, work / name)
    rules = work / "grafana/optional-alerts/webhook/alerts.yaml"
    content = rules.read_text()
    for pattern, replacement, expected in SHORTER_DELAYS:
        content, count = re.subn(pattern, replacement, content, flags=re.MULTILINE)
        if count != expected:
            raise AssertionError(f"Expected {expected} match(es) for {pattern}, found {count}. Update SHORTER_DELAYS.")
    rules.write_text(content)


class Stack:
    def __init__(self, work: Path):
        self.work = work
        self.project = f"oura-alerts-test-{secrets.token_hex(4)}"
        # Personal settings can also be exported in the shell. Keep only what Docker itself needs.
        kept = ("PATH", "HOME", "TMPDIR", "XDG_RUNTIME_DIR", "ALERTS_TEST_SUBNET")
        self.env = {k: v for k, v in os.environ.items() if k in kept or k.startswith("DOCKER_")}
        self.env |= {"COMPOSE_DISABLE_ENV_FILE": "1", "COMPOSE_PROJECT_NAME": self.project}
        self.received: list[dict] = []
        self.expected: list[dict] = []
        self.texts: dict[str, dict] = {}

    def compose(self, *args: str, overlay: str | None = None, env: dict | None = None, check: bool = True):
        files = ["docker-compose.yaml", *([overlay] if overlay else []), FIXTURE]
        command = ["docker", "compose", *(part for name in files for part in ("-f", name)), *args]
        result = subprocess.run(command, cwd=self.work, env=self.env | (env or {}), capture_output=True, text=True)
        if check and result.returncode:
            raise RuntimeError(f"{' '.join(command)} failed\n{result.stdout}{result.stderr}")
        return result

    def start(self, *services: str, **options):
        self.compose("up", "-d", "--wait", "--wait-timeout", "240", *services, **options)

    def sql(self, statements: str):
        psql = ("psql", "-XqAt", "-v", "ON_ERROR_STOP=1", "-U", "oura", "-d", "oura", "-1", "-c", statements)
        self.compose("exec", "-T", "postgres", *psql)

    def grafana(self, path: str, login: str = "admin:admin@"):
        url = f"http://{login}localhost:3000/api/v1/provisioning/{path}"
        return json.loads(self.compose("exec", "-T", "grafana", "wget", "-qO-", url).stdout)

    def rules(self) -> dict[str, dict]:
        return {rule["uid"]: rule for rule in self.grafana("alert-rules")}

    def evaluated_at(self) -> str:
        url = "http://localhost:3000/api/prometheus/grafana/api/v1/rules"
        report = json.loads(self.compose("exec", "-T", "grafana", "wget", "-qO-", url).stdout)
        rules = [rule for group in report["data"]["groups"] for rule in group["rules"]]
        return next(rule["lastEvaluation"] for rule in rules if rule["uid"] == RING)

    def wait_evaluations(self, count: int):
        deadline = time.monotonic() + TIMEOUT
        last = self.evaluated_at()
        while count:
            if time.monotonic() > deadline:
                raise AssertionError("Grafana stopped evaluating the alert rules")
            time.sleep(2)
            current = self.evaluated_at()
            count -= current != last
            last = current

    def check_messages(self):
        received = self.compose("exec", "-T", "receiver", "wget", "-qO-", "http://127.0.0.1:8080/").stdout
        self.received = json.loads(received)
        bodies = [json.loads(request["body"]) for request in self.received]
        # Comparing whole bodies also proves that no measurement, error or local link was added.
        if bodies != self.expected[: len(bodies)]:
            raise AssertionError(f"Unexpected message.\nReceived {bodies}\nExpected {self.expected}")
        return len(bodies) == len(self.expected)

    def expect(self, rule: str, status: str):
        text = self.texts[rule]
        fields = ("summary", "description") if status == "firing" else ("resolved_title", "resolved_message")
        title, message = (text[field] for field in fields)
        self.expected.append({"status": status, "title": title, "message": message})
        deadline = time.monotonic() + TIMEOUT
        while not self.check_messages():
            if time.monotonic() > deadline:
                raise AssertionError(f"No {status} message from {rule}")
            time.sleep(2)

    def expect_silence(self):
        # A failing rule needs two evaluations, then its message leaves within one more.
        self.wait_evaluations(3)
        self.check_messages()


def readings(heart_rate: str, battery: str) -> str:
    return f"""
        DELETE FROM heartrate;
        DELETE FROM ring_battery_level;
        INSERT INTO heartrate (timestamp, bpm, source) VALUES (now() - INTERVAL '{heart_rate}', 61, 'awake');
        INSERT INTO ring_battery_level (timestamp, level) VALUES (now() - INTERVAL '{battery}', 73);
    """


def last_sync(age: str) -> str:
    return f"""
        INSERT INTO sync_log (endpoint, last_success_at)
        SELECT endpoint, now() - INTERVAL '{age}'
        FROM unnest(ARRAY['sleep', 'heartrate', 'ring_battery_level']) AS endpoint
        ON CONFLICT (endpoint) DO UPDATE SET last_success_at = EXCLUDED.last_success_at;
    """


def without_date(rule: dict) -> dict:
    return {key: value for key, value in rule.items() if key != "updated"}


def validate(stack: Stack):
    step = time.monotonic()

    def done(message: str):
        nonlocal step
        now = time.monotonic()
        print(f"ok {now - step:5.0f}s  {message}", flush=True)
        step = now

    refused = stack.compose("config", overlay=ENABLED, check=False)
    assert refused.returncode and "Set ALERT_WEBHOOK_URL" in refused.stderr, refused
    done("Compose refuses the option without a webhook address")

    stack.start("grafana", "receiver")
    network = ["docker", "network", "inspect", "-f", "{{.Internal}}", f"{stack.project}_default"]
    assert subprocess.run(network, env=stack.env, capture_output=True, text=True, check=True).stdout.strip() == "true"
    default_rules = stack.rules()
    assert list(default_rules) == ["sync-staleness"], default_rules
    assert stack.grafana("contact-points") == []
    done("Default stack starts with its own rule and no recipient")

    stack.start("grafana", overlay=ENABLED, env=WEBHOOK)
    rules = stack.rules()
    assert set(rules) == {"sync-staleness", SYNC, RING}, rules
    assert without_date(rules["sync-staleness"]) == without_date(default_rules["sync-staleness"])
    stack.texts = {uid: rules[uid]["annotations"] for uid in (SYNC, RING)}
    stack.expect(SYNC, "firing")
    assert stack.received[0]["headers"]["Authorization"] == "Bearer synthetic-token"
    assert "synthetic-token" not in json.dumps(stack.grafana("contact-points", login=""))
    done("New installation without any sync sends one message, and viewers cannot read the token")

    stack.sql(last_sync("5 minutes") + readings("47 hours", "60 hours"))
    stack.expect(SYNC, "resolved")
    stack.expect_silence()
    done("First sync sends the recovery, and a reading from 47 hours ago stays quiet")

    stack.sql("UPDATE sync_log SET last_success_at = now() + INTERVAL '1 day' WHERE endpoint = 'heartrate'")
    stack.sql(readings("49 hours", "50 hours"))
    stack.expect(SYNC, "firing")
    stack.sql(readings("1 hour", "50 hours") + last_sync("0 minutes"))
    stack.expect(SYNC, "resolved")
    done("A future sensor import triggers the sync alert and suspends the ring check")

    stack.sql(readings("49 hours", "50 hours"))
    stack.expect(RING, "firing")
    done("Working sync with both sensors silent for 49 hours sends one ring message")

    stack.sql(last_sync("5 hours"))
    # A false recovery needs one evaluation and would arrive before this message, which needs two.
    stack.expect(SYNC, "firing")
    done("Stopped sync sends one message and no false ring recovery")

    stack.compose("restart", "grafana", overlay=ENABLED, env=WEBHOOK)
    stack.start("grafana", overlay=ENABLED, env=WEBHOOK)
    stack.expect_silence()
    done("Grafana restart during both failures repeats nothing")

    stack.sql(last_sync("0 minutes"))
    stack.expect(SYNC, "resolved")
    done("Sync recovery is sent while the ring is still silent")

    stack.compose("stop", "postgres")
    stack.expect(SYNC, "firing")
    stack.start("postgres")
    stack.sql(last_sync("0 minutes"))
    stack.expect(SYNC, "resolved")
    done("Unreachable database sends the fixed sync text, then the recovery")

    stack.sql(readings("49 hours", "1 hour"))
    stack.expect(RING, "resolved")
    done("One recent battery reading sends the ring recovery")

    # A late sleep import triggers the sync alert without suspending the sensor check.
    stack.sql("UPDATE sync_log SET last_success_at = now() - INTERVAL '5 hours' WHERE endpoint = 'sleep'")
    stack.expect(SYNC, "firing")
    stack.sql(readings("49 hours", "50 hours"))
    stack.expect(RING, "firing")
    guide = (ROOT / "docs/alerts.md").read_text(encoding="utf-8")
    example = json.loads(guide.split("## What is sent", 1)[1].split("```json\n", 1)[1].split("```", 1)[0])
    assert json.loads(stack.received[-1]["body"]) == example
    done("The documented ring message arrives while the sleep import is still late")

    for overlay in (REMOVED, None):
        stack.start("grafana", overlay=overlay)
        remaining = stack.rules()
        assert {uid: without_date(rule) for uid, rule in remaining.items()} == {
            uid: without_date(rule) for uid, rule in default_rules.items()
        }, remaining
        assert stack.grafana("contact-points") == [] and stack.grafana("templates") == []
    time.sleep(20)
    stack.check_messages()
    done("Removal restores the default alerts without a false recovery")


def main() -> int:
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    started = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="oura-alerts-") as directory:
        work = Path(directory)
        prepare(work)
        stack = Stack(work)
        try:
            validate(stack)
        except BaseException as error:
            if isinstance(error, Exception):
                print(stack.compose("ps", "-a", check=False).stdout, file=sys.stderr)
                logs = stack.compose("logs", "--no-color", "--tail", "80", "grafana", "migrate", check=False).stdout
                print(logs, file=sys.stderr)
            raise
        finally:
            stack.compose("down", "--volumes", "--timeout", "5", check=False)
    print(f"Alert delivery passed in {time.monotonic() - started:.0f} s, {len(stack.received)} messages received.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
