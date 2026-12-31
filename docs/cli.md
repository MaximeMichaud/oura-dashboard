# Read your Oura history from the terminal

[Home](../README.md) · [Setup](setup.md) · [Run an import](operations.md#cli-flags) · [File formats](exports.md)

Run `./oura --help` in the repository root to see both ways to read your data, even before setup.

## Read an Oura ZIP offline

Turn your [original Oura ZIP](sleep-year.md#get-your-own-data) into one daily CSV.
Use the current `main` branch and Node.js 22.17 or later. The command runs without
Docker, npm packages, an API key or a network connection. It leaves the ZIP untouched.
You can also [choose columns in the browser](https://maximemichaud.github.io/oura-dashboard/#daily-csv)
to get CSV or Excel without installing anything.

From the repository root, replace `export.zip` with the path to your ZIP.
The first command prints sleep in seconds, average nightly HRV in ms and steps.
The second prints sleep and high stress in seconds for a month as JSON. Choose a month covered by your ZIP.

```bash
./oura zip export.zip --columns sleep_seconds,hrv_ms,steps
./oura zip export.zip --from 2026-11-01 --to 2026-11-30 --columns sleep_seconds,stress_high_seconds --json
```

In shells without `./oura`, use `node scripts/oura-zip.mjs` in place of `./oura zip`.
Use `./oura zip --help` to list the [same ten default and three optional measurements](#choose-a-week-of-daily-readings)
as the database export. By default the ZIP command covers the full span of the selected files.
To narrow the range, supply both dates. They are inclusive and must fall inside that span.

* The first column is always `day`. The others follow the order you request. Each Oura date gets one row.
  Steps keep their activity date. Only the longest main sleep counts. Naps are excluded.
* Gaps are blank in CSV and `null` in JSON. If only some columns are missing, the others still work.
  For a ZIP without `sleepmodel.csv`, request only daily columns such as `sleep_score,steps`.
* Warnings go to stderr and refer to all dates in the selected files. Conflicting daily values leave the affected
  cell empty. Conflicting versions of a night block sleep exports, even outside your chosen dates.
* Check the exit code before using the result. An unreadable selection or a range with no usable readings
  returns 1. Invalid arguments return 2. Keep the output private.

## Query the local database

**Before setup**, you can list the commands with Docker alone. Docker downloads the public
image if needed. The container runs without network access, an Oura account or a database.

```bash
docker run --rm --network none ghcr.io/maximemichaud/oura-dashboard/streamlit:latest python -m oura_local --help
```

**After your [Compose stack](../README.md#keep-your-history-on-your-server) has synced**, run
the commands below from the repository root. These commands need Docker Compose, a shell and the running Streamlit
container, including for command-specific help. They use the dashboard’s read-only PostgreSQL login.
You can query stored history while Oura is offline. These commands cannot import readings.

```bash
./oura status
./oura today
./oura week
./oura gaps --days 30
./oura export daily --last 7 --columns sleep_seconds,hrv_ms,steps
```

The last command prints one CSV row per completed day, including dates without readings.

For database queries in a shell that cannot run `./oura`, replace it with `docker compose exec -T streamlit python -m oura_local`.
For example, `docker compose exec -T streamlit python -m oura_local week` works in PowerShell too.
Run `./oura export --help` for the export options supported by your installed version.

## Choose a question

| Question | Command | Result |
| --- | --- | --- |
| Did the imports finish and is the ring sending data? | `./oura status --strict` | Issues by collection and the latest sensor and main sleep dates |
| What has arrived so far today? | `./oura today` | One provisional row. Missing values stay blank even if yesterday has a score |
| Which dates need a closer look? | `./oura gaps --days 90` | Missing readings, dates without a main sleep and days with at least 24 hours of reported non-wear |
| What did the dashboard record each day? | `./oura nights --days 14 --format csv` | All 14 dates, including empty ones, with scores, steps, sleep seconds and HRV in ms |
| What changed this week? | `./oura week --hrv-history` | Last seven completed days against the previous seven, with counts per measure |
| Can I choose two trips of different lengths? | `./oura compare --first 2026-02-01 2026-02-08 --second 2026-04-12 2026-04-21` | Two averages and their difference for each measure |
| How did my sleep change year over year? | `./oura year --previous` | A private HTML report with the latest measured year and the previous calendar year |
| Can I choose a week of sleep, steps and HRV? | [`./oura export daily --last 7 --columns sleep_seconds,steps,hrv_ms`](#choose-a-week-of-daily-readings) | Seven rows with steps on their Oura date |
| Can I take the data to a spreadsheet? | `./oura export activity --last 30` | CSV with the same columns as the Activity download |

`USER_TIMEZONE` determines today and the fallback clock for sleep times. It defaults to
`America/Toronto`, as in Streamlit. A sidebar change affects only that browser session.
Dates use `YYYY-MM-DD` and include both ends.
`nights` and `gaps` default to 30 days. They and `week` end yesterday unless you set `--end`
to an earlier date. `compare` accepts two completed, non-overlapping periods in chronological order.
Each period can cover 1 to 366 days.

## Read the numbers

* Each day has at most one primary night. A sleep score can arrive before its detailed night.
  `main_session` records whether a main night exists. `off_all_day` is true when Oura reports
  at least 86,400 seconds of non-wear and unknown when the duration is missing. The threshold
  stays at 24 hours even on a 23- or 25-hour day. A date with all readings and
  `off_all_day` set to true appears in `gaps` with an empty `missing` list. It still
  triggers exit code 5 with `--fail-on-gaps`.
* Missing data stays empty in CSV and `null` in JSON. For `today`, `nights` and `gaps`, a recorded
  zero for steps, sleep score or readiness score counts as a reading. Sleep duration and HRV
  must be positive. The [annual report](sleep-year.md) accepts scores from 1 to 100.
  Each average in `week` and `compare` uses the number of days with that reading.
* `week` and `compare` show the second average minus the first. Tables and HTML round sleep averages
  directly to minutes and compare those minutes. JSON reports `sleep_seconds` at whole-second precision.
  For HRV, each format subtracts the unrounded averages and rounds the change to 0.1 ms.
* Add `--hrv-history` to either comparison for an optional [historical reference](hrv-variation.md).
  When nights are too sparse the difference is still shown. JSON adds `hrv_variation` with the
  status, the number of earlier comparisons and the reference in milliseconds, if available.
* Use `--json` on any command except `year`, which writes HTML only. Comparisons give an object with `first`, `second` and `rows`.
  `today`, `nights` and `gaps` give `start`, `end` and `rows`. The `today` response also includes
  `"provisional": true`. `export` gives an array of records.

## Save your sleep year

```bash
umask 077
mkdir -p "$HOME/oura-exports"
./oura year --previous > "$HOME/oura-exports/oura-sleep-year.html"
```

Open the file directly in a browser, even offline. The [interactive report](sleep-year.md)
includes each measured main night in the chosen years. It is unencrypted.
Store it privately. Standard output contains the HTML only. Counts and warnings go to stderr.

`./oura year 2026` selects 2026 alone. Without a year, the reader uses the latest Oura
date with a measured main sleep. `--previous` adds the calendar year immediately before it.
If that earlier year is empty, the report contains only the requested year and the command
prints a notice. A year must be four digits from 2000 through the current year.
Choosing an empty year produces no HTML. Use a new filename to avoid overwriting a previous report.

Deep sleep is included by default. Add `--stages` for [light and REM sleep](sleep-year.md#check-one-night).
Each duration comes from the same main night. The terminal counts the nights with each stage,
including a recorded zero. A missing duration stays blank.

```bash
./oura year --previous --stages > "$HOME/oura-exports/oura-sleep-stages.html"
```

To compare steps with the following night's sleep, include the daily readings explicitly.

```bash
./oura year --previous --daily > "$HOME/oura-exports/oura-sleep-year-with-scores.html"
```

`--daily` adds sleep and readiness scores from the night's Oura date and steps from the
preceding calendar day. A January 1 night uses December 31 steps, even without `--previous`.
You can combine `--daily` with `--stages`. The terminal counts the nights with each reading.
[How the viewer handles daily readings](sleep-year.md#add-scores-and-steps).

## Choose a week of daily readings

With [automatic sync](setup.md#guided-setup), you can export the last seven completed
dates whenever you need them. Use [`./oura status`](#read-the-import-status) to check the last sync.
The command reads the local database. It doesn't contact Oura or request a ZIP.

```bash
./oura export daily --last 7 --columns sleep_seconds,hrv_ms,steps
./oura export daily --from 2026-12-01 --to 2026-12-07 --columns steps,activity_score --json
```

For the same seven dates in Streamlit, open [Choose daily CSV columns](exports.md#choose-daily-csv-columns)
and select **Previous 7 days**. Check that Streamlit and the importer use the same time zone.

The first command writes `day,sleep_seconds,hrv_ms,steps` and seven rows to stdout.
A date with no readings still has a row. The count on stderr includes a day only if
at least one chosen measurement is present. Use [a private file](#save-a-private-copy) to keep it.

Leave out `--columns` for the ten default measurements below or give their names in the order you prefer.
The file starts with `day`. Each score and step count stays on its Oura date.

| Choose any of these columns | What counts |
| --- | --- |
| `sleep_score`, `readiness_score`, `activity_score` | Scores from 1 to 100, even on dates with no recorded night |
| `steps` | A reported 24 hours or more without the ring leaves the cell blank. A zero counts only with known wear time. |
| `sleep_seconds`, `deep_seconds`, `light_seconds`, `rem_seconds` | Seconds in that date's main sleep. A recorded zero for a stage counts. |
| `hrv_ms`, `lowest_hr_bpm` | Average HRV in milliseconds and lowest heart rate in beats per minute for that same night |

For a date with several main sleeps, the dashboard uses the longest one.
A missing, zero or over-24-hour main sleep leaves its nightly readings blank. Naps are excluded.
To compare steps with the **following** night instead, [save a sleep year](#save-your-sleep-year) with `--daily`.

### Export stress, recovery and oxygen for 90 days

This example writes one row for each of the last 90 completed dates. It reads the local database
in a single query, including dates when only one collection has data.

```bash
./oura export daily --last 90 --columns sleep_seconds,stress_high_seconds,recovery_high_seconds,spo2_average_percent
```

The three optional columns below appear only when you name them. Use `--json` for numbers and
`null` in place of blank CSV cells.

| Optional column | What it contains |
| --- | --- |
| `stress_high_seconds` | Seconds Oura reports in the high stress zone on that date |
| `recovery_high_seconds` | Seconds in the high recovery zone on that date |
| `spo2_average_percent` | The overnight average oxygen saturation on that Oura date, in percent |

A recorded zero is valid for either duration. An absent reading stays blank. The two durations
are independent, each from 0 to 86,400 seconds. The percentage must be greater than 1 and
at most 100. The reader leaves zeroes and possible fractions such as 0.97 blank.
Sleep and oxygen stay on their Oura dates, even when one is missing. To study sleep **after**
a day of activity, match that day to the next date’s sleep in your spreadsheet.

## Save a private copy

Use a private directory outside the checkout. Redirect stdout to a file. The export dates,
day count and any warnings go to stderr. A temporary file keeps the last good copy intact
if the next export fails.

```bash
umask 077
out="$HOME/oura-exports"
mkdir -p "$out"
./oura export overview --last 7 > "$out/week.tmp" && mv "$out/week.tmp" "$out/week.csv"
./oura export workouts --from 2026-01-01 --to 2026-01-31 --json > "$out/workouts.json"
./oura week --hrv-history --format html > "$out/comparison.html"
```

Open the [printable HTML report](exports.md#compare-two-periods) locally and print or save it as PDF.
The files contain health information. A tag name or a workout time can identify a private event.

| `./oura export` dataset | Columns and units |
| --- | --- |
| [`daily`](#choose-a-week-of-daily-readings) | All selected dates. Choose scores, steps, sleep and stage durations **in seconds**, HRV, lowest heart rate or [stress, recovery and SpO₂](#export-stress-recovery-and-oxygen-for-90-days) |
| `nights` | Date, sleep and deep sleep **in minutes**, HRV in ms. Like the home page, dates without any measured value are left out |
| `overview` | Date, sleep score, readiness score and steps |
| `activity` | Date, steps, active and total calories in kcal, equivalent walking distance in km and activity score |
| `workouts` | Date, start, end, elapsed minutes, activity, intensity, source, kcal and km |
| `tags` | Start and end dates and times, tag name and collection. One row per name, including overlapping multi-day entries |

`export` defaults to CSV for the last 30 completed days. Choose `--last N` or a pair of
`--from` and `--to` dates. **Each export covers up to 366 days**, including both dates.
An explicit end date can include today and its partial readings.

For a longer history, export one calendar year at a time. When combining daily CSV files,
keep the header from the first file only. A tag that spans New Year appears in both files,
so count it only once.

Workouts and tags keep their original dates. Times use the configured time zone with a UTC offset.
The export includes a tag if its stored dates overlap the selected period. An end date
added to an older tag can take until the next day's first successful sync to appear.
For an earlier update, or a tag that started before `HISTORY_START_DATE`,
[backfill `enhanced_tag`](operations.md#historical-backfills) from the tag's start date.

Comments, custom workout labels and Oura identifiers are omitted. In CSV, a leading apostrophe
protects text starting with `=`, `+`, `-` or `@` from spreadsheet formula evaluation.

[Import CSV files in a spreadsheet](exports.md#open-a-csv-in-a-spreadsheet) with a decimal point
so distances and other measurements stay numeric.

## Check a script's exit status

| Code | Meaning |
| --- | --- |
| 0 | Command completed. Database queries allow empty data and partial status by default |
| 1 | `zip` could not read the selected data, cover the requested dates or write the output |
| 2 | Invalid command, date, range, format or time zone |
| 3 | The reader could not open or query the dashboard database |
| 4 | `status` needs attention, or `status --strict` found partial coverage |
| 5 | `gaps --fail-on-gaps` found at least one flagged day |
| 6 | `year` found no measured main sleep for the requested year, or there is no history |
| 7 | `year` could not read the viewer template. Update or rebuild Streamlit |

Docker can also fail before the reader starts. Use `docker compose ps` to check the services.
An importer run uses [its own exit codes](operations.md#cli-flags).

## Read the import status

On a first run, `./oura status` reports how many collections still have no completed
attempt. You may see last night's sleep while other collections are still loading.
If the number stops falling, run `make status` and check the ingestion service.
If the sensor imports finished without readings, open the Oura app to sync the ring
and check again after the next import.

Run `./oura status --json` to use these fields in a script. Add `--strict` to get exit code 4
for a partial result, including `waiting` during the first 48 hours without a sensor reading.

| Field | Meaning |
| --- | --- |
| `status` | `ok`, `partial` or `attention`. Only `attention` gives exit code 4 without `--strict`. |
| `problems` | Reasons for `attention`. Possible values are `no_successful_sync`, `import_late`, `import_in_future` and `ring_silent`. |
| `late_collections`, `future_collections` | Last success was over two hours ago or ahead of the database clock. Check the clock if a time is in the future. |
| `no_log`, `never_succeeded`, `failed_last_attempt` | Collections with no recorded attempt, attempts without a success, or a failed latest attempt. Check permissions and the importer logs. |
| `ring`, `last_ring_reading_at` | Sensor status and the most recent heart rate or battery sample time in UTC, or `null` before the first reading. |
| `latest_sleep_day` | Most recent main sleep date visible in the dashboard through today in your time zone, or `null` if none. |
| `sleep_view_pending` | At least one main sleep date, session ID or duration differs between imported and displayed nights through today. |

Nights can appear in `./oura today` before the other collections finish. A blank score may
still arrive. During the sleep import, `sleep_view_pending` can briefly be true. If it stays true after a sync,
check `docker compose logs ingestion` for a `sleep_primary` error or a lost database connection.
A disconnected importer may have been unable to record its failure in `sync_log`.
The [next import](operations.md#cli-flags)
tries to refresh the view. This check does not compare every reading within a night.

The ring state is `unknown` if either sensor import is missing, late, dated in the future or failing.
Otherwise it is `ok` with a reading in the last 48 hours. Before the first reading, the clock
starts at the first successful sensor import and the state can be `waiting`. After more than
48 hours without a reading, the state is `silent`. Open the Oura app and let the ring sync.
The importer can only read what reaches Oura.

For a sleep session, workout or tag that disappeared from Oura, use the separate [event check](reconciliation.md).
