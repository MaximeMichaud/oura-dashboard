# Get an alert when Oura data stops arriving

[Back to the dashboard](../README.md) · [Operations](operations.md) · [Turn alerts off](#turn-alerts-off)

Grafana can send a message to a webhook, for example a phone notification through [ntfy](https://ntfy.sh).
This is off by default. Nothing is sent until you add the Compose file and the address below.

| Alert | Sent when | What to do |
|---|---|---|
| **Oura sync needs attention** | The latest success for a collection is over two hours old or dated in the future, no sync has finished yet, or Grafana cannot read the database | Run `make status`, then `docker compose logs ingestion` |
| **No recent data from your Oura Ring** | The last sensor check found neither a heart rate nor a battery reading in the preceding 48 hours | Check any sync alert first. Otherwise, open the Oura app near the ring and check its charge |

The second alert matters because the ring has a limited memory. [Oura gives](https://support.ouraring.com/hc/en-us/articles/360025428394-Product-Safety-Use)
up to three days for Ring 5 and up to seven days for Ring 4 and Gen3.

## Turn alerts on

Set up the dashboard first, then add these lines to `.env`. Replace the address with your own.

```dotenv
COMPOSE_FILE=docker-compose.yaml:compose.alerts.yaml
ALERT_WEBHOOK_URL=https://ntfy.example.com/your-topic?template=grafana
ALERT_WEBHOOK_TOKEN=
```

If you already set `COMPOSE_FILE`, add `compose.alerts.yaml` to the end of your existing list.
Keep any [local network override](setup.md#docker-address-pools) after `docker-compose.yaml`.
On Windows, separate filenames with a semicolon.

`ALERT_WEBHOOK_TOKEN` is optional. When set, it is sent as an `Authorization: Bearer` header.
Then recreate Grafana. The `make` commands also use these settings from now on.

```bash
docker compose up -d --wait grafana
```

Send yourself a test message from the Grafana container. It uses the same address, token and network as the alerts.

```bash
docker compose exec grafana sh -c 'curl -sS --fail-with-body \
  ${ALERT_WEBHOOK_TOKEN:+-H "Authorization: Bearer $ALERT_WEBHOOK_TOKEN"} \
  --json "{\"status\":\"firing\",\"title\":\"Oura test\",\"message\":\"Alerts can reach this address.\"}" \
  "$ALERT_WEBHOOK_URL"'
```

## What is sent

The body only has fixed text. It contains no measurement, date, identifier, database error or local address.

```json
{
  "status": "firing",
  "title": "No recent data from your Oura Ring",
  "message": "The last sensor check found no heart rate or battery readings from the previous 48 hours. If you also have a sync alert, check the importer first. Otherwise, open the Oura app near your ring and check that the ring is charged."
}
```

`status` is `firing` or `resolved`. The text still tells the recipient that you use an Oura Ring.

* **ntfy** needs `?template=grafana` at the end of the address to show the title and message. This was tested with ntfy 2.22.
  Anyone who knows the name of an unprotected topic can read it, so use your own server or an access token.
* **Slack and Discord** webhooks expect other field names and reject this body. Use a relay in front of them.
* **Anyone who can open Grafana can read `ALERT_WEBHOOK_URL`**, because anonymous viewers may list contact points.
  Put a secret in `ALERT_WEBHOOK_TOKEN`, which Grafana hides from them, and never in the address.

## How often messages arrive

Each problem sends one message, a reminder every four days while it lasts, and one message when it ends.
Grafana checks every five minutes and waits for ten more before it alerts, so allow about 15 minutes.
A failed delivery is tried again about every five minutes.

* If a sensor import is over two hours old or dated in the future, the ring alert keeps its previous
  state until Grafana can check again. You can still get reminders about the last check.
* With limited Oura permissions, Grafana checks the sensors that have synced at least once.
  A recent success still counts if a later attempt failed. [`./oura status --strict`](cli.md#read-the-import-status)
  flags a missing sensor import or a failed latest attempt too.
* **Both alerts arrive:** check the importer first. Another collection, such as sleep, can be late even when
  the heart rate and battery imports are current. Check for new ring readings once imports have caught up.
* **Only one sensor is silent:** no alert. One recent heart rate or battery reading is enough.
* **New installation:** the sync alert arrives if no collection has synced after about 15 minutes. If sync works
  but Oura has never returned a reading, the 48 hours start at the first successful sensor sync.
* **You take the ring off for a while:** sign in to Grafana as the administrator and add a silence under **Alerting**.

Alerts come from Grafana itself. If the computer, Docker or Grafana is stopped, nothing is sent.
Keep `SYNC_INTERVAL_MINUTES` well under 120, otherwise the normal wait between two syncs looks like a failure.

To change the reminder, edit `repeat_interval` in [the alert file](../grafana/optional-alerts/webhook/alerts.yaml)
and recreate Grafana with `docker compose up -d --force-recreate --wait grafana`.
Grafana forgets sent messages after five days, so a longer delay has no effect.

## Turn alerts off

Grafana keeps the alerts and the address in its own volume. **Removing the lines from `.env` is not enough.**
Run the removal once. It deletes what this option added and keeps the default rule, your dashboards and other settings.
If you use a local override, insert `-f docker-compose.override.yaml` after `-f docker-compose.yaml`.

```bash
docker compose -f docker-compose.yaml -f grafana/optional-alerts/compose.remove.yaml up -d --wait grafana
```

Then restore the previous `COMPOSE_FILE` setting in `.env`, or remove it if you had none.
Remove `ALERT_WEBHOOK_URL` and `ALERT_WEBHOOK_TOKEN` and return to the normal stack.

```bash
docker compose up -d --wait grafana
```

## Test a change to the alerts

The delivery test needs Docker and Python. It starts a disposable stack with synthetic rows and a local receiver on
a network without Internet access, then removes it. It does not read `.env`.

```bash
python3 scripts/validate-alerts.py
python -m pytest tests/test_alerts.py
```

If Docker has no network address pool left, set `ALERTS_TEST_SUBNET` to an unused local subnet.
The second command also checks the ring query when [`TEST_DATABASE_URL`](../CONTRIBUTING.md#local-tests) is set.
