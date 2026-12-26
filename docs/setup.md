# Connect your Oura Ring

[Back to the dashboard](../README.md) · [Operations](operations.md) · [Try the demo first](../README.md#quick-start)

Use this guide for a **new personal installation**. If you already have data, read the
[upgrade and backup procedure](operations.md#upgrade-an-existing-installation) before updating the checkout.

## Prepare the local stack

Use Docker with Compose v2. The setup helper also uses Make. Skip the clone if you already have the project.

```bash
git clone https://github.com/MaximeMichaud/oura-dashboard.git
cd oura-dashboard
cp -n .env.example .env
```

Only copy the example on a fresh install. Keep an existing `.env` and any credentials in it.
Set `USER_TIMEZONE` in `.env` to your IANA time zone, for example `Europe/Paris` or `America/Toronto`.
Choose your own database and Grafana passwords before the first start.
Review the [configuration reference](operations.md#configuration) for ports and history limits.

The default bind address is `127.0.0.1`. Anyone who can reach the dashboards can view health data.
Keep them on a trusted machine. Grafana allows anonymous viewing and Streamlit has no login in this stack.

## Authorize Oura

Existing users can keep using `OURA_TOKEN` in `.env`. New Oura API connections should use OAuth.

Create an Oura API application at [cloud.ouraring.com/oauth/applications](https://cloud.ouraring.com/oauth/applications).

| Field | Suggested value |
|---|---|
| Display Name | `Oura Dashboard Local` |
| Description | `Personal local dashboard for my own Oura data.` |
| Contact Email | Your Oura email |
| Website | Your project or profile URL, for example this repository URL |
| Privacy Policy | Your project or profile URL |
| Terms of Service | Your project or profile URL |
| Redirect URIs | `http://localhost:8765/callback` |

Select the scopes the setup helper requests by default.

```text
personal daily heartrate tag workout session spo2 ring_configuration stress heart_health
```

The scopes you grant on the Oura application must include every scope the helper requests, otherwise authorization fails. To request fewer, set `OURA_OAUTH_SCOPES` to your reduced list and grant exactly those.

Then run the local OAuth setup helper from the repository root.

```bash
make oauth-setup
```

The helper prints an Oura authorization URL, waits on `http://localhost:8765/callback` (bound to localhost only), exchanges the callback code, tests the API, and writes OAuth values to `.env` without removing `OURA_TOKEN`.
If both are configured, ingestion tries the legacy token first and switches to OAuth after a 401.

New connections use [PKCE S256](https://cloud.ouraring.com/docs/authentication) and verify the callback
`state`. The client secret is still required. Existing connections need no new approval.

Oura refresh tokens are single-use. After the first automatic refresh, ingestion stores the replacement token encrypted
in PostgreSQL using `pgcrypto` and the OAuth client secret. Values in `.env` remain the bootstrap and recovery source.
Rotated tokens are never written back to the repository or stored as plaintext in the database. In PostgreSQL mode,
ingestion is the only process allowed to rotate this token, preventing Streamlit from consuming the same token during a
temporary database outage.

If you are not using Docker for setup, install the ingestion dependencies first, then run the helper.

```bash
pip install -r ingestion/requirements.txt
PYTHONPATH=ingestion python -m oura_ingest.cli --oauth-setup
```

## Start the importer

Run this command from the project root.

```bash
docker compose --profile ingestion up -d --build
```

The ingestion service will start syncing your data immediately (full history from 2020 by default). Initial import can take several minutes for multi-year history.

## Check your first import

Open [Streamlit](http://localhost:8501) or [Grafana](http://localhost:3000). Run `make status` to
check the last successful sync for each collection, then look for your latest night in **Sleep**.
The scheduler runs every 30 minutes by default and revisits the last eight days to pick up late changes.
Heart rate and battery history start with the latest 90 days by default.

If the database is empty, check that the ingestion profile is running. Plain `docker compose up -d --build`
starts PostgreSQL, Grafana and Streamlit without the importer. Neither connection mode copies data from the demo.
See [troubleshooting](operations.md#troubleshooting) for missing readings or a failed connection.

## Standalone Streamlit

For a local session without PostgreSQL, build and run Streamlit alone.

```bash
docker build -t oura-demo ./streamlit
docker run --rm -p 127.0.0.1:8502:8501 oura-demo
```

Open [Streamlit on port 8502](http://localhost:8502). The initial view uses generated data.

Open **Connect your Oura Ring** and enter your client ID. Open the generated
URL in a second tab. After approval, copy the **entire callback URL**, including `code` and `state`,
even if the browser cannot reach localhost. Paste it back in the original Streamlit session. Enter the
client secret if the server has none configured. A code alone cannot identify the originating session.
If you reload the app, start again with the new authorization URL. Keep the callback URL private.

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
