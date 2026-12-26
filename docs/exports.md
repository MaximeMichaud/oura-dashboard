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

## Download formats

| Page | Contents |
| --- | --- |
| Overview | Day, sleep score, readiness score and steps. |
| Sleep | Daily score and seven contributor scores in points. The separate JSON file includes the selected Oura day, its score and the main session summary, with duration fields in seconds. |
| Readiness | Score and nine contributors in points, including fields absent on some days. |
| Activity | Steps, active and total calories in kcal, equivalent walking distance in km and activity score. |
| Heart Rate | Minimum, average and maximum heart rate in bpm per local day. |

CSV files are UTF-8 with ISO dates in ascending order. They contain at most one row per date.
The date filter includes the selected number of previous days and the current day when available.
The seven-day summary excludes today because totals can still change.

The downloads omit identifiers, tag comments and individual heart rate samples. Personal exports
still contain health data. Use demo files for examples and avoid committing personal downloads.
