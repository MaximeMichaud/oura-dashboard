#!/usr/bin/env python3
"""Replay the synthetic HRV measurements in docs/hrv-variation.md, without a database or personal data."""

import argparse
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from unittest.mock import patch

from data import hrv_variation

from tests.test_hrv_variation import signals

GUIDE = Path(__file__).resolve().parents[1] / "docs/hrv-variation.md"
SERIES = 10_000


def measure(*, fixed=False, **params):
    # Only the old 70-window baseline ignores the gap between periods.
    if fixed:
        with patch.object(hrv_variation, "WINDOWS_PER_GAP_DAY", 0):
            return signals(**params, series=SERIES)
    return signals(**params, series=SERIES)


def rows(submit):
    """Schedule each case once. A missing-history run supplies both a signal rate and a coverage rate."""
    for days, gap, history in [(7, 0, 83), (7, 0, 153), (7, 30, 233), (7, 30, 423), (30, 0, 359), (30, 0, 659)]:
        label = f"{days} and {days} days" + (f", {gap} between" if gap else "")
        results = [
            submit(measure, correlation=c, length=days, gap=gap, history=history, drift=drift)
            for c, drift in [(0, 0), (0.5, 0), (0.8, 0), (0.5, 8)]
        ]
        yield [label, f"{history} days"], results

    for days in (7, 30):
        for correlation in (0.5, 0.8):
            results = [submit(measure, correlation=correlation, length=days, shift=ms) for ms in (5, 10, 15, 20)]
            yield [f"{days} and {days} days", str(correlation)], results

    for holes, history in [(0.1, 153), (0.2, 153), (0.2, 273)]:
        yield [f"{holes:.0%}", f"{history} days"], [submit(measure, correlation=0.5, holes=holes, history=history)]

    for holes in (0.1, 0.2):
        rate = submit(measure, correlation=0.5, holes=holes, history=366, adaptive=True)
        yield [f"{holes:.0%}", "153 days, up to 366"], [rate]

    for gap in (60, 120):
        fixed = submit(measure, fixed=True, correlation=0.97, gap=gap, history=83 + gap)
        current = submit(measure, correlation=0.97, gap=gap, history=83 + 5 * gap)
        yield [f"{gap} days", str(70 + 4 * gap), f"{83 + 5 * gap} days"], [fixed, current]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--workers", type=int, default=2, help="Parallel simulations (default 2)")
    args = parser.parse_args()
    guide = GUIDE.read_text(encoding="utf-8").splitlines()
    mismatches = 0
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        cases = list(rows(pool.submit))
        for labels, futures in cases:
            values = []
            for future in futures:
                outside, coverage = future.result()
                if len(futures) == 1:
                    values.append(f"{coverage:.2%}")
                elif coverage != 1:
                    raise ValueError(f"Some series had no verdict for {labels}")
                values.append(f"{outside:.2%}")
            line = "| " + " | ".join(labels + values) + " |"
            matches = guide.count(line) == 1
            mismatches += not matches
            print(line if matches else f"Expected once in {GUIDE.name}: {line}", flush=True)
    count = sum(len(futures) for _, futures in cases)
    print(f"{count} cases of {SERIES:,} series each. {mismatches} mismatched rows.")
    return int(bool(mismatches))


if __name__ == "__main__":
    raise SystemExit(main())
