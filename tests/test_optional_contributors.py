"""Imports of days whose optional Oura details are null or blank, using fictional measurements only."""

import os
from datetime import date
from unittest.mock import MagicMock, Mock
from uuid import uuid4

import pytest
from oura_ingest import ingest
from oura_ingest.api_client import OuraClient
from oura_ingest.endpoints.activity import DAILY_ACTIVITY_ENDPOINT
from oura_ingest.endpoints.readiness import DAILY_READINESS_ENDPOINT
from oura_ingest.endpoints.resilience import DAILY_RESILIENCE_ENDPOINT
from oura_ingest.endpoints.sleep import DAILY_SLEEP_ENDPOINT
from oura_ingest.endpoints.stress import DAILY_STRESS_ENDPOINT
from sqlalchemy import create_engine, text

TODAY = date(2026, 11, 9)
DAYS = ["2026-11-01", "2026-11-02", "2026-11-03"]
MALFORMED = ["unexpected", ["hrv_balance"], 82, "", 0, False, []]
BLANK = ["", "   ", "\t\n"]
UNKNOWN = ["unknown", "Restored", " normal "]

each_scored_endpoint = pytest.mark.parametrize(
    ("ep", "contributor"),
    [
        pytest.param(DAILY_READINESS_ENDPOINT, "hrv_balance", id="readiness"),
        pytest.param(DAILY_SLEEP_ENDPOINT, "timing", id="sleep"),
        pytest.param(DAILY_ACTIVITY_ENDPOINT, "stay_active", id="activity"),
    ],
)


def _scored_days(contributor, middle):
    """Three days with a zero contributor on both sides of the day under test, which scores zero."""
    details = [{contributor: 0}, middle, {contributor: 0}]
    return [{"day": day, "score": score, "contributors": c} for day, score, c in zip(DAYS, (80, 0, 82), details)]


def _stress_days(middle):
    labels = ["restored", middle, "stressful"]
    return [{"day": d, "stress_high": 0, "recovery_high": 1800, "day_summary": s} for d, s in zip(DAYS, labels)]


@pytest.fixture
def run_sync(monkeypatch, tmp_path):
    """Import two canned API pages through the real client and orchestrator, without any network access."""
    monkeypatch.setattr(ingest, "_SENTINEL_PATH", tmp_path / "last-sync")
    monkeypatch.setattr(ingest.cfg, "local_date", lambda: TODAY)

    def run(engine, ep, days):
        client = OuraClient(token="test-token", user_timezone="UTC")
        pages = [{"data": days[:2], "next_token": "page-2"}, {"data": days[2:], "next_token": None}]
        client._get = Mock(side_effect=[Mock(json=Mock(return_value=page)) for page in pages])
        return ingest.sync_all(engine, client, only_endpoint=ep.name, scheduled=True)

    return run


class TestNullContributors:
    @each_scored_endpoint
    @pytest.mark.parametrize("score", [82, 0, None])
    def test_null_is_read_like_a_missing_object(self, ep, contributor, score):
        row = ep.transform({"day": DAYS[0], "score": score, "contributors": None})
        assert row == ep.transform({"day": DAYS[0], "score": score})
        assert row["score"] == score
        assert {value for column, value in row.items() if column.startswith("contributors_")} == {None}

    @each_scored_endpoint
    def test_zero_stays_distinct_from_a_missing_contributor(self, ep, contributor):
        row = ep.transform({"day": DAYS[0], "score": 0, "contributors": {contributor: 0}})
        stored = {column: value for column, value in row.items() if value is not None}
        assert stored == {"day": DAYS[0], "score": 0, f"contributors_{contributor}": 0}

    @each_scored_endpoint
    def test_unreadable_records_still_fail(self, ep, contributor):
        for contributors in MALFORMED:
            with pytest.raises(ValueError, match="contributors"):
                ep.transform({"day": DAYS[0], "score": 82, "contributors": contributors})
        with pytest.raises(KeyError):
            ep.transform({"score": 82, "contributors": None})

    @each_scored_endpoint
    def test_import_sends_every_day_and_advances_the_cursor(self, run_sync, monkeypatch, ep, contributor):
        upsert, cursor = Mock(return_value=3), Mock()
        monkeypatch.setattr(ingest, "_get_start_date", Mock(return_value=DAYS[0]))
        monkeypatch.setattr(ingest, "_upsert_batch", upsert)
        monkeypatch.setattr(ingest, "_update_sync_log", cursor)
        assert run_sync(MagicMock(), ep, _scored_days(contributor, None))
        rows = upsert.call_args.args[3]
        assert [(row["day"], row["score"], row[f"contributors_{contributor}"]) for row in rows] == [
            (DAYS[0], 80, 0),
            (DAYS[1], 0, None),
            (DAYS[2], 82, 0),
        ]
        cursor.assert_called_once()

    def test_resilience_does_not_require_contributors_for_a_level(self):
        row = {"day": DAYS[0], "level": "solid"}
        transform = DAILY_RESILIENCE_ENDPOINT.transform
        assert transform(dict(row, contributors=None)) == transform(row)
        assert transform(dict(row, contributors={"stress": 0}))["contributors_stress"] == 0
        for malformed in MALFORMED:
            with pytest.raises(ValueError, match="contributors"):
                transform(dict(row, contributors=malformed))


class TestBlankStressSummary:
    @pytest.mark.parametrize("label", BLANK)
    def test_blank_is_missing_without_losing_zero_durations(self, label):
        row = DAILY_STRESS_ENDPOINT.transform(
            {"day": DAYS[0], "stress_high": 0, "recovery_high": 0, "day_summary": label}
        )
        assert row == {"day": DAYS[0], "stress_high": 0, "recovery_high": 0, "day_summary": None}

    @pytest.mark.parametrize("label", ["restored", "normal", "stressful", None, 0, *UNKNOWN])
    def test_other_values_are_passed_on_unchanged(self, label):
        assert DAILY_STRESS_ENDPOINT.transform({"day": DAYS[0], "day_summary": label})["day_summary"] == label


@pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="Set TEST_DATABASE_URL for PostgreSQL tests")
class TestRealDb:
    """The same imports against the constraints of a real PostgreSQL."""

    @pytest.fixture
    def engine(self):
        # Private copies keep the CHECK constraints and leave the public rows and cursors untouched.
        schema = f"test_optional_contributors_{uuid4().hex}"
        url = os.environ["TEST_DATABASE_URL"]
        admin = create_engine(url)
        engine = create_engine(url, connect_args={"options": f"-csearch_path={schema},public"})
        tables = (
            "daily_readiness",
            "daily_sleep",
            "daily_activity",
            "daily_stress",
            "daily_resilience",
            "sync_log",
            "sync_history",
        )
        try:
            with admin.begin() as conn:
                conn.execute(text(f"CREATE SCHEMA {schema}"))
                for table in tables:
                    conn.execute(text(f"CREATE TABLE {schema}.{table} (LIKE public.{table} INCLUDING ALL)"))
            yield engine
        finally:
            engine.dispose()
            with admin.begin() as conn:
                conn.execute(text(f"DROP SCHEMA IF EXISTS {schema} CASCADE"))
            admin.dispose()

    @staticmethod
    def _stored(engine, ep, *columns):
        with engine.connect() as conn:
            rows = conn.execute(text(f"SELECT day::text, {', '.join(columns)} FROM {ep.table} ORDER BY day")).all()
        return [tuple(row) for row in rows]

    @staticmethod
    def _status(engine):
        with engine.connect() as conn:
            return tuple(conn.execute(text("SELECT last_sync_date, record_count, last_error FROM sync_log")).one())

    @each_scored_endpoint
    def test_null_contributors_keep_every_day(self, run_sync, engine, ep, contributor):
        assert run_sync(engine, ep, _scored_days(contributor, None))
        assert self._stored(engine, ep, "score", f"contributors_{contributor}") == [
            (DAYS[0], 80, 0),
            (DAYS[1], 0, None),
            (DAYS[2], 82, 0),
        ]
        assert self._status(engine) == (TODAY, 3, None)

    @each_scored_endpoint
    def test_malformed_contributors_still_fail_the_import(self, run_sync, engine, ep, contributor):
        assert not run_sync(engine, ep, _scored_days(contributor, "unexpected"))
        assert self._stored(engine, ep, "score") == [(DAYS[0], 80), (DAYS[2], 82)]
        assert self._status(engine) == (None, 2, f"1 record(s) failed transformation for {ep.name}")

    def test_missing_resilience_contributors_keep_the_measured_level(self, run_sync, engine):
        ep = DAILY_RESILIENCE_ENDPOINT
        days = [dict(day=day, level="solid", contributors=c) for day, c in zip(DAYS, [{"stress": 0}, None, {}])]
        assert run_sync(engine, ep, days)
        assert self._stored(engine, ep, "level", "contributors_stress") == [
            (DAYS[0], "solid", 0),
            (DAYS[1], "solid", None),
            (DAYS[2], "solid", None),
        ]
        assert self._status(engine) == (TODAY, 3, None)

    @pytest.mark.parametrize("label", BLANK)
    def test_blank_summary_keeps_every_day(self, run_sync, engine, label):
        ep = DAILY_STRESS_ENDPOINT
        assert run_sync(engine, ep, _stress_days(label))
        assert self._stored(engine, ep, "stress_high", "recovery_high", "day_summary") == [
            (DAYS[0], 0, 1800, "restored"),
            (DAYS[1], 0, 1800, None),
            (DAYS[2], 0, 1800, "stressful"),
        ]
        assert self._status(engine) == (TODAY, 3, None)

    @pytest.mark.parametrize("label", UNKNOWN)
    def test_unknown_summary_is_still_refused(self, run_sync, engine, label):
        ep = DAILY_STRESS_ENDPOINT
        assert not run_sync(engine, ep, _stress_days(label))
        assert self._stored(engine, ep, "day_summary") == []
        assert self._status(engine) == (None, 0, "Database write failed (IntegrityError, SQLSTATE 23514)")
