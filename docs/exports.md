# Work with an Oura export

[Back to the dashboard](../README.md) · [Start the demo](../README.md#quick-start)

Run `make demo`, open [Overview](http://127.0.0.1:18502/Overview), choose **Last 30 days** and
click **Download overview CSV**. Save the file as `oura-demo-overview.csv` in your working directory.
In a Python environment with pandas installed, calculate the average over seven calendar dates.

```python
import pandas as pd

daily = pd.read_csv("oura-demo-overview.csv", parse_dates=["day"]).set_index("day")
today = pd.Timestamp.now(tz="America/Toronto").tz_localize(None).normalize()
week = daily.reindex(pd.date_range(end=today - pd.Timedelta(days=1), periods=7))
print(week.agg(["mean", "count"]).round(1))
```

Use the time zone selected in the sidebar. Each column has its own count. If a date is absent, the
example leaves it blank. Choosing the last seven rows instead could silently include an older day.

## Compare deep sleep scores and hours

**Deep Sleep** in the Sleep table is a contributor score in points. **Deep** on the Overview chart
measures hours asleep in that phase. To compare the two, build the standalone image once from the
project root. The analysis then runs without a network, a database or an Oura account.

```bash
docker build -t oura-demo ./streamlit
docker run --rm -i --network none oura-demo python - <<'PY'
from datetime import date, timedelta
import pandas as pd
from data.demo_provider import DemoProvider

demo = DemoProvider()
end = date.today() - timedelta(days=1)
start = end - timedelta(days=6)
scores = demo.sleep_contributors_table(start, end)[["Date", "Deep Sleep"]].rename(
    columns={"Date": "day", "Deep Sleep": "deep_sleep_score"}
)
hours = demo.sleep_duration_breakdown(start, end)[["day", "deep"]].rename(
    columns={"deep": "deep_sleep_hours"}
)
scores["day"] = pd.to_datetime(scores["day"])
hours["day"] = pd.to_datetime(hours["day"])
week = scores.merge(hours, on="day", validate="one_to_one").sort_values("day")
assert week["day"].tolist() == list(pd.date_range(start, end))
print(week.round({"deep_sleep_hours": 2}).to_string(index=False))
PY
```

The two tables arrive in opposite orders. Matching on the date keeps each pair together. To check a row,
run `docker run --rm -p 127.0.0.1:8502:8501 oura-demo` and open [Sleep](http://127.0.0.1:8502/Sleep)
and [Overview](http://127.0.0.1:8502/Overview). The standalone demo and the Compose demo generate
different sample histories. Use the standalone app for this example.

## Compare two devices

In **Sleep**, expand **Compare with another device**. In demo mode, choose **Try a sample watch** to
see how the chart handles dates with only one reading. For your own data, use **Download template**
to get one row per date in the current range, or prepare a UTF-8 file like this one.

```csv
day,sleep_minutes
2026-12-01,405
2026-12-02,
2026-12-03,430.5
```

Use the Oura day, usually the wake-up date. Enter minutes asleep, excluding time awake in bed.
Each date must be unique. Leave missing measurements empty. The difference is Oura's main sleep
minus the other device, so 420 minutes against 405 gives **+15**. A missing value on either side
leaves the difference blank. Each device keeps its own scores.

* Use `YYYY-MM-DD` to avoid ambiguous dates. A semicolon separator and decimal commas are supported.
* The limit is 1 MiB and 3,660 rows. Values must be between 1 and 1,440 minutes. At least one must
  exceed 24 to prevent accidentally importing a column of hours.
* The CSV goes to your Streamlit server. Only upload to an installation you trust. The parsed data stays
  in session memory until you choose **Clear comparison** or the session expires. It never enters PostgreSQL.

## Inspect daily heart rate

Download **Heart Rate** in the demo and save the file as `oura-demo-heart-rate.csv`. This example
shows the last seven dates with readings, in beats per minute. The CSV uses the sidebar time zone.

```python
import pandas as pd

heart = pd.read_csv("oura-demo-heart-rate.csv", parse_dates=["day"])
heart = heart.set_index("day", verify_integrity=True)
print(heart[["minimum", "average", "maximum"]].tail(7).round(1))
```

## Download formats

| Page | Contents |
| --- | --- |
| Overview | Day, sleep score, readiness score and steps. |
| Sleep | Daily score and seven contributor scores in points. The separate JSON file includes the selected Oura day, its score and the main session summary, with duration fields in seconds. |
| Readiness | Score and nine contributors in points, including fields absent on some days. |
| Activity | Steps, active and total calories in kcal, equivalent walking distance in km and activity score. |
| Heart Rate | Minimum, average and maximum heart rate in bpm per local day. |
| Body | [Nightly SpO₂ JSON](apple-health.md) with up to seven averages, main sleep end times and UTC offsets. |

In the Sleep and Readiness CSVs, `score` is the daily score and every contributor column ends in
`_score`. For example, `resting_heart_rate_score` is in points. To find a night's lowest heart rate
in bpm, download the selected night JSON and read `primary_sleep.lowest_heart_rate_bpm`.

CSV files are UTF-8 with ISO dates in ascending order. They contain at most one row per date.
The date filter includes the selected number of previous days and the current day when available.
The seven-day summary excludes today because totals can still change.

The downloads omit identifiers, tag comments and individual heart rate samples. Personal exports
still contain health data. Use demo files for examples and avoid committing personal downloads.
