"""Read-only monitoring for a dashboard database. No API or Streamlit session needed."""

from datetime import date, timedelta

# The dashboard image is independent of the importer. A contract test checks this list against it.
ENDPOINTS = (
    "sleep",
    "daily_sleep",
    "daily_readiness",
    "daily_activity",
    "daily_spo2",
    "daily_stress",
    "daily_resilience",
    "daily_cardiovascular_age",
    "daily_vo2_max",
    "workout",
    "sleep_time",
    "heartrate",
    "ring_battery_level",
    "ring_configuration",
    "session",
    "tag",
    "enhanced_tag",
    "rest_mode_period",
    "personal_info",
)
SENSORS = {"heartrate", "ring_battery_level"}


def status(cursor, today: date) -> dict:
    """Summarize import and ring freshness without exposing errors, scores or personal details."""
    cursor.execute(
        """
        SELECT now() AS check_time,
               GREATEST((SELECT MAX(timestamp) FROM heartrate WHERE timestamp <= now()),
                        (SELECT MAX(timestamp) FROM ring_battery_level WHERE timestamp <= now())) AS last_reading,
               (SELECT MIN(synced_at) FROM sync_history
                WHERE endpoint IN ('heartrate','ring_battery_level') AND status = 'success'
                AND synced_at <= now()) AS first_sync,
               (SELECT MAX(day) FROM sleep_primary WHERE day <= %s) AS latest_sleep
        """,
        (today,),
    )
    now, last, first_sync, latest_sleep = cursor.fetchone()
    cursor.execute("SELECT endpoint, last_success_at, consecutive_failures FROM sync_log")
    logs = {name: (synced, failures) for name, synced, failures in cursor if name in ENDPOINTS}
    never = sorted(name for name, (synced, _) in logs.items() if synced is None)
    missing = sorted(set(ENDPOINTS).difference(logs))
    failed = sorted(name for name, (_, failures) in logs.items() if failures)
    success = {name: synced for name, (synced, _) in logs.items() if synced}
    late = sorted(name for name, last in success.items() if now - last > timedelta(hours=2))
    problems = []
    if not success:
        problems.append("no_successful_sync")
    if late:
        problems.append("import_late")
    # Never conclude that the ring is quiet when a sensor collection cannot be checked.
    known = SENSORS.issubset(success) and not SENSORS.intersection(late + failed)
    since = last or first_sync
    ring = "unknown"
    if known and since:
        if now - since > timedelta(hours=48):
            ring = "silent"
            problems.append("ring_silent")
        else:
            ring = "ok" if last else "waiting"
    return {
        "status": "attention" if problems else "partial" if never or missing or failed or ring != "ok" else "ok",
        "problems": problems,
        "late_collections": late,
        "never_succeeded": never,
        "no_log": missing,
        "failed_last_attempt": failed,
        "ring": ring,
        "last_ring_reading_at": last.isoformat() if last else None,
        "latest_sleep_day": latest_sleep.isoformat() if latest_sleep else None,
    }
