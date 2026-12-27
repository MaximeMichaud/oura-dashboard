"""A usual range drawn from earlier nights, with its false signals measured on correlated synthetic series."""

import json
import re
from datetime import date, timedelta
from math import nan, sqrt
from random import Random

import pytest
from data.hrv_variation import compare_with_history, describe_variation, history_days
from data.periods import compare

START = date(2024, 1, 1)
# Any 7 nights hold the 5 values once, plus 2 in a row. One difference in five reaches 5/7 ms, the largest.
QUIET = [49, 51, 50, 52, 48] * 40


def calendar(readings):
    return [{"day": (START + timedelta(days=n)).isoformat(), "hrv_ms": value} for n, value in enumerate(readings)]


def describe(history, first, second, between=()):
    """Lay out one continuous calendar, then hand over its three parts."""
    days = calendar([*history, *first, *between, *second])
    start, end = len(history), len(history) + len(first)
    return describe_variation(days[start:end], days[end + len(between) :], days[:start])


def synthetic(random, days, correlation, drift):
    """Nights around 50 ms with a standard deviation of 8 ms, each one partly repeating the night before.

    The drift adds slow swings of that standard deviation in ms, with a memory of about a month.
    """
    night, slow = random.gauss(), random.gauss()
    for _ in range(days):
        yield max(1, round(50 + 8 * night + drift * slow))
        night = correlation * night + sqrt(1 - correlation**2) * random.gauss()
        slow = 0.97 * slow + sqrt(1 - 0.97**2) * random.gauss()


def signals(correlation, *, series=1000, length=7, gap=0, history=None, shift=0, drift=0, holes=0, adaptive=False):
    """Return the share of verdicts that are "outside", then the share of series with a verdict.

    Without a shift, nothing changes between the periods and every "outside" is a false signal.
    Holes are the share of nights removed from the history. By default it has the suggested length.
    """
    if history is None:
        history = 2 * length + gap - 1 + 20 * length + 8 * gap
    random = Random(f"{correlation} {length} {gap} {history} {shift} {drift} {holes}")
    found = []
    for _ in range(series):
        nights = list(synthetic(random, history + 2 * length + gap, correlation, drift))
        earlier = [None if random.random() < holes else night for night in nights[:history]]
        first, second = nights[history : history + length], [night + shift for night in nights[-length:]]
        if adaptive:
            days = calendar([*earlier, *first, *[None] * gap, *second])

            def read(start, end):
                return (
                    (START + timedelta(days=i), earlier[i])
                    for i in range(max(0, (start - START).days), (end - START).days + 1)
                )

            result = compare_with_history(days[history : history + length], days[-length:], read)
        else:
            result = describe(earlier, first, second, [None] * gap)
        found.append(result["status"])
    verdicts = len(found) - found.count("insufficient")
    return found.count("outside") / verdicts, verdicts / series


@pytest.mark.parametrize(
    "case",
    [
        dict(correlation=0),
        dict(correlation=0.5),
        dict(correlation=0.8),
        dict(correlation=0.5, history=83),
        dict(correlation=0.8, history=83),
        dict(correlation=0.5, holes=0.1),
        dict(correlation=0.5, history=366, holes=0.2, adaptive=True),
        dict(correlation=0.5, drift=5, gap=30),
        dict(correlation=0.97, gap=60, history=383),
        dict(correlation=0.5, drift=8, gap=120, history=683),
        dict(correlation=0.5, length=14),
    ],
    ids=lambda case: " ".join(f"{name}={value}" for name, value in case.items()),
)
def test_at_most_one_in_ten_unchanged_series_is_flagged(case):
    false_signals, verdicts = signals(**case)
    assert false_signals <= 0.10
    assert verdicts > 0.9


def test_a_large_change_is_found_and_a_small_one_often_is_not():
    large, _ = signals(0.5, shift=20)
    small, _ = signals(0.5, shift=5)
    assert large > 0.8
    assert small < 0.3


def test_a_clear_change_gets_a_neutral_sentence_and_the_displayed_difference():
    history, first, second = QUIET[:153], [50] * 7, [60] * 7
    result = describe(history, first, second)
    assert json.loads(json.dumps(result, allow_nan=False)) == result
    assert result == {
        "status": "outside",
        "text": "The +10.0 ms HRV difference is outside your usual variation. "
        "Across 153 earlier days, at least 95% of absolute differences rounded to 0.7 ms or less.",
        "change_ms": 10.0,
        "usual_ms": 0.7,
        "first_nights": 7,
        "second_nights": 7,
        "history_days": 153,
        "comparisons": 140,
        "comparisons_needed": 70,
    }
    assert describe(history, second, first)["text"].startswith("The \N{MINUS SIGN}10.0 ms HRV difference is outside")


def test_the_limit_itself_is_usual_and_the_direction_does_not_matter():
    # Weeks alternate between 45 and 55 ms, so one difference in seven is exactly 10 ms, the largest.
    history = ([45] * 7 + [55] * 7) * 10
    for second, status in ((60, "within"), (40, "within"), (60.1, "outside"), (39.9, "outside")):
        result = describe(history, [50] * 7, [second] * 7)
        assert (result["usual_ms"], result["status"]) == (10.0, status)
    same = describe(history, [50] * 7, [50] * 7)
    assert same["text"].startswith("The 0.0 ms HRV difference is within your usual variation.")


def test_the_days_between_the_periods_count_in_the_reference():
    # Two weeks low, two weeks high. Four weeks apart, the same phase returns and little changes.
    history = [night + jitter for night, jitter in zip(([40] * 14 + [60] * 14) * 8, QUIET + QUIET, strict=False)]
    adjacent = describe(history, [50] * 7, [55] * 7)
    apart = describe(history, [50] * 7, [55] * 7, between=[None] * 21)
    assert adjacent["status"] == "within" and adjacent["usual_ms"] > 15
    assert apart["status"] == "outside" and apart["usual_ms"] < 2


def test_missing_and_invalid_nights_are_never_zeros_and_keep_their_date():
    history, first, second = QUIET[:153], [50] * 8, [60] * 8
    complete = describe(history, first, second)
    for invalid in (None, 0, -4, nan, float("inf"), "n/a"):
        result = describe([*history[:50], invalid, *history[51:]], [invalid, *first[1:]], [*second[1:], invalid])
        assert (result["change_ms"], result["first_nights"], result["second_nights"]) == (10.0, 7, 7)
        assert result["status"] == "outside" and result["history_days"] == complete["history_days"]


def test_a_history_without_its_empty_dates_gives_the_same_result():
    random = Random(3)
    nights = [None if n in (0, 1, 199) or random.random() < 0.1 else 50 + random.randint(-8, 8) for n in range(200)]
    days = calendar([*nights, *[50] * 7, *[60] * 7])
    dense, first, second = days[:200], days[200:207], days[207:]
    result = describe_variation(first, second, dense)
    assert result["status"] == "outside" and result["history_days"] == 197
    assert describe_variation(first, second, [day for day in dense if day["hrv_ms"] is not None]) == result


def test_a_historical_window_may_miss_a_quarter_of_its_nights_at_most():
    history = QUIET[:153]
    one_missing = describe([*history[:70], None, *history[71:]], [50] * 7, [60] * 7)
    two_missing = describe([*history[:70], None, None, *history[72:]], [50] * 7, [60] * 7)
    assert one_missing["comparisons"] == 140
    # Six windows hold both missing nights, once in the place of the first period and once in the second.
    assert two_missing["comparisons"] == 140 - 12


@pytest.mark.parametrize(
    ("first", "second", "change", "opening"),
    [
        ([50] * 6, [60] * 7, 10.0, "The +10.0 ms HRV difference cannot be compared"),
        ([50] * 7, [60] * 6 + [0], 10.0, "The +10.0 ms HRV difference cannot be compared"),
        ([None] * 7, [60] * 7, None, "The HRV difference cannot be compared"),
    ],
)
def test_fewer_than_seven_nights_show_the_difference_without_a_verdict(first, second, change, opening):
    result = describe(QUIET[:153], first, second)
    assert (result["status"], result["usual_ms"], result["change_ms"]) == ("insufficient", None, change)
    assert result["text"].startswith(opening) and "at least 7 nights with HRV" in result["text"]


def test_a_verdict_needs_enough_earlier_nights_that_vary():
    first, second = [50] * 7, [60] * 7
    assert describe(QUIET[:83], first, second)["status"] == "outside"
    for history in ([], QUIET[:10], QUIET[:82], [None] * 200, [50] * 200):
        result = describe(history, first, second)
        assert (result["status"], result["usual_ms"], result["change_ms"]) == ("insufficient", None, 10.0)
        assert ("give no reference" if history == [50] * 200 else "not enough nights") in result["text"]


def test_empty_days_around_the_history_are_not_announced_as_used():
    padded = describe([None] * 60 + QUIET[:90] + [None] * 3, [50] * 7, [60] * 7)
    assert padded["history_days"] == 90 and "Across 90 earlier days" in padded["text"]
    assert describe([None] * 200, [50] * 7, [60] * 7)["history_days"] == 0


def test_suggested_history_is_twice_the_minimum_for_weeks_and_a_year_is_enough_for_months():
    def period(start, days):
        return START + timedelta(days=start), START + timedelta(days=start + days - 1)

    assert history_days(period(0, 7), period(7, 7)) == 153
    assert history_days(period(0, 7), period(37, 7)) == 423
    assert history_days(period(0, 30), period(30, 30)) == 659
    history = [49, 51, 50, 52, 48, 50, 51] * 52
    assert describe(history[:359], [50] * 30, [60] * 30)["status"] == "outside"
    assert describe(history[:358], [50] * 30, [60] * 30)["status"] == "insufficient"


def test_history_reader_only_loads_earlier_nights_and_uses_their_actual_dates():
    days = calendar([*QUIET[:153], *[50] * 7, *[60] * 7])
    first, second = days[153:160], days[160:]

    def backwards(start, end):
        assert start == START and end == START + timedelta(days=152)
        return ((date.fromisoformat(row["day"]), row["hrv_ms"]) for row in reversed(days))

    assert compare_with_history(first, second, backwards) == describe_variation(first, second, days[:153])


@pytest.mark.parametrize(
    "limit,days_read,comparisons", [(None, 366, 71), (366, 366, 71), (273, 273, 52), (153, 153, 28)]
)
def test_sparse_weeks_use_more_available_history_once_without_rereading_nights(limit, days_read, comparisons):
    values = [None if i % 5 == 0 else 50 + i % 7 for i in range(1000)]
    days = calendar(values + [50] * 7 + [52] * 7)
    stop = START + timedelta(days=1000)
    intervals = []

    def read(start, end):
        intervals.append((start, end))
        # Include a day outside either end, as an overlapping source might.
        return (
            (date.fromisoformat(d["day"]), d["hrv_ms"])
            for d in reversed(days[(start - START).days - 1 : (end - START).days + 2])
        )

    result = compare_with_history(days[1000:1007], days[1007:], read, limit=limit)
    assert result["comparisons"] == comparisons
    assert result["status"] == ("outside" if comparisons >= 70 else "insufficient")
    assert result == describe_variation(days[1000:1007], days[1007:], days[1000 - days_read : 1000])
    expected = [(stop - timedelta(days=153), stop - timedelta(days=1))]
    if days_read > 153:
        expected.append((stop - timedelta(days=days_read), stop - timedelta(days=154)))
    assert intervals == expected


@pytest.mark.parametrize("reading", [None, 0, 50])
def test_empty_or_constant_history_does_not_trigger_another_read(reading):
    days = calendar([50] * 7 + [60] * 7)
    calls = []

    def read(start, end):
        calls.append((start, end))
        return [(start + timedelta(days=i), reading) for i in range((end - start).days + 1)]

    result = compare_with_history(days[:7], days[7:], read)
    assert result["status"] == "insufficient"
    assert len(calls) == 1


@pytest.mark.parametrize("sign", [1, -1])
def test_equal_changes_are_within_the_limit_even_if_the_displayed_averages_round_apart(sign):
    low, high = [50] * 6 + [51], [50] + [51] * 6
    first, second = (low, high) if sign == 1 else (high, low)
    result = describe(QUIET[:153], first, second)
    # Both the selected difference and the 28 largest historical differences equal 5/7 ms.
    assert result["change_ms"] == sign * 0.7
    assert result["usual_ms"] == 0.7
    assert result["status"] == "within"
    assert "rounded to 0.7 ms or less" in result["text"]


@pytest.mark.parametrize("base", [50, 50.25, 97.4])
def test_exact_half_tenths_do_not_push_an_identical_change_across_the_limit(base):
    # The biggest earlier difference and the selected change both equal 23/20 ms.
    # Subtracting binary floats can put them on opposite sides of 1.15.
    history = ([base] * 20 + [base + 1] * 17 + [base + 2] * 3) * 12
    first, second = [base] * 19 + [base + 1], [base + 1] * 16 + [base + 2] * 4
    result = describe(history, first, second)
    assert (result["change_ms"], result["usual_ms"], result["status"]) == (1.2, 1.2, "within")
    assert describe(history, second, first)["change_ms"] == -1.2


def test_too_few_nights_or_a_distant_live_comparison_make_no_extra_request():
    days = calendar([50] * 74)

    def forbidden(*_):
        raise AssertionError("an earlier range cannot help")

    assert compare_with_history(days[:6], days[-7:], forbidden)["status"] == "insufficient"
    limited = compare_with_history(days[:7], days[-7:], forbidden, limit=366)
    assert limited["status"] == "insufficient"
    assert "at least 383 earlier days" in limited["text"]
    assert limited["comparisons_needed"] == 310


def test_the_difference_matches_the_comparison_table():
    random = Random(7)
    days = calendar(synthetic(random, 200, 0.5, 0))
    days = [
        dict(day, hrv_ms=day["hrv_ms"] + 0.25, sleep_score=1, readiness_score=1, steps=1, sleep_seconds=1)
        for day in days
    ]
    first, second = days[170:180], days[185:200]
    row = compare(first, second)["rows"][-1]
    result = describe_variation(first, second, days[:170])
    assert (result["change_ms"], result["first_nights"], result["second_nights"]) == (
        row["change"],
        row["first_days"],
        row["second_days"],
    )


def test_no_sentence_claims_a_cause_a_diagnosis_or_the_absence_of_change():
    texts = [
        describe(history, [50] * 7, second)["text"]
        for history in (QUIET[:153], QUIET[:20], [50] * 153)
        for second in ([60] * 7, [50] * 7, [None] * 7)
    ]
    forbidden = r"no change|because|caus|due to|better|worse|improv|declin|normal|health|significant"
    assert not [text for text in texts if re.search(forbidden, text, re.IGNORECASE)]


def test_shared_repeated_or_unordered_days_are_refused():
    days = calendar(QUIET[:170])
    history, first, second = days[:150], days[150:160], days[160:]
    for arguments in (
        ([], second, history),
        (first, [], history),
        (second, first, history),
        (first, days[159:], history),
        (first, second, days[:151]),
        (first, second, history[::-1]),
        (first, second, [history[0], *history]),
    ):
        with pytest.raises(ValueError):
            describe_variation(*arguments)
