import json
from datetime import date, datetime

from ..endpoint import Endpoint, daily_contributors, simple_endpoint


def _transform_sleep(rec: dict) -> dict:
    # Reject each invalid document before it can roll back a whole batch of nights.
    if not isinstance(rec["id"], str) or not rec["id"].strip():
        raise ValueError("Missing sleep session identifier")
    kind = rec.get("type")
    if kind is not None and kind not in {"long_sleep", "late_nap", "sleep", "rest", "deleted"}:
        raise ValueError("Unknown sleep type")
    efficiency = rec.get("efficiency")
    if efficiency is not None and (isinstance(efficiency, bool) or not 0 <= efficiency <= 100):
        raise ValueError("Invalid sleep efficiency")
    # A timestamptz without an offset would silently inherit the database session's zone.
    for field in ("bedtime_start", "bedtime_end"):
        stamp = rec.get(field)
        if stamp is not None:
            try:
                if datetime.fromisoformat(stamp).utcoffset() is None:
                    raise ValueError
            except (TypeError, ValueError):
                raise ValueError(f"{field} requires a valid timestamp with a UTC offset") from None
    hr = rec.get("heart_rate") or {}
    hrv = rec.get("hrv") or {}
    return {
        "id": rec["id"],
        "day": date.fromisoformat(rec["day"]).isoformat(),
        "bedtime_start": rec.get("bedtime_start"),
        "bedtime_end": rec.get("bedtime_end"),
        "duration": rec.get("time_in_bed"),
        "total_sleep": rec.get("total_sleep_duration"),
        "awake_time": rec.get("awake_time"),
        "light_sleep": rec.get("light_sleep_duration"),
        "deep_sleep": rec.get("deep_sleep_duration"),
        "rem_sleep": rec.get("rem_sleep_duration"),
        "restless_periods": rec.get("restless_periods"),
        "efficiency": efficiency,
        "latency": rec.get("latency"),
        "type": kind,
        "readiness_score_delta": rec.get("readiness_score_delta"),
        "average_breath": rec.get("average_breath"),
        "average_heart_rate": rec.get("average_heart_rate"),
        "average_hrv": rec.get("average_hrv"),
        "lowest_heart_rate": rec.get("lowest_heart_rate"),
        "heart_rate": json.dumps(hr) if hr else None,
        "hrv": json.dumps(hrv) if hrv else None,
        "sleep_phase_30_sec": rec.get("sleep_phase_30_sec"),
        "sleep_phase_5_min": rec.get("sleep_phase_5_min"),
        "sleep_algorithm_version": rec.get("sleep_algorithm_version"),
        "sleep_analysis_reason": rec.get("sleep_analysis_reason"),
        "movement_30_sec": rec.get("movement_30_sec"),
        "sleep_score_delta": rec.get("sleep_score_delta"),
        "period": rec.get("period"),
        "low_battery_alert": rec.get("low_battery_alert"),
    }


def _transform_daily_sleep(rec: dict) -> dict:
    c = daily_contributors(rec)
    return {
        "day": date.fromisoformat(rec["day"]).isoformat(),
        "score": rec.get("score"),
        "contributors_deep_sleep": c.get("deep_sleep"),
        "contributors_efficiency": c.get("efficiency"),
        "contributors_latency": c.get("latency"),
        "contributors_rem_sleep": c.get("rem_sleep"),
        "contributors_restfulness": c.get("restfulness"),
        "contributors_timing": c.get("timing"),
        "contributors_total_sleep": c.get("total_sleep"),
    }


SLEEP_ENDPOINT = Endpoint(
    name="sleep",
    api_path="sleep",
    table="sleep",
    pk="id",
    transform=_transform_sleep,
)

DAILY_SLEEP_ENDPOINT = simple_endpoint("daily_sleep", pk="day", transform=_transform_daily_sleep)
