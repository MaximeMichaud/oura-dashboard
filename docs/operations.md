# Operating Oura Dashboard

[Home](../README.md) · [Connect a ring](setup.md) · [Configuration](#configuration) · [Import history](#historical-backfills) · [Troubleshooting](#troubleshooting)

Run commands from the repository root. The personal stack stores data in Docker volumes.
The [test environment](../CONTRIBUTING.md#ui-validation) uses a separate Compose project.

For a routine backup, [run `make backup`](backup.md). It writes an unencrypted archive and report
outside the repository and tests a restore without interrupting imports. It excludes OAuth tokens.
For an upgrade, use the procedure below to preserve the authorization as well.

The default Grafana alert has no recipient. [Configure an optional webhook](alerts.md) to
receive notifications when the importer is late or both sensor streams have gone silent.
The [local CLI](cli.md) also checks imports on demand. For home automation,
[Home Assistant](home-assistant.md) can read one view with its own limited login.
Both dashboards are private interfaces. Grafana's anonymous viewers can also query the
data source, including tag comments and profile details. Keep it off public networks.

## Upgrade an existing installation

Start in the folder you use for `make status`. Check the running PostgreSQL version
and note the Compose project name printed by the second command.

```bash
docker compose exec -T postgres sh -c 'cat "$PGDATA/PG_VERSION"'
docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$(docker compose ps -q postgres)"
```

Keep the same Compose project, volume, database name and owner. Stop any external writers.
Both versions need a backup and room for a test restore. **PostgreSQL 18** also needs room for
a second copy of the cluster during the upgrade.

### Back up and test the restore

Leave PostgreSQL running in the original folder. The block below gives the importer up
to 90 seconds to finish saving a refreshed authorization, including on older releases.
If the importer is waiting for the database to come back, [let it recover first](#if-postgresql-disconnects-during-an-import).
The dump includes health history and encrypted OAuth state. Keep it and your `.env` private,
outside the repository.
Run the entire block in Bash. It stops on the first error, including an existing backup directory or scratch database.
It restores the dump into a new database and prints the number of nights and the first and last dates for comparison.

```bash
(
  set -eu
  umask 077
  mkdir -m 700 ../oura-backup
  cp .env ../oura-backup/
  docker compose ps -q postgres > ../oura-backup/postgres.id
  test -s ../oura-backup/postgres.id
  docker compose --profile ingestion stop --timeout 90 ingestion
  docker compose exec -T postgres sh -c 'pg_dump -Fc -U "$POSTGRES_USER" -d "$POSTGRES_DB"' > ../oura-backup/oura.dump
  docker compose exec -T postgres sh -c 'createdb -U "$POSTGRES_USER" oura_restore_check'
  docker compose exec -T postgres sh -c 'pg_restore --exit-on-error -U "$POSTGRES_USER" -d oura_restore_check' < ../oura-backup/oura.dump
  docker compose exec -T postgres sh -ec '
    sql="SELECT count(DISTINCT day), min(day), max(day) FROM sleep"
    source_stats=$(psql -XAt -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "$sql")
    restored_stats=$(psql -XAt -U "$POSTGRES_USER" -d oura_restore_check -c "$sql")
    printf "Source  %s\nRestore %s\n" "$source_stats" "$restored_stats"
    test "$source_stats" = "$restored_stats"
  '
  docker compose exec -T postgres sh -c 'dropdb -U "$POSTGRES_USER" oura_restore_check'
)
```

Proceed only if the block succeeds and both summaries match your history. If a step fails, keep the backup
and inspect any existing `oura_restore_check` database before retrying with a fresh backup directory.

### Update the code and check the database

Keep the importer stopped. Work inside a private parent folder. The commands
below set permissions only while downloading or extracting the public code so
[containers can read it](setup.md#checkout-permissions). Keep `.env` and the
backup readable only by you.

* **Git.** In the original folder, run `git status --short --branch`. On a clean
  `main` tracking this repository, run `(umask 022 && git pull --ff-only)`.
  If you installed a release, switch to the desired release tag instead.
  Keep your `.env` and any local Compose overrides.
* **Source ZIP.** Download the [application ZIP](https://github.com/MaximeMichaud/oura-dashboard/archive/refs/heads/main.zip).
  From the parent folder, run `(umask 022 && unzip oura-dashboard-main.zip)`.
  If the destination already exists, use a fresh directory with `unzip -d` to
  keep both copies. Copy your private `.env` and any local overrides to the new
  folder. In the new `.env`, set `COMPOSE_PROJECT_NAME` to the project name you
  noted above. A different folder name can otherwise select an empty database.
  Open a terminal in the new folder.

Run this check before starting any services. Both folders should refer to the
same running PostgreSQL container. Adjust the path if you moved the backup.

```bash
(
  set -eu
  old=$(cat ../oura-backup/postgres.id)
  current=$(docker compose ps -q postgres)
  if [ -z "$old" ] || [ "$old" != "$current" ]; then
    echo "Stop here. Check the Compose project and the original PostgreSQL container." >&2
    exit 1
  fi
  echo "Same PostgreSQL container."
)
```

If the check fails, return to the original folder and verify the project name, Docker
context and running container. Leave the importer off until you find your history.
If you use [published images](setup.md#use-published-images), select the matching tag
and pull both images. Follow the section for the PostgreSQL version you checked above.

After restarting, reload any open Grafana and Streamlit tabs. Grafana can keep the previous
menus until you reload. In Streamlit, check **Time Range** again and recreate any downloads.
A button left open before the restart can still point to an expired file.

### Already on PostgreSQL 19

Compose applies the schema changes when it starts the dashboards.

```bash
docker compose --profile ingestion stop
docker compose up -d --build --wait grafana streamlit
make status
```

If `make status` unexpectedly shows `(0 rows)`, check the project name and
`POSTGRES_DB` before continuing. Check your history in both dashboards.
Run `make up-full` to resume automatic imports.
If the code and images are already up to date and only the schema needs to be reapplied,
use `make migrate`.

To recover the pre-upgrade data, [restore into a second database](backup.md#restore-into-a-new-database)
using `../oura-backup/oura.dump`. Keep the original database until you have verified the copy.

### Moving from PostgreSQL 18 to 19

```bash
docker compose --profile ingestion stop
make upgrade-postgres
docker compose up -d --build --wait grafana streamlit
make status
```

The offline helper uses [pg_upgrade](https://www.postgresql.org/docs/19/pgupgrade.html) in copy mode
with the official Alpine images. It uses the PostgreSQL service's mounted volume, preserves
`18/docker`, and only publishes `19/docker` once the schema and statistics are ready.
It refuses a running stack or a nonempty destination. External tablespaces, custom WAL locations,
other image families and nonstandard layouts require a manual migration. If you pin images in
an override, update both `postgres` and `migrate` to the matching major version.

Check your history in both dashboards before running `make up-full` to resume automatic imports.

**Rollback before resuming writes** uses the original data. Later writes and OAuth token rotations
on 19 will not be present on 18. Stop the stack and use the 18 override for all rollback commands.

```bash
docker compose --profile ingestion stop
docker compose -f docker-compose.yaml -f postgres/compose.pg18.yaml up -d --wait postgres
```

If a custom view blocks the upgrade, resolve that dependency on 18, stop it and retry
`make upgrade-postgres`. Keep both directories until you have verified the migration.
Never use `docker compose down -v` during an upgrade or rollback.

### What changes in the database

The upgrade adds nullable columns and
rebuilds the old `sleep_primary` materialized view once. If custom objects depend on it, PostgreSQL rolls back
the schema transaction and lists the dependencies. Save their definitions and grants, remove only those
custom objects, rerun the migration, then recreate them.

The rebuilt view picks the longest measured `long_sleep` session on each Oura date. Sessions without a
duration come last and the lowest ID breaks ties. On an older installation this can change which session
supplies the displayed duration or HRV. All original sessions stay in the `sleep` table.

Existing rows gain new measurements on their next sync. Use a [targeted backfill](#historical-backfills)
for data older than the overlap.

## Configuration

Compose reads these settings from `.env`. If you run Python directly,
[export the same time zone](#cli-flags) as the Docker service.

| Variable | Default | Description |
|---|---|---|
| `OURA_TOKEN` | empty | Legacy bearer token compatibility. Leave empty for new OAuth connections. |
| `OURA_CLIENT_ID` | empty | OAuth application client ID. |
| `OURA_CLIENT_SECRET` | empty | OAuth application client secret. |
| `OURA_REFRESH_TOKEN` | empty | OAuth refresh token generated by `--oauth-setup`. |
| `OURA_ACCESS_TOKEN` | empty | Optional cached OAuth access token. |
| `OURA_ACCESS_TOKEN_EXPIRES_AT` | empty | Optional access token expiry as Unix epoch seconds. |
| `OURA_REDIRECT_URI` | `http://localhost:8765/callback` | OAuth redirect URI registered in the Oura application. |
| `OURA_OAUTH_SCOPES` | see `.env.example` | OAuth scopes requested by the local setup helper. |
| `HISTORY_START_DATE` | `2020-01-01` | Start date for initial import |
| `USER_TIMEZONE` | `America/Toronto` | Local timezone used for API date boundaries and Streamlit ranges |
| `SYNC_INTERVAL_MINUTES` | `30` | Sync frequency |
| `OVERLAP_DAYS` | `8` | Days of overlap for incremental sync, covering Ring 4 and Gen3 offline storage |
| `TIMESERIES_HISTORY_DAYS` | `90` | Initial history imported for heart rate and battery time series |
| `LOG_LEVEL` | `INFO` | Python logging level |
| `BIND_ADDRESS` | `127.0.0.1` | Host interface used by Grafana and Streamlit |
| `GRAFANA_PORT` | `3000` | Grafana port |
| `STREAMLIT_PORT` | `8501` | Streamlit port |
| `GF_ADMIN_USER` | `admin` | Grafana admin username |
| `GF_ADMIN_PASSWORD` | `admin` | Grafana admin password |
| `GRAFANA_DB_PASSWORD` | `oura_grafana` | Password for the read-only `oura_grafana` role shared by Streamlit and Grafana |
| `POSTGRES_HOST` | `postgres` | PostgreSQL host (inside Docker network) |
| `POSTGRES_PORT` | `5432` | PostgreSQL port |
| `POSTGRES_DB` | `oura` | PostgreSQL database name |
| `POSTGRES_USER` | `oura` | PostgreSQL username |
| `POSTGRES_PASSWORD` | `oura` | Database owner password for setup, migrations and the importer |

### Changing the time zone

If you move west, `USER_TIMEZONE` can put you a calendar day behind a previous import.
The next incremental sync counts the overlap back from the earlier date and still includes
today. In `make status`, `last_sync_date` and `record_count` stay together at the furthest
date reached. A successful import updates `last_success_at` and clears the error immediately.
Grafana labels the date **Imported through** and shows the time of the last successful
import in the dashboard time zone.

## Makefile Commands

```bash
make demo      # local synthetic Streamlit and Grafana demo
make demo-down # remove the disposable demo only
make up        # docker compose up -d --build (simple mode)
make up-full   # docker compose --profile ingestion up -d --build
make down      # stop the dashboards, importer and database, keeping their volumes
make logs      # follow logs from all running services, including the importer
make status    # show service status + last sync per endpoint
make backup    # save history and verify a restore on a separate database
make psql      # open psql shell to the database
make upgrade-postgres  # offline PostgreSQL 18 to 19 upgrade, once per volume
make migrate   # apply the idempotent schema to an existing database volume
```

To pause an installation started by `make setup`, run `make down`. To resume automatic
imports, run `make up-full` in the same folder. Check `make status` after startup.
If you use Compose directly, include `--profile ingestion` with `down` and `logs` so
the importer is included even when the profile was enabled only at startup.

Allow up to 90 seconds for the importer to stop. It may need to finish a request and
store a replacement OAuth token. Forcing it to stop during that exchange can leave
you with a used token. If the next start reports an invalid token, [authorize Oura again](setup.md#authorize-oura).

## CLI Flags

For read-only queries, use [`./oura`](cli.md) in the running stack. It can list gaps,
compare finished periods and export CSV or JSON without a request to Oura.

For imports and [checking for moved or missing events](reconciliation.md), Compose runs
the ingestion CLI with the settings from `.env`. An invalid option exits with status 2.
`--once` returns 0 only after every requested collection completes. For `sleep`, this also
requires the main-night view to refresh. In a full import, committed nights become visible
as soon as the sleep collection refreshes the view. Other collections can still be running.
If this refresh fails, the importer tries again at the end. Sessions stay in the database
even if the view is still behind. A later sync can refresh it. An error or a skipped run
returns 1. The scheduled service keeps its normal retry cycle.

To stop a manual import or check, press Ctrl+C once. The importer lets an active request,
OAuth token replacement or database write finish before it stops. It can save records
from a page already received. An interrupted command exits with status 1. A check prints
no partial counts. Run the same command again to finish.

```bash
# List all available endpoints
docker compose --profile ingestion run --rm --no-deps ingestion python -m oura_ingest.cli --list-endpoints

# Sync once and exit (no scheduler)
docker compose --profile ingestion run --rm ingestion python -m oura_ingest.cli --once

# Sync a specific endpoint only
docker compose --profile ingestion run --rm ingestion python -m oura_ingest.cli --once --endpoint daily_sleep
```

Without Docker, install `ingestion/requirements.txt` and run `PYTHONPATH=ingestion python -m oura_ingest.cli`
from the repository root. This form does not load `.env`. Export the variables you need and point
`POSTGRES_HOST` at a reachable server. Set `USER_TIMEZONE` explicitly, for example
`export USER_TIMEZONE=America/Toronto`. Without it, Python uses UTC and Compose defaults to
Toronto. Switching time zones can change the last date requested near midnight.

### Manual sleep imports

For a manual `--once` run that includes `daily_sleep`, look for a summary at log level `INFO` after the
row count. A [historical backfill](#historical-backfills) of `daily_sleep` reports the same totals.

```text
[daily_sleep] Days: 1 added, 1 changed, 6 unchanged
```

`Upserted` counts rows. The summary counts distinct dates received during this run. A date repeated
across pages counts once, according to the final stored values. Only changes in the stored readings count.
Dates absent from the API response are outside this comparison.

Routine imports and historical backfills both replace stored measurements for keys Oura
returns. An omitted optional field can become empty. If Oura sends two versions of a
`daily_sleep` score for one date, the last one received wins.

By default, a sync starts eight days before the last successful date and reads through today.
If the last sync finished today, that covers nine dates. An older correction needs a
[backfill](#historical-backfills). The `Sync gap` warning counts only the days since the last
successful date and appears when more than three have passed.

If a sleep session has an invalid date, identifier, type or efficiency, the importer
skips that session and saves the valid ones. The same rule applies to a supplied bedtime or
wake time without a valid UTC offset. An omitted time can stay empty.
The run still reports an error and keeps
the previous sync date so the next attempt can pick up the corrected session.

An interrupted run can report `Incomplete import, days saved` for the batches that reached the database.
Check the errors around that line before retrying. The scheduled service and runs skipped because another import
holds the lock omit this summary. With `LOG_LEVEL=WARNING`, the normal summary is hidden.

### Historical backfills

Run one dated endpoint at a time. Choose a start date that covers the missing history.

```bash
docker compose --profile ingestion run --rm ingestion \
  python -m oura_ingest.cli --once --endpoint sleep --backfill-from 2025-01-01
```

Use `daily_cardiovascular_age` for pulse wave velocity and its algorithm version, `heartrate` for heart rate samples, or
`ring_battery_level` for battery history. A backfill reads through today in `USER_TIMEZONE`.
It starts at the earlier of the requested date and the normal incremental start so that pending days
are included. The configured history and overlap stay unchanged.

Back up the database first. A backfill can replace existing values with empty fields,
just like [an ordinary import](#manual-sleep-imports).
If a corrected night still looks too long, [check which sleep sessions Oura still returns](reconciliation.md#check-a-night-that-looks-too-long).

Only one ingestion process can sync a database at a time. Wait for an active sync to finish before retrying.
Backfills use the same exit codes as any other `--once` run. An empty response can still be successful.
Use at most one `--endpoint` per command. Committed batches survive an interruption. Repeat the same command to update those rows and
finish the range. The cursor advances only after a successful import.

### If PostgreSQL disconnects during an import

The importer writes each batch on the PostgreSQL session that holds the import lock.
If that session disappears, the run stops. The old process cannot resume writing
measurements on a new connection after another importer takes over. Already committed
batches stay in the database. The next successful import also refreshes the main nights.

The importer allows five seconds to connect and up to 20 seconds per database operation
on an established connection. These limits apply separately to each attempt. After
a database failure the service tries again at its next scheduled run. If the service
was refreshing its OAuth token, [let it save the replacement](setup.md#authorize-oura)
before starting a manual import or checking for missing events. Otherwise, restore
PostgreSQL and repeat the command.

Keep container logs private. The importer sends SQL and its values separately and
disables logging of error parameters on its connections. With the default Compose role
it also suppresses rejected row details in the PostgreSQL log. A restricted database
role may lack permission to change those settings. Older logs, other clients and
custom database logging can still contain private data.

### Five-minute activity

Open **Activity** → **Explore 5-minute activity**. Select a date to see up to seven days of
movement and the start, end and duration of each block on the selected day. The axis counts
elapsed time since the first interval. Hover or tap for local times when available.
Hatching indicates time without the ring. **Data unavailable** means Oura did not supply a
usable series for that date. Rows keep their Oura dates. For example, an interval from
November 2, 2026 at 04:00 in Paris starts on November 1 at 22:00 in Toronto. If you select Toronto,
the table and chart show the local date next to the time.

In Streamlit under **Workouts**, start and end times use the selected time zone and include the UTC offset.
The chart and **Compare with the following night** count overlapping minutes once within each
Oura day. Two sessions from 09:00 to 10:00 and 09:45 to 10:15 give 75 minutes. An incomplete
or reversed interval leaves the day's duration blank. The comparison uses the main sleep
dated the next calendar day, even when a workout crossed midnight. Today's workouts show
**Not yet**. If all selected workouts are from today, the comparison skips the sleep lookup. The
[terminal export](cli.md) keeps each workout and its own duration on a separate row.

Compose adds `class_5_min` and `activity_start` to `daily_activity` on startup.
The usual sync fills recent dates when Oura provides the series. Older totals remain usable.
To fetch older intervals, follow the [backfill precautions](#historical-backfills) and use
`--endpoint daily_activity` with your chosen start date. This replaces the whole daily record
with the current API response. No extra OAuth scope is needed.

## API Endpoints

The dashboard and importer include both requested dates. Oura's `sleep`, `daily_activity` and `workout`
collections can exclude the end date, so both clients request the following day as the upper bound.
Workout requests also cover one extra day on either side to account for UTC midnight. Both clients then
keep only rows whose Oura `day` is in the selected period, including on later pages of results.
The importer still advances its cursor through today. No manual backfill is needed for the latest night.

| Oura API Endpoint | PostgreSQL Table | Primary Key |
|---|---|---|
| `sleep` | `sleep` | `id` (UUID) |
| `daily_sleep` | `daily_sleep` | `day` |
| `daily_readiness` | `daily_readiness` | `day` |
| `daily_activity` | `daily_activity` | `day` |
| `daily_spo2` | `daily_spo2` | `day` |
| `daily_stress` | `daily_stress` | `day` |
| `daily_resilience` | `daily_resilience` | `day` |
| `daily_cardiovascular_age` | `daily_cardiovascular_age` | `day` |
| `vO2_max` | `daily_vo2_max` | `day` |
| `workout` | `workout` | `id` |
| `sleep_time` | `sleep_time` | `id` |
| `heartrate` | `heartrate` | `timestamp` |
| `ring_battery_level` | `ring_battery_level` | `timestamp` |
| `ring_configuration` | `ring_configuration` | `id` |
| `session` | `session` | `id` |
| `tag` | `tag` | `id` |
| `enhanced_tag` | `enhanced_tag` | `id` |
| `rest_mode_period` | `rest_mode_period` | `id` |
| `personal_info` | `personal_info` | `id` |

Heart rate and battery imports are split into requests of at most 30 days, as required by the Oura API. The initial
depth defaults to 90 days and remains configurable. `personal_info` deliberately excludes the email field.
`rest_mode_period` is fully refetched on every sync so an open period can receive its eventual end date.

A multi-day tag can start weeks before you set its end date. The first successful
`enhanced_tag` import each new local day checks back to `HISTORY_START_DATE` as well
as the normal overlap. Later imports that day use the normal overlap. For a tag that
started before your configured history, or to bring in a change immediately, run a
[backfill](#historical-backfills) from its start date. This updates entries Oura
returns. It does not delete stored tags that Oura no longer returns.

Oura features such as Lab Uploads, Locate, metabolic lab results, meals, and GPS routes are not exposed by a public
read endpoint in the [Oura V2 OpenAPI 1.44 schema](https://cloud.ouraring.com/v2/static/json/openapi-1.44.json).

## Use an existing Grafana instance

Already running a private Grafana server? Bring over one view or all eight. The panels
query the same PostgreSQL history as this project's importer. You need a
[working import](setup.md#check-your-first-import) with the [current schema](#upgrade-an-existing-installation).
Opening a ZIP in your browser or selecting CSVs in Streamlit leaves the database untouched.
If port 3000 is taken, [choose a free port](setup.md#guided-setup) for the bundled Grafana.

**Use an organization where everyone can see your Oura history.**
[Grafana viewers can query the data source](https://grafana.com/docs/grafana/latest/setup-grafana/configure-security/)
beyond the panels you import. That can include profile details and tag comments.
A dashboard folder alone does not restrict these queries.

### Choose the database

In your own Grafana, add a [PostgreSQL data source](https://grafana.com/docs/grafana/latest/datasources/postgres/configure/)
or reuse one that connects to the same database with the read-only account below.
You can keep your default data source and give this one any name.

| Setting | Value |
| --- | --- |
| Host URL for Grafana running directly on the Docker host | `127.0.0.1:5432`, replacing `5432` with `POSTGRES_PORT` from your `.env` |
| Database | `POSTGRES_DB` from `.env` (default `oura`) |
| Username | `oura_grafana` |
| Password | The value of `GRAFANA_DB_PASSWORD` from `.env` |

In a Grafana container, `127.0.0.1` points to Grafana itself. If both containers
already share a trusted private Docker network, use the PostgreSQL container's unique
network alias and the internal port `5432`. Keep the host port bound to loopback.
The bundled PostgreSQL server has TLS off. Use **disable** for a local, private connection
only. Choose **Save & test** before importing.

### Import the dashboard files

1. From the project directory, use Python 3.10 or newer to write eight JSON files to a
   **new** directory. The command reads the local dashboard definitions. It does not
   connect to Grafana or PostgreSQL, read `.env` or include any readings.

   ```bash
   python3 scripts/export_grafana.py ~/oura-grafana
   ```

2. In your own Grafana, choose [**Dashboards → New → Import dashboard**](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/import-dashboards/).
   Upload `01-overview.json` from the new directory. For **DS_OURA**, select the PostgreSQL
   source you tested. Choose **Import**. If you see a conflict, check the existing dashboard
   before replacing it.
3. Import `02-sleep.json` with the same source. Open **Sleep** from Overview and pick a
   night you recognize. The **Night** list and charts should use your own history.
   Import the remaining files individually as needed.

Keep the supplied UIDs for the **Overview** and **Sleep** shortcuts. **All dashboards**
lists views tagged `oura`. Your next sync updates the readings automatically.
[Alerts](alerts.md) are separate.

### Update an imported dashboard

To pick up a new layout or query, export the files from the newer checkout to a fresh
directory. Before choosing **Import (Overwrite)** in Grafana, check two things.

* **Custom panels.** Export your current dashboard as JSON or save a copy with a new name
  and UID. Overwriting replaces the current version, including edits you saved in Grafana.
* **Folder.** Select the dashboard’s current folder again and choose the same PostgreSQL
  source. Grafana can default to the root folder, which may change who can see the dashboard.

After importing, check the folder and open a night you know. If you overwrote a change,
[restore an earlier version](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/manage-version-history/)
and check the folder separately.

## How to read the dashboards

In Grafana, **All dashboards** lists the other seven views. The steps charts in Overview and
Activity show up to 30 calendar dates. The short readiness trend shows up to seven. Both windows
include the end date in the dashboard's time zone. Today's reading can still change. A shorter
absolute date range limits these charts to the dates you select.

In **Overview**, **Readiness**, **Activity** and **Body**, check the date next to
the reading. The dated cards show the latest available measurement through the
end of the range. A reading can predate the selected range or come from a different day
than its neighbor. **Best VO₂ Max** shows the highest value through the end date.
If several dates tie, it shows the most recent one.

Point to a daily reading for its Oura date. The tick marks on the axis are
guides. Use the dashboard's time picker to zoom in on bars or a scatter plot.
If a date at either end of the range is missing or unexpected, check that the
browser and PostgreSQL have current time zone data. Different rules can put the
same instant on different days. Selecting UTC in Grafana lets you check a range
without a change of offset.

When a series has a gap
between readings, the chart shows those readings as separate dots for that range.
Other series in the same chart can still have a line. The seven-day averages
for HRV, sleep latency and readiness use available readings on that date and
the previous six calendar dates. The calculation can include dates before the
selected range. A missing daily record leaves a gap in the average too.

Oura's daily summaries cover whole days. If your range starts at noon, the first bar can
still include that morning's steps. **Daily Heart Rate Range** uses only samples within the
selected hours, so its first and last days can be partial.

In **Heart Rate by Source**, each dot is the average for one source in a 15-minute interval.
Hover over a dot for its first sample time and UTC offset. In **Ring**, battery dots mark
individual readings. **Charging Samples** gives the full timestamp, including the offset
when clocks go back. On a small screen, narrow the date range to separate nearby points.

In **Overview**, **Weekly Trends** labels each week with its Monday and the number of days
that contributed to the average. If you select only January 1, 2027, a measured day appears
under `2026-12-28 · 1/7`. A week without readings leaves a gap. **Steps per Day** excludes
today, and **Weekly HRV** counts only positive readings.

In **Activity**, if a date has no visible bar, hover over it. A measured zero appears
as 0. Missing values stay blank. On a phone, shorten the range if several dates share a pixel.

**Recent Workouts** keeps the Oura day and shows the local date beside any
start or end time that falls on a different date. Unnamed workouts count as **Unknown**.
**Workout Time** counts overlapping minutes once per Oura day, just like Streamlit. A missing
or reversed interval leaves that day's duration blank. A missing calorie reading leaves the
day's workout calories blank. Each workout still has its own row in the table.

**Activity Mix** needs all five durations and a positive total to show percentages. If it
shows **No data**, check **Latest Activity Breakdown** for the available hours.
Time without the ring is excluded from the mix. In **Distance and Steps**, read walking
distance and its target on the left axis and steps on the right.

In **Context**, **Sessions in range** lists all sessions. Missing or reversed times leave
the duration blank. **Rest Mode History** counts the days inside the selected dates. Its
start and end dates and episode count describe the full rest period.

Sleep uses the longest measured `long_sleep` session on each Oura day. The session ID breaks ties.
The timeline includes awake stages at both ends of the night. HR and HRV keep their own sampling
intervals. [Check a reading in Streamlit](exports.md#check-a-nighttime-reading) for its exact time and stage.

Streamlit and Grafana choose between 30-second and five-minute stages. They ignore invalid sequences
and those with no sleep. They first prefer a sequence that covers the reported time asleep, counting
only deep, light and REM stages, then one that reaches the end of the session. Both checks allow
five minutes for rounding. When both sequences qualify, the finer one wins. Neither chart extends
stages past the recorded end of the session. On an existing PostgreSQL 19 installation, run
`make migrate` after updating to apply the same rules to Grafana.

Choose a **Night** to see its stages. Relative ranges such as **Yesterday** and **Previous month**
fit the timeline to that night's stages, with ten minutes of padding at either end when possible.
Dragging across the timeline changes the time range for the entire dashboard and can change
the selected night. To restore the full night, choose a relative range and select the night again.
If stages are unavailable, the heart rate and HRV charts can still show samples between
the recorded bedtime and wake-up. The bedtime advice cards show the latest recommendation
through the end of the dashboard range and the date Oura issued it.

Sleep stage percentages use the sum of deep, light, REM and awake time. If any
duration is missing or the sum is zero, **Sleep Phases Stacked %** leaves a gap.
Check **Sleep Stages (h)** in Overview or Streamlit for individual durations.
Streamlit also shows the analysis version, reason, and low-battery alert when available.

In **Body**, check the dates on the stress cards. The latest summary, stress duration
and recovery duration can come from three different days. An unavailable duration in
**Stress vs Recovery** appears as `N/A`. A recorded zero appears as `00:00:00`.

The breathing disturbance index uses Oura's 0 to 100 scale. [VO₂ max](https://support.ouraring.com/hc/en-us/articles/28336620578835-Cardio-Capacity-VO2-Max)
is measured in mL/kg/min. A blank day in the resilience timeline means there is no level for that day.

Streamlit pairs each latest cardiovascular age and pulse wave velocity reading with its own
measurement date and Oura algorithm version. A diamond marks the first reading with a different known
version for that measurement. The previous known version can predate the chart. Missing readings
make the exact change date uncertain. In Grafana, the timeline below those charts shows the version by day.
Gray marks a reading with an unknown version. Gaps indicate days with neither measurement.
If multiple documents for the same day disagree on a measurement, both import and direct API mode
leave that measurement blank. Other unambiguous readings are kept. The version is shown only when
the documents agree.
The optional Oura field `version` is stored as `daily_cardiovascular_age.algorithm_version`.
Existing rows start with a null version. A [historical backfill](#historical-backfills) of
`daily_cardiovascular_age` fills older versions when available and reconciles conflicting measurements.
Without a backfill, dates outside the sync overlap retain the last value written by older importers.

## Troubleshooting

| Issue | Fix |
|---|---|
| Docker says `all predefined address pools have been fully subnetted` | [Choose a subnet for this project](setup.md#docker-address-pools) and resume setup with the existing `.env`. |
| Dashboard not updating | Wait for the next provisioning scan, refresh the page, then check `docker compose logs grafana` and `make status` |
| No imports recorded yet | [Authorize Oura](setup.md#authorize-oura) and start with `docker compose --profile ingestion up -d --build`. Check `make status` for the first sync. |
| Database unavailable | Check `docker compose ps` and database settings. Choose **Try again** when PostgreSQL is healthy. Streamlit keeps the same data source. |
| No OAuth token yet | Run `make oauth-setup`, then recreate ingestion with `docker compose --profile ingestion up -d` (a plain `restart` does not reload `.env`) |
| Legacy token expired | Run `make oauth-setup`, remove the invalid legacy value from `.env`, then run `docker compose --profile ingestion up -d`. |
| "No data" on panels | Run `make status`. Check that `ingestion` is running. An empty `sync_log` can also mean the importer never started. [Check the first import](setup.md#check-your-first-import). |
| PostgreSQL connection refused | Wait for the healthcheck - Postgres can take a few seconds to start |
| Postgres container stays unhealthy after a major version bump | Follow the [PostgreSQL upgrade and rollback instructions](#upgrade-an-existing-installation) |
| Ingestion stuck | Check `docker compose logs ingestion` for error details |
| Nested `_stcore` 404s on Streamlit subpages | This is a [confirmed Streamlit multipage bug](https://github.com/streamlit/streamlit/issues/7074). Streamlit also calls the valid root endpoints. Verify `/_stcore/health` returns HTTP 200. |

## Reset

To stop the stack and **keep your data**, use `make down`. To remove the sample installation,
use `make demo-down`.

**The command below deletes the personal database, its OAuth state and Grafana's volume.**
[Back up and test the restore](#back-up-and-test-the-restore) first.
Keep the existing `.env` private.

```bash
docker compose --profile ingestion down -v
```

For a fresh OAuth installation, [authorize Oura again](setup.md#authorize-oura) with
`make oauth-setup` before running `make up-full`. The original refresh token in `.env`
may have been used already. Daily collections start at `HISTORY_START_DATE`. Heart rate and
battery history start on that date or `TIMESERIES_HISTORY_DAYS` ago, whichever is later.
