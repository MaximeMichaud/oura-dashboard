"""Demo data provider - generates realistic synthetic Oura data."""

from __future__ import annotations

import math
import random
from datetime import date, timedelta

import pandas as pd

from data import heart_rate, ring


class DemoProvider:
    """Generates 90 days of realistic synthetic Oura data."""

    def __init__(self):
        self._seed = 42
        self._days = 90
        self._end = date.today()
        self._start = self._end - timedelta(days=self._days)
        self._data = self._generate()

    def _generate(self) -> dict:
        rng = random.Random(self._seed)
        days = [self._start + timedelta(days=i) for i in range(self._days)]

        data = {"days": days}

        # Sleep scores: normal distribution ~78, range 55-95
        data["sleep_score"] = [max(40, min(100, int(rng.gauss(78, 8)))) for _ in days]
        data["readiness_score"] = [max(40, min(100, int(rng.gauss(75, 9)))) for _ in days]
        data["steps"] = [max(2000, int(rng.gauss(8500, 2500))) for _ in days]
        data["active_cal"] = [max(100, int(rng.gauss(450, 120))) for _ in days]
        data["total_cal"] = [ac + rng.randint(1200, 1800) for ac in data["active_cal"]]

        data["avg_breath"] = [round(rng.gauss(15.5, 1.0), 1) for _ in days]

        # Stress
        data["stress_summary"] = [rng.choice(["restored", "normal", "normal", "stressful"]) for _ in days]
        data["stress_high"] = [max(0, int(rng.gauss(4, 2) * 3600)) for _ in days]
        data["recovery_high"] = [max(0, int(rng.gauss(6, 2) * 3600)) for _ in days]

        # Resilience
        resilience_choices = ["limited", "adequate", "solid", "solid", "strong", "exceptional"]
        data["resilience_level"] = [rng.choice(resilience_choices) for _ in days]
        data["res_sleep_recovery"] = [round(rng.gauss(65, 15), 1) for _ in days]
        data["res_daytime_recovery"] = [round(rng.gauss(60, 18), 1) for _ in days]
        data["res_stress"] = [round(rng.gauss(55, 20), 1) for _ in days]

        # SpO2
        data["spo2"] = [round(rng.gauss(97.2, 0.8), 1) for _ in days]
        data["bdi"] = [max(0, round(rng.gauss(2.5, 1.5), 1)) for _ in days]

        # Cardiovascular age
        data["cardio_age"] = [max(20, int(rng.gauss(32, 3))) for _ in days]
        # Show a version change within the default 30-day window.
        change_day = self._end - timedelta(days=14)
        data["algorithm_version"] = ["v1" if day < change_day else "v2" for day in days]

        # VO2 max (changes slowly)
        base_vo2 = rng.gauss(44, 3)
        data["vo2_max"] = [round(base_vo2 + rng.gauss(0, 0.5), 1) for _ in days]

        # Activity breakdown (seconds)
        data["high_activity"] = [max(0, int(rng.gauss(0.8, 0.4) * 3600)) for _ in days]
        data["medium_activity"] = [int(rng.gauss(1.5, 0.6) * 3600) for _ in days]
        data["low_activity"] = [int(rng.gauss(3.0, 1.0) * 3600) for _ in days]
        data["sedentary"] = [int(rng.gauss(8, 2) * 3600) for _ in days]
        data["resting"] = [int(rng.gauss(8, 1) * 3600) for _ in days]
        data["met"] = [round(rng.gauss(1.5, 0.3), 1) for _ in days]
        data["distance_m"] = [int(s * 0.75) for s in data["steps"]]

        # Contributors (all 0-100)
        for key in [
            "deep_sleep_c",
            "efficiency_c",
            "latency_c",
            "rem_sleep_c",
            "restfulness_c",
            "timing_c",
            "total_sleep_c",
        ]:
            data[key] = [max(0, min(100, int(rng.gauss(72, 12)))) for _ in days]

        for key in [
            "act_balance_c",
            "body_temp_c",
            "hrv_balance_c",
            "prev_day_c",
            "prev_night_c",
            "recovery_idx_c",
            "resting_hr_c",
            "sleep_balance_c",
            "sleep_reg_c",
        ]:
            data[key] = [max(0, min(100, int(rng.gauss(68, 14)))) for _ in days]

        for key in [
            "daily_targets_c",
            "move_hourly_c",
            "recovery_time_c",
            "stay_active_c",
            "training_freq_c",
            "training_vol_c",
        ]:
            data[key] = [max(0, min(100, int(rng.gauss(70, 13)))) for _ in days]

        data["temp_deviation"] = [round(rng.gauss(0, 0.3), 2) for _ in days]

        # Every chart and summary uses the same underlying five-minute samples.
        for key in (
            "sleep_phases",
            "hr_items",
            "hrv_items",
            "total_sleep",
            "awake_time",
            "deep_sleep",
            "light_sleep",
            "rem_sleep",
            "latency",
            "efficiency",
            "avg_hrv",
            "lowest_hr",
            "avg_hr",
        ):
            data[key] = []
        for _ in days:
            latency = rng.randint(1, 4)
            phases = "4" * latency
            for cycle in range(4):
                phases += (
                    "2" * rng.randint(5, 9)
                    + "1" * rng.randint(6 - cycle, 8 - cycle)
                    + "2" * rng.randint(3, 5)
                    + "3" * rng.randint(2 + cycle, 4 + cycle)
                    + "4" * rng.randint(0, 2)
                )
            data["sleep_phases"].append(phases)
            for code, field in zip("1234", ("deep_sleep", "light_sleep", "rem_sleep", "awake_time")):
                data[field].append(phases.count(code) * 300)
            asleep = len(phases) - phases.count("4")
            data["total_sleep"].append(asleep * 300)
            data["efficiency"].append(round(100 * asleep / len(phases)))
            data["latency"].append(latency * 300)
            base_hr, base_hrv = rng.gauss(60, 4), rng.gauss(42, 10)
            hr = [
                max(40, round(rng.gauss(base_hr, 3) - 5 * math.sin(j / len(phases) * math.pi)))
                for j in range(len(phases))
            ]
            hrv = [max(10, round(rng.gauss(base_hrv, 8))) for _ in phases]
            data["hr_items"].append(hr)
            data["hrv_items"].append(hrv)
            data["lowest_hr"].append(min(hr))
            data["avg_hr"].append(round(sum(hr) / len(hr), 1))
            data["avg_hrv"].append(round(sum(hrv) / len(hrv), 1))

        # Target calories/meters
        data["target_cal"] = [500] * self._days
        data["target_meters"] = [7000] * self._days

        # Activity scores
        data["activity_score"] = [max(0, min(100, int(rng.gauss(72, 10)))) for _ in days]

        # Pulse wave velocity (m/s), alongside cardiovascular age. Drawn last so the
        # series above keep their values.
        data["pulse_wave_velocity"] = [round(4.0 + 0.1 * age + rng.gauss(0, 0.2), 1) for age in data["cardio_age"]]

        return data

    def _idx(self, day: date) -> int | None:
        if day < self._start or day >= self._end:
            return None
        return (day - self._start).days

    def _safe_idx(self, day: date) -> int:
        """Return index for day, clamped to valid range."""
        idx = self._idx(day)
        return min(idx, self._days - 1) if idx is not None else self._days - 1

    def _latest_index(self, end_date: date, *keys: str) -> int | None:
        """Newest day on or before end_date with a value for at least one key."""
        history = self._range_indices(self._start, end_date)
        return next((i for i in reversed(history) if any(pd.notna(self._data[key][i]) for key in keys)), None)

    def _latest_value(self, end_date: date, key: str):
        """Newest value of one series on or before end_date, with its own day."""
        i = self._latest_index(end_date, key)
        return (None, None) if i is None else (self._data[key][i], self._data["days"][i])

    def _latest_contributors(self, end_date: date, fields: dict[str, str]) -> dict:
        """Contributors by display name, all from the newest day that has at least one."""
        i = self._latest_index(end_date, *fields.values())
        values = {name: None if i is None else self._data[key][i] for name, key in fields.items()}
        return {**values, "contributors_day": None if i is None else self._data["days"][i]}

    # ------------------------------------------------------------------
    # Latest scores
    # ------------------------------------------------------------------
    def latest_scores(self, end_date: date) -> dict:
        """Latest usable daily scores for the stat cards, each with the day it was recorded."""
        d = self._data
        values = (d["vo2_max"][i] for i in self._range_indices(self._start, end_date))
        scores = {"vo2_max_pb": max((value for value in values if pd.notna(value)), default=None)}
        for key in (
            "sleep_score",
            "readiness_score",
            "active_cal",
            "steps",
            "stress_summary",
            "resilience_level",
            "spo2",
            "vo2_max",
        ):
            scores[key], scores[f"{key}_day"] = self._latest_value(end_date, key)
        for key in ("cardio_age", "pulse_wave_velocity"):
            i = self._latest_index(end_date, key)
            scores[key], scores[f"{key}_day"] = self._latest_value(end_date, key)
            scores[f"{key}_algorithm_version"] = None if i is None else d["algorithm_version"][i]
        return scores

    # ------------------------------------------------------------------
    # Trends
    # ------------------------------------------------------------------
    def first_recorded_day(self, timezone_name: str) -> date:
        return self._start

    def _range_indices(self, start: date, end: date):
        s = max(0, (start - self._start).days)
        e = min(self._days, (end - self._start).days + 1)
        return range(s, max(0, e))

    def scores_trend(self, start: date, end: date, *, include_steps: bool = True) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        columns = ["days", "sleep_score", "readiness_score"]
        if include_steps:
            columns.append("steps")
        result = {name: [self._data[name][i] for i in rng] for name in columns}
        return pd.DataFrame(result).rename(columns={"days": "day"})

    def sleep_duration_breakdown(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "total_sleep": [d["total_sleep"][i] for i in rng],
                "deep": [d["deep_sleep"][i] / 3600.0 for i in rng],
                "light": [d["light_sleep"][i] / 3600.0 for i in rng],
                "rem": [d["rem_sleep"][i] / 3600.0 for i in rng],
                "awake": [d["awake_time"][i] / 3600.0 for i in rng],
            }
        )

    def sleep_contributors_latest(self, end_date: date) -> pd.DataFrame:
        i = self._safe_idx(end_date)
        d = self._data
        return pd.DataFrame(
            [
                {
                    "Deep Sleep": d["deep_sleep_c"][i],
                    "Efficiency": d["efficiency_c"][i],
                    "Latency": d["latency_c"][i],
                    "REM Sleep": d["rem_sleep_c"][i],
                    "Restfulness": d["restfulness_c"][i],
                    "Timing": d["timing_c"][i],
                    "Total Sleep": d["total_sleep_c"][i],
                }
            ]
        )

    def steps_30d(self, end_date: date) -> pd.DataFrame:
        start = end_date - timedelta(days=30)
        rng = self._range_indices(start, end_date)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "steps": [d["steps"][i] for i in rng],
            }
        )

    def primary_sleep_ends(self, start: date, end: date) -> pd.DataFrame:
        return pd.DataFrame(
            [(day, self.sleep_session(day)["bedtime_end"]) for day in self.available_nights(start, end)],
            columns=["day", "bedtime_end"],
        )

    def sleep_schedule(self, start: date, end: date) -> pd.DataFrame:
        """Main sleeps on the demo's own local clock. Synthetic nights have no UTC offset to keep."""
        nights = [(day, self.sleep_session(day)) for day in reversed(self.available_nights(start, end))]
        return pd.DataFrame(
            [(day, night["bedtime_start"], night["bedtime_end"], None) for day, night in nights],
            columns=["day", "bedtime_start", "bedtime_end", "recorded_start"],
        )

    def spo2_trend(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "spo2": [d["spo2"][i] for i in rng],
            }
        )

    def hrv_vs_readiness(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        records = []
        for i in rng:
            hrv = d["avg_hrv"][i - 1] if i > 0 else None
            records.append({"day": d["days"][i], "hrv": hrv, "readiness": d["readiness_score"][i]})
        return pd.DataFrame(records)

    def weekly_trends(self, start: date, end: date, *, end_complete: bool = False) -> dict[str, pd.DataFrame]:
        """Weekly averages and counts. Leave unfinished days out of step totals."""
        rng = self._range_indices(start, end)
        d = self._data

        base = pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "sleep": [d["sleep_score"][i] for i in rng],
                "readiness": [d["readiness_score"][i] for i in rng],
                "steps": [d["steps"][i] for i in rng],
                "hrv": [d["avg_hrv"][i] for i in rng],
            }
        )
        base["day"] = pd.to_datetime(base["day"])
        base["week"] = base["day"].dt.to_period("W").dt.start_time

        result = {}
        for key in ["sleep", "readiness", "steps", "hrv"]:
            rows = base[base["day"] < pd.Timestamp(end)] if key == "steps" and not end_complete else base
            result[key] = rows.groupby("week")[key].agg(value="mean", days="count").reset_index()
        return result

    def sync_status(self) -> pd.DataFrame:
        return pd.DataFrame(
            {
                "endpoint": ["demo"],
                "last_sync_date": [date.today()],
                "updated_at": [pd.Timestamp.now()],
                "status": ["Demo"],
            }
        )

    # ------------------------------------------------------------------
    # Sleep page
    # ------------------------------------------------------------------
    def latest_sleep_episode(self, start: date, end: date) -> dict | None:
        nights = self.available_nights(start, end)
        if not nights:
            return None
        latest = nights[0]
        if not self.nap_frequency(latest, latest).empty:
            bedtime = pd.Timestamp(latest) + pd.Timedelta(hours=14)
            return {"type": "late_nap", "bedtime_start": bedtime, "bedtime_end": bedtime + pd.Timedelta(minutes=35)}
        session = self.sleep_session(latest)
        return {"type": "long_sleep", **session} if session else None

    def available_nights(self, start: date, end: date, *, measured_only: bool = False) -> list[date]:
        rng = self._range_indices(start, end)
        return [
            self._data["days"][i]
            for i in reversed(list(rng))
            if not measured_only or 1 <= self._data["total_sleep"][i] <= 86400
        ]

    def sleep_session(self, night: date) -> dict | None:
        i = self._idx(night)
        if i is None:
            return None
        d = self._data
        bedtime = pd.Timestamp(f"{night} 23:15:00") - timedelta(days=1)
        return {
            "total_sleep": d["total_sleep"][i],
            "efficiency": d["efficiency"][i],
            "average_hrv": d["avg_hrv"][i],
            "lowest_heart_rate": d["lowest_hr"][i],
            "latency": d["latency"][i],
            "average_breath": d["avg_breath"][i],
            "bedtime_start": bedtime.isoformat(),
            "bedtime_end": (bedtime + timedelta(seconds=d["total_sleep"][i] + d["awake_time"][i])).isoformat(),
            "deep_sleep": d["deep_sleep"][i],
            "light_sleep": d["light_sleep"][i],
            "rem_sleep": d["rem_sleep"][i],
            "awake_time": d["awake_time"][i],
            "heart_rate": {"items": d["hr_items"][i]},
            "hrv": {"items": d["hrv_items"][i]},
            "sleep_phase_5_min": d["sleep_phases"][i],
            "average_heart_rate": d["avg_hr"][i],
        }

    def sleep_phases_pie(self, night: date) -> dict:
        i = self._idx(night)
        if i is None:
            return {}
        d = self._data
        return {
            "deep": d["deep_sleep"][i] / 60.0,
            "light": d["light_sleep"][i] / 60.0,
            "rem": d["rem_sleep"][i] / 60.0,
            "awake": d["awake_time"][i] / 60.0,
        }

    def sleep_phases_stacked(self, start: date, end: date) -> pd.DataFrame:
        return self.sleep_duration_breakdown(start, end)

    def sleep_hrv_trend(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "hrv": [d["avg_hrv"][i] for i in rng],
            }
        )

    def sleep_resting_hr_trend(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "hr": [d["lowest_hr"][i] for i in rng],
            }
        )

    def sleep_efficiency_trend(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "efficiency": [d["efficiency"][i] for i in rng],
            }
        )

    def sleep_contributors_table(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        records = []
        for i in reversed(list(rng)):
            records.append(
                {
                    "Date": str(d["days"][i]),
                    "Score": d["sleep_score"][i],
                    "Deep Sleep": d["deep_sleep_c"][i],
                    "Efficiency": d["efficiency_c"][i],
                    "Latency": d["latency_c"][i],
                    "REM Sleep": d["rem_sleep_c"][i],
                    "Restfulness": d["restfulness_c"][i],
                    "Timing": d["timing_c"][i],
                    "Total Sleep": d["total_sleep_c"][i],
                }
            )
        return pd.DataFrame(records)

    def sleep_latency_trend(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "latency_min": [d["latency"][i] / 60.0 for i in rng],
            }
        )

    def sleep_breathing_trend(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "breath": [d["avg_breath"][i] for i in rng],
            }
        )

    def optimal_bedtime(self, end_date: date) -> dict:
        day = max((item for item in self._data["days"] if item <= end_date), default=None)
        if day is None:
            return {}
        return {
            "day": day,
            "optimal_bedtime_start": -3600,  # 11 PM
            "optimal_bedtime_end": -1800,  # 11:30 PM
            "recommendation": "on_track",
        }

    def nap_frequency(self, start: date, end: date) -> pd.DataFrame:
        rng = random.Random(self._seed + 100)
        naps = [day for day in self._data["days"] if rng.random() < 0.15 and start <= day <= end]
        return pd.DataFrame({"day": naps, "naps": 1})

    def sleep_episodes(self, start: date, end: date) -> pd.DataFrame:
        """Main sleeps and the naps of nap_frequency, each with 30 of its 35 minutes asleep."""
        fields = ["bedtime_start", "bedtime_end", "total_sleep"]
        rows = []
        for day in self.available_nights(start, end):
            night = self.sleep_session(day)
            rows.append((f"night-{day}", day, "long_sleep", *(night[field] for field in fields)))
        for day in self.nap_frequency(start, end)["day"]:
            bedtime = pd.Timestamp(day) + pd.Timedelta(hours=14)
            wake = bedtime + pd.Timedelta(minutes=35)
            rows.append((f"nap-{day}", day, "late_nap", bedtime.isoformat(), wake.isoformat(), 1800))
        return pd.DataFrame(rows, columns=["id", "day", "type", *fields]).sort_values("day", kind="stable")

    # ------------------------------------------------------------------
    # Readiness page
    # ------------------------------------------------------------------
    def readiness_latest(self, end_date: date) -> dict:
        """Latest score, temperature deviation and contributors, each with its own day."""
        score, score_day = self._latest_value(end_date, "readiness_score")
        temperature, temperature_day = self._latest_value(end_date, "temp_deviation")
        return {
            "score": score,
            "score_day": score_day,
            "temperature_deviation": temperature,
            "temperature_deviation_day": temperature_day,
        } | self._latest_contributors(
            end_date,
            {
                "Activity Balance": "act_balance_c",
                "Body Temp": "body_temp_c",
                "HRV Balance": "hrv_balance_c",
                "Prev Day Activity": "prev_day_c",
                "Previous Night": "prev_night_c",
                "Recovery Index": "recovery_idx_c",
                "Resting HR": "resting_hr_c",
                "Sleep Balance": "sleep_balance_c",
                "Sleep Regularity": "sleep_reg_c",
            },
        )

    def readiness_trend(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "score": [d["readiness_score"][i] for i in rng],
            }
        )

    def readiness_contributors_trend(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "score": [d["readiness_score"][i] for i in rng],
                "Activity Balance": [d["act_balance_c"][i] for i in rng],
                "Body Temp": [d["body_temp_c"][i] for i in rng],
                "Prev Day Activity": [d["prev_day_c"][i] for i in rng],
                "Previous Night": [d["prev_night_c"][i] for i in rng],
                "HRV Balance": [d["hrv_balance_c"][i] for i in rng],
                "Sleep Balance": [d["sleep_balance_c"][i] for i in rng],
                "Recovery Index": [d["recovery_idx_c"][i] for i in rng],
                "Resting HR": [d["resting_hr_c"][i] for i in rng],
                "Sleep Regularity": [d["sleep_reg_c"][i] for i in rng],
            }
        )

    def readiness_temp_trend(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "temp": [d["temp_deviation"][i] for i in rng],
            }
        )

    # ------------------------------------------------------------------
    # Activity page
    # ------------------------------------------------------------------
    def activity_latest(self, end_date: date) -> dict:
        i = self._latest_index(end_date, "days")
        if i is None:
            return {}
        d = self._data
        day = d["days"][i]
        return {
            "day": day,
            "score_day": day,
            "steps_day": day,
            "total_calories_day": day,
            "active_calories_day": day,
            "distance_km_day": day,
            "contributors_day": day,
            "score": d["activity_score"][i],
            "active_calories": d["active_cal"][i],
            "total_calories": d["total_cal"][i],
            "steps": d["steps"][i],
            "distance_km": d["distance_m"][i] / 1000.0,
            "high_h": d["high_activity"][i] / 3600.0,
            "medium_h": d["medium_activity"][i] / 3600.0,
            "low_h": d["low_activity"][i] / 3600.0,
            "sedentary_h": d["sedentary"][i] / 3600.0,
            "resting_h": d["resting"][i] / 3600.0,
            "non_wear_time": (i * 25 % 150) * 60,
            "average_met_minutes": d["met"][i],
            "Daily Targets": d["daily_targets_c"][i],
            "Move Hourly": d["move_hourly_c"][i],
            "Recovery Time": d["recovery_time_c"][i],
            "Stay Active": d["stay_active_c"][i],
            "Training Freq": d["training_freq_c"][i],
            "Training Volume": d["training_vol_c"][i],
            "target_calories": d["target_cal"][i],
            "target_meters": d["target_meters"][i],
        }

    def activity_trend(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "active_calories": [d["active_cal"][i] for i in rng],
                "total_calories": [d["total_cal"][i] for i in rng],
                "steps": [d["steps"][i] for i in rng],
                "non_wear_time": [(i * 25 % 150) * 60 for i in rng],
                "score": [d["activity_score"][i] for i in rng],
                "distance_km": [d["distance_m"][i] / 1000.0 for i in rng],
                "met": [d["met"][i] for i in rng],
                "target_calories": [d["target_cal"][i] for i in rng],
                "target_meters": [d["target_meters"][i] for i in rng],
            }
        )

    def workouts(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        records = []
        draw = random.Random(self._seed + 200)
        types = ["running", "walking", "cycling", "strength_training", "yoga", "swimming"]
        # Draw the whole history so that a day keeps its workout whatever the selected range.
        for i in range(self._days):
            if draw.random() < 0.35:
                workout = {
                    "day": d["days"][i],
                    "activity": draw.choice(types),
                    "calories": round(draw.gauss(300, 100)),
                    "distance": round(draw.gauss(5000, 2000)),
                    "start_datetime": pd.Timestamp(f"{d['days'][i]} {(sh := draw.randint(6, 17))}:00:00"),
                    "end_datetime": pd.Timestamp(f"{d['days'][i]} {sh + 1}:00:00"),
                    "intensity": draw.choice(["easy", "moderate", "hard"]),
                    "source": draw.choice(["manual", "autodetected"]),
                }
                if i in rng:
                    records.append(workout)
                    if (self._days - i) % 7 == 6:
                        evening = pd.Timestamp(d["days"][i]) + timedelta(hours=19)
                        records.append(
                            {
                                "day": d["days"][i],
                                "activity": "walking",
                                "calories": 85,
                                "distance": 1500,
                                "start_datetime": evening,
                                "end_datetime": evening + timedelta(minutes=20),
                                "intensity": "easy",
                                "source": "manual",
                            }
                        )
        if not records:
            return pd.DataFrame(
                columns=[
                    "day",
                    "activity",
                    "calories",
                    "distance",
                    "start_datetime",
                    "end_datetime",
                    "intensity",
                    "source",
                ]
            )
        return pd.DataFrame(records).sort_values(["day", "start_datetime"], ascending=False)

    # ------------------------------------------------------------------
    # Body page
    # ------------------------------------------------------------------
    def stress_latest(self, end_date: date) -> dict:
        """Latest durations, each with its own day.

        day_summary stays the newest day's own summary, possibly missing. latest_scores has the last usable one.
        """
        newest = self._latest_index(end_date, "days")
        result = {"day_summary": None if newest is None else self._data["stress_summary"][newest]}
        for key in ("stress_high", "recovery_high"):
            result[key], result[f"{key}_day"] = self._latest_value(end_date, key)
        return result

    def stress_trend(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "stress_h": [d["stress_high"][i] / 3600.0 for i in rng],
                "recovery_h": [d["recovery_high"][i] / 3600.0 for i in rng],
            }
        )

    def resilience_latest(self, end_date: date) -> dict:
        """Latest level and contributors, each with its own day."""
        level, level_day = self._latest_value(end_date, "resilience_level")
        return {"level": level, "level_day": level_day} | self._latest_contributors(
            end_date,
            {
                "Sleep Recovery": "res_sleep_recovery",
                "Daytime Recovery": "res_daytime_recovery",
                "Stress": "res_stress",
            },
        )

    def resilience_timeline(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "level": [d["resilience_level"][i] for i in rng],
            }
        )

    def cardio_age_trend(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "vascular_age": [d["cardio_age"][i] for i in rng],
                "pulse_wave_velocity": [d["pulse_wave_velocity"][i] for i in rng],
                "algorithm_version": [d["algorithm_version"][i] for i in rng],
            }
        )

    def vo2_max_trend(self, start: date, end: date) -> pd.DataFrame:
        rng = self._range_indices(start, end)
        d = self._data
        return pd.DataFrame(
            {
                "day": [d["days"][i] for i in rng],
                "vo2_max": [d["vo2_max"][i] for i in rng],
            }
        )

    def spo2_latest(self, end_date: date) -> dict:
        """Latest breathing disturbance index with its own day.

        spo2 stays the newest day's own average, None if unmeasured. latest_scores has the last usable one.
        """
        newest = self._latest_index(end_date, "days")
        bdi, bdi_day = self._latest_value(end_date, "bdi")
        return {"spo2": None if newest is None else self._data["spo2"][newest], "bdi": bdi, "bdi_day": bdi_day}

    # ------------------------------------------------------------------
    # Extended API pages
    # ------------------------------------------------------------------
    def _demo_heart_rate(self, start: date, end: date) -> pd.DataFrame:
        timestamps = pd.date_range(start, end + timedelta(days=1), freq="15min", inclusive="left")
        bpm, sources = [], []
        for day in range(start.toordinal(), end.toordinal() + 1):
            # Seed each day on its own so that it keeps its samples whatever the selected range.
            rng = random.Random(self._seed + 300 + day)
            for sample in range(96):
                hour = sample // 4
                source = "workout" if hour in (7, 17) and rng.random() < 0.4 else ("rest" if hour < 7 else "awake")
                baseline = 125 if source == "workout" else (55 if source == "rest" else 72)
                bpm.append(max(42, int(rng.gauss(baseline, 8))))
                sources.append(source)
        return pd.DataFrame({"timestamp": timestamps, "bpm": bpm, "source": sources})

    def heart_rate_data(self, start: date, end: date) -> heart_rate.HeartRateData:
        frame = self._demo_heart_rate(start, end)
        return heart_rate.HeartRateData(
            heart_rate.summary(frame), frame, heart_rate.sources(frame), heart_rate.daily(frame)
        )

    def heart_rate_summary(self, start: date, end: date) -> dict:
        return heart_rate.summary(self._demo_heart_rate(start, end))

    def heart_rate_series(self, start: date, end: date) -> pd.DataFrame:
        return self._demo_heart_rate(start, end)

    def heart_rate_daily(self, start: date, end: date) -> pd.DataFrame:
        return heart_rate.daily(self._demo_heart_rate(start, end))

    def heart_rate_sources(self, start: date, end: date) -> pd.DataFrame:
        return heart_rate.sources(self._demo_heart_rate(start, end))

    def sessions(self, start: date, end: date) -> pd.DataFrame:
        # Count from the start of the history, like tags. The latest session falls within the last 7 days.
        return pd.DataFrame(
            [
                {
                    "day": self._data["days"][i],
                    "type": "breathing" if i % 20 == 5 else "meditation",
                    "mood": "good",
                    "start_datetime": pd.Timestamp(self._data["days"][i]) + pd.Timedelta(hours=20),
                    "duration_minutes": 10 + i % 15,
                }
                for i in self._range_indices(start, end)
                if i % 10 == 5
            ],
            columns=["day", "type", "mood", "start_datetime", "duration_minutes"],
        )

    def tags(self, start: date, end: date) -> pd.DataFrame:
        # Count from the start of the history so that a day keeps its tag whatever the selected range.
        return pd.DataFrame(
            [
                {
                    "time": pd.Timestamp(self._data["days"][i]) + pd.Timedelta(hours=9),
                    "kind": "Enhanced",
                    "label": "caffeine" if i % 2 else "late_meal",
                    "comment": None,
                }
                for i in self._range_indices(start, end)
                if i % 7 == 0
            ],
            columns=["time", "kind", "label", "comment"],
        )

    def tag_mentions(self, start: date, end: date) -> pd.DataFrame:
        """One row per tag name and entry with its Oura days, without comments."""
        tags = self.tags(start, end)
        return pd.DataFrame(
            {"name": tags["label"], "code": None, "start_day": [time.date() for time in tags["time"]], "end_day": None}
        )

    def rest_modes(self, start: date, end: date) -> pd.DataFrame:
        # One period with fixed days, recent enough to show in the 7-day range.
        first = self._end - timedelta(days=5)
        last = first + timedelta(days=2)
        periods = [{"start_day": first, "end_day": last, "start_time": None, "end_time": None, "episodes": []}]
        return pd.DataFrame(
            periods if first <= end and last >= start else [],
            columns=["start_day", "end_day", "start_time", "end_time", "episodes"],
        )

    def battery_series(self, start: date, end: date) -> pd.DataFrame:
        timestamps = pd.date_range(start, end + timedelta(days=1), freq="6h", inclusive="left")
        # Number the readings from a fixed date so that each one keeps its level whatever the selected range.
        first = start.toordinal() * 4
        levels = [100 - (i * 4) % 92 for i in range(first, first + len(timestamps))]
        return pd.DataFrame(
            {
                "timestamp": timestamps,
                "level": levels,
                "charging": [level < 18 for level in levels],
                "in_charger": [level < 18 for level in levels],
            }
        )

    def ring_configurations(self) -> pd.DataFrame:
        return pd.DataFrame(
            [
                {
                    "color": "silver",
                    "design": "horizon",
                    "firmware_version": "3.2.1",
                    "hardware_type": "gen4",
                    "set_up_at": self._start,
                    "size": 10,
                }
            ]
        )

    def personal_profile(self) -> dict:
        return {"age": 35, "weight": 75.0, "height": 1.78, "biological_sex": "male"}

    def ring_summary(self, start: date, end: date) -> dict:
        return ring.summarize(self.battery_series(start, end), self.ring_configurations())
