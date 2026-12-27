# Is an HRV difference within your usual variation?

[Back to the dashboard](../README.md)

Open **Overview** → **Check missing days or compare periods** → **Compare periods**.
Turn on **Compare HRV with earlier periods**, or use [`./oura week --hrv-history`](cli.md).
Both use primary sleep. The printable report includes the same comparison when selected.

Two weeks rarely have the same average HRV, even when nothing in particular happened. This calculation
compares the difference between two periods with the differences already present in your earlier nights.
It runs locally, with no language model, and describes the numbers only. It gives no cause and no medical meaning.

## Read the result

| `status` | Meaning |
|---|---|
| `within` | The absolute difference is at or below the historical limit |
| `outside` | The absolute difference exceeds that limit |
| `insufficient` | One period has fewer than 7 measured nights, the reference is too short or its differences round to zero |

`within` does not mean that nothing changed. A real change can be smaller than the usual variation.
`outside` can happen by chance, about once in 15 comparisons in most of the simulations below.

`usual_ms` is the historical limit in milliseconds. All fields are listed in
[`describe_variation`](../streamlit/data/hrv_variation.py).

## How it works

1. Take the calendar shape of the two periods, including the days between them.
2. Slide that shape over the history one day at a time, and keep the difference between both averages at each step.
3. Sort the absolute differences from smallest to largest. For `n` differences, take the value at
   position `0.95 × (n + 1)`, rounded up, counting from 1. With 70 differences, that is the 68th.
4. Subtract the two **unrounded** averages for the selected periods. Round the difference and
   the historical limit to 0.1 ms, then compare their magnitudes. A tie counts as `within`.

For example, two weeks with totals of 351 and 356 ms over seven nights each differ by
5/7 ms on average, displayed as **+0.7 ms**. Subtracting the displayed averages of 50.1
and 50.9 would give +0.8 ms. Both the selected periods and the historical comparisons use
the first calculation. Exact half-tenths round to the nearest even tenth, so 1.15 and
1.25 ms both round to 1.2 ms.

Nights that follow each other are often alike, which makes averages vary more than a formula for independent
nights predicts. Using real windows of the same length and spacing keeps that effect in the reference.

A missing night stays missing on its own date. A zero is not a reading. If a night is missing from a chosen
period, the same position is left out of each historical window. A window that lacks more than a quarter of the
remaining nights is not used.

## How much history to load

A verdict needs 10 historical differences per day of the longer period plus 4 per day **between** them.
This extra history gives slow swings more room to appear. The first read allows for twice that number
of differences. Only nights before the first period enter the reference.

| Periods | Minimum, with no missing night | First read, before any API limit |
|---|---|---|
| 7 days and the next 7 | 83 days | 153 days |
| 7 days and 7 days, 30 days between | 233 days | 423 days |
| 30 days and the next 30 | 359 days | 659 days |

For two consecutive weeks, the dashboard and terminal start with 153 earlier days. If there is some
HRV history but too few usable comparisons, they look back up to 366 days in total. They fetch
only the older dates, at most once. They stop at the first read if it has no HRV, already provides
enough comparisons or spans at least 366 days. This keeps older readings out when recent nights suffice.

A direct API session always stops at 366 earlier days. If the minimum alone exceeds that limit,
choose shorter or closer periods, use your local database or open an export with enough history.

## Measured error rates

Each case uses 10,000 simulated histories. HRV varies around 50 ms with a standard deviation of 8 ms.
Correlation describes the link between one night and the next. The slow drift adds swings of 8 ms
with a memory of about a month. The extra decimal places let you reproduce the counts. They do
not predict how often you will see a signal.

### How often does a difference appear by chance?

With no shift between periods, every `outside` is a false signal. All 10,000 histories in each case
below gave a result. For example, 5.95% means 595 of the 10,000 results were `outside`.

| Periods | History | Correlation 0 | 0.5 | 0.8 | 0.5 and slow drift |
|---|---|---|---|---|---|
| 7 and 7 days | 83 days | 6.22% | 6.28% | 6.63% | 6.12% |
| 7 and 7 days | 153 days | 5.77% | 5.95% | 6.50% | 5.58% |
| 7 and 7 days, 30 between | 233 days | 5.51% | 6.06% | 6.45% | 6.85% |
| 7 and 7 days, 30 between | 423 days | 5.39% | 5.19% | 6.47% | 5.91% |
| 30 and 30 days | 359 days | 6.57% | 7.02% | 7.52% | 7.02% |
| 30 and 30 days | 659 days | 5.66% | 5.66% | 6.42% | 6.37% |

### How often does the comparison pick up a change?

Here the second period has a lasting increase in HRV. Each case uses the first read in the table above
with no gap between periods, no missing nights and no slow drift. All 10,000 histories gave a result.

| Periods | Correlation | +5 ms | +10 ms | +15 ms | +20 ms |
|---|---|---|---|---|---|
| 7 and 7 days | 0.5 | 13.35% | 36.32% | 66.21% | 87.84% |
| 7 and 7 days | 0.8 | 12.22% | 30.20% | 56.62% | 80.20% |
| 30 and 30 days | 0.5 | 31.17% | 81.30% | 98.97% | 99.98% |
| 30 and 30 days | 0.8 | 16.32% | 46.50% | 78.42% | 94.81% |

Small changes often go undetected over a single week. The same increase was easier to detect over 30 days.

### What if some nights are missing?

These cases compare two consecutive weeks, with a correlation of 0.5 and no shift. Only earlier
nights were removed, at random. The last column counts false signals **among the histories with a result**.
The first three rows test fixed lengths of history. The last two use the dashboard's actual
reading rule, starting with 153 days and extending to 366 only if needed.

| Missing nights | History | With a result | False signals among results |
|---|---|---|---|
| 10% | 153 days | 96.73% | 5.55% |
| 20% | 153 days | 9.86% | 6.39% |
| 20% | 273 days | 75.15% | 5.22% |
| 10% | 153 days, up to 366 | 100.00% | 5.54% |
| 20% | 153 days, up to 366 | 96.70% | 4.92% |

### Why do distant weeks need more history?

With strongly correlated nights (0.97), a fixed minimum of 70 earlier comparisons produced
more false signals than a minimum that grows with the gap. Both simulations use just enough
history for their respective minimum and no missing nights. Each case gave 10,000 results.

| Gap between weeks | Comparisons needed today | Earlier days needed | Fixed minimum of 70 | Current minimum |
|---|---|---|---|---|
| 60 days | 310 | 383 days | 14.25% | 7.88% |
| 120 days | 550 | 683 days | 14.98% | 7.07% |

## Limits

- These rates describe simulations. No personal data was used to set or check them.
- The rate applies to one comparison chosen in advance. Trying many dates, or picking a week because it looks
  unusual, produces more false signals.
- Historical windows overlap. The number of `comparisons` is not a number of independent observations.
- A lasting change inside the history widens the limit and can hide a later one.

## Reproduce the tables

The regular tests repeat selected checks on 1,000 series per case. To repeat all 49 cases at
10,000 series each, run this from the repository root with Python and pytest installed.
No database or Oura account is needed.

```bash
PYTHONPATH=streamlit:. python scripts/validate-hrv.py
```

The [verification script](../scripts/validate-hrv.py) uses the same fixed seeds as the
[tests](../tests/test_hrv_variation.py) and compares every row with this guide. It exits
with an error on a mismatch. It uses two worker processes by default. Use `--workers 1`
to limit it to one.
