from datetime import date

from ..endpoint import Endpoint


def _transform(rec: dict) -> dict:
    return {
        "day": date.fromisoformat(rec["day"]).isoformat(),
        "vascular_age": rec.get("vascular_age"),
        "pulse_wave_velocity": rec.get("pulse_wave_velocity"),
        "algorithm_version": rec.get("version"),
    }


def _daily_readings(records):
    """Compare all pages before a second document for the same day can overwrite the first."""
    days = {}
    for row in records:
        fields = days.setdefault(row["day"], {})
        for field in ("vascular_age", "pulse_wave_velocity", "algorithm_version"):
            values = fields.setdefault(field, set())
            if row[field] is not None or field == "algorithm_version":
                values.add(row[field])
    for day, fields in days.items():
        yield {"day": day, **{k: next(iter(v)) if len(v) == 1 else None for k, v in fields.items()}}


DAILY_CARDIOVASCULAR_AGE_ENDPOINT = Endpoint(
    name="daily_cardiovascular_age",
    api_path="daily_cardiovascular_age",
    table="daily_cardiovascular_age",
    pk="day",
    transform=_transform,
    combine_rows=_daily_readings,
)
