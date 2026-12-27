from ..endpoint import simple_endpoint


def _transform(rec: dict) -> dict:
    summary = rec.get("day_summary")
    if isinstance(summary, str) and not summary.strip():
        # A blank summary breaks the table constraint, which would reject every day of the batch.
        summary = None
    return {
        "day": rec["day"],
        "stress_high": rec.get("stress_high"),
        "recovery_high": rec.get("recovery_high"),
        "day_summary": summary,
    }


DAILY_STRESS_ENDPOINT = simple_endpoint("daily_stress", pk="day", transform=_transform)
