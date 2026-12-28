# Use last night in Home Assistant

[Home](../README.md) · [Operations](operations.md) · [Remove the access](#remove-the-access)

Home Assistant can read your latest night from this dashboard and act on it, for example with a softer
light after a short night. It uses the data already in PostgreSQL, so it needs no Oura login of its own.

This is off by default. You add one view and one login to the database, and nothing else runs.
If you only want Oura sensors and do not need this dashboard, the
[Oura integration by louispires](https://github.com/louispires/Oura-Home-Assistant-Integration) offers many more.

## Before you start

* Import at least one night first. `make status` must show a recent `last_success_at` for `sleep`.
* Home Assistant must run **in a container on the same Linux machine** as the dashboard. Home Assistant OS, a virtual
  machine or another computer cannot reach the database, which only listens on this machine. Do not publish
  its port on your network to work around this. The connection is not encrypted.
* Change the database owner's password if `POSTGRES_PASSWORD` is still `oura`. Anything that reaches PostgreSQL could use it
  to open the whole database, whatever this option allows. Run `make psql`, enter `\password` and type a new one. Then put it
  in `.env` and run `docker compose --profile ingestion up -d`.

## 1. Create the login

Run this block from the repository in Bash. It chooses a random password and prints the line for the next step.
The repository and `.env` do not keep a copy.

```bash
export HOME_ASSISTANT_DB_PASSWORD="$(openssl rand -hex 24)"
docker compose exec -T -e HOME_ASSISTANT_DB_PASSWORD postgres \
  sh -c 'psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < postgres/optional-home-assistant/install.sql
echo "oura_db_url: postgresql://oura_home_assistant:$HOME_ASSISTANT_DB_PASSWORD@DATABASE_HOST/oura"
unset HOME_ASSISTANT_DB_PASSWORD
```

Continue once you see `Home Assistant can read home_assistant.latest_night`.
Installation and removal stop if the login or schema already belongs to another application.
Keep the PostgreSQL comments on both objects in place so future runs can recognize them.

## 2. Give Home Assistant the address

Copy the last printed line to `secrets.yaml` in your Home Assistant configuration directory. If you changed `POSTGRES_DB`,
replace `oura` at the end. Then replace `DATABASE_HOST` according to the way your Home Assistant container is connected.

| Home Assistant container | `DATABASE_HOST` |
|---|---|
| `network_mode: host`, the setting in the official instructions | `127.0.0.1:5432`, or your `POSTGRES_PORT` |
| Its own Docker network | The PostgreSQL container name and port, for example `oura-dashboard-postgres-1:5432` |

In the second case, also attach Home Assistant to the dashboard's network in **its own** Compose file, then recreate it.
Use the names shown by `docker compose ps postgres` and `docker network ls` if your project has another name.

```yaml
services:
  homeassistant:
    networks: [default, oura]

networks:
  oura:
    external: true
    name: oura-dashboard_default
```

Use the full container name, because several projects can have a service called `postgres`.

## 3. Add the sensor and the automation

Copy [`oura.yaml`](../postgres/optional-home-assistant/oura.yaml) next to `configuration.yaml`. Replace `light.bedroom`
at the end with your own light, or change the action. Then load the file from `configuration.yaml`.

```yaml
homeassistant:
  packages:
    oura: !include oura.yaml
```

If you already have a `homeassistant:` section, add the last two lines to it. Set the same time zone in Home Assistant as
`USER_TIMEZONE` in `.env`. Check the configuration in **Developer tools**, then restart Home Assistant.

You get two entities.

| Entity | What it shows |
|---|---|
| `sensor.oura_latest_night` | The date of the latest night, with the readings below as attributes |
| `binary_sensor.oura_night_ready` | `on` when that night can be used, `off` in every other case |

## When a night can be used

When a source stops, Home Assistant keeps what it last read. Yesterday's night can therefore still be there this morning.
`binary_sensor.oura_night_ready` is only `on` when all of these are true.

* The night has **today's date** in Home Assistant's time zone, and its sleep score has arrived.
* Sleep, sleep scores and readiness each have a successful import **less than two hours old** and no later error.
  If an import writes a score before it finishes, the light waits for that import to succeed.
* PostgreSQL has answered in the last **five minutes**.

| What happens | Result |
|---|---|
| The ring has not synced this morning | `off`, the latest night is still yesterday's |
| A night or score is newer than its last successful import | `off` until the import finishes successfully |
| An import of sleep, sleep scores or readiness recorded an error | `off` at the next reading until that import succeeds again |
| Another import failed, such as workouts | No effect on this sensor |
| Imports stopped without recording an error | `off` two hours after the oldest of the three successful imports |
| A successful import is dated in the future | `off` until the database clock catches up or a new import corrects the time |
| PostgreSQL stopped | `off` at the next reading, within about 30 seconds |
| PostgreSQL no longer answers but its connection stays open | `off` within five minutes |
| Only a nap was recorded today | `off`, a nap never replaces the main night |

The example automation runs once a day at most. It does not repeat after a restart or when the database comes back.
Start your own automations from `binary_sensor.oura_night_ready` too, or add it as a condition. Never use the sensor alone.

Oura can revise a night, for example if you go back to sleep. The attributes follow at the next import, but an action that has
already run is not repeated. Keep `SYNC_INTERVAL_MINUTES` well under 120, or a normal wait will look like a failure.

## What Home Assistant can read

| Attribute | Meaning |
|---|---|
| `day` | Date of the latest main night, as in Oura |
| `sleep_score` | Sleep score |
| `readiness_score` | Readiness score of the same day |
| `sleep_hours` | Time asleep that night in hours, without naps. `7.46` is about 7 h 28 min |
| `hrv_ms` | Average HRV during that night, in milliseconds |
| `imported_at` | Oldest of the three successful import times. Empty if a success is missing, dated in the future, older than the reading or followed by a failed attempt. |
| `checked_at` | When PostgreSQL last answered, to the minute |

A missing reading is empty, never zero. The values are those of the Sleep and Overview pages in Streamlit.
Names and units stay the same between versions. Any change will be listed in the [changelog](../CHANGELOG.md).

This login cannot read your other nights, tags, profile or Oura tokens, and it cannot write. It does not change the rest
of the dashboard. Grafana and Streamlit have no login, so any program that reaches them, Home Assistant included, can still
open them.

Home Assistant shows the attributes to its users and keeps only the date in its history. A value that you copy to another
sensor, a notification or a cloud service is no longer covered by this.

## Update, change the password or restore

Run the installation again after an update of the dashboard. Without a password, the current one is kept.

```bash
docker compose exec -T postgres \
  sh -c 'psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < postgres/optional-home-assistant/install.sql
```

* **New password:** repeat [step 1](#1-create-the-login), replace the line in `secrets.yaml` and restart Home Assistant.
* **Migrations and the PostgreSQL 19 upgrade:** the view and the login stay in place.
* **[Restored backup](backup.md#restore-into-a-new-database):** the archive has the view but no login. Once `POSTGRES_DB` names
  the restored database, run the command above on the same server, or repeat step 1 on a new machine. Then change the
  database name at the end of the address.

## Remove the access

In Home Assistant, delete `oura.yaml`, the line that loads it and `oura_db_url`, then restart.
If you added the `oura` network, remove it from its Compose file and recreate the container. Then run this command here.

```bash
docker compose exec -T postgres \
  sh -c 'psql -X -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < postgres/optional-home-assistant/remove.sql
```

It removes the view and the login, and leaves your readings and the dashboards alone. If a restored copy on the same server
still has the view, the login is kept and the message names that database. Run the command there as well.

## Troubleshooting

| Problem | What to do |
|---|---|
| `sensor.oura_latest_night` does not exist | Home Assistant started while PostgreSQL was unreachable, and it does not try again. Check the address in `secrets.yaml`, then restart Home Assistant |
| `password authentication failed` in the Home Assistant log | Set a new password as described above |
| `permission denied` or `relation does not exist` | Run the installation again in the database named at the end of the address |
| `binary_sensor.oura_night_ready` stays `off` | Compare `day`, `sleep_score`, `imported_at` and `checked_at` with [the rules](#when-a-night-can-be-used), then run `make status` |
| `make down` says that the network is still in use | If Home Assistant is attached to it, the stopped dashboard can reuse that network at the next start. Use `docker compose --profile ingestion ps` to check that the importer also stopped |

## Test a change to this option

The first command needs Docker, Python 3.11 or newer and about 4 GB of disk space for the Home Assistant image. It starts
a disposable stack with synthetic rows on a network without Internet access, upgrades it from PostgreSQL 18, then removes it.
This takes about ten minutes. It does not read `.env`.

```bash
python3 scripts/validate-home-assistant.py
python -m pytest tests/test_home_assistant.py
```

If Docker has no network address pool left, set `HOME_ASSISTANT_TEST_SUBNET` to an unused local subnet.
The second command checks the view and the login when [`TEST_DATABASE_URL`](../CONTRIBUTING.md#local-tests) is set.
