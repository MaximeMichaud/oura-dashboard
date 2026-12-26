# Oura Dashboard

[![CI](https://github.com/MaximeMichaud/oura-dashboard/workflows/CI/badge.svg)](https://github.com/MaximeMichaud/oura-dashboard/actions?query=workflow%3ACI)

Unified dashboard for your [Oura Ring](https://ouraring.com) data - sleep, readiness, activity, stress, and more.

Built with **[Oura API v2](https://cloud.ouraring.com/v2/docs)**, **PostgreSQL 19**, **Grafana 13**, and a Python ingestion service (optional profile) that syncs automatically every 30 minutes.

## Stack

- **Oura API v2** - personal health data
- **PostgreSQL 19** - persistent storage (22 tables + 1 materialized view, auto-migrated)
- **Grafana 13** - 8 pre-provisioned dashboards (105 panels)
- **Streamlit** - interactive pages backed by PostgreSQL, the Oura API, or sample data
- **Python 3.15** - incremental ingestion, automatic retries, and targeted historical imports

## Prerequisites

- Docker Compose v2+
- Optional: an Oura Ring with data
- Optional: an Oura API connection. Existing legacy bearer tokens still work, and new connections should use OAuth.

## Quick Start

### 1. Clone and configure

```bash
git clone https://github.com/MaximeMichaud/oura-dashboard.git
cd oura-dashboard
cp .env.example .env
```

### 2. Start (simple mode, no token required)

```bash
docker compose up -d --build
```

Compose starts PostgreSQL, Grafana, and Streamlit. Both dashboards use PostgreSQL when it is available.
A new database is empty until you start ingestion in step 3.

To explore Streamlit with sample data alone, run the standalone image and open [the demo](http://localhost:8502).
This command leaves the database and your Oura account untouched.

```bash
docker build -t oura-demo ./streamlit
docker run --rm -p 127.0.0.1:8502:8501 oura-demo
```

### 3. Optional: connect Oura (real synced data)

Existing users can keep using `OURA_TOKEN` in `.env`. New Oura API connections should use OAuth.

Create an Oura API application at [cloud.ouraring.com/oauth/applications](https://cloud.ouraring.com/oauth/applications):

| Field | Suggested value |
|---|---|
| Display Name | `Oura Dashboard Local` |
| Description | `Personal local dashboard for my own Oura data.` |
| Contact Email | Your Oura email |
| Website | Your project or profile URL, for example this repository URL |
| Privacy Policy | Your project or profile URL |
| Terms of Service | Your project or profile URL |
| Redirect URIs | `http://localhost:8765/callback` |

Select the scopes the setup helper requests by default:

```text
personal daily heartrate tag workout session spo2 ring_configuration stress heart_health
```

The scopes you grant on the Oura application must include every scope the helper requests, otherwise authorization fails. To request fewer, set `OURA_OAUTH_SCOPES` to your reduced list and grant exactly those.

Then run the local OAuth setup helper from the repository root:

```bash
make oauth-setup
```

The helper prints an Oura authorization URL, waits on `http://localhost:8765/callback` (bound to localhost only), exchanges the callback code, tests the API, and writes OAuth values to `.env` without removing `OURA_TOKEN`.
If both are configured, ingestion tries the legacy token first and switches to OAuth after a 401.

New connections use [PKCE S256](https://cloud.ouraring.com/docs/authentication) and verify the callback
`state`. The client secret is still required. Existing connections need no new approval.

In standalone Streamlit, open **Connect your Oura Ring** and enter your client ID. Open the generated
URL in a second tab. After approval, copy the **entire callback URL**, including `code` and `state`,
even if the browser cannot reach localhost. Paste it back in the original Streamlit session. Enter the
client secret if the server has none configured. A code alone cannot identify the originating session.
If you reload the app, start again with the new authorization URL. Keep the callback URL private.

Oura refresh tokens are single-use. After the first automatic refresh, ingestion stores the replacement token encrypted
in PostgreSQL using `pgcrypto` and the OAuth client secret. Values in `.env` remain the bootstrap and recovery source;
rotated tokens are never written back to the repository or stored as plaintext in the database. In PostgreSQL mode,
ingestion is the only process allowed to rotate this token, preventing Streamlit from consuming the same token during a
temporary database outage.

If you are not using Docker for setup, install the ingestion dependencies first, then run the helper:

```bash
pip install -r ingestion/requirements.txt
PYTHONPATH=ingestion python -m oura_ingest.cli --oauth-setup
```

Start ingestion with:

```bash
docker compose --profile ingestion up -d --build
```

The ingestion service will start syncing your data immediately (full history from 2020 by default). Initial import can take several minutes for multi-year history.

### 4. Open dashboards

Navigate to [http://localhost:3000](http://localhost:3000) - no login required.
Streamlit is available at [http://localhost:8501](http://localhost:8501).

8 dashboards are available:

| Dashboard | Content |
|---|---|
| **Overview** | Sleep score, readiness, steps, stress, resilience, weekly trends, HRV vs readiness correlation |
| **Sleep** | Sleep phases at 30-second or five-minute resolution, overnight HR and HRV, optimal bedtime, trends |
| **Readiness** | Score, temperature, contributors |
| **Activity** | Steps, calories, MET, breakdown, target vs actual |
| **Body** | SpO2, stress vs recovery, resilience, cardiovascular age, pulse wave velocity (m/s), VO2 Max |
| **Heart Rate** | Heart rate samples, source distribution, and daily ranges |
| **Context** | Sessions, legacy and enhanced tags, and rest mode periods |
| **Ring** | Battery history, reading time and charging state, ring configuration, firmware, and a profile without email |

Sleep uses the longest measured `long_sleep` session on each Oura day. The session ID breaks ties.
The timeline falls back to five-minute phases if the finer series is missing, invalid, or too short
for the reported sleep duration and a usable fallback exists. HR and HRV keep their own sampling intervals.
Streamlit also shows the analysis version, reason, and low-battery alert when available.

On Body, Streamlit pairs each latest cardiovascular age and pulse wave velocity reading with its own
measurement date and Oura algorithm version. Diamonds mark the first observation of a different known
version in each trend. In Grafana, the timeline below those charts shows the version by day.
Gray marks a reading with an unknown version. Gaps indicate days with neither measurement.
If multiple documents for the same day disagree on a measurement, both import and direct API mode
leave that measurement blank. Other unambiguous readings are kept. The version is shown only when
the documents agree.
The optional Oura field `version` is stored as `daily_cardiovascular_age.algorithm_version`.
Existing rows start with a null version. A [historical backfill](#historical-backfills) of
`daily_cardiovascular_age` fills older versions when available and reconciles conflicting measurements.
Without a backfill, dates outside the sync overlap retain the last value written by older importers.

## Upgrade an existing installation

Fresh installations start on PostgreSQL 19. For an existing **PostgreSQL 18** installation,
keep the same Compose project, volume, database name and owner. Allow space for a second copy of
the cluster and stop any external writers.

Back up the database and configuration **before** updating the checkout, while PostgreSQL 18 is still running.
The archive holds your health history and `.env` holds your credentials, so keep both private and outside the repository.
Run the entire block in Bash. It stops on the first error, including an existing backup directory or scratch database.
It restores the dump into a new database and prints the number of nights and the first and last dates for comparison.

```bash
(
  set -eu
  umask 077
  mkdir -m 700 ../oura-backup
  cp .env ../oura-backup/
  docker compose --profile ingestion stop ingestion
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

After updating the checkout, run these commands before the first normal startup.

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

Check your history in both dashboards before resuming ingestion with
`docker compose --profile ingestion up -d --build`. For subsequent updates on 19 use `make migrate`.

**Rollback before resuming writes** uses the original data. Later writes and OAuth token rotations
on 19 will not be present on 18. Stop the stack and use the 18 override for all rollback commands.

```bash
docker compose --profile ingestion stop
docker compose -f docker-compose.yaml -f postgres/compose.pg18.yaml up -d --wait postgres
```

If a custom view blocks the upgrade, resolve that dependency on 18, stop it and retry
`make upgrade-postgres`. Keep both directories until you have verified the migration.
Never use `docker compose down -v` during an upgrade or rollback.

Compose also runs the migration before starting dependent services. The upgrade adds nullable columns and
rebuilds the old `sleep_primary` materialized view once. If custom objects depend on it, PostgreSQL rolls back
the schema transaction and lists the dependencies. Save their definitions and grants, remove only those
custom objects, rerun the migration, then recreate them.

Existing rows gain new measurements on their next sync. Use a [targeted backfill](#historical-backfills)
for data older than the overlap.

## Configuration

All settings are in `.env`:

| Variable | Default | Description |
|---|---|---|
| `OURA_TOKEN` | empty | Legacy Oura bearer token. Supported for existing users. |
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
| `GRAFANA_DB_PASSWORD` | `oura_grafana` | Password for Grafana's dedicated read-only PostgreSQL role |
| `POSTGRES_HOST` | `postgres` | PostgreSQL host (inside Docker network) |
| `POSTGRES_PORT` | `5432` | PostgreSQL port |
| `POSTGRES_DB` | `oura` | PostgreSQL database name |
| `POSTGRES_USER` | `oura` | PostgreSQL username |
| `POSTGRES_PASSWORD` | `oura` | PostgreSQL password |

## Makefile Commands

```bash
make up        # docker compose up -d --build (simple mode)
make up-full   # docker compose --profile ingestion up -d --build
make down      # docker compose down
make logs      # docker compose logs -f
make status    # show service status + last sync per endpoint
make psql      # open psql shell to the database
make upgrade-postgres  # offline PostgreSQL 18 to 19 upgrade, once per volume
make migrate   # apply the idempotent schema to an existing database volume
```

## Local tests

The Streamlit image builds Pillow from the [upstream fix for CVE-2026-137940](https://github.com/python-pillow/Pillow/commit/f1d7ae17507a9131ee5f7599dd045a6ef4d40e08).
The source archive is pinned by commit and SHA-256 until the fixed Pillow 13.1.0 wheels are available.
For a local installation outside Docker, install a C compiler and the JPEG and zlib development headers.
`make audit` checks the reported package versions against OSV. The Pillow development version alone
cannot identify the fix. The commit and archive checksum in `streamlit/requirements.txt` pin its source.
Renovate proposes a return to a stable wheel for review once a compatible release is available.

Run `make test` with the project dependencies installed. For the full suite, set `TEST_DATABASE_URL`
to a **disposable** PostgreSQL database initialized with `postgres/init.sql` and
`postgres/configure-grafana-role.sql`. Use the same `GRAFANA_DB_PASSWORD` when initializing the role and
running the tests. The tests write and delete rows. Without `TEST_DATABASE_URL`, database tests are skipped.

## UI Validation

The headless Playwright validators capture the provisioned dashboards and Streamlit pages at desktop and mobile
sizes. Screenshots are written under the system temporary directory (`TMPDIR` when set).

```bash
npm ci --prefix scripts
./scripts/node_modules/.bin/playwright install chromium
node scripts/validate-dashboards.mjs
node scripts/validate-streamlit.mjs
# With the standalone demo running on port 8502
STREAMLIT_URL=http://localhost:8502 node --test scripts/streamlit-navigation.test.mjs
```

## Dependency updates

Renovate checks for updates throughout the week. The [repository rules](renovate.json5) give routine
updates a three-day waiting period and allow new branches on Mondays from 00:00 to 06:00 UTC.
Renovate groups Docker images, Python packages, Playwright, GitHub Actions and pre-commit hooks separately.

The [default limit of two new pull requests per hour](https://docs.renovatebot.com/configuration-options/#prhourlylimit)
can delay a third group until the next run. If that run falls outside the Monday window, the group can wait
another week. The [Dependency Dashboard](https://github.com/MaximeMichaud/oura-dashboard/issues/66)
shows which updates are rate-limited or waiting for the next window.

Eligible minor and patch updates merge automatically once the required checks pass, even outside that window.
Major versions, other breaking updates and the [return to a Pillow wheel](#local-tests) wait for review.

A new PostgreSQL major version first needs approval in the Dependency Dashboard because existing volumes
need an [offline upgrade](#upgrade-an-existing-installation). Renovate keeps the PostgreSQL 18 and 19 images
for that upgrade and its rollback on their respective major versions.

Merged updates go to `main` and reach a tagged version with the next release.

## CLI Flags

Compose runs the ingestion CLI with the settings from `.env`:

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
`POSTGRES_HOST` at a reachable server.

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

Back up the database first. For an existing key, a backfill replaces the stored measurements with
the current API response. Optional fields that Oura no longer returns can become null.

Only one ingestion process can sync a database at a time. Wait for an active sync to finish before retrying.
With `--backfill-from`, exit status 0 means success, 1 means the run failed or was skipped, and 2 means invalid
arguments. Committed batches survive an interruption. Repeat the same command to update those rows and
finish the range. The cursor advances only after a successful import.

## API Endpoints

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

Oura features such as Lab Uploads, Locate, metabolic lab results, meals, and GPS routes are not exposed by a public
read endpoint in the [Oura V2 OpenAPI 1.44 schema](https://cloud.ouraring.com/v2/static/json/openapi-1.44.json).

## Troubleshooting

| Issue | Fix |
|---|---|
| Dashboard not updating | Wait for the next provisioning scan, refresh the page, then check `docker compose logs grafana` and `make status` |
| No real Oura data visible | Configure OAuth or an existing legacy token and start with `docker compose --profile ingestion up -d --build` |
| No OAuth token yet | Run `make oauth-setup`, then recreate ingestion with `docker compose --profile ingestion up -d` (a plain `restart` does not reload `.env`) |
| Legacy token expired | Use OAuth setup, or update `OURA_TOKEN` if you still have a valid legacy token, then `docker compose --profile ingestion up -d` |
| "No data" on panels | Check `make status` - if sync_log is empty, the initial import is still running |
| PostgreSQL connection refused | Wait for the healthcheck - Postgres can take a few seconds to start |
| Postgres container stays unhealthy after a major version bump | Follow the [PostgreSQL upgrade and rollback instructions](#upgrade-an-existing-installation) |
| Ingestion stuck | Check `docker compose logs ingestion` for error details |
| Nested `_stcore` 404s on Streamlit subpages | This is a [confirmed Streamlit multipage bug](https://github.com/streamlit/streamlit/issues/7074). Streamlit also calls the valid root endpoints; verify `/_stcore/health` returns HTTP 200. |

## Reset

```bash
docker compose down -v   # removes all data volumes
make up-full             # fresh start, re-imports from HISTORY_START_DATE
```
