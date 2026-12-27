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
| `within` | The absolute difference is at or below the historical 95th percentile |
| `outside` | The absolute difference exceeds that limit |
| `insufficient` | One period has fewer than 7 measured nights, the reference is too short or its differences round to zero |

`within` does not mean that nothing changed. A real change can be smaller than the usual variation.
`outside` can happen by chance, about once in 15 comparisons in most of the simulations below.

`usual_ms` is the size that 95% of the earlier differences did not exceed. All fields are listed in
[`describe_variation`](../streamlit/data/hrv_variation.py).

## How it works

1. Take the calendar shape of the two periods, including the days between them.
2. Slide that shape over the history one day at a time, and keep the difference between both averages at each step.
3. Sort these differences by size, without their sign, and read the 95% limit.

Nights that follow each other are often alike, which makes averages vary more than a formula for independent
nights predicts. Using real windows of the same length and spacing keeps that effect in the reference.

A missing night stays missing on its own date. A zero is not a reading. If a night is missing from a chosen
period, the same position is left out of each historical window. A window that lacks more than a quarter of the
remaining nights is not used.

## How much history to load

A verdict needs 10 historical differences per day of the longer period plus 4 per day **between** them.
This extra history gives slow swings more room to appear. The dashboard looks back far enough for twice
that number of differences to leave room for missing readings. A direct API session reads at most 366
earlier days. For longer comparisons, use your local database or open an export with enough history.
Only nights before the first period enter the reference.

| Periods | Minimum, with no missing night | Suggested |
|---|---|---|
| 7 days and the next 7 | 83 days | 153 days |
| 7 days and 7 days, 30 days between | 233 days | 423 days |
| 30 days and the next 30 | 359 days | 659 days |

More history changes little and may include years that no longer resemble your present readings. When one night
in five is missing, 153 days are rarely enough for weekly periods. With 273 days, three out of four simulated
series received a verdict.

## Measured error rates

Each figure comes from 10,000 synthetic series around 50 ms, with a nightly standard deviation of 8 ms. Correlation is the
link between one night and the next. The slow drift adds swings of 8 ms with a memory of about a month.

Nothing changes in these series, so every `outside` is a false signal. The target was 10% at most.

| Periods | History | Correlation 0 | 0.5 | 0.8 | 0.5 and slow drift |
|---|---|---|---|---|---|
| 7 and 7 days | 83 days | 6.3% | 6.3% | 6.6% | 6.1% |
| 7 and 7 days | 153 days | 5.8% | 6.0% | 6.5% | 5.6% |
| 7 and 7 days, 30 between | 233 days | 5.6% | 6.1% | 6.5% | 6.9% |
| 7 and 7 days, 30 between | 423 days | 5.5% | 5.2% | 6.5% | 6.0% |
| 30 and 30 days | 359 days | 6.6% | 7.0% | 7.5% | 7.0% |
| 30 and 30 days | 659 days | 5.7% | 5.6% | 6.4% | 6.3% |

With 10% of the history missing at random, 7 and 7 days over 153 days gave 5.6% false signals.

Here is how often a lasting shift is found, with the suggested history.

| Periods | Correlation | +5 ms | +10 ms | +15 ms | +20 ms |
|---|---|---|---|---|---|
| 7 and 7 days | 0.5 | 13% | 37% | 66% | 88% |
| 7 and 7 days | 0.8 | 12% | 30% | 57% | 80% |
| 30 and 30 days | 0.5 | 31% | 81% | 99% | not measured |
| 30 and 30 days | 0.8 | 16% | 47% | 78% | not measured |

A single week only reveals large changes. Longer periods find smaller ones.

## Limits

- These rates describe simulated nights, not yours. No personal data was used to set or check them.
- With strongly correlated readings (0.97), a fixed 70 historical differences gave 14 to 15% false signals
  for weeks separated by 60 or 120 days. Requiring 310 and 550 differences respectively lowered the rates
  to 7.9% and 7.1% in those simulations. This requires at least 383 and 683 earlier days.
- The rate applies to one comparison chosen in advance. Trying many dates, or picking a week because it looks
  unusual, produces more false signals.
- Historical windows overlap. The number of `comparisons` is not a number of independent observations.
- A lasting change inside the history widens the limit and can hide a later one.

The tests repeat selected checks on 1,000 series per case. Run a larger simulation from the repository root.

```bash
PYTHONPATH=streamlit:. python -c \
  "from tests.test_hrv_variation import signals; print(signals(0.97, series=10000, gap=60, history=383))"
```

It prints the share of verdicts that are `outside`, then the share of series with a verdict.
