"""Exercise the separately packaged clients against Oura's differing date boundaries."""

from datetime import date
from unittest.mock import Mock

import pytest
from data.api_provider import ApiProvider
from oura_ingest.api_client import OuraClient


@pytest.fixture(params=["ingestion", "streamlit"])
def fetch(request):
    """Exercise the wire parameters and every page returned by both clients."""

    def load(endpoint, start, end, pages):
        calls = []

        def get(url, params):
            assert url.endswith("/" + endpoint)
            calls.append(params.copy())
            response = Mock()
            response.json.return_value = pages[len(calls) - 1]
            return response

        if request.param == "ingestion":
            client = OuraClient(token="test", user_timezone="UTC")
            client._get = get
            records = list(client.fetch_all(endpoint, start, end))
        else:
            provider = ApiProvider("test")
            provider._request = get
            records = provider._fetch_cached(endpoint, date.fromisoformat(start), date.fromisoformat(end))
        return records, calls

    return load


@pytest.mark.parametrize("endpoint", ["sleep", "daily_activity", "workout"])
def test_single_day_covers_end_even_when_it_is_exclusive(fetch, endpoint):
    day = "2024-02-29"
    before = {"day": "2024-02-28"}
    after = {"day": "2024-03-01"}
    morning = {"day": day, "id": "1"}
    evening = {"day": day, "id": "2"}
    pages = [{"data": [before, morning], "next_token": "page2"}, {"data": [evening, after]}]
    rows, calls = fetch(endpoint, day, day, pages)
    assert rows == [morning, evening]
    assert calls[0]["start_date"] == (before["day"] if endpoint == "workout" else day)
    assert calls[0]["end_date"] == ("2024-03-02" if endpoint == "workout" else after["day"])
    assert calls[1] == {"next_token": "page2"}


@pytest.mark.parametrize("endpoint", ["daily_sleep", "daily_readiness", "daily_spo2", "daily_stress", "sleep_time"])
def test_inclusive_collections_keep_their_existing_dates(fetch, endpoint):
    entry = {"day": "2026-10-31"}
    rows, calls = fetch(endpoint, "2026-10-01", "2026-10-31", [{"data": [entry]}])
    assert calls == [{"start_date": "2026-10-01", "end_date": "2026-10-31"}]
    assert rows == [entry]


def test_near_midnight_workouts_use_the_oura_day_at_both_boundaries(fetch):
    first = {"day": "2026-12-30", "start_datetime": "2026-12-30T00:30:00+09:00"}
    last = {"day": "2026-12-31", "start_datetime": "2026-12-31T23:30:00-05:00"}
    records = [{"day": "2026-12-29"}, first, last, {"day": "2027-01-01"}]
    rows, calls = fetch("workout", first["day"], last["day"], [{"data": records}])
    assert calls == [{"start_date": "2026-12-29", "end_date": "2027-01-02"}]
    assert rows == [first, last]


def test_padding_does_not_silently_discard_a_missing_day(fetch):
    invalid = {"id": "missing-day"}
    rows, _ = fetch("sleep", "2026-10-01", "2026-10-31", [{"data": [invalid]}])
    assert rows == [invalid]


def test_primary_night_and_prior_night_are_both_requested_through_their_end_dates():
    provider = ApiProvider("test")
    requests = []

    def exclusive_sleep(url, params):
        requests.append(params.copy())
        response = Mock()
        if url.endswith("/daily_readiness"):
            rows = [{"day": "2026-11-01", "score": 77}]
        else:
            samples = [
                {"day": "2026-10-31", "type": "long_sleep", "average_hrv": 48},
                {"day": "2026-11-01", "type": "long_sleep", "average_hrv": 57},
                {"day": "2026-11-01", "type": "late_nap", "average_hrv": 45},
            ]
            rows = [s for s in samples if params["start_date"] <= s["day"] < params["end_date"]]
        response.json.return_value = {"data": rows}
        return response

    provider._request = exclusive_sleep
    day = date(2026, 11, 1)
    assert provider.available_nights(day, day) == [day]
    assert provider.sleep_session(day)["average_hrv"] == 57
    assert provider.hrv_vs_readiness(day, day).iloc[0].hrv == 48
    assert len(requests) == 3
