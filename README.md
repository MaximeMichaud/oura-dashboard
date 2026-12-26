# Oura Dashboard

[![CI](https://github.com/MaximeMichaud/oura-dashboard/actions/workflows/ci.yaml/badge.svg)](https://github.com/MaximeMichaud/oura-dashboard/actions/workflows/ci.yaml)
[![Release](https://img.shields.io/github/v/release/MaximeMichaud/oura-dashboard)](https://github.com/MaximeMichaud/oura-dashboard/releases)

**A self-hosted dashboard for your Oura Ring.** See which sleep phase you were in when your heart rate was lowest,
compare two weeks of readiness, and download the daily readings behind the charts.

[Try the demo](#quick-start) · [Connect your ring](docs/setup.md) · [Upgrade safely](#upgrade-an-existing-installation) · [See all 19 collections](docs/operations.md#api-endpoints)

![A synthetic night in Oura Dashboard. The first low of 51 bpm at 03:20 lines up with deep sleep. A gap marks a missing sample.](docs/images/night.png)

*The screenshots use synthetic data. Each dot is one recorded sample. The colored bands below it show the sleep phases.*

## Quick start

**Try Streamlit without an account.** Run the latest published image with Docker, then open [localhost:8502](http://127.0.0.1:8502).

```bash
docker run --rm -p 127.0.0.1:8502:8501 ghcr.io/maximemichaud/oura-dashboard/streamlit:latest
```

**Try the version in this checkout with Grafana and Streamlit.** Use Docker Compose v2 and Make.
This builds the local code, including changes that may not yet be in the published image.
Both apps read the same 90 days of synthetic data. The demo has its own database, ignores your personal `.env`
and runs without the Oura importer.

```bash
git clone https://github.com/MaximeMichaud/oura-dashboard.git
cd oura-dashboard
make demo
```

Open [Streamlit](http://127.0.0.1:18502) or [Grafana](http://127.0.0.1:13002).
Run `make demo-down` to remove the demo. Your personal stack stays separate.

<details>
<summary>Using Docker Compose without Make</summary>

```bash
docker compose -p oura-dashboard-demo -f compose.demo.yaml up -d --build --wait
docker compose -p oura-dashboard-demo -f compose.demo.yaml down --volumes
```

Run the second command when you are done. If Docker has exhausted its network address pools, set
`DEMO_SUBNET` to an unused local subnet before starting the demo.

</details>

## Three things to try

These links open the local Compose demo.

1. **Explore a night.** In [Sleep](http://127.0.0.1:18502/Sleep), choose a night in the sidebar. Tap a dot to see its time and phase.
   Switch from heart rate to heart rate variability (HRV). Phases use 30-second data when available, with a five-minute fallback.
   The original sampling interval stays intact.
2. **Compare two weeks.** In [Overview](http://127.0.0.1:18502/Overview), check the seven days ending yesterday against the seven before them.
   Each average shows how many days contributed. Open **Compare next-day scores** to inspect the dates behind each point.
3. **Check a habit.** In [Context](http://127.0.0.1:18502/Context), open **Tags**, turn on **Explore scores around a tag**
   and select **Reading** and **Next day**. Compare nights after reading with nights when no reading session was logged.
   A missing tag could mean you forgot to log the session. A difference in averages cannot tell you its cause.

| Weekly comparison | Scores around a tag |
| --- | --- |
| [![Two weeks of average scores and steps, with the number of days measured](docs/images/week.png)](docs/images/week.png) | [![Sleep and readiness around a logged event, with group sizes and next-day averages](docs/images/tags.png)](docs/images/tags.png) |

## Connect your ring

Follow the [OAuth setup guide](docs/setup.md) to register an Oura application, configure your time zone and start the importer.
After creating a new `.env`, run these commands from the project root.

```bash
make oauth-setup
make up-full
make status
```

The Python importer reads [Oura API v2](https://cloud.ouraring.com/v2/docs) into **PostgreSQL 19**.
It syncs every 30 minutes by default and revisits recent days so late updates appear in your history.
Open [Streamlit](http://localhost:8501) for interactive comparisons or [Grafana](http://localhost:3000)
for eight provisioned dashboards with 105 panels.

![Grafana Overview with daily scores, steps and sleep phases for the same synthetic 30-day period](docs/images/grafana.png)

**Keep your data private.** The default ports bind to loopback. Grafana allows anonymous viewing.
Keep the dashboards off the public internet and treat exports, backups and OAuth callback URLs as private.

The **Ring** demo simulates a Ring 4. See [sample and device coverage](docs/setup.md#what-the-ring-demo-covers) for details.

## What you can explore

| Page | In Streamlit |
| --- | --- |
| Overview | Sleep, readiness, steps, stress and resilience. Compare steps with the next day’s sleep score or HRV with next-day readiness. |
| Sleep | Nightly phases, heart rate, HRV, time to fall asleep on weekdays and weekends, naps and bedtime guidance. |
| Readiness | Temperature deviation and the nine score contributors, with missing factors identified. |
| Activity | Steps, calories, time without the ring and the main sleep after each workout day. |
| Body | SpO₂, stress, recovery, cardiovascular age, pulse wave velocity and VO₂ max. Diamonds flag changes in Oura's reported algorithm version. |
| Heart Rate | Daytime samples, their sources and the daily minimum, average and maximum. |
| Context | Tags, sessions and rest mode. Inspect scores up to seven days either side of an event. |
| Ring | Battery and charging history, hardware, firmware and a profile without email. |

## Use the data elsewhere

Download daily CSV files in **Overview**, **Sleep**, **Readiness**, **Activity** and **Heart Rate**.
The selected time range applies to each download. Zero is a measurement. Blank cells mean a reading is missing.
In **Sleep**, the JSON download keeps the daily score separate from the selected main sleep session.

[Explore a week in pandas](docs/exports.md) · [See the database schema](postgres/init.sql) · [Check the API mapping](docs/operations.md#api-endpoints)

## Upgrade an existing installation

**Still on PostgreSQL 18?** Back up the database and configuration before updating the checkout.
Follow the [upgrade, restore check and rollback procedure](docs/operations.md#upgrade-an-existing-installation).

## Historical backfills

Reimport a specific collection over a date range with the [backfill guide](docs/operations.md#historical-backfills).
Read the notes about replacing older measurements before starting.

Got a question the dashboards cannot answer? [Suggest a feature](https://github.com/MaximeMichaud/oura-dashboard/issues/new/choose)
with a synthetic example, or [trace a metric through the code](CONTRIBUTING.md#trace-one-reading-from-the-api-to-both-dashboards).

[Configuration](docs/operations.md#configuration) · [Troubleshooting](docs/operations.md#troubleshooting) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

Oura Dashboard is an independent project and is not affiliated with Oura.
