# Work with your dashboard exports

[Back to the dashboard](../README.md) · [Connect your ring](setup.md)

Open a [Membership Hub ZIP in your browser](sleep-year.md) for a sleep calendar or
[download an XLSX or CSV file](sleep-year.md#choose-dates-and-columns-xlsx-or-csv) with the dates and columns
you choose, including nights from several years. You can also
[open the extracted files in Streamlit](setup.md#open-an-oura-export) for more measures.
Streamlit can also save [one or two years as an interactive HTML report](sleep-year.md#start-from-an-existing-dashboard).
The examples below use the smaller analysis files you can download from Streamlit.

Choose **Time Range** → **Custom dates** in the sidebar to limit a CSV to a past period.
Both dates count. Choose the same date twice for a single day. Your selection follows you across
pages. The live API allows up to 366 dates per selection. **All history** is available for a local
database or open files. It starts at the earliest recorded day across collections, so a particular
metric can start later. Score cards show the latest available reading as of the end date.
Charts labeled with a fixed window, such as **Steps (30d)**, look back from that date.

For daily charts, **Last 7 days** includes the end date and the seven dates before it.
On January 1, 2027, that covers December 25 through January 1. With files, the preset ends
on the last main night, up to today. To match [`./oura export overview --last 7`](cli.md#save-a-private-copy)
on January 1, use **Custom dates** and select December 25 through 31. The command
exports only completed dates.

On **Activity**, steps, calories, walking distance and the activity score each use their most recent
reading through the end date. Look under a card for a date if its reading is older than the
activity record at the top. The contributors come from the most recent day with at least one factor.
A zero counts for steps, calories, distance and contributors. An activity score of zero is missing.
The time breakdown and the time without the ring stay together on the latest activity record.

On **Ring**, the battery cards use only readings in the selected period. Open **See battery and
charging history** to check each sample, newest first. A full ring can be in its charger with
charging off. **Unknown** means the ring did not report that state. Hardware and firmware always
refer to the most recently configured ring, even when viewing a past period.

Open **Overview** in your connected dashboard, choose **Last 30 days** and
click **Download overview CSV**. Save the file as `oura-overview.csv` in your working directory.
In a Python environment with pandas installed, calculate the average over seven calendar dates.

```python
import pandas as pd

daily = pd.read_csv("oura-overview.csv", parse_dates=["day"]).set_index("day")
today = pd.Timestamp.now(tz="America/Toronto").tz_localize(None).normalize()
week = daily.reindex(pd.date_range(end=today - pd.Timedelta(days=1), periods=7))
print(week.agg(["mean", "count"]).round(1))
```

Use the time zone selected in the sidebar. Each column has its own count. If a date is absent, the
example leaves it blank. Choosing the last seven rows instead could silently include an older day.

## Choose daily CSV columns

Need a fresh spreadsheet every Friday? On the **Home** page, open **Choose daily CSV columns**.
A [live connection](setup.md#standalone-streamlit) reads from Oura. With [automatic sync](setup.md#guided-setup),
check the latest import and use the readings already on your server. Both paths can give you
a new week without waiting for another export from Oura.

1. Pick **Previous 7 days** for exactly seven rows ending yesterday in the dashboard time zone.
   On January 1, 2027, this covers December 25 through 31. **Previous 30 days** works the same way.
   **Sidebar dates** follows the current selection and may include today.
2. Keep **Time asleep (s)**, **Average HRV (ms)** and **Steps** or pick other columns.
   The date comes first, followed by your choices in order. Steps for December 31 stay on December 31.
   Sleep and heart readings use the main night for that date. Naps are excluded.
3. Open **Preview values and coverage**. Pick a day to check its values. **Days** counts the dates
   with that measurement in the whole period. Choosing a date here leaves the download unchanged.
4. Choose **Download daily CSV**. Readings use a decimal point. A gap leaves a blank cell,
   even on dates when all measurements are missing. Keep the downloaded file private.

To put stress and overnight readings side by side with a live connection or automatic sync,
choose **High stress (s)**, **High recovery (s)** and **Average overnight SpO₂ (%)**.
Each duration counts seconds in that zone on the Oura date shown. A recorded zero counts.
The oxygen column gives the overnight average for the same Oura date, even if the sleep duration
is missing. If Oura declines access to one collection, its columns stay blank and the others
remain available. For a ZIP, [select these measurements in the browser](sleep-year.md#daily-spreadsheet-columns)
before opening the file. Streamlit’s CSV import covers the original ten daily measurements.

Closing the panel or leaving the page resets the period and columns. Check both before downloading.

With [CSV files](setup.md#open-an-oura-export), the 7-day and 30-day options end at the earlier of yesterday
and the last date in any open file. The final date in the files may be incomplete. When the CSV includes
it, the panel flags that date. Choose **Sidebar dates** to end earlier.
Opening the same files again cannot add new readings.
A missing daily file leaves its columns empty. If `dailyactivity.csv` has scores but no `steps` column,
its scores are available and steps stay blank.

The [terminal command](cli.md#choose-a-week-of-daily-readings) lists the ten default columns, optional fields, units and rules
for zeros. For a ZIP alone, [choose dates and columns in your browser](sleep-year.md#export-daily-scores-and-steps)
and check **Add nights** for the sleep measurements. To repeat the export in a script,
[read the ZIP directly with Node.js](cli.md#read-an-oura-zip-offline).

## Compare deep sleep scores and hours

**Deep Sleep** in the Sleep table is a contributor score in points. **Deep sleep** on the home page
is a duration. Choose the same period on both pages and save these files to one local directory.

1. On the home page, expand **See dates and download readings** and choose **Download nightly readings CSV**.
2. On **Sleep**, download the sleep contributors CSV.

```python
import pandas as pd

scores = pd.read_csv("oura-sleep.csv", usecols=["day", "deep_sleep_score"], parse_dates=["day"])
nights = pd.read_csv("oura-nightly-readings.csv", usecols=["day", "deep_minutes"], parse_dates=["day"])
joined = scores.merge(nights, on="day", how="outer", validate="one_to_one").set_index("day")
joined["deep_sleep_hours"] = joined["deep_minutes"] / 60
today = pd.Timestamp.now(tz="America/Toronto").tz_localize(None).normalize()
week = joined.reindex(pd.date_range(end=today - pd.Timedelta(days=1), periods=7))
print(week[["deep_sleep_score", "deep_sleep_hours"]].round(2))
```

Joining by date keeps scores aligned when the detailed night arrives later. Each missing value stays blank.
For a reproducible example with no personal data, run the [isolated test stack](../CONTRIBUTING.md#ui-validation)
and use the same filenames with the `oura-demo-` prefix in place of `oura-`.

## How the home page compares nights

**Personal range** uses main sleep only, excluding naps. Each date has its own median based on the
preceding 28 calendar days. Selecting **Last 7 days** still uses those 28 days for each comparison.
A gap never pulls in an older date. At least five readings are needed. The shaded band covers the
middle half of your previous readings, from the 25th to the 75th percentile. Values outside the
band are common. A short horizontal mark and vertical bar show the median and middle half
when only one date has enough history. A missing reading on the latest night stays missing.
The cards use the last main night in the selection. The chart and its coverage count extend
through the selected end date even when the last few days have no readings.

Choose **Measure** to include the lowest heart rate (bpm), breathing rate (breaths per minute)
or temperature deviation (°C). Heart rate and breathing rate can appear on their own even
if sleep duration is missing. Temperature comes from Readiness on the same Oura date and needs
a matching sleep duration, deep sleep or HRV reading.
The CSV includes the selected extra measure and only dates inside the selected period.

**Workouts** pairs each main night with the previous Oura date. Multiple workouts still count as one day.
Days with no logged workout need a step count or a positive activity score to qualify.
Zero steps count. An activity score of zero is missing. If Oura reports at least 24 hours
without the ring, neither reading qualifies that day.
The first night in the range has no preceding day in that range. Missing activity data does not imply rest.

**Weekends** uses the Oura date of each night, with Saturday and Sunday in one group and weekdays in the other.
Both comparisons need at least five measured nights per group to show a median difference.
The difference uses the displayed medians. Other factors may account for it.

The table starts with the most recent night. The CSV runs from oldest to newest, including both groups
even for smaller samples. Both skip dates without a sleep reading. The graph keeps the gaps visible.
`workout_previous_day` or `weekend` is 1 for the first group and 0 for the second. A blank flag means
there is no matching day.

## Check the dates behind a correlation

In **Overview**, open **Compare next-day scores**. Each dot corresponds to one table row.
Compare steps with the next day's sleep score, or nightly HRV with the next day's readiness.
The table shows both dates in chronological order. A missing day breaks the pair.

* Both dates must be in the selection for steps. In file mode, pair `dailyactivity.csv`
  with `dailysleep.csv`. Keep `sleepmodel.csv` in the selection.
* For HRV, include `dailyreadiness.csv` with `sleepmodel.csv`. The line chart uses
  the readiness date on its horizontal axis. For example, the January 1 score lines up
  with HRV dated December 31, even if the selection starts on January 1. Hover over HRV
  to see both dates. A score without HRV stays on the line chart and counts as no pair.
* Zero steps count. A nightly HRV average of zero or less is treated as missing in the
  dashboard, weekly averages and comparisons. The readiness score stays visible.
* Pearson's correlation needs at least five complete pairs and two values that vary.
  A few unusual days can change it. It does not tell you what caused a change.

## Compare two periods

In **Overview**, expand **Check missing days or compare periods**. Start with **Missing days** to
see how many dates have each reading. The table flags missing main nights separately
from days with at least 24 hours of reported non-wear. The threshold stays at 24 hours
even when the clocks change. A date with all readings can appear for non-wear alone.
It stays out of the incomplete day count. A missing score alone cannot tell you why it is absent.

Select **Compare periods**. Both date ranges must fit in the sidebar selection, with the first
ending before the second starts. Pick up to 366 completed days in each. Change **Time Range**
to **Custom dates** or **All history** to include a trip or a training block. Each measure
uses just the days with a reading. Today and a potentially partial last day in a file are excluded.

The sleep difference compares the displayed minutes. The HRV difference uses unrounded averages
and is then rounded to 0.1 ms. In the [sample report](images/period-report.png), the averages
are 49.32 ms and about 44.753 ms. The difference rounds to −4.6 ms, even though the averages
are displayed as 49.3 and 44.8 ms.

Turn on **Compare HRV with earlier periods** to
[put the difference in context](hrv-variation.md). This optional step can read nights before
the selected dates. It does not change the averages.

Choose **Download printable report** to save a single HTML page.
Open the file locally to print it or save it as PDF. It contains the date ranges, averages,
counts, daily extremes and differences, plus the HRV comparison if selected. It embeds no
daily series and makes no network requests. **Few readings** flags an average based on fewer
than seven days or less than half the period. Keep the report private.

You can also [save the same report from the terminal](cli.md#save-a-private-copy).

## Check a nighttime reading

In **Sleep**, select a main night and scroll to **Explore the Night**. Choose **Heart rate** or **HRV**.
Tap a point or open **Check individual samples** for the time, stage and value. The stage is the one
recorded at that instant. It may change between consecutive readings.

* The chart uses the time zone in the sidebar. After a trip, **Sleep Schedule** may show different
  clock times because it can use the offsets recorded on the trip.
* The chart starts at bedtime and stops at the end of the recorded stages or at the end of the
  session, whichever comes first. A sample exactly at that end is outside the chart. Missing and
  negative samples leave gaps. The next point keeps its own time and stage.
  [How the dashboards choose a stage sequence](operations.md#how-to-read-the-dashboards).
* **Lowest HR** and `lowest_heart_rate_bpm` in the night JSON use Oura’s summary of 30-second
  readings. A chart of five-minute averages can have a different minimum.
  [Oura’s API schema](https://cloud.ouraring.com/v2/static/json/openapi-1.44.json) describes this
  difference under `lowest_heart_rate`.
* If the recording starts or ends with awake time, **Hide awake time before and after sleep**
  limits the chart and table to the first through last sleep stages. Awakenings in between stay visible.
  The minimum, mean and maximum use the visible readings. Oura's summary cards and the downloaded
  JSON still describe the main session.

## Compare time to fall asleep

In **Sleep**, scroll to **Sleep Latency Trend**. Select a point to see the date, time to fall asleep
in minutes and the trailing seven-day average. The average can use readings from the six days before
the selected range. The weekday and weekend medians below it use only the dates you selected.

**Download sleep latency CSV** gives one row per selected date. `latency_seconds` is the duration for
the main night. `latency_minutes` is the same duration in minutes, rounded to four decimal places.
Zero counts as a reading. Missing times stay blank. The separate **Download sleep CSV** button
exports `latency_score` in points.

The Oura date decides the group. A night dated Saturday counts as a weekend night even if you went
to bed on Friday. To check the two medians, save the download as `oura-sleep-latency.csv` and run
the following in the same folder.

```python
import pandas as pd

nights = pd.read_csv("oura-sleep-latency.csv", parse_dates=["day"])
group = (nights["day"].dt.dayofweek >= 5).map({False: "Mon-Fri", True: "Sat-Sun"})
minutes = nights["latency_seconds"] / 60
print(minutes.groupby(group).agg(["count", "median"]))
```

## Count naps and other sleep

In **Sleep**, open **Total sleep with naps**. Each [bar](images/sleep-with-naps.png) shows a day
according to Oura. The longest measured `long_sleep` is the main night. Additional `long_sleep`,
`sleep` and `late_nap` episodes count as other sleep. This can include another part of a split
night. Rest periods and deleted episodes are left out.

* Both averages use the same dates. Days with only a nap are listed but left out of the averages.
* A missing or zero sleep duration leaves the total blank. An extra episode entirely inside
  measured windows adds no new interval, so its missing duration does not block a total.
  `unmeasured_episodes` counts the episodes that still prevent a total.
* On one Oura date, overlapping windows use the least distinct sleep compatible with the
  reported amounts. This may underestimate sleep. `overlap_minutes` measures shared time in
  bed, including episodes without a duration. It counts each extra copy of a shared minute.
* With missing or inconsistent times, the measured amounts still count. Their sum can be too
  high. On a day with multiple episodes, `overlap_minutes` is then blank.
* If two episodes in the selection overlap across **different Oura dates**, both dates have
  `cross_day_overlap=1`. Their parts remain visible, but their totals are blank and neither
  average uses them. The check can only see episodes in the selected period.
* Durations are added in seconds before rounding the total to minutes. The additional
  minutes are the rounded total minus the displayed main sleep.
* **Download sleep with naps CSV** keeps a row for every day between the first and last records.
  It includes main, additional and total minutes, episode counts and any overlap.

## Read your sleep schedule

In **Sleep** → **Sleep Schedule**, open **See every bedtime and wake-up** and choose
**Download sleep schedule CSV**. Read each row by its Oura day, usually the wake-up date.
The CSV and table keep a row for every selected date, including empty dates before the first
recorded night and after the last one. Today's times may still arrive. Naps are excluded.

* `bedtime`, `wake_time` and `midpoint` are local clock times. `minutes_in_bed` is elapsed time
  between the two timestamps and includes time awake. Use it for durations across clock changes.
* `clock` identifies the time zone or UTC offsets used. A direct API session or a CSV can
  supply separate offsets for bedtime and wake-up. When they differ, the midpoint uses the
  bedtime clock unless the selected time zone accounts for the change.
* PostgreSQL keeps the instants but may only have the original offset at bedtime. In that case
  the dashboard uses the selected zone if it matches the start, or a fixed offset otherwise.
  `clock_assumed` flags a fallback when the original offset is unknown. After a trip or a clock
  change, the time shown can differ from the local time where you woke up.
* The usual times are medians over at least five main nights. The ± value is the median
  distance from the displayed time, using the minutes shown in the table. A weekend shift
  compares Saturday and Sunday midpoints with weekdays and needs at least two nights in
  each group. The difference takes the shorter way around the clock.
* **Varies** means there is no single usual time. As in the [year viewer](sleep-year.md#read-the-chart),
  more than 60% of the readings must be within three hours of the median. For example,
  alternating between 11 pm and 11 am should never give a usual bedtime of 5 am.

If more than half the selected dates come before the first night with times, the chart
starts with that night so you can still see the individual bars. For more than 120 days
on the chart, each bar represents a week. Stripes mark weeks where the bedtime or wake-up
varies too much to draw one bar. Gray columns mean there were no times.

## Add your nights to a calendar

In the same section choose **Download sleep calendar ICS**. Each Oura date contributes at
most one **Main sleep** event. It uses the longest main episode with its recorded start and end,
including time awake. A known time window can appear even when the sleep duration is missing.
Other parts of a split night, naps, scores, comments and Oura identifiers stay out of the file.

* UTC times preserve the actual instants through clock changes. Your calendar displays them
  in its own time zone, so a night abroad can appear shifted.
* Try a separate calendar for each person. The event ID is stable for a given Oura date.
  Importing another person's file into the same calendar could replace an event.
* Download again after Oura corrects a night. Your calendar decides whether a second import
  updates an event or creates a duplicate. Removing a night in Oura cannot remove an imported event.
* Events are marked private and free. Some apps ignore these flags. Importing into a shared or
  online calendar can disclose when you slept.

## Compare two devices

You can also fill in the same two columns and [compare the devices in your browser](sleep-year.md#compare-two-sources)
without installing anything. Choose **All years** in the viewer to compare dates on both sides of
January 1. The viewer shows B minus A. If your ring is A and your watch is B,
the sign is the opposite of the comparison below.

In **Sleep**, expand **Compare with another device**. In demo mode, choose **Try a sample watch** to
see how the chart handles dates with only one reading. For your own data, use **Download template**
to get one row per date in the current range, or prepare a UTF-8 file like this one.

```csv
day,sleep_minutes
2026-12-01,405
2026-12-02,
2026-12-03,430.5
```

If both headings appear in one cell, import the template again using a comma as the separator.
Use the Oura day, usually the wake-up date. Enter minutes asleep, excluding time awake in bed.
For 7 h 30, enter `450`. If the file mixes long nights with durations of 24 minutes or less,
Streamlit asks you to check the units and keeps the short readings.
Each date must be unique. Leave missing measurements empty. The difference is Oura's main sleep
minus the other device, so 420 minutes against 405 gives **+15**. A missing value on either side
leaves the difference blank. Each device keeps its own scores.

* Use `YYYY-MM-DD` to avoid ambiguous dates. If your spreadsheet uses a decimal comma, save with
  semicolons between columns (`2026-12-03;405,5`) or quote the number (`2026-12-03,"405,5"`).
  Use at most two decimal places in a filled template. Leave out thousands separators.
  For example, write 20 hours as `1200`. Both `1,200` and `1.200` are ambiguous.
  Original CSVs from the sleep year viewer keep their extra decimal places.
* In a template, values must be between 1 and 1,440 minutes. At least one must exceed 24
  to prevent accidentally importing a column of hours.
* The whole selection must fit within **1 MiB** (1,048,576 bytes) and 20,000 rows.
  The file picker rounds up to 2 MB per file. Check that it accepted every year before comparing.
* The CSV goes to your Streamlit server. Only upload to an installation you trust. The parsed data stays
  in session memory until you choose **Clear comparison** or the session expires. It never enters PostgreSQL.

### Compare a watch across New Year

In the [sleep year viewer](sleep-year.md#save-your-nights-as-a-spreadsheet), choose the watch
as **source A**. Choose **Save** → **Choose dates and columns (XLSX or CSV)**, set the dates
across December and January, keep **Time asleep** checked, then download one CSV. Open that
file in Streamlit and choose **Compare selected CSVs**.

You can also select several original annual CSVs from the viewer together, one per year.
For a filled-in template, use a single file covering the whole period.

Check that you used the same watch throughout. The viewer omits device names. Streamlit
shows the source type and years it received. All years must come from the same type of
source. You can also select annual CSVs of [nights entered by hand](sleep-year.md#enter-nights-without-a-file)
together if you used the same device for each.
Streamlit rounds each duration to a tenth of a minute before subtracting. The viewer compares
seconds and needs five shared dates for a median. With a small difference, compare the CSV values
before drawing conclusions from the rounded display.

## Inspect daily heart rate

In **Heart Rate by Source**, select a source in the legend to hide or show it. The same
color identifies that source in **Samples by Source**. A gap between points can mean
that the ring took no readings. Zoom in to see the dates and hover or tap a point to
check its local time.

Streamlit plots individual readings for up to 5,000 samples. For longer histories, it
groups readings by source and local time interval. The caption gives the interval size.
Each point shows the average at the time of the first reading in that group. If the
UTC offset changes, the axis uses UTC to keep repeated hours distinct. The point
labels still show local time. Grafana uses fixed 15-minute intervals for the same chart.

Download the CSV from **Heart Rate** and save the file as `oura-heart-rate.csv`. This example
shows the last seven dates with readings, in beats per minute. The CSV uses the sidebar time zone.
Each instant counts once, even if Oura returns a correction with another UTC offset or source.
When a clock hour repeats, both hours count. The daily average uses the original samples
rounded only after averaging, to one decimal place.

```python
import pandas as pd

heart = pd.read_csv("oura-heart-rate.csv", parse_dates=["day"])
heart = heart.set_index("day", verify_integrity=True)
print(heart[["minimum", "average", "maximum"]].tail(7).round(1))
```

## Open a CSV in a spreadsheet

The dashboard writes UTF-8 files with comma-separated columns and a decimal point.
Open the original file with your spreadsheet’s text import dialog. In
[LibreOffice Calc](https://help.libreoffice.org/latest/en-US/text/shared/00/00000208.html),
choose **Unicode (UTF-8)**, **Comma** as the only separator, a double quote as the text
delimiter and **English (USA)** as the import language. This setting applies to the import.

For the terminal's tag and workout exports, select the `name` or `activity` column in
the preview and set its type to **Text**. Otherwise, Calc can turn a name such as `007`
into `7` or read `1e5` as a number.

Check one distance in the preview. For example, `3.439` km is just over three kilometres.
With a decimal-comma locale, a spreadsheet can read it as text or as `3439` kilometres.
Keep the original CSV if you want to reopen it in the dashboard.

## Download formats

| Page | Contents |
| --- | --- |
| Home | Day, time asleep and deep sleep in minutes, HRV in milliseconds, plus the extra measure and the group flag when selected. |
| Overview | Day, sleep score, readiness score and steps. A [printable comparison](#compare-two-periods) is available separately. |
| Sleep | Daily score and seven contributor scores in points, [latency in seconds and minutes](#compare-time-to-fall-asleep), [sleep with naps](#count-naps-and-other-sleep), [schedule CSV](#read-your-sleep-schedule) and [calendar ICS](#add-your-nights-to-a-calendar). The JSON file includes the selected Oura day, its score and the main session summary, with duration fields in seconds. |
| Readiness | Oura’s daily score and nine contributor columns in points. Missing values stay blank. |
| Activity | Steps, active and total calories in kcal, equivalent walking distance in km and activity score. |
| Heart Rate | Minimum, average and maximum heart rate in bpm per local day. |
| Body | [Nightly SpO₂ JSON](apple-health.md) with up to seven averages, main sleep end times and UTC offsets. |

In the Sleep and Readiness CSVs, `score` is the daily score and every contributor column ends in
`_score`. For example, `resting_heart_rate_score` is in points. To find a night's lowest heart rate
in bpm, download the selected night JSON and read `primary_sleep.lowest_heart_rate_bpm`.

Dashboard CSV files are UTF-8 with ISO dates in ascending order. They contain at most one row per date.
For datasets with multiple workouts or tags on one date, use [the terminal exports](cli.md#save-a-private-copy).
The date filter includes the selected number of previous days and the current day when available.
The seven-day summary excludes today because totals can still change.

The downloads omit Oura identifiers, tag comments and individual heart rate samples. Personal exports
still contain health data. Use demo files for examples and avoid committing personal downloads.

## Why do my Readiness contributors differ from the app?

The dashboard shows the Readiness Score Oura supplied for each date. It never
calculates the score from the bars. The [Oura API schema](https://cloud.ouraring.com/v2/static/json/openapi-1.44.json)
lists nine fields under `PublicReadinessContributors`. Streamlit looks for those
same fields when you include `dailyreadiness.csv` in an export session.

[Oura changed the list in December 2026](https://support.ouraring.com/hc/en-us/articles/360057791533-Readiness-Contributors).
The app now describes ten contributors for Gen3 and newer rings. For example,
you can still see **Sleep Balance** in the dashboard if the file or API includes it.
**Sleep Regularity** is still available in the app’s Trends. Neither is part of
the new list. Older dates and Gen2 rings can look different.

A new score can arrive without any of these nine fields. In Streamlit, check
the date below the bars. Both dashboards use the latest date with at least
one of the nine fields through your selected end date. If that date is Monday
and Tuesday only has a score, the bars still describe Monday. Download
the **Readiness** CSV to check each date separately. Tuesday’s row will have its
score and nine empty cells.
