from ..endpoint import simple_endpoint


def _transform(rec: dict) -> dict:
    return {
        "day": rec["day"],
        "vascular_age": rec.get("vascular_age"),
        "pulse_wave_velocity": rec.get("pulse_wave_velocity"),
        "algorithm_version": rec.get("version"),
    }


DAILY_CARDIOVASCULAR_AGE_ENDPOINT = simple_endpoint("daily_cardiovascular_age", pk="day", transform=_transform)
