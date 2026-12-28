"""Exercise the importer's actual driver against the disposable CI database."""

import os
from uuid import uuid4

import pytest
from oura_ingest import db
from oura_ingest.auth import OAuthStateChanged
from oura_ingest.token_store import PostgresOAuthTokenStore
from sqlalchemy import create_engine, event, text

pytestmark = pytest.mark.skipif(not os.getenv("TEST_DATABASE_URL"), reason="Set TEST_DATABASE_URL for PostgreSQL tests")


@pytest.fixture
def importer(monkeypatch):
    observer = create_engine(os.environ["TEST_DATABASE_URL"])
    url = observer.url
    for name, value in {
        "HOST": url.host,
        "PORT": url.port or 5432,
        "DB": url.database,
        "USER": url.username,
        "PASSWORD": url.password or "",
    }.items():
        monkeypatch.setattr(db.cfg, "POSTGRES_" + name, str(value))
    engine = db.wait_for_db(retries=1, delay=0)
    try:
        yield engine, observer
    finally:
        engine.dispose()
        observer.dispose()


def test_import_queries_keep_secrets_and_measurements_out_of_statement_text(importer):
    # Inspect only our own session, immediately after its command, before COMMIT replaces it.
    engine, observer = importer
    marker = "synthetic-" + uuid4().hex
    provider = "private-test-" + uuid4().hex
    calls = []
    with engine.connect() as conn:
        pid = conn.scalar(text("SELECT pg_backend_pid()"))

    def inspect_query(conn, cursor, statement, parameters, context, many):
        if not any(key in statement for key in ("oauth_token_state", "test_private_label", "pgp_sym_decrypt")):
            return
        with observer.connect() as check:
            safe = check.scalar(
                text("SELECT strpos(query, :marker) = 0 FROM pg_stat_activity WHERE pid = :pid"),
                {"marker": marker, "pid": pid},
            )
            calls.append(safe)

    event.listen(engine, "after_cursor_execute", inspect_query)
    try:
        store = PostgresOAuthTokenStore(engine, marker + "-key", provider=provider)
        payload = {"access_token": marker + "-access", "refresh_token": marker + "-refresh"}
        store.save(payload)
        assert store.load() == payload
        with engine.begin() as conn:
            conn.exec_driver_sql("SELECT %s AS test_private_label", (marker + "-activity",))
        assert calls == [True, True, True, True]
    finally:
        event.remove(engine, "after_cursor_execute", inspect_query)
        with observer.begin() as cleanup:
            cleanup.execute(text("DELETE FROM oauth_token_state WHERE provider = :provider"), {"provider": provider})


def test_import_logging_settings_do_not_change_other_sessions(importer):
    engine, observer = importer
    with observer.connect() as other:
        original = other.scalar(text("SHOW log_error_verbosity"))
        with engine.connect() as conn:
            assert conn.scalar(text("SHOW log_parameter_max_length_on_error")) == "0"
            if conn.scalar(text("SELECT has_parameter_privilege('log_parameter_max_length', 'SET')")):
                assert conn.scalar(text("SHOW log_parameter_max_length")) == "0"
            if conn.scalar(text("SELECT has_parameter_privilege('log_error_verbosity', 'SET')")):
                assert conn.scalar(text("SHOW log_error_verbosity")) == "terse"
        assert other.scalar(text("SHOW log_error_verbosity")) == original


def test_invalid_oauth_key_in_exception_is_not_logged(importer):
    engine, observer = importer
    provider = "test-ciphertext-" + uuid4().hex
    secret = uuid4().hex
    try:
        PostgresOAuthTokenStore(engine, "original-test-key", provider).save({"access_token": "example"})
        with pytest.raises(ValueError, match="decrypt") as error:
            PostgresOAuthTokenStore(engine, secret, provider).load()
        assert secret not in str(error.value)
    finally:
        with observer.begin() as cleanup:
            cleanup.execute(text("DELETE FROM oauth_token_state WHERE provider = :provider"), {"provider": provider})


@pytest.mark.parametrize("initial", [False, True])
def test_slow_rotation_cannot_overwrite_a_newer_credential(importer, initial):
    engine, observer = importer
    provider = "test-race-" + uuid4().hex
    slow = PostgresOAuthTokenStore(engine, "test-key", provider)
    current = PostgresOAuthTokenStore(engine, "test-key", provider)
    try:
        if initial:
            current.save({"refresh_token": "first"})
        assert slow.load() == current.load()
        current.save({"refresh_token": "second"})
        with pytest.raises(OAuthStateChanged, match="changed"):
            slow.save({"refresh_token": "stale"})
        assert current.load() == {"refresh_token": "second"}
    finally:
        with observer.begin() as conn:
            conn.execute(text("DELETE FROM oauth_token_state WHERE provider = :provider"), {"provider": provider})


def test_save_is_idempotent_when_commit_succeeded_but_the_reply_was_lost(importer):
    engine, observer = importer
    provider = "test-commit-" + uuid4().hex
    first = PostgresOAuthTokenStore(engine, "test-key", provider)
    retry = PostgresOAuthTokenStore(engine, "test-key", provider)
    query = text("SELECT encrypted_payload FROM oauth_token_state WHERE provider = :provider")
    params = {"provider": provider}
    try:
        assert first.load() == retry.load() is None
        first.save({"refresh_token": "same"})
        with observer.connect() as conn:
            ciphertext = bytes(conn.scalar(query, params))
        retry.save({"refresh_token": "same"})
        with observer.connect() as conn:
            assert bytes(conn.scalar(query, params)) == ciphertext
        retry.save({"refresh_token": "next"})
        assert first.load() == {"refresh_token": "next"}
    finally:
        with observer.begin() as conn:
            conn.execute(text("DELETE FROM oauth_token_state WHERE provider = :provider"), params)


def test_a_stalled_database_cannot_keep_the_import_locked(importer, monkeypatch):
    import time

    from sqlalchemy.exc import OperationalError

    engine, observer = importer
    key = uuid4().int % 2**31
    with engine.connect() as conn:
        assert conn.scalar(text("SELECT pg_try_advisory_lock(:key)"), {"key": key})
        conn.commit()
        monkeypatch.setattr(db, "DATABASE_RESPONSE_TIMEOUT", 0.2, raising=False)
        start = time.monotonic()
        with pytest.raises(OperationalError):
            conn.scalar(text("SELECT pg_sleep(1.8)"))
        assert time.monotonic() - start < 1.5
        assert conn.invalidated
    # The sleeping server can learn about a closed socket only when it tries to
    # write the result. Make sure the pool never hands that session to another run.
    with observer.connect() as other:
        deadline = time.monotonic() + 5
        while not other.scalar(text("SELECT pg_try_advisory_lock(:key)"), {"key": key}):
            assert time.monotonic() < deadline
            time.sleep(0.1)
        other.execute(text("SELECT pg_advisory_unlock(:key)"), {"key": key})
    with engine.connect() as reopened:
        assert reopened.scalar(text("SELECT 1")) == 1


@pytest.mark.parametrize("read_only", [False, True])
def test_losing_the_import_lock_before_a_401_does_not_spend_the_refresh_token(importer, monkeypatch, read_only):
    from unittest.mock import Mock

    from oura_ingest.auth import EnvTokenProvider, OAuthStoreUnavailable
    from oura_ingest.config import Config

    engine, observer = importer
    provider = "test-before-refresh-" + uuid4().hex
    test_key = uuid4().hex
    store = PostgresOAuthTokenStore(engine, test_key, provider)
    for key, value in {
        "OURA_TOKEN": "",
        "OURA_CLIENT_ID": "client",
        "OURA_CLIENT_SECRET": test_key,
        "OURA_ACCESS_TOKEN": "expired",
        "OURA_ACCESS_TOKEN_EXPIRES_AT": "1",
        "OURA_REFRESH_TOKEN": "original",
    }.items():
        monkeypatch.setenv(key, value)
    http = Mock()
    http.post.return_value.status_code = 200
    http.post.return_value.json.return_value = {"access_token": "new", "refresh_token": "rotated", "expires_in": 3600}
    tokens = EnvTokenProvider(config=Config(), session=http, token_store=store)
    try:
        with db.ingestion_guard(engine, read_only=read_only) as guard:
            pid = guard.scalar(text("SELECT pg_backend_pid()"))
            guard.commit()
            with observer.connect() as control:
                assert control.scalar(text("SELECT pg_terminate_backend(:pid, 5000)"), {"pid": pid})
            with pytest.raises(OAuthStoreUnavailable):
                tokens.get_token(force_refresh=True)
            http.post.assert_not_called()
        with db.ingestion_guard(engine, read_only=read_only) as guard:
            assert tokens.get_token(force_refresh=True) == "new"
            http.post.assert_called_once()
            assert not guard.in_transaction()
        assert store.load()["refresh_token"] == "rotated"
    finally:
        with observer.begin() as conn:
            conn.execute(text("DELETE FROM oauth_token_state WHERE provider = :provider"), {"provider": provider})


def test_rotated_authorization_can_replace_old_state_after_a_key_change(importer):
    engine, observer = importer
    provider = "test-key-change-" + uuid4().hex
    original = PostgresOAuthTokenStore(engine, "original", provider)
    replacement = PostgresOAuthTokenStore(engine, "replacement", provider)
    try:
        original.save({"access_token": "old"})
        with pytest.raises(ValueError, match="decrypt"):
            replacement.load()
        replacement.save({"access_token": "new"})
        assert replacement.load() == {"access_token": "new"}
        with pytest.raises(OAuthStateChanged, match="changed"):
            original.save({"access_token": "old again"})
        assert replacement.load() == {"access_token": "new"}
    finally:
        with observer.begin() as conn:
            conn.execute(text("DELETE FROM oauth_token_state WHERE provider = :provider"), {"provider": provider})


def test_lost_lock_while_publishing_main_nights_makes_the_run_fail(importer, monkeypatch, tmp_path):
    from unittest.mock import Mock

    from oura_ingest import ingest
    from oura_ingest.endpoints.sleep import SLEEP_ENDPOINT

    engine, observer = importer
    # Disconnect just before REFRESH. No writes to the shared collection tables are needed.
    sentinel = tmp_path / "health"
    monkeypatch.setattr(ingest, "_SENTINEL_PATH", sentinel)
    monkeypatch.setattr(ingest, "ALL_ENDPOINTS", [SLEEP_ENDPOINT])
    monkeypatch.setattr(ingest, "sync_endpoint", Mock(return_value=1))
    terminated = []

    def disconnect(conn, cursor, statement, *args):
        if statement.startswith("REFRESH MATERIALIZED VIEW"):
            pid = cursor.connection.info.backend_pid
            with observer.connect() as other:
                terminated.append(other.scalar(text("SELECT pg_terminate_backend(:pid, 5000)"), {"pid": pid}))

    event.listen(engine, "before_cursor_execute", disconnect)
    try:
        assert ingest.sync_all(engine, Mock()) is False
        assert terminated == [True]
        assert not sentinel.exists()
    finally:
        event.remove(engine, "before_cursor_execute", disconnect)


def test_failed_batch_does_not_log_private_columns_or_lose_its_lock(importer, monkeypatch, caplog):
    from unittest.mock import Mock

    from oura_ingest import ingest
    from oura_ingest.endpoint import simple_endpoint
    from sqlalchemy.exc import IntegrityError

    engine, observer = importer
    with db.ingestion_guard(engine) as guard:
        with guard.begin():
            guard.exec_driver_sql(
                "CREATE TEMP TABLE sample_record (day date PRIMARY KEY, note text, score int CHECK (score > 0), "
                "updated_at timestamptz DEFAULT now())"
            )
        rows = [
            {"day": "2027-01-01", "note": "qa-private-score", "score": 60},
            {"day": "2027-01-02", "note": "qa-private-session", "score": -1},
        ]
        with pytest.raises(IntegrityError) as err:
            ingest._upsert_batch(guard, "sample_record", "day", rows)
        # PostgreSQL can return an entire failing row to the client, even when
        # the server omits DETAIL in its logs. Exercise the actual failure handler.
        assert ingest._sqlstate(err.value) == "23514"
        with guard.begin():
            assert guard.scalar(text("SELECT count(*) FROM sample_record")) == 0
            guard.exec_driver_sql("CREATE TEMP TABLE sync_log (LIKE public.sync_log INCLUDING ALL)")
            guard.exec_driver_sql("CREATE TEMP TABLE sync_history AS SELECT * FROM public.sync_history WITH NO DATA")
        monkeypatch.setattr(ingest, "_refresh_main_nights", lambda _: True)
        client = Mock()
        client.fetch_all.return_value = iter(rows)
        sample = simple_endpoint("sample_record", "day", lambda record: record)
        assert not ingest._sync_locked(guard, client, [sample], None, True)
        with guard.begin():
            stored = guard.scalar(text("SELECT last_error FROM sync_log"))
            assert stored == guard.scalar(text("SELECT error_message FROM sync_history"))
            assert guard.scalar(text("SELECT count(*) FROM sample_record")) == 0
        assert "SQLSTATE 23514" in stored and stored in caplog.text
        assert "qa-private" not in caplog.text
        assert "Traceback" not in caplog.text
        with db.ingestion_guard(observer) as busy:
            assert busy is None
        rows[1].update(day="20270101", score=90)
        # The server parses both dates as the same day. The SQLSTATE fallback must
        # retry in order inside the same transaction, as it does for identical strings.
        assert ingest._upsert_batch(guard, "sample_record", "day", rows) == 2
        with guard.begin():
            assert guard.scalar(text("SELECT score FROM sample_record")) == 90


@pytest.mark.parametrize("repeated_key", [False, True], ids=["bulk", "correction"])
def test_import_driver_preserves_fractional_readings_and_sample_gaps(importer, repeated_key):
    from oura_ingest import ingest
    from oura_ingest.endpoints import DAILY_READINESS_ENDPOINT, SLEEP_ENDPOINT

    engine, _ = importer
    first_day = "2026-12-31"
    day = first_day if repeated_key else "2027-01-01"
    stamp = "2026-12-31T03:30:00Z" if repeated_key else "2027-01-01T03:30:00Z"
    pulse = {"interval": 300, "timestamp": stamp, "items": [62.25, None, 58.5]}
    hrv = {"interval": 300, "timestamp": stamp, "items": [None, 34.75, 0]}
    night = {
        "day": day,
        "id": day,
        "type": "long_sleep",
        "average_breath": 14.65,
        "average_heart_rate": 59.375,
        "heart_rate": pulse,
        "hrv": hrv,
    }
    readiness = {"day": day, "temperature_deviation": -0.27, "temperature_trend_deviation": 0.125}
    with db.ingestion_guard(engine) as guard:
        for endpoint, earlier, latest in (
            (SLEEP_ENDPOINT, dict(night, id=first_day, day=first_day, average_breath=16, heart_rate=None), night),
            (DAILY_READINESS_ENDPOINT, {"day": first_day, "temperature_deviation": 0}, readiness),
        ):
            with guard.begin():
                guard.exec_driver_sql(
                    f"CREATE TEMP TABLE {endpoint.table} (LIKE public.{endpoint.table} INCLUDING ALL)"
                )
            rows = [endpoint.transform(record) for record in (earlier, latest)]
            assert ingest._upsert(guard, endpoint.table, endpoint.pk, rows) == 2

        with guard.begin():
            saved = guard.execute(
                text(
                    "SELECT average_breath, average_heart_rate, heart_rate, hrv, temperature_deviation, "
                    "temperature_trend_deviation FROM sleep JOIN daily_readiness USING (day) WHERE sleep.id = :id"
                ),
                {"id": day},
            ).one()
        assert (saved.average_breath, saved.average_heart_rate) == pytest.approx((14.65, 59.375))
        assert (saved.temperature_deviation, saved.temperature_trend_deviation) == pytest.approx((-0.27, 0.125))
        assert saved.heart_rate == pulse
        assert saved.hrv == hrv
