"""Checks for the optional webhook alerts. scripts/validate-alerts.py covers their delivery."""

import json
import os
import re
import textwrap
from datetime import date
from pathlib import Path

import pytest
from data.sync_health import status
from sqlalchemy import create_engine, text

ROOT = Path(__file__).parent.parent
DEFAULT_RULE = (ROOT / "grafana/provisioning/alerting/sync_staleness.yaml").read_text()
WEBHOOK = (ROOT / "grafana/optional-alerts/webhook/alerts.yaml").read_text()
REMOVAL = (ROOT / "grafana/optional-alerts/remove/alerts.yaml").read_text()


def queries(source: str) -> list[str]:
    blocks = re.findall(r"rawSql: \|\n(.*?)\n +format:", source, flags=re.DOTALL)
    return [textwrap.dedent(block) for block in blocks]


def test_alerts_need_their_own_compose_file_and_an_address():
    default = (ROOT / "docker-compose.yaml").read_text()
    optional = (ROOT / "compose.alerts.yaml").read_text()

    assert "optional-alerts" not in default
    assert "ALERT_WEBHOOK" not in default
    assert "${ALERT_WEBHOOK_URL:?" in optional
    # Another target would make Docker create files inside the default alerting directory.
    assert "./grafana/optional-alerts/webhook:/etc/grafana/provisioning/alerting:ro" in optional


def test_webhook_sync_rule_uses_the_default_query():
    assert len(queries(DEFAULT_RULE)) == 1
    assert queries(WEBHOOK)[0] == queries(DEFAULT_RULE)[0]


def test_messages_contain_no_template_or_variable():
    rules = WEBHOOK.partition("\ngroups:\n")[2]

    assert rules.count("description: >-") == 2
    assert "{{" not in rules
    assert "$" not in rules


def test_ring_reminders_do_not_claim_sync_is_healthy():
    # A reminder can repeat the original message while the sensor check is suspended.
    ring = WEBHOOK.split("- uid: oura-webhook-ring", 1)[1]
    assert "noDataState: KeepLast" in ring and "execErrState: KeepLast" in ring
    message = " ".join(ring.split("description: >-", 1)[1].split("resolved_title:", 1)[0].split())
    assert "Sync is working" not in message
    assert "check the importer first" in message


def test_removal_covers_everything_the_option_adds():
    added = re.findall(r"- uid: (\S+)", WEBHOOK) + re.findall(r"- orgId: 1\n    name: (oura\.\S+)", WEBHOOK)
    removed = re.findall(r"^    (?:uid|name): (\S+)$", REMOVAL, flags=re.MULTILINE)

    assert len(added) == 4
    assert sorted(removed) == sorted(added)


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="Set TEST_DATABASE_URL for PostgreSQL tests")
@pytest.mark.parametrize(
    ("synced", "newest", "first_success", "expected"),
    [
        pytest.param((0.1, 0.2), (47, 60), 900, 47, id="reading-under-48-hours"),
        pytest.param((2, 0), (50, 49), 900, 49, id="inclusive-sync-threshold"),
        pytest.param((-1, 0), (50, 49), 900, None, id="future-sensor-sync"),
        pytest.param((0.1, 0.2), (50, 49), 900, 49, id="both-sensors-silent"),
        pytest.param((0.1, 0.2), (100, 1), 900, 1, id="one-sensor-still-sending"),
        pytest.param((0.1, 0.2), (49, None), 900, 49, id="one-sensor-never-seen"),
        pytest.param((0.1, 0.2), (-5, 49), 900, 49, id="reading-dated-in-the-future"),
        pytest.param((0.1, None), (49, None), 900, 49, id="one-collection-never-authorized"),
        pytest.param((0.1, 0.2), (None, None), 3, 3, id="new-installation-without-readings"),
        pytest.param((0.1, 0.2), (None, None), 49, 49, id="no-reading-since-installation"),
        pytest.param((0.1, 3), (49, 49), 900, None, id="one-late-collection-belongs-to-the-sync-alert"),
        pytest.param((5, 5), (49, 49), 900, None, id="stopped-sync-belongs-to-the-sync-alert"),
        pytest.param((None, None), (None, None), None, None, id="nothing-synced-yet"),
    ],
)
def test_ring_query_as_the_grafana_role(synced, newest, first_success, expected):
    heart_rate, battery = newest
    # Every parameter is an age in hours. NULL means that it never happened.
    setup = """
        CREATE FUNCTION pg_temp.ago(hours float) RETURNS timestamptz LANGUAGE sql AS
            $$ SELECT now() - hours * INTERVAL '1 hour' $$;
        DELETE FROM sync_log;
        DELETE FROM sync_history;
        DELETE FROM heartrate;
        DELETE FROM ring_battery_level;
        INSERT INTO sync_history (endpoint, status, synced_at) VALUES
            ('heartrate', 'error', pg_temp.ago(1000)), ('sleep', 'success', pg_temp.ago(1000));
    """
    # Server-side binding accepts just one parameterized statement at a time.
    statements = (
        """
        INSERT INTO sync_log (endpoint, last_success_at) VALUES
            ('heartrate', pg_temp.ago(:heart_rate_sync)), ('ring_battery_level', pg_temp.ago(:battery_sync)),
            ('sleep', pg_temp.ago(9))
        """,
        """
        INSERT INTO sync_history (endpoint, status, synced_at)
            SELECT 'heartrate', 'success', pg_temp.ago(age) FROM unnest(ARRAY[0, :first_success]::float[]) AS age
            WHERE :first_success IS NOT NULL
        """,
        """
        INSERT INTO heartrate (timestamp, bpm, source)
            SELECT pg_temp.ago(:heart_rate), 61, 'awake' WHERE :heart_rate IS NOT NULL
        """,
        """
        INSERT INTO ring_battery_level (timestamp, level)
            SELECT pg_temp.ago(:battery), 73 WHERE :battery IS NOT NULL
        """,
    )
    ages = {
        "heart_rate_sync": synced[0],
        "battery_sync": synced[1],
        "first_success": first_success,
        "heart_rate": heart_rate,
        "battery": battery,
    }
    engine = create_engine(os.environ["TEST_DATABASE_URL"])
    try:
        # Closing the connection rolls everything back.
        with engine.connect() as conn:
            conn.exec_driver_sql(setup)
            for statement in statements:
                conn.execute(text(statement), ages)
            conn.execute(text("SET LOCAL ROLE oura_grafana"))
            rows = conn.exec_driver_sql(queries(WEBHOOK)[1]).mappings().all()
            with conn.connection.cursor() as cursor:
                monitor = status(cursor, date.today())
            # The CLI also reports missing permissions. It needs both sensor collections to be current.
            if expected is None or None in synced:
                assert monitor["ring"] == "unknown"
            elif expected > 48:
                assert monitor["ring"] == "silent"
            elif newest == (None, None):
                assert monitor["ring"] == "waiting"
            else:
                assert monitor["ring"] == "ok"
    finally:
        engine.dispose()

    assert [float(row["hours_silent"]) for row in rows] == ([] if expected is None else [pytest.approx(expected)])


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="Set TEST_DATABASE_URL for PostgreSQL")
@pytest.mark.parametrize(
    ("elapsed", "display", "late", "future"),
    [
        ("0 seconds", "Fresh", False, False),
        ("2 hours", "Fresh", False, False),
        ("2 hours 1 microsecond", "Stale", True, False),
        ("-1 microsecond", "Check clock", False, True),
        ("-2 days", "Check clock", False, True),
    ],
)
def test_dashboard_and_cli_check_the_same_sync_time(elapsed, display, late, future):
    overview = json.loads((ROOT / "grafana/provisioning/dashboards-json/01-overview.json").read_text())
    panel = next(p for p in overview["panels"] if p["title"] == "Sync Status")
    column = next(c for c in panel["fieldConfig"]["overrides"] if c["matcher"]["options"] == "fresh")
    mappings = next(rule["value"][0]["options"] for rule in column["properties"] if rule["id"] == "mappings")
    engine = create_engine(os.environ["TEST_DATABASE_URL"])
    try:
        with engine.connect() as conn:
            conn.exec_driver_sql("DELETE FROM sync_log")
            # A healthy second collection can hide an invalid timestamp if the rule only checks MIN.
            conn.execute(
                text("""
                    INSERT INTO sync_log (endpoint, last_success_at) VALUES
                    ('sleep', now() - CAST(:age AS interval)), ('daily_sleep', now())
                """),
                {"age": elapsed},
            )
            conn.exec_driver_sql("SET LOCAL ROLE oura_grafana")
            table = conn.exec_driver_sql(panel["targets"][0]["rawSql"]).mappings().all()
            assert {r["endpoint"]: mappings[str(r["fresh"])]["text"] for r in table} == {
                "sleep": display,
                "daily_sleep": "Fresh",
            }
            stale = conn.exec_driver_sql(queries(DEFAULT_RULE)[0]).mappings().one()["hours_stale"]
            # The sync rules treat a missing evaluation as an alert.
            assert (stale is None) is future
            if not future:
                assert (stale > 2) is late
            with conn.connection.cursor() as cursor:
                monitor = status(cursor, date.today())
            assert monitor["future_collections"] == (["sleep"] if future else [])
            assert monitor["late_collections"] == (["sleep"] if late else [])
    finally:
        engine.dispose()
