# Oura Dashboard

[![CI](https://github.com/MaximeMichaud/oura-dashboard/actions/workflows/ci.yaml/badge.svg)](https://github.com/MaximeMichaud/oura-dashboard/actions/workflows/ci.yaml)
[![Release](https://img.shields.io/github/v/release/MaximeMichaud/oura-dashboard)](https://github.com/MaximeMichaud/oura-dashboard/releases)

**A self-hosted Oura Ring dashboard for sleep, HRV, readiness and activity.**
See how last night compares with your own history. Compare nights after workouts, check how your
weekends differ and export the readings behind each chart.

[Connect your ring](#quick-start) · [Explore the dashboards](#what-you-can-explore) · [Export your data](#use-the-data-elsewhere) · [Upgrade safely](#upgrade-an-existing-installation)

![Nightly sleep, deep sleep and HRV compared with personal medians, with the workout comparison selected](docs/images/sleep-patterns.png)

*Public screenshots use test data to keep personal records private. Your dashboard opens your connected history or guides you through Oura authorization.*

## Quick start

You need **an Oura account, an [Oura API application](https://cloud.ouraring.com/oauth/applications)
and Docker**. Oura uses [OAuth 2.0](https://cloud.ouraring.com/v2/docs) for new connections.
Register the redirect URI `http://localhost:8765/callback` and select the
[requested scopes](docs/setup.md#authorize-oura). Keep your client secret private.

### Connect for one session

```bash
docker run --rm -p 127.0.0.1:8502:8501 ghcr.io/maximemichaud/oura-dashboard/streamlit:latest
```

Open [Streamlit](http://127.0.0.1:8502), enter your client ID and choose **Authorize in Oura**.
Return to the original tab with the full callback URL and your client secret.
[How the callback works](docs/setup.md#standalone-streamlit).

### Keep your history on your server

For automatic sync, PostgreSQL 19 and all eight Grafana dashboards, use Docker Compose v2 and Make.
For an existing installation, [read the upgrade guide first](#upgrade-an-existing-installation).

```bash
git clone https://github.com/MaximeMichaud/oura-dashboard.git
cd oura-dashboard
cp -n .env.example .env
```

Set your time zone and local passwords in `.env`. Then follow the [setup guide](docs/setup.md)
to authorize the importer once and start the stack.

```bash
make oauth-setup
make up-full
make status
```

Open [Streamlit](http://127.0.0.1:8501) for comparisons or [Grafana](http://127.0.0.1:3000)
for 105 panels. The Python importer syncs [19 Oura collections](docs/operations.md#api-endpoints)
every 30 minutes by default and revisits the last eight days for late updates.
Keep both dashboards off the public internet. Anyone who can reach them can see your readings.

## What changed in your sleep?

* **How did last night compare?** The home page compares time asleep, deep sleep and heart rate
  variability (HRV) against the previous 28 days. Each card shows how many nights contributed.
  Switch **Measure** to lowest heart rate, breathing rate or temperature deviation.
  Choose **Workouts** to compare the night after a logged workout with other nights, or
  **Weekends** to compare Saturday and Sunday with weekdays.
* **When did I wake up?** In **Sleep**, select a night and hover or tap a point to read the
  time, sleep stage and heart rate. Switch to HRV on the same time axis. Oura's 30-second stages
  are used when available, with a five-minute fallback.
* **What changed around a habit?** In **Context** → **Tags**, turn on **Explore scores around a tag**.
  Choose one of your tags and **Next day**. You can see how many observations support the
  comparison. A missing tag may simply mean you forgot to log it.

![A heart rate sample aligned with its sleep stage in the interactive night view](docs/images/night.png)

| Last week compared with the previous week | Sleep and readiness around a logged event |
| --- | --- |
| [![Two weeks of average scores and steps, with the number of days measured](docs/images/week.png)](docs/images/week.png) | [![Group sizes and next-day averages around a tag](docs/images/tags.png)](docs/images/tags.png) |

## Read a week of sleep

Find the lowest **Score** in the [Grafana Sleep dashboard](http://127.0.0.1:3000/d/oura-sleep/sleep).
In this sample, December 20 scored **71**. Reading across the row shows **65 points** for deep sleep
and **96 points** for efficiency. The [pandas example](docs/exports.md#compare-deep-sleep-scores-and-hours)
shows how to put a score next to the actual time asleep.

![Seven nights with each daily sleep score and all seven contributors, from deep sleep to total sleep](docs/images/contributors.png)

<details>
<summary>Do I fall asleep faster on weekends? Which days had the most steps?</summary>

| Time to fall asleep | Steps by day of the week |
| --- | --- |
| [![Median sleep latency of 20 minutes on weekdays and 5 minutes on weekends](docs/images/latency.png)](docs/images/latency.png) | [![Steps calendar with 13,661 steps on the busiest day](docs/images/calendar.png)](docs/images/calendar.png) |
| In **Sleep**, the median was 15 minutes shorter on weekends in this sample. The comparison includes 22 weekday nights and 9 weekend nights. | In [Activity](http://127.0.0.1:8501/Activity), switch **Trend** to **Calendar**. Each column is a week. Blue means zero steps and gray means no reading. |

</details>

## What you can explore

![Grafana Overview with scores, steps and sleep phases across 30 days](docs/images/grafana.png)

| Page | In Streamlit |
| --- | --- |
| Overview | Sleep, readiness, steps, stress and resilience. Compare steps with the next day’s sleep score or HRV with next-day readiness. |
| Sleep | Nightly phases, heart rate, HRV, time to fall asleep, naps, bedtime guidance and a [second device comparison](docs/exports.md#compare-two-devices). |
| Readiness | Temperature deviation and the nine score contributors, with missing factors identified. |
| Activity | Step calendar, calories, time without the ring and the main sleep after each workout day. |
| Body | SpO₂, stress, recovery, cardiovascular age, pulse wave velocity and VO₂ max. Diamonds flag changes in Oura's reported algorithm version. |
| Heart Rate | Daytime samples, their sources and the daily minimum, average and maximum. |
| Context | Tags, sessions and rest mode. Inspect scores up to seven days either side of an event. |
| Ring | Battery and charging history, hardware, firmware and a profile without email. |

**Curious how a reading gets here?** A `contributors.move_every_hour` score of 85 appears as
**Move Hourly** in Streamlit and **Move Every Hour** in Grafana.
[Follow the field from the API to both dashboards](CONTRIBUTING.md#trace-one-reading-from-the-api-to-both-dashboards)
or review [device coverage](docs/setup.md#what-the-ring-demo-covers).

## Use the data elsewhere

Download nightly readings on the **home page** and daily CSV files in **Overview**, **Sleep**, **Readiness**, **Activity** and **Heart Rate**.
The selected time range applies to each download. Zero is a measurement. Blank cells mean a reading is missing.
In **Sleep**, the JSON download keeps the daily score separate from the selected main sleep session.

* **Compare a watch and a ring.** Open **Sleep** > **Compare with another device** > **Download template**.
  Fill in your watch data and [compare time asleep](docs/exports.md#compare-two-devices) on each date.
* **Preview a week of oxygen data.** Open **Body** > **Export nightly SpO₂** to review up to seven averages.
  The [Apple Shortcuts guide](docs/apple-health.md) includes a sample file and a screenshot. The optional Apple Health
  import is experimental and still needs testing on an iPhone.

[Analyze your exports in pandas](docs/exports.md) · [See the database schema](postgres/init.sql) · [Check the API mapping](docs/operations.md#api-endpoints)

## Upgrade an existing installation

**Still on PostgreSQL 18?** Back up the database and configuration before updating the checkout.
Follow the [upgrade, restore check and rollback procedure](docs/operations.md#upgrade-an-existing-installation).

## Historical backfills

Review [what changed in a manual sleep import](docs/operations.md#manual-sleep-imports)
or reimport a collection over a date range with the [backfill guide](docs/operations.md#historical-backfills).
Read the notes about replacing older measurements before starting.

## Releases and contributions

Follow [GitHub releases](https://github.com/MaximeMichaud/oura-dashboard/releases) with **Watch** > **Custom** > **Releases**.
The [changelog](CHANGELOG.md) covers 30-second sleep phases in 0.4.0 and the PostgreSQL upgrade checks in 0.4.1.

Got a question the dashboards cannot answer? [Suggest a feature](https://github.com/MaximeMichaud/oura-dashboard/issues/new/choose)
with a synthetic example, or [trace a metric through the code](CONTRIBUTING.md#trace-one-reading-from-the-api-to-both-dashboards).

[Configuration](docs/operations.md#configuration) · [Troubleshooting](docs/operations.md#troubleshooting) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

Oura Dashboard is an independent project and is not affiliated with Oura.
