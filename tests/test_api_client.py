"""Tests for oura_ingest.api_client (tasks 20, 22)."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import Mock, patch

import pytest
import requests
from oura_ingest.api_client import (
    MAX_RETRY_AFTER,
    OuraClient,
    RateLimitError,
    _is_retryable,
    _wait_for_rate_limit,
)

# --- Task 20: _is_retryable tests ---


class TestIsRetryable:
    def test_rate_limit_error(self):
        assert _is_retryable(RateLimitError(60)) is True

    def test_retryable_500(self):
        exc = requests.HTTPError(response=Mock(status_code=500))
        assert _is_retryable(exc) is True

    def test_retryable_502(self):
        exc = requests.HTTPError(response=Mock(status_code=502))
        assert _is_retryable(exc) is True

    def test_retryable_503(self):
        exc = requests.HTTPError(response=Mock(status_code=503))
        assert _is_retryable(exc) is True

    def test_not_retryable_404(self):
        exc = requests.HTTPError(response=Mock(status_code=404))
        assert _is_retryable(exc) is False

    def test_not_retryable_401(self):
        exc = requests.HTTPError(response=Mock(status_code=401))
        assert _is_retryable(exc) is False

    def test_not_retryable_no_response(self):
        exc = requests.HTTPError(response=None)
        assert _is_retryable(exc) is False

    def test_retryable_connection_error(self):
        assert _is_retryable(requests.ConnectionError("network")) is True

    def test_retryable_timeout(self):
        assert _is_retryable(requests.Timeout("timed out")) is True

    def test_not_retryable_value_error(self):
        assert _is_retryable(ValueError("bad")) is False


class TestRateLimitError:
    def test_stores_retry_after(self):
        err = RateLimitError(120)
        assert err.retry_after == 120
        assert "120" in str(err)


class TestClientConfiguration:
    def test_uses_environment_token_provider_by_default(self):
        provider = Mock()

        with patch("oura_ingest.api_client.EnvTokenProvider", return_value=provider) as provider_class:
            client = OuraClient(user_timezone="UTC")

        provider_class.assert_called_once_with()
        assert client.token_provider is provider

    def test_invalid_user_timezone_is_rejected(self):
        with pytest.raises(ValueError, match="Invalid user timezone"):
            OuraClient(token="test-token", user_timezone="Invalid/Timezone")


# --- Task 22: fetch_all tests ---


class TestFetchAll:
    def _make_client(self):
        return OuraClient(token="test-token", user_timezone="UTC")

    @pytest.mark.parametrize(
        "page", [None, [], {}, {"data": None}, {"data": {}}, {"data": [None]}, {"data": [], "next_token": 1}]
    )
    def test_invalid_later_page_is_not_the_end_of_a_collection(self, page):
        client = self._make_client()
        first = Mock()
        first.json.return_value = {"data": [{"score": 85}], "next_token": "page2"}
        second = Mock()
        second.json.return_value = page
        client._get = Mock(side_effect=[first, second])
        records = client.fetch_all("daily_sleep", "2024-01-01", "2024-01-31")
        assert next(records) == {"score": 85}
        with pytest.raises(ValueError, match="daily_sleep"):
            next(records)

    def test_empty_response(self):
        client = self._make_client()
        resp = Mock(status_code=200)
        resp.json.return_value = {"data": [], "next_token": None}
        resp.raise_for_status = Mock()
        client.session = Mock(headers={})
        client.session.get.return_value = resp

        results = list(client.fetch_all("daily_sleep", "2024-01-01", "2024-01-31"))
        assert results == []

    def test_single_page(self):
        client = self._make_client()
        records = [{"day": "2024-01-01", "score": 85}, {"day": "2024-01-02", "score": 90}]
        resp = Mock(status_code=200)
        resp.json.return_value = {"data": records, "next_token": None}
        resp.raise_for_status = Mock()
        client.session = Mock(headers={})
        client.session.get.return_value = resp

        results = list(client.fetch_all("daily_sleep", "2024-01-01", "2024-01-31"))
        assert results == records
        assert client.session.get.call_count == 1

    def test_multi_page(self):
        client = self._make_client()
        page1 = [{"day": "2024-01-01"}]
        page2 = [{"day": "2024-01-02"}]

        resp1 = Mock(status_code=200, raise_for_status=Mock())
        resp1.json.return_value = {"data": page1, "next_token": "abc123"}
        resp2 = Mock(status_code=200, raise_for_status=Mock())
        resp2.json.return_value = {"data": page2, "next_token": None}

        client.session = Mock(headers={})
        client.session.get.side_effect = [resp1, resp2]

        results = list(client.fetch_all("daily_sleep", "2024-01-01", "2024-01-31"))
        assert results == page1 + page2
        assert client.session.get.call_count == 2
        assert client.session.get.call_args_list[1].args[0].endswith("/daily_sleep")
        assert client.session.get.call_args_list[1].kwargs["params"] == {"next_token": "abc123"}

    def test_datetime_query_mode(self):
        client = self._make_client()
        resp = Mock(status_code=200, raise_for_status=Mock())
        resp.json.return_value = {"data": [], "next_token": None}
        client.session = Mock(headers={})
        client.session.get.return_value = resp

        list(client.fetch_all("heartrate", "2024-01-01", "2024-01-02", query_mode="datetime"))

        params = client.session.get.call_args.kwargs["params"]
        assert params["start_datetime"].startswith("2024-01-01T00:00:00")
        assert params["end_datetime"].startswith("2024-01-02T23:59:59")
        assert "start_date" not in params

    def test_datetime_query_uses_local_day_boundaries(self):
        client = OuraClient(token="test-token", user_timezone="America/Toronto")

        params = client._range_params("2024-01-01", "2024-01-02", "datetime")

        assert params["start_datetime"] == "2024-01-01T05:00:00+00:00"
        assert params["end_datetime"] == "2024-01-03T04:59:59.999999+00:00"

    def test_datetime_query_ends_at_now_for_local_current_day(self):
        client = OuraClient(token="test-token", user_timezone="America/Toronto")
        now = datetime(2025, 1, 2, 2, 30, tzinfo=timezone.utc)

        with patch("oura_ingest.api_client.datetime", wraps=datetime) as mock_datetime:
            mock_datetime.now.return_value = now
            params = client._range_params("2025-01-01", "2025-01-01", "datetime")

        assert params["start_datetime"] == "2025-01-01T05:00:00+00:00"
        assert params["end_datetime"] == now.isoformat()

    def test_unknown_query_mode_is_rejected(self):
        client = self._make_client()

        with pytest.raises(ValueError, match="Unknown query mode: weekly"):
            client._range_params("2024-01-01", "2024-01-02", "weekly")

    def test_no_range_collection(self):
        client = self._make_client()
        resp = Mock(status_code=200, raise_for_status=Mock())
        resp.json.return_value = {"data": [{"id": "ring"}], "next_token": None}
        client.session = Mock(headers={})
        client.session.get.return_value = resp

        results = list(client.fetch_all("ring_configuration", query_mode="none"))

        assert results == [{"id": "ring"}]
        assert client.session.get.call_args.kwargs["params"] == {}

    def test_singleton_response(self):
        client = self._make_client()
        resp = Mock(status_code=200, raise_for_status=Mock())
        resp.json.return_value = {"id": "user", "age": 35}
        client.session = Mock(headers={})
        client.session.get.return_value = resp

        results = list(client.fetch_all("personal_info", query_mode="none", response_mode="single"))

        assert results == [{"id": "user", "age": 35}]

    def test_datetime_range_is_split_into_30_day_chunks(self):
        client = self._make_client()
        resp = Mock(status_code=200, raise_for_status=Mock())
        resp.json.return_value = {"data": [], "next_token": None}
        client.session = Mock(headers={})
        client.session.get.return_value = resp

        list(client.fetch_all("heartrate", "2024-01-01", "2024-03-31", query_mode="datetime"))

        assert client.session.get.call_count == 4
        for call in client.session.get.call_args_list:
            params = call.kwargs["params"]
            start = datetime.fromisoformat(params["start_datetime"])
            end = datetime.fromisoformat(params["end_datetime"])
            assert end - start <= timedelta(days=30)

    @pytest.mark.parametrize("start_date", ["2026-10-07", "2026-08-08"])
    def test_datetime_chunks_respect_30_days_across_fall_back(self, start_date):
        client = OuraClient(token="test-token", user_timezone="America/Toronto")
        resp = Mock()
        resp.json.return_value = {"data": [], "next_token": None}
        client._get = Mock(return_value=resp)

        list(client.fetch_all("heartrate", start_date, "2026-11-05", query_mode="datetime"))

        ranges = [
            (
                datetime.fromisoformat(call.args[1]["start_datetime"]),
                datetime.fromisoformat(call.args[1]["end_datetime"]),
            )
            for call in client._get.call_args_list
        ]
        expected = client._range_params(start_date, "2026-11-05", "datetime")
        assert ranges[0][0] == datetime.fromisoformat(expected["start_datetime"])
        assert ranges[-1][1] == datetime.fromisoformat(expected["end_datetime"])
        for start, end in ranges:
            assert end - start <= timedelta(days=30)
        for (_, previous_end), (next_start, _) in zip(ranges, ranges[1:]):
            assert next_start == previous_end + timedelta(microseconds=1)

    @pytest.mark.parametrize(
        ("timezone_name", "day", "expected"),
        [
            # Clocks fall back at midnight, so 23:00 to 24:00 happens twice.
            ("America/Santiago", "2026-04-04", ("2026-04-04T03:00:00+00:00", "2026-04-05T03:59:59.999999+00:00")),
            # Midnight is skipped and the next day starts when clocks jump to 01:00.
            ("America/Santiago", "2026-09-05", ("2026-09-05T04:00:00+00:00", "2026-09-06T03:59:59.999999+00:00")),
            ("America/Santiago", "2026-09-06", ("2026-09-06T04:00:00+00:00", "2026-09-07T02:59:59.999999+00:00")),
            # Midnight happens twice and the day starts at the first one.
            ("America/Havana", "2025-11-02", ("2025-11-02T04:00:00+00:00", "2025-11-03T04:59:59.999999+00:00")),
        ],
    )
    def test_datetime_query_covers_local_days_with_midnight_transitions(self, timezone_name, day, expected):
        client = OuraClient(token="test-token", user_timezone=timezone_name)

        params = client._range_params(day, day, "datetime")

        assert (params["start_datetime"], params["end_datetime"]) == expected

    @pytest.mark.parametrize("start_date", ["2026-03-06", "2026-03-05"])
    def test_datetime_chunks_keep_the_repeated_hour_before_midnight(self, start_date):
        client = OuraClient(token="test-token", user_timezone="America/Santiago")
        # Both samples are at 23:30 on April 4 in Santiago, before and after clocks fall back.
        samples = [
            {"timestamp": "2026-04-05T02:30:00+00:00", "bpm": 70},
            {"timestamp": "2026-04-05T03:30:00+00:00", "bpm": 80},
        ]
        ranges = []

        def get(url, params):
            start, end = (datetime.fromisoformat(params[key]) for key in ("start_datetime", "end_datetime"))
            ranges.append((start, end))
            resp = Mock()
            resp.json.return_value = {
                "data": [row for row in samples if start <= datetime.fromisoformat(row["timestamp"]) <= end],
                "next_token": None,
            }
            return resp

        client._get = Mock(side_effect=get)
        now = datetime(2026, 4, 20, 15, 0, tzinfo=timezone.utc)

        with patch("oura_ingest.api_client.datetime", wraps=datetime) as mock_datetime:
            mock_datetime.now.return_value = now
            records = list(client.fetch_all("heartrate", start_date, "2026-04-20", query_mode="datetime"))

        assert [row["bpm"] for row in records] == [70, 80]
        assert ranges[0][0] == datetime.fromisoformat(f"{start_date}T03:00:00+00:00")
        assert ranges[-1][1] == now
        for start, end in ranges:
            assert end - start <= timedelta(days=30)
        for (_, previous_end), (next_start, _) in zip(ranges, ranges[1:]):
            assert next_start == previous_end + timedelta(microseconds=1)

    def test_collection_404_is_reraised(self):
        client = self._make_client()
        error_resp = Mock(status_code=404)
        exc = requests.HTTPError(response=error_resp)

        resp = Mock(status_code=404)
        resp.raise_for_status.side_effect = exc
        client.session = Mock(headers={})
        client.session.get.return_value = resp

        with pytest.raises(requests.HTTPError) as exc_info:
            list(client.fetch_all("nonexistent", "2024-01-01", "2024-01-31"))

        assert exc_info.value is exc

    def test_singleton_404_returns_empty(self):
        client = self._make_client()
        exc = requests.HTTPError(response=Mock(status_code=404))
        client._get = Mock(side_effect=exc)

        results = list(client.fetch_all("personal_info", query_mode="none", response_mode="single"))

        assert results == []

    def test_repeated_next_token_raises(self):
        client = self._make_client()
        first = Mock()
        first.json.return_value = {"data": [{"day": "2024-01-01"}], "next_token": "repeat"}
        second = Mock()
        second.json.return_value = {"data": [{"day": "2024-01-02"}], "next_token": "repeat"}
        client._get = Mock(side_effect=[first, second])

        with pytest.raises(RuntimeError, match="Pagination cycle"):
            list(client.fetch_all("daily_sleep", "2024-01-01", "2024-01-31"))

        assert client._get.call_count == 2

    def test_401_refreshes_oauth_token_once(self):
        token_provider = Mock()
        token_provider.can_refresh = True
        token_provider.get_token.side_effect = ["old-token", "new-token"]
        client = OuraClient(token_provider=token_provider)

        resp_401 = Mock(status_code=401)
        resp_401.raise_for_status = Mock()
        resp_ok = Mock(status_code=200)
        resp_ok.json.return_value = {"data": [{"day": "2024-01-01"}], "next_token": None}
        resp_ok.raise_for_status = Mock()

        client.session = Mock(headers={})
        client.session.get.side_effect = [resp_401, resp_ok]

        results = list(client.fetch_all("daily_sleep", "2024-01-01", "2024-01-31"))

        assert results == [{"day": "2024-01-01"}]
        assert token_provider.get_token.call_count == 2
        token_provider.get_token.assert_any_call(force_refresh=True)


# --- _wait_for_rate_limit: the custom tenacity wait strategy ---


class TestWaitForRateLimit:
    @staticmethod
    def _state(exc, attempt):
        # Mimic tenacity's RetryCallState: outcome.exception() + attempt_number.
        return SimpleNamespace(
            outcome=SimpleNamespace(exception=lambda: exc),
            attempt_number=attempt,
        )

    def test_uses_retry_after_for_rate_limit(self):
        assert _wait_for_rate_limit(self._state(RateLimitError(100), 1)) == 100

    def test_caps_retry_after_at_max(self):
        assert _wait_for_rate_limit(self._state(RateLimitError(10_000), 1)) == MAX_RETRY_AFTER

    def test_exponential_backoff_for_other_errors(self):
        # Backoff is min(2 ** attempt_number * 2, 120).
        assert _wait_for_rate_limit(self._state(requests.ConnectionError("x"), 1)) == 4
        assert _wait_for_rate_limit(self._state(requests.ConnectionError("x"), 2)) == 8

    def test_backoff_capped_at_120(self):
        assert _wait_for_rate_limit(self._state(requests.Timeout("x"), 20)) == 120


# --- _get: 429 translation, tested without the tenacity retry wrapper ---


class TestGetRateLimit:
    """Calling the decorated _get with a retryable error would make tenacity sleep
    between attempts. __wrapped__ is the raw, undecorated method, so the 429 -> RateLimitError
    translation can be tested in isolation without real backoff sleeps."""

    @staticmethod
    def _raw_get(client, resp):
        client.session = Mock(headers={})
        client.session.get.return_value = resp
        return OuraClient._get.__wrapped__(client, "https://api.example/x", {})

    def test_429_raises_rate_limit_error_from_header(self):
        client = OuraClient(token="t")
        resp = Mock(status_code=429, headers={"Retry-After": "120"})
        with pytest.raises(RateLimitError) as ei:
            self._raw_get(client, resp)
        assert ei.value.retry_after == 120

    def test_429_defaults_to_60_without_header(self):
        client = OuraClient(token="t")
        resp = Mock(status_code=429, headers={})
        with pytest.raises(RateLimitError) as ei:
            self._raw_get(client, resp)
        assert ei.value.retry_after == 60

    def test_429_parses_fractional_retry_after(self):
        client = OuraClient(token="t")
        resp = Mock(status_code=429, headers={"Retry-After": "90.7"})
        with pytest.raises(RateLimitError) as ei:
            self._raw_get(client, resp)
        assert ei.value.retry_after == 90

    def test_success_returns_response(self):
        client = OuraClient(token="t")
        resp = Mock(status_code=200, raise_for_status=Mock())
        assert self._raw_get(client, resp) is resp
        resp.raise_for_status.assert_called_once()

    def test_server_error_propagates_via_raise_for_status(self):
        client = OuraClient(token="t")
        resp = Mock(status_code=500)
        resp.raise_for_status.side_effect = requests.HTTPError(response=Mock(status_code=500))
        with pytest.raises(requests.HTTPError):
            self._raw_get(client, resp)


# --- _get: the live tenacity retry policy (decorated method, sleeping neutralised) ---


class TestGetRetryPolicy:
    """Exercises the real tenacity-decorated _get (not __wrapped__) so a regression in the
    retry predicate, the attempt cap, or the wait strategy is caught. A fake sleep is injected
    with retry_with(sleep=...) - no global controller mutation - and its recorded delays prove
    that Retry-After (429) and exponential backoff (5xx / network) are actually honoured, so a
    regression to wait_fixed(0) or one that ignores Retry-After would fail these tests."""

    @staticmethod
    def _client(responses):
        client = OuraClient(token="t")
        client.session = Mock(headers={})
        client.session.get.side_effect = responses
        return client

    @staticmethod
    def _run(client):
        """Drive the decorated _get with each sleep captured instead of performed."""
        delays = []
        decorated = OuraClient._get.retry_with(sleep=delays.append)
        resp = decorated(client, "https://api.example/x", {})
        return resp, delays

    @staticmethod
    def _ok():
        return Mock(status_code=200, raise_for_status=Mock())

    @staticmethod
    def _rate_limited(retry_after="1"):
        return Mock(status_code=429, headers={"Retry-After": retry_after})

    def test_stop_during_rate_limit_skips_the_next_attempt(self):
        from oura_ingest.shutdown import StopRequested, stop_requested

        client = self._client([self._rate_limited(), self._ok()])
        waits = []

        def interrupt(delay):
            waits.append(delay)
            stop_requested.set()

        try:
            with pytest.raises(StopRequested):
                OuraClient._get.retry_with(sleep=interrupt)(client, "https://example.invalid/", {})
            assert waits == [1]
            client.session.get.assert_called_once()
        finally:
            stop_requested.clear()

    @pytest.mark.parametrize("force_refresh", [False, True])
    def test_stop_allows_a_token_rotation_to_finish_before_any_further_request(self, force_refresh):
        from oura_ingest.shutdown import StopRequested, stop_requested

        saved = []

        def rotate(*, force_refresh=False):
            if issued:
                assert not force_refresh
                return issued.pop()
            stop_requested.set()
            saved.append("rotation saved")
            return "replacement"

        issued = ["original"] if force_refresh else []
        provider = Mock(can_refresh=True, get_token=rotate)
        client = OuraClient(token_provider=provider)
        client.session.get = Mock(return_value=Mock(status_code=401))
        try:
            with pytest.raises(StopRequested):
                client._get("https://example.invalid/", {})
            assert saved == ["rotation saved"]
            assert client.session.get.call_count == int(force_refresh)
        finally:
            stop_requested.clear()

    @staticmethod
    def _server_error(status=500):
        resp = Mock(status_code=status)
        resp.raise_for_status.side_effect = requests.HTTPError(response=resp)
        return resp

    def test_retry_log_does_not_include_pagination_parameters(self, caplog):
        client = OuraClient(token="local-test")
        client.session.get = Mock(
            side_effect=[
                requests.HTTPError("503 for /sleep?next_token=private-page", response=Mock(status_code=503)),
                self._ok(),
            ]
        )
        _, delays = self._run(client)
        assert delays == [4]
        assert "HTTPError 503" in caplog.text and "private-page" not in caplog.text

    def test_retries_429_and_waits_the_retry_after_value(self):
        client = self._client([self._rate_limited("1"), self._rate_limited("1"), self._ok()])
        resp, delays = self._run(client)
        assert resp.status_code == 200
        assert client.session.get.call_count == 3
        # Each wait equals the Retry-After header, not a generic backoff.
        assert delays == [1, 1]

    @pytest.mark.parametrize("status", [500, 502, 503, 504])
    def test_retries_server_errors_with_exponential_backoff(self, status):
        client = self._client([self._server_error(status), self._ok()])
        resp, delays = self._run(client)
        assert resp.status_code == 200
        assert client.session.get.call_count == 2
        # min(2 ** attempt_number * 2, 120) -> 4s on the first retry.
        assert delays == [4]

    def test_retries_connection_error_with_backoff(self):
        client = self._client([requests.ConnectionError("reset"), self._ok()])
        resp, delays = self._run(client)
        assert resp.status_code == 200
        assert client.session.get.call_count == 2
        assert delays == [4]

    def test_gives_up_after_six_attempts_on_persistent_429(self):
        client = self._client([self._rate_limited("1") for _ in range(6)])
        delays = []
        decorated = OuraClient._get.retry_with(sleep=delays.append)
        with pytest.raises(RateLimitError):
            decorated(client, "https://api.example/x", {})
        # stop_after_attempt(6): six calls, five Retry-After waits between them, then reraise.
        assert client.session.get.call_count == 6
        assert delays == [1, 1, 1, 1, 1]

    def test_does_not_retry_non_retryable_404(self):
        notfound = Mock(status_code=404)
        notfound.raise_for_status.side_effect = requests.HTTPError(response=Mock(status_code=404))
        client = self._client([notfound])
        delays = []
        decorated = OuraClient._get.retry_with(sleep=delays.append)
        with pytest.raises(requests.HTTPError):
            decorated(client, "https://api.example/x", {})
        # 404 is not retryable -> a single attempt and no waiting.
        assert client.session.get.call_count == 1
        assert delays == []


# --- fetch_all: error propagation ---


class TestFetchAllErrors:
    """_get is replaced on the instance so the tenacity retry/sleep machinery never runs."""

    def test_singleton_response_must_be_an_object(self):
        client = OuraClient(token="t")
        response = Mock()
        response.json.return_value = [{"id": "user"}]
        client._get = Mock(return_value=response)

        with pytest.raises(ValueError, match="Unexpected singleton response for personal_info"):
            list(client.fetch_all("personal_info", query_mode="none", response_mode="single"))

    def test_unknown_response_mode_is_rejected(self):
        client = OuraClient(token="t")
        response = Mock()
        response.json.return_value = {"data": []}
        client._get = Mock(return_value=response)

        with pytest.raises(ValueError, match="Unknown response mode: stream"):
            list(client.fetch_all("daily_sleep", response_mode="stream"))

    def test_non_404_http_error_is_reraised(self):
        client = OuraClient(token="t")
        client._get = Mock(side_effect=requests.HTTPError(response=Mock(status_code=500)))
        with pytest.raises(requests.HTTPError):
            list(client.fetch_all("daily_sleep", "2024-01-01", "2024-01-31"))

    def test_http_error_without_response_is_reraised(self):
        client = OuraClient(token="t")
        client._get = Mock(side_effect=requests.HTTPError(response=None))
        with pytest.raises(requests.HTTPError):
            list(client.fetch_all("daily_sleep", "2024-01-01", "2024-01-31"))


@pytest.mark.parametrize(
    ("header", "expected"),
    [
        ("unavailable", 60),
        ("-5", 60),
        ("NaN", 60),
        ("inf", 60),
        ("Wed, 21 Oct 2015 07:28:00 GMT", 0),
        ("Wed, 21 Oct 2015 07:30:00 GMT", 90),
    ],
)
def test_retry_after_invalid_values_and_http_dates(header, expected):
    client = OuraClient(token="t")
    limited = Mock(status_code=429, headers={"Retry-After": header})
    with patch("oura_ingest.api_client.datetime") as clock, pytest.raises(RateLimitError) as error:
        clock.now.return_value = datetime(2015, 10, 21, 7, 28, 30, tzinfo=timezone.utc)
        TestGetRateLimit._raw_get(client, limited)
    assert error.value.retry_after == expected
