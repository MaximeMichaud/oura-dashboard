import logging
from datetime import date, datetime, time, timedelta, timezone
from email.utils import parsedate_to_datetime
from math import ceil
from typing import Iterator
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import requests
from tenacity import (
    retry,
    retry_if_exception,
    stop_after_attempt,
)

from .auth import EnvTokenProvider, StaticTokenProvider
from .config import cfg
from .shutdown import check_stop, stop_requested

log = logging.getLogger(__name__)

BASE_URL = "https://api.ouraring.com/v2/usercollection"

# These collections exclude end_date, unlike daily_sleep and daily_readiness.
# Keep the independently deployed Streamlit client in sync (test_oura_date_ranges.py).
_EXCLUSIVE_END = {"sleep", "daily_activity", "workout"}


def _in_requested_days(row: dict, start: str | None, end: str | None) -> bool:
    day = row.get("day")
    try:
        day = date.fromisoformat(day).isoformat()
    except (TypeError, ValueError):
        # Let the transform reject this record without losing the rest of the page.
        return True
    return (not start or day >= start) and (not end or day <= end)


MAX_RETRY_AFTER = 300  # Cap Retry-After to 5 minutes


def _is_retryable(exc: BaseException) -> bool:
    if isinstance(exc, RateLimitError):
        return True
    if isinstance(exc, requests.HTTPError):
        return exc.response is not None and exc.response.status_code in (500, 502, 503, 504)
    if isinstance(exc, (requests.ConnectionError, requests.Timeout)):
        return True
    return False


def _retry_after(value: str | None) -> int:
    """Parse delta seconds or an HTTP date, keeping the default for malformed headers."""
    if not value:
        return 60
    try:
        seconds = float(value)
        return int(seconds) if seconds >= 0 else 60
    except (ValueError, OverflowError):
        try:
            delay = parsedate_to_datetime(value) - datetime.now(timezone.utc)
            return max(0, ceil(delay.total_seconds()))
        except (TypeError, ValueError, OverflowError):
            return 60


def _local_day_start(day: date, user_timezone: ZoneInfo) -> datetime:
    # fold=0 maps a repeated midnight to its first occurrence and a skipped
    # midnight to the instant clocks jump forward, which both start the day.
    return datetime.combine(day, time.min, tzinfo=user_timezone).astimezone(timezone.utc)


class RateLimitError(Exception):
    def __init__(self, retry_after: int):
        self.retry_after = retry_after
        super().__init__(f"Rate limited, retry after {retry_after}s")


def request_failure(exc: BaseException) -> str:
    """HTTP exception messages can contain the full URL and a pagination token."""
    response = getattr(exc, "response", None)
    return type(exc).__name__ + (f" {response.status_code}" if response is not None else "")


def _log_retry(state) -> None:
    reason = request_failure(state.outcome.exception())
    log.warning("Oura request failed (%s), retrying in %g seconds", reason, state.next_action.sleep)


def _wait_for_rate_limit(retry_state) -> float:
    """Custom wait: use Retry-After for 429, exponential backoff otherwise."""
    exc = retry_state.outcome.exception()
    if isinstance(exc, RateLimitError):
        return min(exc.retry_after, MAX_RETRY_AFTER)
    # Exponential backoff for other retryable errors
    return min(2**retry_state.attempt_number * 2, 120)


class OuraClient:
    def __init__(
        self,
        token: str | None = None,
        token_provider=None,
        user_timezone: str | None = None,
    ):
        self.session = requests.Session()
        if token_provider is not None:
            self.token_provider = token_provider
        elif token is not None:
            self.token_provider = StaticTokenProvider(token)
        else:
            self.token_provider = EnvTokenProvider()
        provider_config = getattr(self.token_provider, "config", None)
        provider_timezone = getattr(provider_config, "USER_TIMEZONE", None)
        timezone_name = user_timezone or (
            provider_timezone if isinstance(provider_timezone, str) and provider_timezone else cfg.USER_TIMEZONE
        )
        try:
            self.user_timezone = ZoneInfo(timezone_name)
        except ZoneInfoNotFoundError as exc:
            raise ValueError(f"Invalid user timezone: {timezone_name!r}") from exc

    def _set_authorization_header(self, force_refresh: bool = False) -> None:
        token = self.token_provider.get_token(force_refresh=force_refresh)
        self.session.headers["Authorization"] = f"Bearer {token}"

    @retry(
        sleep=stop_requested.wait,
        stop=stop_after_attempt(6),
        wait=_wait_for_rate_limit,
        retry=retry_if_exception(_is_retryable),
        before_sleep=_log_retry,
        reraise=True,
    )
    def _get(self, url: str, params: dict) -> requests.Response:
        check_stop()
        self._set_authorization_header()
        check_stop()
        resp = self.session.get(url, params=params, timeout=30)
        if resp.status_code == 401 and self.token_provider.can_refresh:
            check_stop()
            log.warning("Oura access token was rejected, refreshing OAuth token and retrying once")
            self._set_authorization_header(force_refresh=True)
            check_stop()
            resp = self.session.get(url, params=params, timeout=30)
        if resp.status_code == 429:
            retry_after = _retry_after(resp.headers.get("Retry-After"))
            log.warning("Rate limited (429), retry after %ds", retry_after)
            raise RateLimitError(retry_after)
        resp.raise_for_status()
        return resp

    def _range_params(self, start_date: str | None, end_date: str | None, query_mode: str) -> dict:
        if query_mode == "none":
            return {}
        if query_mode == "date":
            return {"start_date": start_date, "end_date": end_date}
        if query_mode != "datetime":
            raise ValueError(f"Unknown query mode: {query_mode}")

        now = datetime.now(timezone.utc)
        local_today = now.astimezone(self.user_timezone).date()
        start = _local_day_start(date.fromisoformat(start_date), self.user_timezone)
        end_day = date.fromisoformat(end_date)
        # A local day ends just before the next one starts. Its 23:59:59.999999
        # is ambiguous when clocks fall back at midnight and would end it an hour early.
        end = (
            now
            if end_day == local_today
            else _local_day_start(end_day + timedelta(days=1), self.user_timezone) - timedelta(microseconds=1)
        )
        return {"start_datetime": start.isoformat(), "end_datetime": end.isoformat()}

    def fetch_all(
        self,
        endpoint: str,
        start_date: str | None = None,
        end_date: str | None = None,
        *,
        query_mode: str = "date",
        response_mode: str = "collection",
    ) -> Iterator[dict]:
        """Paginate through an Oura v2 endpoint, yielding each record."""
        params = self._range_params(start_date, end_date, query_mode)
        clip_days = query_mode == "date" and endpoint in _EXCLUSIVE_END
        if clip_days:
            # Leave a UTC day on either side for workouts near local midnight.
            if endpoint == "workout" and start_date:
                params["start_date"] = (date.fromisoformat(start_date) - timedelta(days=1)).isoformat()
            if end_date:
                padding = 2 if endpoint == "workout" else 1
                params["end_date"] = (date.fromisoformat(end_date) + timedelta(days=padding)).isoformat()
        if query_mode == "datetime" and start_date and end_date:
            current = date.fromisoformat(start_date)
            final = date.fromisoformat(end_date)
            max_range = timedelta(days=30)
            duration = datetime.fromisoformat(params["end_datetime"]) - datetime.fromisoformat(params["start_datetime"])
            if duration > max_range:
                while current <= final:
                    chunk_end = min(current + timedelta(days=29), final)
                    chunk_params = self._range_params(current.isoformat(), chunk_end.isoformat(), query_mode)
                    chunk_duration = datetime.fromisoformat(chunk_params["end_datetime"]) - datetime.fromisoformat(
                        chunk_params["start_datetime"]
                    )
                    # Thirty local dates can exceed thirty UTC days when daylight saving ends.
                    if chunk_duration > max_range:
                        chunk_end -= timedelta(days=1)
                    yield from self.fetch_all(
                        endpoint,
                        current.isoformat(),
                        chunk_end.isoformat(),
                        query_mode=query_mode,
                        response_mode=response_mode,
                    )
                    current = chunk_end + timedelta(days=1)
                return

        url = f"{BASE_URL}/{endpoint}"
        seen_next_tokens: set[str] = set()
        while True:
            try:
                resp = self._get(url, params)
            except requests.HTTPError as e:
                if response_mode == "single" and e.response is not None and e.response.status_code == 404:
                    log.warning("[%s] Singleton endpoint not found (404), skipping", endpoint)
                    return
                raise
            body = resp.json()
            if response_mode == "single":
                if not isinstance(body, dict):
                    raise ValueError(f"Unexpected singleton response for {endpoint}")
                yield body
                check_stop()
                break
            if response_mode != "collection":
                raise ValueError(f"Unknown response mode: {response_mode}")
            # A missing collection is not an empty page. Ending the stream
            # here would let ingestion advance its cursor over missing data.
            data = body.get("data") if isinstance(body, dict) else None
            if not isinstance(data, list) or not all(isinstance(item, dict) for item in data):
                raise ValueError(f"Invalid collection data for {endpoint}")
            next_token = body.get("next_token")
            if next_token is not None and not isinstance(next_token, str):
                raise ValueError(f"Invalid next_token for {endpoint}")
            for row in data:
                if not clip_days or _in_requested_days(row, start_date, end_date):
                    yield row
            # Finish a received page, but do not fetch another or advance a partial cursor.
            check_stop()
            if not next_token:
                break
            if next_token in seen_next_tokens:
                raise RuntimeError(f"Pagination cycle detected for {endpoint}")
            seen_next_tokens.add(next_token)
            params = {"next_token": next_token}
