# Connect your Oura Ring

[Back to the dashboard](../README.md) · [Operations](operations.md) · [Connect for one session](#standalone-streamlit)

Use this guide for a **new personal installation**. If you already have data, read the
[upgrade and backup procedure](operations.md#upgrade-an-existing-installation) before updating the checkout.

**Already have your Oura ZIP?** [Open your sleep year](sleep-year.md) in a browser without
installing anything. The ZIP stays on your device. Live data and automatic sync require
a separate [Oura authorization](#authorize-oura).

## Host the empty viewer

One HTML file is enough for your own web server. It includes the viewer, charts, styles
and license. This option works with files you open in your browser. For background sync
and Grafana, use [guided setup](#guided-setup).

* For a fixed version, download [the empty v0.6.0 viewer](https://github.com/MaximeMichaud/oura-dashboard/releases/download/v0.6.0/oura-sleep-viewer.html)
  and name it `index.html`. For the [current version](https://maximemichaud.github.io/oura-dashboard/),
  choose **Save offline HTML** before opening your data.
* For the version in your checkout, run the following commands at the root of this Git repository
  on Linux or macOS. They create a new folder and copy just the committed viewer. Use a new
  folder name if you already have one at this path.

```bash
mkdir "$HOME/oura-viewer" &&
  git show HEAD:streamlit/year/index.html > "$HOME/oura-viewer/index.html"
```

Serve **only that empty file** as HTML from a directory on a web server you control,
for example at `/oura/index.html`. Keep your working directory, personal reports and
Oura downloads outside the site. Serve the file unchanged over HTTPS. Rewriting the
embedded script can prevent it from running.

To check the copy, load the page in a new tab. You should see **Open my export** (or its translation) with
no personal readings. Disconnect from the network and open your export. Calculations
and file downloads work in the tab. The host can log the page request. Help links and
the link you can copy to recommend the tool still point at public sites.

Replace the empty page to update it. With the current viewer from `main`, you can
[open a v0.5.0 report](sleep-year.md#work-offline) without publishing it.

## Guided setup

[Compare Docker and file options](https://maximemichaud.github.io/oura-dashboard/self-host-oura-dashboard/)
if you are choosing between automatic sync, a single session and the empty viewer.

Use this option for a new Linux or macOS installation with Python 3.10 or newer, Make and
Docker Compose v2. Run setup on the computer with the Docker engine. Open the consent link
there or [use SSH from your laptop](#run-on-a-home-server-over-ssh) for a headless server.
The [Oura API](https://support.ouraring.com/hc/en-us/articles/4415266939155-The-Oura-API)
requires an active Oura Membership for Gen3 and later.

You can [install from a source ZIP](#install-from-a-source-zip) or use Git to get the current
version from `main`. For a specific release, use its **Source code (zip)** from
[Releases](https://github.com/MaximeMichaud/oura-dashboard/releases) or replace the clone command
below with `git clone --branch v0.6.0 https://github.com/MaximeMichaud/oura-dashboard.git` for 0.6.0.

```bash
git clone https://github.com/MaximeMichaud/oura-dashboard.git
cd oura-dashboard
make setup
```

### Finish setup

1. Confirm or enter your time zone. If a dashboard or database port is occupied, choose an
   available port. Keep port 8765 free for the Oura callback.
2. Review the addresses. Answer `y` to create `.env`. The helper generates separate passwords
   for PostgreSQL, the dashboard reader and Grafana administration. Keep the file private.
3. [Register an Oura app](#authorize-oura) with the redirect URI and scopes printed in the terminal.
   Enter the client ID and secret and approve the request in your browser.
4. The helper builds and starts the stack. Open the two addresses it prints. The dashboards
   can be ready before the first import finishes. Check progress with `./oura status`.

**If interrupted**, keep `.env`. If authorization did not finish, run `make oauth-setup`.
After authorization, run `make up-full`, then `make status`. Changing a database password in
a new file cannot change the password of an existing PostgreSQL volume.
If Docker ran out of [network addresses](#docker-address-pools), choose a subnet before retrying.

The helper stops when it finds an existing `.env`, containers or volumes belonging to this project.
Restore the original settings for that installation or follow the [upgrade guide](operations.md#upgrade-an-existing-installation).
For another instance, use a different folder name. The manual option below also works without
Python on the host and lets you [use prebuilt images](#use-published-images).

### Run on a home server over SSH

If Docker runs on a headless Linux server, you can authorize Oura from your laptop.
Run setup **on the server**, where it can use the local Docker engine. The browser opens
the Oura consent page on your laptop. SSH carries the return to the waiting setup helper
and lets you view the dashboards without publishing them on your LAN.

Use two personal machines you trust. Anyone who can open the dashboard ports can read your
health data. Keep `BIND_ADDRESS=127.0.0.1` on the server. Use
[Docker Engine 28 or newer](https://docs.docker.com/engine/network/port-publishing/).
You need an existing SSH login that allows [local forwarding](https://man.openbsd.org/ssh.1#L).
Replace `home` below with the same destination you normally use to log in.

1. In a terminal on your **laptop**, start the tunnel. Leave this terminal open. No shell prompt
   appears on success.

   ```bash
   ssh -N -o ExitOnForwardFailure=yes \
     -L 127.0.0.1:8765:127.0.0.1:8765 \
     -L 127.0.0.1:8501:127.0.0.1:8501 \
     -L 127.0.0.1:3000:127.0.0.1:3000 home
   ```

2. In a second terminal, log in to the **server** with `ssh home`. Run the
   [guided setup commands](#guided-setup) there. Choose your own time zone even if the server
   uses UTC. Register `http://localhost:8765/callback` exactly as printed. Enter the app
   credentials in the server prompt.
3. Open the consent link in your **laptop browser** while the helper waits. After approval,
   check the server terminal for the first import. Open [Streamlit](http://127.0.0.1:8501)
   and [Grafana](http://127.0.0.1:3000) on the laptop. Press Ctrl+C in the first terminal
   when done. Sync continues on the server.

**Already connected to Oura?** Skip setup. Each time you want to view the dashboards,
run just this command on the laptop. The callback is only needed during authorization.

```bash
ssh -N -o ExitOnForwardFailure=yes \
  -L 127.0.0.1:8501:127.0.0.1:8501 \
  -L 127.0.0.1:3000:127.0.0.1:3000 home
```

If SSH reports a busy port, stop before opening the consent link. Keep 8765 free on
both machines. For a dashboard, the first port in each `-L` is on the laptop and the last
is on the server. If setup printed port 18301 for Streamlit, use
`-L 127.0.0.1:8501:127.0.0.1:18301` and still open port 8501 on the laptop.
A running tunnel does not confirm the services are ready. Run `make status` in the
project folder on the server to check the containers and the import log.

### Install from a source ZIP

For a **new installation**, [download the dashboard source from GitHub](https://github.com/MaximeMichaud/oura-dashboard/archive/refs/heads/main.zip).
This ZIP contains the application. Keep your personal Oura export separate.

1. Extract the whole archive, including the hidden `.env.example` file. Open a terminal
   in the extracted `oura-dashboard-main` folder, where you can see `Makefile` and `docker-compose.yaml`.
2. Run `make setup` and [finish setup](#finish-setup). Keep this folder and its name.
   Compose uses the folder name to find your database on the next start.
3. If your extractor dropped the executable bit and `./oura status` reports “Permission denied”,
   run `chmod u+x ./oura` in that folder, then retry. For a container permission error,
   [check source permissions](#checkout-permissions).

If `make` cannot find the `setup` target, check that the folder contains `scripts/setup_local.py`.
For an existing installation, [back up before updating](operations.md#upgrade-an-existing-installation).

### Docker address pools

If Docker reports `all predefined address pools have been fully subnetted`, it could not
choose a network for the new installation. Keep `.env` and your existing Docker networks.

Create `docker-compose.override.yaml` next to `docker-compose.yaml`, or merge the following
settings into your existing override. Replace the example with an unused private subnet
that does not overlap your LAN, VPN or any other Docker network.

```yaml
networks:
  default:
    ipam:
      config:
        - subnet: 192.168.240.0/28
```

Compose loads this file automatically unless you list the files yourself. If you set
`COMPOSE_FILE`, include `docker-compose.override.yaml` after the base file and before
any optional files. Use a colon between filenames on Linux or macOS. Keep the override
with your installation.

Run `docker compose --profile ingestion config --quiet` to check the configuration.
If you still need to authorize Oura, run `make oauth-setup`. Then run `make up-full`
and `make status`.

### Checkout permissions

A clone made with `umask 077` or `027` can block PostgreSQL or Grafana from reading
files mounted directly from the checkout. `make setup` checks those permissions before
creating settings or asking for Oura access. The two Python images set permissions on
their own copies of the application. Your source files and private parent folder stay as they are.

For a **new installation with no settings or database**, use a private parent directory.
Change the mask only for the public clone.

```bash
mkdir -m 700 my-oura &&
  (umask 022 && git clone https://github.com/MaximeMichaud/oura-dashboard.git my-oura/oura-dashboard) &&
  cd my-oura/oura-dashboard &&
  make setup
```

If you already created `.env` or started PostgreSQL, keep the same checkout and volume.
The container users need read access to `postgres/init.sql`,
`postgres/configure-grafana-role.sql`, `grafana/grafana.ini` and the public YAML and
JSON files under `grafana/provisioning/`. The four mounted directories there
(`alerting`, `dashboards`, `dashboards-json` and `datasources`) need read and search access.
Keep `.env` private. Never change permissions recursively on the whole project.
After a successful authorization, run `make up-full` to rebuild and retry, then `./oura status`.

## Prepare the local stack

Use Docker with Compose v2. The setup helper also uses Make. Skip the clone if you already have the project.

```bash
git clone https://github.com/MaximeMichaud/oura-dashboard.git
cd oura-dashboard
(umask 077 && cp -n .env.example .env)
```

Only copy the example on a fresh install. Keep an existing `.env` and any credentials in it.
Set `USER_TIMEZONE` in `.env` to your IANA time zone, for example `Europe/Paris` or `America/Toronto`.
Choose separate passwords for the database owner (`POSTGRES_PASSWORD`), the two dashboards
(`GRAFANA_DB_PASSWORD`) and the Grafana administrator (`GF_ADMIN_PASSWORD`) before the first start.
In Compose, only the importer receives Oura credentials. Streamlit and Grafana share a read-only
PostgreSQL login that cannot read the OAuth token table.
Review the [configuration reference](operations.md#configuration) for ports and history limits.

The default bind address is `127.0.0.1`. Anyone who can reach the dashboards can view health data.
Keep them on a trusted machine. Grafana allows anonymous viewing and Streamlit has no login in this stack.

## Use published images

By default, Compose builds the two Python services from your checkout. To use the published
Linux images on amd64 or arm64, set this line in `.env` before running `make oauth-setup`.

```dotenv
COMPOSE_FILE=docker-compose.yaml:compose.images.yaml
```

For a checkout of `v0.6.0`, also set `OURA_IMAGE_TAG=0.6.0` in `.env` before pulling.
The image tag omits the leading `v`. This pins both services to the same release as the SQL
and Grafana files in your checkout.

On Windows, use a semicolon between the filenames. Include any [local network override](#docker-address-pools)
after `docker-compose.yaml`. If you also use [webhook alerts](alerts.md),
keep `compose.alerts.yaml` last in the same list. Run these commands to check the configuration
and download both images.

```bash
docker compose --profile ingestion config --images
docker compose --profile ingestion pull ingestion streamlit
```

You should see both `ghcr.io/maximemichaud/oura-dashboard` images. If your Compose version
does not recognize `!reset`, remove the optional file from `COMPOSE_FILE` to build locally.
The normal setup commands still work. A “No services to build” message is expected.

The default tag is `latest` from a successful build on `main`. To match an exact checkout,
run `git rev-parse --short=7 HEAD` and set `OURA_IMAGE_TAG` to `sha-` followed by the first
seven characters. That commit needs a completed [image build](https://github.com/MaximeMichaud/oura-dashboard/actions/workflows/docker-publish.yaml).
Use the matching checkout for SQL and Grafana. When updating, pull both images again before
running `make up-full`.

## Authorize Oura

Sign in with your Oura account and create an OAuth application in the
[Oura developer portal](https://developer.ouraring.com/). If you originally registered
your application on Oura Cloud, [edit it in the previous portal](https://cloud.ouraring.com/oauth/applications).
[Oura's API guide](https://support.ouraring.com/hc/en-us/articles/4415266939155-The-Oura-API)
explains account and membership requirements. You can also [open a downloaded export](#open-an-oura-export).

Choose a name you will recognize on the consent screen, such as `Oura Dashboard Local`.
Add `http://localhost:8765/callback` as a redirect URI. Copy it exactly, including the port and path.
You will need the application's client ID and client secret. Leave `OURA_TOKEN` empty on a new
installation. [Oura retired personal access tokens](https://api.ouraring.com/v2/docs) in December 2025.

Select the scopes the setup helper requests by default.

```text
personal daily heartrate tag workout session spo2 ring_configuration stress heart_health
```

Enable each requested permission on your Oura application. If you want to share fewer
data types, set `OURA_OAUTH_SCOPES` to the corresponding space-separated list and
enable those permissions. Some panels may then lack data.
[If Oura shows invalid_scope](#if-oura-shows-invalid_scope), check the lists before retrying.

Then run the local OAuth setup helper from the repository root.

```bash
make oauth-setup
```

The helper opens `http://localhost:8765/callback` on localhost before printing the Oura authorization link. If the port is unavailable, it exits before you sign in. After authorization it exchanges the callback code and saves the new values in `.env`
without removing `OURA_TOKEN`. If both are configured, ingestion tries the legacy token first and switches to OAuth after a 401.

When you request `daily`, the helper then asks Oura for recent sleep scores. This checks permission
to read that collection. An empty response with zero scores is a successful check. If you leave
`daily` out of the requested scopes, the helper skips the check.

* **401 or 403** stops guided setup before it starts the stack. Keep `.env`. For 401, check the
  app settings and authorize again. For 403, check the app's `daily` permission and your
  [Oura membership](https://support.ouraring.com/hc/en-us/articles/4415266939155-The-Oura-API).
  Run `make oauth-setup` again, then `make up-full` once the check passes.
* **Access could not be verified** means the check was inconclusive, for example during an
  outage. The authorization is already saved. After startup, [check your first import](#check-your-first-import).

New connections use [PKCE S256](https://cloud.ouraring.com/docs/authentication) and verify the callback
`state`. The client secret is still required. Existing connections need no new approval.

Oura refresh tokens are single-use. After the first automatic refresh, ingestion stores the replacement token encrypted
in PostgreSQL using `pgcrypto` and the OAuth client secret. The original tokens in `.env` start the
first import. If you lose the database after a refresh, authorize Oura again with `make oauth-setup`.
Rotated tokens are never written back to the repository or stored as plaintext in the database. In PostgreSQL mode,
ingestion is the only process allowed to rotate this token, preventing Streamlit from consuming the same token during a
temporary database outage.

If PostgreSQL goes offline during a refresh, **leave the scheduled importer running**
while you bring the database back. It retries the save for about 24 seconds when connection
attempts fail immediately. If the outage lasts longer, it keeps the replacement in memory
and tries to save it before its next request to Oura. A newer authorization takes precedence.

Until that save succeeds, a separate `--once` or `--check-missing-from` command can
report `invalid_grant` because it only sees the old token in PostgreSQL. Wait for the
next scheduled sync (30 minutes by default), check `make status`, then retry the command.
Stopping the importer or losing a replacement in a one-off command can leave no usable
token. If Oura still rejects it after recovery, repeat `make oauth-setup` and recreate
the importer with `make up-full`.

If you are not using Docker for setup, install the ingestion dependencies first, then run the helper.

```bash
pip install -r ingestion/requirements.txt
PYTHONPATH=ingestion python -m oura_ingest.cli --oauth-setup
```

### If Oura shows invalid_scope

1. Open the application for the client ID you entered. Use the
   [developer portal](https://developer.ouraring.com/) or, for an app created on Oura Cloud,
   [the original portal](https://cloud.ouraring.com/oauth/applications).
2. Compare its permissions with **Scopes to select** in Streamlit or the permissions
   printed by `make setup`. For a custom installation, check `OURA_OAUTH_SCOPES`.
   Match the spelling of each name and separate names with spaces.
3. Save any changes. For automatic sync, let the previous setup exit and run
   `make oauth-setup` again from your project folder. For a live Streamlit session,
   choose **Authorize in Oura** again. If you changed the container’s environment,
   recreate it with the updated settings first.

The portal can show an error before it redirects you. Keep your callback URL, secret,
and `.env` private. You can [open an Oura export](#open-an-oura-export) while you
sort out live access.

## Start the importer

Run this command from the project root.

```bash
docker compose --profile ingestion up -d --build
```

The ingestion service will start syncing your data immediately (full history from 2020 by default). Initial import can take several minutes for multi-year history.

## Check your first import

Open [Streamlit](http://localhost:8501) or [Grafana](http://localhost:3000).
On the Docker host, run [`./oura status`](cli.md). Look for `latest_sleep_day` and check
the date in **Sleep**. Run `./oura today` for today's readings. The latest night can appear
while other collections are still loading. A missing score can arrive later.

* If nothing has finished yet, run `make status`. Check that `ingestion` is running. An
  empty sync log alone cannot tell you whether the first import has started.
* If `failed_last_attempt` lists a collection, check `docker compose logs ingestion`
  for that collection. If Oura refused access, check the [permissions](#authorize-oura)
  and your membership. Keep the logs private.

The scheduler runs every 30 minutes by default and revisits the last eight days to pick up late changes.
Heart rate and battery history start with the latest 90 days by default.

If the database is empty, check that the ingestion profile is running. Plain `docker compose up -d --build`
starts PostgreSQL, Grafana and Streamlit without the importer. Neither connection mode copies data from the demo.
See [troubleshooting](operations.md#troubleshooting) for missing readings or a failed connection.

## Standalone Streamlit

For a single session, run the [published image](../README.md#connect-for-one-session)
or build Streamlit from the repository root. Skip the Make commands. The standalone app accepts
either a [downloaded export](#open-an-oura-export) or a live connection.

```bash
docker build -t oura-streamlit ./streamlit
docker run --rm -p 127.0.0.1:8502:8501 oura-streamlit
```

Open [Streamlit on port 8502](http://127.0.0.1:8502). The app skips Streamlit's startup
banner because generating its external URL would contact a public IP lookup service.
Usage statistics are disabled.

Check **Timezone** in the sidebar after opening your files or connecting. It sets the boundary
for today and the clock on the **Explore the Night** chart in **Sleep**. If an export ends with
tomorrow's date in your selected zone, that night will appear when the date catches up.
You can also switch to the zone where you woke up. This leaves Oura's original dates intact.
The app starts with the browser's zone when available, unless the server sets
`USER_TIMEZONE` or you have already selected a zone. You can change it without reconnecting.

For **Live connection**, [Gen3 and newer rings require an active Oura Membership](https://support.ouraring.com/hc/en-us/articles/4415266939155-The-Oura-API).
[Register an Oura application](#authorize-oura) with the same redirect URI
and scopes. On **Connect your Oura Ring**, enter your
client ID and choose **Authorize in Oura**. After approval, copy the **entire callback URL**, including `code` and `state`,
even if the browser cannot reach localhost. Paste it back in the original Streamlit session. Enter the
client secret if the server has none configured. A code alone cannot identify the originating session.
Choose **Connect with OAuth**. If you reload the app, start again with the new authorization URL.
Keep the callback URL private. If a configured database is unavailable, the app offers a retry
and keeps the database as your source. Sample data is limited to [explicit test setups](../CONTRIBUTING.md#ui-validation).

If Oura refuses access to specific readings, Streamlit lists them above the page.
Check the app's permissions and your membership, then choose **Check access again**.
If you changed the permissions, authorize the app again.

**Refresh readings** in the sidebar keeps your filters and connection. With the live API, it
reads the current page from Oura again. Otherwise the session can reuse a response for five
minutes. A chart uses the history already read for its cards when they share an end date.
With PostgreSQL, opening a page checks for a newer import or a refreshed sleep history.
Refresh readings also picks up manual database edits. It does not run the importer.

For a temporary connection failure, choose **Try again** in the same tab. Reloading the
browser would end a connection you made in the page. If Oura limits requests, wait for the
number of seconds shown. Switching pages or trying early will not shorten that wait.
An interrupted download from Oura is discarded and read again from the first page.

In **Context**, a tag can start before the selected dates and still cover part of them.
The live connection checks earlier enhanced tags and keeps only overlapping entries in the
session cache. **Next day** needs at least two selected days. Both the tagged day and the
following day must fall inside the selection. Comparing tags never requests step counts.

## Open an Oura export

[Request your Oura data](https://support.ouraring.com/hc/en-us/articles/360025441594-Export-Share-Your-Oura-Data)
from the [Membership Hub](https://membership.ouraring.com/). Start [standalone Streamlit](#standalone-streamlit)
without credentials or database settings. On **Connect your Oura Ring**, choose **Open an Oura export (beta)**.
Both options work without an API application or access token.

**To keep the ZIP on this device**, expand **Open a ZIP on this device** and choose **Download offline viewer**.
Open `oura-sleep-viewer.html` in a browser. You can disconnect before choosing your ZIP in the
[viewer](sleep-year.md). The downloaded page starts empty, even if you opened CSVs in an earlier session.

**To use the Streamlit dashboard**, unzip the archive. In **App Data**, select **sleepmodel.csv** or
**sleep.csv** and any optional files below from the same export. Selecting the CSVs sends them to your
Streamlit server immediately, so use a server you trust. Choose **Open selected CSVs**.
Presets end on the last main night, up to today. Choose **All history** to include earlier or later
activity records from the other files.

| File | Readings |
| --- | --- |
| `sleepmodel.csv` or `sleep.csv` (required) | Main nights, naps, stages, breathing, nightly heart rate and HRV when present |
| `dailysleep.csv` | Sleep score and contributors |
| `dailyreadiness.csv` | Readiness score, contributors and temperature deviation |
| `dailyactivity.csv` | Requires `day` and either `steps` or `score`. May also include time without the ring, activity totals and five-minute intervals. |
| `workout.csv` | Workouts. Include `dailyactivity.csv` too for the home page comparison. |

With just `sleepmodel.csv`, open **Overview** to [compare two periods](exports.md#compare-two-periods)
of sleep and HRV or check for missing nights. Only measurements from the files you opened are counted.

Use original UTF-8 CSVs with unique headers, up to **32 MiB combined** (33,554,432 bytes) and
20,000 rows per file. The file picker rounds up to 34 MB per file. Check that it accepted
every file you selected before opening them.
Leave original names alone. The reader also accepts a pair of dates before `.csv`,
as in `sleepmodel_2026-01-01_2026-12-31.csv`. The rows give the measurement dates.
Choose one file per type, even if the date ranges in two names do not overlap.
The messages use the short names in the table.

Each file can use semicolons, commas or tabs. The reader expects durations in seconds, dates as `YYYY-MM-DD`,
timestamps with an offset, and JSON for contributors and heart rate series. Keep at least one
`long_sleep` record. Multiple sleep sessions on a day are fine. An identical row counts once.
Streamlit rejects different versions of a record. For daily files this includes two different
IDs on the same date, even when the scores agree. Keep the original numbers. For example,
`12.000` could mean 12 or 12,000 steps, so the importer leaves it blank.
Use whole kilocalories for `active_calories` and `total_calories` in `dailyactivity.csv`.
If one of them reads `1.250`, Streamlit leaves that cell blank and keeps the other readings.

If a few rows are damaged, a **Partial export** warning lists how many were skipped and how many
were kept with unreadable fields left blank. If more rows have problems than are intact, the reader
asks for the original file. Check the warning before using a comparison. The sidebar distinguishes
dates with a main sleep record from dates with a usable duration. Only the latter appear in
[Your sleep year](sleep-year.md#start-from-an-existing-dashboard).
An unreadable activity duration leaves that field blank. The other durations, steps and score stay
available. Activity shows the recorded times as bars when the five durations are incomplete.
If parsing fails, try the original sleep file alone, then add optional files one by one.
For a bug report, share column names and a fabricated example only.

The dashboard keeps the readings from the selected CSVs in session memory, makes no Oura
requests in file mode and writes no rows to PostgreSQL. Choose **Clear files** in the sidebar
to remove the session's readings and release its prepared downloads on the server. This does
not delete saved files or clear your browser's cache. On a shared computer, use a private
window and close it when you finish. A reload also starts a new session. For updated readings,
open a new export or use a live connection. File mode cannot be combined with a connected account.

## What the Ring demo covers

The [standalone generator](../streamlit/data/demo_provider.py) and [Compose fixture](../postgres/ci-seed.sql)
simulate Ring 4. The [Ring page](../streamlit/pages/8_Ring.py) can display other model names.
The table distinguishes sample coverage from verification on physical rings for this change.
An unverified entry leaves support open.

| Generation | Simulated battery and firmware | Battery history on a real device | Firmware on a real device |
| --- | --- | --- | --- |
| Ring 1 | No | Unverified | Unverified |
| Ring 2 | No | Unverified | Unverified |
| Ring 3 | No | Unverified | Unverified |
| Ring 4 | Yes | Unverified | Unverified |
| Ring 5 | No | Unverified | Unverified |
