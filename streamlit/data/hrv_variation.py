"""Compare the HRV difference between two periods with the differences already seen in earlier nights.

The reference comes from the history alone: the same two calendar windows, with the same days between them,
slide over the earlier dates one day at a time. Consecutive nights resemble each other, so no formula for
independent nights is used. Method and measured error rates: docs/hrv-variation.md.
"""

from collections.abc import Callable, Iterable
from datetime import date, timedelta
from fractions import Fraction
from math import ceil

from data.periods import _number, hrv_difference, hrv_mean, hrv_reading

MIN_NIGHTS = 7  # Measured nights needed in each compared period.
PERCENT = 95  # Share of the historical differences that counts as usual.
COVERAGE = 0.75  # A historical window needs this share of the nights measured in its period.
WINDOWS_PER_DAY = 10  # Historical differences needed for each day of the longer period.
WINDOWS_PER_GAP_DAY = 4  # Distant periods need more history to represent slow changes.
SPARSE_HISTORY_DAYS = 366  # Try a full year for short comparisons with gaps in the first read.


def _required(first_days: int, second_days: int, gap: int) -> int:
    return WINDOWS_PER_DAY * max(first_days, second_days) + WINDOWS_PER_GAP_DAY * gap


def history_days(first: tuple[date, date], second: tuple[date, date]) -> int:
    """Suggest how many days to read before the first period. Twice the minimum leaves room for missing nights."""
    lengths = [(end - start).days + 1 for start, end in (first, second)]
    gap = (second[0] - first[1]).days - 1
    return (second[1] - first[0]).days + 2 * _required(*lengths, gap)


def compare_with_history(
    first: list[dict],
    second: list[dict],
    read_hrv: Callable[[date, date], Iterable[tuple[date, float | None]]],
    *,
    limit: int | None = None,
) -> dict:
    """Use the same reference dates in the browser, terminal and printable report.

    read_hrv returns (Oura day, primary-night HRV) pairs. An absent date is
    implicit, so a gap between two distant windows never needs a dense calendar.
    """
    result = describe_variation(first, second, [])
    if min(result["first_nights"], result["second_nights"]) < MIN_NIGHTS:
        return result

    def bounds(days):
        return date.fromisoformat(days[0]["day"]), date.fromisoformat(days[-1]["day"])

    earlier, later = bounds(first), bounds(second)
    stop = earlier[0]
    wanted = history_days(earlier, later)
    available = stop.toordinal() - 1
    minimum = (later[1] - stop).days + result["comparisons_needed"]
    if limit is not None:
        if minimum > limit:
            result["text"] = (
                f"These periods need at least {minimum} earlier days to compare HRV with your usual variation. "
                f"The live connection reads up to {limit}. Choose shorter or closer periods."
            )
            return result
        available = min(available, limit)
    if available < minimum:
        return result

    def read(start, until):
        left, right = start.isoformat(), until.isoformat()
        rows = []
        for day, value in read_hrv(start, until - timedelta(days=1)):
            key = str(day)[:10]
            if left <= key < right:
                rows.append({"day": key, "hrv_ms": value})
        return sorted(rows, key=lambda row: row["day"])

    start = stop - timedelta(days=min(available, wanted))
    history = read(start, stop)
    result = describe_variation(first, second, history)
    # Keep the closest usable history. Only extend a sparse sample, once, without fetching it again.
    extended = min(available, SPARSE_HISTORY_DAYS)
    if wanted < extended and result["history_days"] and result["comparisons"] < result["comparisons_needed"]:
        older = read(stop - timedelta(days=extended), start)
        if older:
            result = describe_variation(first, second, older + history)
    return result


def describe_variation(first: list[dict], second: list[dict], history: list[dict]) -> dict:
    """Say whether the change in average HRV is within the differences usually seen between two such periods.

    Rows are in date order, one per calendar day, as returned by read_days. The history ends before the first
    period and may leave out its empty dates. An absent row, an absent reading and a zero all count as a missing night.

    status              "within", "outside" or "insufficient" (no verdict)
    text                one or two sentences for a caption, without a cause or a medical meaning
    change_ms           second average minus the first, as displayed by compare, or None
    usual_ms            historical limit rounded to 0.1 ms, or None without a verdict
    first_nights        nights with HRV in the first period
    second_nights       nights with HRV in the second period
    history_days        calendar days from the first to the last night with HRV in the history
    comparisons         historical differences available, overlapping and therefore not independent
    comparisons_needed  historical differences required for a verdict
    """
    if not first or not second:
        raise ValueError("Each period needs at least one calendar day.")
    (start, first_end, before), (second_start, end, recent) = _nights(first), _nights(second)
    _, history_end, past = _nights(history) if history else (start, start - 1, {})
    if not history_end < start <= first_end < second_start:
        raise ValueError("Use the history, the first period, then the second, without any shared day.")
    # Empty dates around the readings are not history, whether they come as rows or not.
    oldest, newest = (min(past), max(past)) if past else (start, start - 1)

    averages = [hrv_mean(nights.values()) if nights else None for nights in (before, recent)]
    result = {
        "status": "insufficient",
        "text": "",
        "change_ms": hrv_difference(averages[1], averages[0]),
        "usual_ms": None,
        "first_nights": len(before),
        "second_nights": len(recent),
        "history_days": newest - oldest + 1,
        "comparisons": 0,
        "comparisons_needed": _required(first_end - start + 1, end - second_start + 1, second_start - first_end - 1),
    }
    subject = f"The {_signed(result['change_ms'])}HRV difference"
    if min(len(before), len(recent)) < MIN_NIGHTS:
        result["text"] = (
            f"{subject} cannot be compared with your usual variation. "
            f"Each period needs at least {MIN_NIGHTS} nights with HRV."
        )
        return result

    usual = []
    for shift in range(oldest - start, newest - end + 1):
        # Look at the same nights of the window as in the periods, so a missing night is missing on both sides.
        earlier, later = (_average(past, nights, shift) for nights in (before, recent))
        if earlier is not None and later is not None:
            usual.append(abs(later - earlier))
    result["comparisons"] = len(usual)
    if len(usual) < result["comparisons_needed"]:
        result["text"] = (
            f"{subject} cannot be compared with your usual variation. "
            "There are not enough nights with HRV before the first period."
        )
        return result

    # Compare the rounded numbers, so the verdict always agrees with the ones in the sentence.
    limit = float(round(sorted(usual)[ceil(PERCENT * (len(usual) + 1) / 100) - 1], 1))
    if not limit:
        result["text"] = (
            f"{subject} cannot be compared with your usual variation. "
            "The earlier HRV readings barely vary, so they give no reference."
        )
        return result
    result["usual_ms"] = limit
    result["status"] = "outside" if abs(result["change_ms"]) > limit else "within"
    result["text"] = (
        f"{subject} is {result['status']} your usual variation. Across {result['history_days']} earlier days, "
        f"at least {PERCENT}% of absolute differences rounded to {limit:.1f} ms or less."
    )
    return result


def _nights(days: list[dict]) -> tuple[int, int, dict[int, int | Fraction]]:
    """Return the first and last day numbers, and the valid readings by day number."""
    numbers = [date.fromisoformat(day["day"]).toordinal() for day in days]
    if any(later <= earlier for earlier, later in zip(numbers, numbers[1:])):
        raise ValueError("List each calendar day once, oldest first.")
    readings = ((number, _number(day["hrv_ms"], positive=True)) for number, day in zip(numbers, days))
    return numbers[0], numbers[-1], {number: hrv_reading(value) for number, value in readings if value is not None}


def _average(past: dict[int, int | Fraction], nights: dict[int, int | Fraction], shift: int) -> Fraction | None:
    values = [past[night + shift] for night in nights if night + shift in past]
    return hrv_mean(values) if len(values) >= COVERAGE * len(nights) else None


def _signed(change: float | None) -> str:
    if change is None:
        return ""
    sign = "+" if change > 0 else "\N{MINUS SIGN}" if change < 0 else ""
    return f"{sign}{abs(change):.1f} ms "
