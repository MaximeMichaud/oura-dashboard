# Oura Dashboard

**[How much did you sleep this year?](https://maximemichaud.github.io/oura-dashboard/#sleep-totals)** Open your Oura Ring data export (ZIP)
or Apple Health export offline. No upload, installation or API key.

**[Open the viewer](https://maximemichaud.github.io/oura-dashboard/)** · [Get your Oura ZIP](https://maximemichaud.github.io/oura-dashboard/#oura-export) · [Apple Health](https://maximemichaud.github.io/oura-dashboard/#apple-health) · [Docker setup](#keep-your-history-on-your-server) · [Français](docs/sleep-year.fr.md)

No file? [Enter one night](https://maximemichaud.github.io/oura-dashboard/#enter-nights), [compare Oura with your watch](https://maximemichaud.github.io/oura-dashboard/#compare-devices)
or [check your sleep goal](https://maximemichaud.github.io/oura-dashboard/oura-sleep-goal/).

<a href="https://maximemichaud.github.io/oura-dashboard/">
  <picture>
    <source media="(max-width: 540px)" srcset="docs/images/sleep-year-mobile.png">
    <img src="docs/images/sleep-year.png" alt="Sleep in 2026. Each of the 318 strokes is one recorded night. Gaps mark missing dates.">
  </picture>
</a>

*Example with synthetic data. On the 290 dates recorded in both 2025 and 2026, median sleep rose
from 6 h 48 to 7 h 18. The viewer opens empty.*

## Quick start

* **Oura ZIP** · [Check dates](https://maximemichaud.github.io/oura-dashboard/#check-export) or [export CSV in the terminal](docs/cli.md#read-an-oura-zip-offline).
  Select **Keep my ZIP** for steps, scores, workouts and tags. Open a new ZIP for updates.
* **No file yet** · [Request your ZIP](https://maximemichaud.github.io/oura-dashboard/oura-without-subscription/#get-zip) even without a subscription.
  [Enter your nights](https://maximemichaud.github.io/oura-dashboard/#enter-nights) or paste wake dates and durations. Compare two weeks with five nights in each.
* **Saved files** · [Open a sleep CSV](https://maximemichaud.github.io/oura-dashboard/) or
  [reopen a private HTML report](https://maximemichaud.github.io/oura-dashboard/#reopen).
* **Docker** · [Start Streamlit](#connect-for-one-session) or
  [sync automatically](#keep-your-history-on-your-server) every 30 minutes, then [use the CLI](docs/cli.md).
  [Live access](https://support.ouraring.com/hc/en-us/articles/4415266939155-The-Oura-API) requires a membership on Gen3 and newer rings.

[Find a tool](https://maximemichaud.github.io/oura-dashboard/#find-tool) · [Sleep trends](https://maximemichaud.github.io/oura-dashboard/#sleep-trends) · [Sleep totals by date range, Excel and CSV](https://maximemichaud.github.io/oura-dashboard/#spreadsheet)

If the viewer helps, **star this repository** to find it again when your next export arrives.

### Your year in sleep

[Put sleep, steps and triple crowns on one card](https://maximemichaud.github.io/oura-dashboard/#daily-csv).
Check **Add nights** before opening your Oura ZIP. Pick a year or **All dates**, then
[preview your totals](docs/sleep-year.md#make-one-card-with-my-sleep-steps-and-triple-crowns).

**[Sleep calendar](https://maximemichaud.github.io/oura-dashboard/#sleep-calendar) · [Sleep clock](https://maximemichaud.github.io/oura-dashboard/#sleep-clock) · [My Oura totals](https://maximemichaud.github.io/oura-dashboard/#daily-csv)**

<p>
  <a href="https://maximemichaud.github.io/oura-dashboard/#sleep-calendar"><img width="32%" src="docs/images/card-calendar.png" alt="Sleep calendar. 218 of 318 nights reached seven hours."></a>
  <a href="https://maximemichaud.github.io/oura-dashboard/#sleep-clock"><img width="32%" src="docs/images/card-clock.png" alt="Sleep clock. The most common bedtime was 23:00 to 23:29."></a>
  <a href="https://maximemichaud.github.io/oura-dashboard/#daily-csv"><img width="32%" src="docs/images/card-daily.png" alt="Oura totals through December 26. 318 nights, 2,678,484 steps and 48 triple crowns."></a>
</p>

*Select a card to make your own. These examples use synthetic data. Share the PNG or
link to the empty tool. Keep your HTML report private.*

<details>
<summary>Oura ZIP, Trends CSV, Apple Watch, Garmin and Android watches</summary>

Sign in to [Oura Membership Hub](https://membership.ouraring.com/) and choose **Export data** →
**Request your data**. [Oura can take up to ten days to prepare it](https://support.ouraring.com/hc/en-us/articles/360025441594-Export-Share-Your-Oura-Data).
When Oura emails you, download the ZIP from the Hub and open it in the [viewer](https://maximemichaud.github.io/oura-dashboard/).
Already unzipped it? [Check up to four CSVs from one App Data folder](https://maximemichaud.github.io/oura-dashboard/#check-export).
Open `sleepmodel.csv` for sleep alone or [add scores and steps](docs/sleep-year.md#add-scores-and-steps).
[Look up a CSV column, unit or date](https://maximemichaud.github.io/oura-dashboard/oura-export-files/) without opening your export.
You can also [open an old Oura on the Web CSV](https://maximemichaud.github.io/oura-dashboard/oura-on-the-web/).

You can still [request your ZIP without a subscription](https://maximemichaud.github.io/oura-dashboard/oura-without-subscription/).
Oura doesn’t specify which details are included after membership ends.
[Check the last date of each measurement](https://maximemichaud.github.io/oura-dashboard/#check-export) on your device.
Already have an older ZIP? [Compare the two exports](docs/sleep-year.md#compare-two-oura-exports)
to spot missing nights and changes in sleep duration.

If Oura already writes sleep to Apple Health,
[open your Health export](https://maximemichaud.github.io/oura-dashboard/#apple-health)
or [turn your Apple Health nights into Excel or CSV](https://maximemichaud.github.io/oura-dashboard/apple-health-sleep-csv/).
[Compare Oura Ring and Apple Watch](https://maximemichaud.github.io/oura-dashboard/oura-vs-apple-watch/)
on one night by entering the two durations or across your history with a single Health ZIP.
[Check deep and REM sleep](docs/sleep-year.md#compare-sleep-stages-on-oura-ring-and-apple-watch)
to see which device recorded more on each date.
The viewer [estimates sleep from recorded intervals](docs/sleep-year.md#use-an-apple-health-export)
on your device. Times can differ from the Oura app.

[Compare Oura Ring and Garmin](https://maximemichaud.github.io/oura-dashboard/oura-vs-garmin/)
for one night or a week by hand. For more dates, [open Oura first](https://maximemichaud.github.io/oura-dashboard/#compare-devices)
and add [Garmin Connect sleep files](docs/sleep-year.md#compare-oura-ring-and-garmin-connect) (beta).
This beta compares time asleep on shared dates and explains which nights it skipped.

**Galaxy Watch, Pixel Watch or Fitbit?** [Compare your watch with Oura](https://maximemichaud.github.io/oura-dashboard/#compare-devices)
by entering time asleep from the two apps. One shared night gives you the difference.
You can also [start with your Oura ZIP](docs/sleep-year.md#compare-two-sources).

**How often are the two within 15 minutes?** With five shared dates, [preview a comparison card](docs/sleep-year.md#how-often-do-the-devices-agree-within-a-few-minutes)
with the median gap and counts at 5, 15 and 30 minutes. The card leaves out dates, device names and individual nights.

</details>

<details>
<summary>More tools, from sleep stages to Excel</summary>

| What would you like to do? | Start here |
| --- | --- |
| See my year in sleep | [See totals and monthly averages across years](https://maximemichaud.github.io/oura-dashboard/#sleep-totals), [save a year card](docs/sleep-year.md#monthly-and-annual-sleep-totals) or [find Oura’s Year in Review](https://maximemichaud.github.io/oura-dashboard/oura-year-in-review/). |
| How do my three Oura scores change together? | [See Sleep, Readiness and Activity by week or month](https://maximemichaud.github.io/oura-dashboard/#crowns). Compare medians on the same dates, find [your highest scores](docs/sleep-year.md#when-was-my-highest-oura-sleep-score) or see [days with all three crowns](docs/sleep-year.md#how-many-oura-crowns-did-i-earn). |
| How much of my time in bed was I asleep? | [Plot both durations on one scale](https://maximemichaud.github.io/oura-dashboard/#sleep-trends) for the same nights. [See the chart and file requirements](docs/sleep-year.md#time-in-bed-and-time-asleep). |
| When do I usually go to bed? | [Plot bedtimes and wake-ups on a 24-hour clock](https://maximemichaud.github.io/oura-dashboard/#sleep-clock). [See an example](docs/sleep-year.md#when-do-i-usually-go-to-bed). |
| Count nights with 7 hours of sleep or more | [Set any duration on your calendar](https://maximemichaud.github.io/oura-dashboard/#sleep-calendar) and [find your longest run](docs/sleep-year.md#count-nights-on-a-sleep-calendar). |
| How has my HRV changed over several months? | [Plot sleep and HRV on the same dates](https://maximemichaud.github.io/oura-dashboard/#sleep-trends) by night, week or month. Filter by weekdays or weekends. [Get an average across nine months](docs/sleep-year.md#average-hrv-over-several-months). |
| Did I sleep longer than last year? | [Compare the same dates in two years](https://maximemichaud.github.io/oura-dashboard/#compare-years). A night missing from either year drops out of both medians. |
| Compare two months or the weeks around a trip | [Choose two periods](https://maximemichaud.github.io/oura-dashboard/#compare-dates) and see the median and number of nights for each measure. |
| Did one incomplete night change my average? | [Mark the night](https://maximemichaud.github.io/oura-dashboard/#mark-nights) to [compare averages and export a copy without it](docs/sleep-year.md#leave-a-night-out-of-your-sleep-average). |
| When did I use an Oura tag? | [Save one tag’s dates as CSV or all tags in Excel](https://maximemichaud.github.io/oura-dashboard/#tag-dates), even without sleep data. [Which night goes with my tag?](https://maximemichaud.github.io/oura-dashboard/oura-tags/) |
| How did I sleep in the three nights after each workout? | [Mark nights](https://maximemichaud.github.io/oura-dashboard/#mark-nights) by hand or compare sleep and HRV after [an activity](docs/sleep-year.md#compare-sleep-after-workouts) or [a tag](docs/sleep-year.md#compare-nights-with-an-oura-tag) from your Oura ZIP (beta). Choose 1 to 7 nights and preview the difference before adding marks. |
| Was I usually in REM at 3 a.m.? | [Compare my sleep stages](https://maximemichaud.github.io/oura-dashboard/#sleep-stages) across 7, 14 or 28 dates. [See an example](docs/sleep-year.md#compare-sleep-stages-across-nights). |
| How often did I run or do yoga? | [Find workouts by activity and date](https://maximemichaud.github.io/oura-dashboard/#workouts) · [How sessions count](docs/sleep-year.md#find-past-workouts) |
| How does my daytime heart rate change? | [Open your ZIP](https://maximemichaud.github.io/oura-dashboard/#heart-rate-csv) and choose **Daily mean · awake**. [Compare weeks or months](docs/sleep-year.md#daytime-heart-rate-by-day-week-or-month). |
| Get heart rate for a workout or a few hours | [Open the heart rate tool](https://maximemichaud.github.io/oura-dashboard/#heart-rate-csv) (beta). [Check one timestamp](https://maximemichaud.github.io/oura-dashboard/oura-heart-rate-csv/) or [export the readings in local time](docs/sleep-year.md#export-heart-rate-readings-by-time). |
| Get overnight HRV, heart rate or sleep stages with UTC timestamps | [Open a night](https://maximemichaud.github.io/oura-dashboard/#overnight), choose the measure, then [download several nights in one CSV](docs/sleep-year.md#download-overnight-heart-rate-hrv-or-stages-as-csv). |
| What was my heart rate at 2:25 am? | [Open one night](https://maximemichaud.github.io/oura-dashboard/#overnight). Choose **Look up a time**, **Lowest** or **Highest** to [see heart rate, HRV and the sleep stage together](docs/sleep-year.md#follow-heart-rate-and-sleep-stages-through-one-night). [Read movement codes](docs/sleep-year.md#read-movement-codes-during-sleep) at estimated times. [Download heart rate, HRV or stages as CSV](https://maximemichaud.github.io/oura-dashboard/oura-sleep-stages/). |
| Compare Oura Ring and Apple Watch | [Enter one night or use your Health export](https://maximemichaud.github.io/oura-dashboard/oura-vs-apple-watch/). |
| How much did I sleep including naps? | [Open your Oura ZIP](https://maximemichaud.github.io/oura-dashboard/#naps) to count naps or [add naps and split nights](docs/sleep-year.md#how-much-did-i-sleep-including-naps-and-split-nights) by month or year. Check excluded dates and save a private CSV. |
| How many steps did I take this year? | [See weekly, monthly and yearly step totals](https://maximemichaud.github.io/oura-dashboard/#step-totals) from your ZIP or `dailyactivity.csv`. [Save a card or CSV](docs/sleep-year.md#count-steps-by-month-and-year). No ZIP yet? [Add up a week by hand](https://maximemichaud.github.io/oura-dashboard/oura-steps/). |
| Did I record more stress on weekends? | [Open the daily table](https://maximemichaud.github.io/oura-dashboard/#daily-csv) and check **Stress and recovery time** before opening your ZIP. Compare daily averages or [export average overnight SpO₂](docs/sleep-year.md#daily-spreadsheet-columns). |
| Get sleep, HRV, scores, steps and active calories in one file | [Export one row per Oura day](https://maximemichaud.github.io/oura-dashboard/#daily-csv) to Excel or CSV. Steps stay on the day you walked. Check **Add nights** for sleep and HRV, then [select dates and columns](docs/sleep-year.md#export-daily-scores-and-steps) (beta). |
| Get your nights into Excel | [Export one row per night](https://maximemichaud.github.io/oura-dashboard/#spreadsheet) with optional steps from the day before, or [convert a single duration](https://maximemichaud.github.io/oura-dashboard/oura-export/). |
| Print a sleep log or save a PDF | [Choose up to 31 dates](https://maximemichaud.github.io/oura-dashboard/#sleep-log). [See a two-week log](docs/sleep-year.md#print-a-sleep-log) with gaps left blank. |

</details>

<details>
<summary>Compare nights and check correlations</summary>

* [How did last night compare?](https://maximemichaud.github.io/oura-dashboard/#last-night)
  Check the latest night in your file against [the previous 28 days](docs/sleep-year.md#compare-one-night-with-the-previous-28-days).
  Each of the three measures shows how many earlier nights had a reading.
* **How much of last night was REM sleep?** Choose a date below the circle to see
  [sleep stages](docs/sleep-year.md#check-one-night). For a whole month, select **REM sleep** in
  [Trends](https://maximemichaud.github.io/oura-dashboard/#sleep-trends) and set both dates.
  You’ll see your [nightly average and the percentage of sleep spent in REM](docs/sleep-year.md#what-percentage-of-a-month-was-deep-or-rem-sleep).
* Switch to time asleep, heart rate variability (HRV), lowest heart rate, bedtime or wake-up.
  Zoom into a month or [save the year as CSV](docs/sleep-year.md#save-your-nights-as-a-spreadsheet).
* **How has my HRV changed over the years?** Pick **By year** in
  [Sleep trends](https://maximemichaud.github.io/oura-dashboard/#sleep-trends).
  Set the dates to see [your average HRV over the whole period](docs/sleep-year.md#average-hrv-over-several-months).
  Each point on the yearly chart shows the median for that year.
  [Jump to the highest five-minute HRV reading](docs/sleep-year.md#highest-hrv-by-night) in one month or across all selected nights.
* **Just started wearing your ring?** Compare the two halves of your history once you have five nights in each half,
  even across New Year's Day. The viewer opens the latest year with a measured night. Use the year in the title
  to switch years or compare the same calendar dates across years.
* **Do my ring and watch agree?** [Compare the same nights](docs/sleep-year.md#compare-two-sources).
  Type the times asleep from your watch or fill in the two-column CSV template.
  Still waiting for your Oura ZIP? Save the watch entries as a CSV and open it alongside your ZIP later.
  Choose **All years** to compare December and January together. See the difference on each
  shared date and the median across at least five pairs.
* **Do I sleep longer after a more active day?** In [Correlations](https://maximemichaud.github.io/oura-dashboard/#correlations),
  select [Add scores and previous-day steps](docs/sleep-year.md#add-scores-and-steps) before opening your ZIP.
  Choose **Steps and sleep** to pair Monday’s steps with Tuesday’s sleep. You can also
  [compare active calories with REM sleep](docs/sleep-year.md#compare-active-calories-with-rem-sleep).
  Each point shows the activity date. Save the pairs as CSV.
* **When I wake up later, do I sleep longer?** [Plot two measures together](https://maximemichaud.github.io/oura-dashboard/#correlations)
  for a month, the last 90 days or dates across years. Check any night behind the result or save
  the paired readings as CSV.
* **What about the next night?** Pair sleep with HRV on the following calendar day.
  [Compare Pearson and Spearman correlations](docs/sleep-year.md#explore-correlations) and check both dates on each point.

</details>

<details>
<summary>Save, reopen or share</summary>

Choose **Save offline HTML** in the [browser viewer](https://maximemichaud.github.io/oura-dashboard/) to download an empty
copy with all the current tools. **Save** in an open report keeps all imported nights.
You can also [host the empty viewer](docs/setup.md#host-the-empty-viewer) as a single HTML file.

The [v0.6.0 HTML download](https://github.com/MaximeMichaud/oura-dashboard/releases/download/v0.6.0/oura-sleep-viewer.html)
includes the date check, daily spreadsheet and comparison with the previous 28 days.
If you saved a report with v0.5.0, you can reopen it without the original ZIP.

**Make a poster** creates a PNG with dates and numbers hidden by default. Check the preview
before sharing. **Share the tool** gives you a link to the empty viewer.
[File formats and privacy](docs/sleep-year.md#work-offline).

Already running Streamlit? Open **Your sleep year** on the home page. Choose
**Include previous year** and **Include light and REM sleep** to compare sleep stages
across two years. The [terminal](docs/cli.md#save-your-sleep-year) can generate the
same file with `./oura year --previous --stages`.

</details>

<details>
<summary>Did I sleep longer when I woke up later? An example with 318 nights</summary>

All 318 nights in 2026 have a wake-up time and a sleep duration. The 158 nights with earlier
wake-ups had a median of 6 h 53 asleep. The other 160 had a median of 7 h 39.

[![Scatter plot of time asleep against wake-up time, with two group medians. Synthetic data.](docs/images/sleep-correlations.png)](docs/sleep-year.md#explore-correlations)

</details>

### Connect for one session

```bash
docker run --rm -p 127.0.0.1:8502:8501 ghcr.io/maximemichaud/oura-dashboard/streamlit:latest
```

Open [Streamlit](http://127.0.0.1:8502) on the same computer.

* **Open an Oura export (beta)** gives you two choices for your [Membership Hub](https://membership.ouraring.com/) download.
  * **Open a ZIP on this device** gives you an empty HTML viewer. Open the HTML file in your browser
    and choose the ZIP there. The archive stays on your device.
  * To explore sleep and HRV in Streamlit, unzip the archive and select `App Data/sleepmodel.csv`.
    [Four optional files](docs/setup.md#open-an-oura-export) add scores, step counts and workouts.
    The selected CSVs go to your Streamlit server. Use **Clear files** to end the session.
* **Live connection** uses [OAuth 2.0](https://cloud.ouraring.com/docs/authentication). Register an
  application in the [Oura developer portal](https://developer.ouraring.com/) with the redirect URI
  `http://localhost:8765/callback` and the [requested scopes](docs/setup.md#authorize-oura).
  Enter your client ID, choose **Authorize in Oura**, then return to the original tab with
  the full callback URL and your client secret. [How the callback works](docs/setup.md#standalone-streamlit).
  If Oura shows `invalid_scope`, [check your app’s permissions](docs/setup.md#if-oura-shows-invalid_scope).

Check **Timezone** in the sidebar. Standalone Streamlit starts with your browser's time zone when available.
Need a CSV every week? On **Home**, [choose your columns](docs/exports.md#choose-daily-csv-columns)
and **Previous 7 days**. A live connection can read new days. Files cover only the dates you imported.

### Keep your history on your server

[Choose a setup](https://maximemichaud.github.io/oura-dashboard/self-host-oura-dashboard/) for automatic sync,
a local CSV session or a static HTML viewer.

Use the full stack for sleep, recovery, activity and stress. The Python importer keeps your
history in PostgreSQL 19. Explore it in Streamlit and Grafana or [query it from your terminal](#read-your-history-from-the-terminal).
[Preview the Grafana dashboard](docs/images/grafana.png).

Sync uses an Oura OAuth app you can register during setup.
Gen3 and newer rings also require an active Oura Membership for API access.

For a **new local installation**, use Docker Compose v2, Make and Python 3.10+ on Linux or macOS.
Run setup on the Docker host. For a **headless home server**, [authorize Oura and open both
dashboards from your laptop over SSH](docs/setup.md#run-on-a-home-server-over-ssh).
The examples use `main`.
To stay on 0.6.0, use the [release source](https://github.com/MaximeMichaud/oura-dashboard/releases/tag/v0.6.0)
and follow the [instructions for versioned images](docs/setup.md#use-published-images) if you prefer prebuilt containers.

**Without Git**, [download the dashboard source ZIP](https://github.com/MaximeMichaud/oura-dashboard/archive/refs/heads/main.zip),
extract it and run `make setup` inside [`oura-dashboard-main`](docs/setup.md#install-from-a-source-zip).

**With Git**, run these commands in a terminal.

```bash
git clone https://github.com/MaximeMichaud/oura-dashboard.git
cd oura-dashboard
make setup
```

Confirm your time zone and ports. The helper creates a private `.env` with three different passwords,
then walks you through [Oura authorization](docs/setup.md#authorize-oura). Register an app at
[developer.ouraring.com](https://developer.ouraring.com/) with `http://localhost:8765/callback`.

Already have a configuration? [Continue setup](docs/setup.md#guided-setup) or
[upgrade your installation](#upgrade-an-existing-installation). For custom settings or
[prebuilt images](docs/setup.md#use-published-images), follow the [manual steps](docs/setup.md#prepare-the-local-stack).

Open the addresses printed by the helper. The defaults are [Streamlit](http://127.0.0.1:8501)
for comparisons and [Grafana](http://127.0.0.1:3000) for 105 panels.
Run `./oura status` to check the [first import](docs/setup.md#check-your-first-import).
Use `./oura today` to see today’s readings. Your night can appear before the scores arrive.

The Python importer syncs [19 Oura collections](docs/operations.md#api-endpoints)
every 30 minutes by default and revisits the last eight days for late updates.
Use `make down` to stop the stack and keep your history. Run `make up-full` in the same folder to resume.

Only the importer receives Oura credentials in this stack. Streamlit and Grafana read from
PostgreSQL with a read-only login. Keep both dashboards private. Anyone who can reach Grafana
can query the underlying data, including tag comments and profile details.

Run [`make backup`](docs/backup.md) to save your history. It tests a restore in a separate,
offline database while your dashboard keeps running. Store the archive privately. It is
unencrypted and excludes OAuth tokens, passwords and Grafana settings.
You can also [enable Grafana alerts](docs/alerts.md) for missed imports or a ring that has
stopped sending readings. Delivery is off by default.

![Sleep, deep sleep and HRV compared with personal medians, with the workout comparison selected](docs/images/sleep-patterns.png)

## Compare two periods

Did you sleep longer away from home? Did your readiness change too?

**In the browser**, [pick two date ranges](https://maximemichaud.github.io/oura-dashboard/#compare-dates)
to compare **medians**. See which nights counted for each reading, [including missing days](docs/sleep-year.md#compare-two-periods).
For scattered dates, [mark individual nights](docs/sleep-year.md#mark-nights) on the calendar.
Choose **Add scores and previous-day steps** before opening your Oura ZIP to see readiness too.

**In Streamlit**, compare **averages** and print a report.
Open **Overview** → **Check missing days or compare periods**. Check the gaps first, then
select **Compare periods** and choose the dates before and during the trip. Each average
shows how many days contributed. A day with zero steps counts. An absent day stays missing.

Turn on **Compare HRV with earlier periods** to see whether the difference in heart rate
variability falls within your [usual variation](docs/hrv-variation.md). The comparison uses
earlier windows of the same lengths and spacing. With too little history, you still see the
averages. [Save the comparison](docs/exports.md#compare-two-periods) as a self-contained HTML
file or print it to PDF.

<details>
<summary>Preview a one-page report with daily ranges, averages and coverage</summary>

In this example, the second period averaged **9 minutes more sleep** per night. Both periods
had a reading on all 15 days. [How to read the differences](docs/exports.md#compare-two-periods)

![Printable comparison of two 15-day periods using synthetic data](docs/images/period-report.png)

</details>

## Read your history from the terminal

**Have an Oura ZIP?** Use [Node.js 22.17 or later](docs/cli.md#read-an-oura-zip-offline) on the current `main` branch.
This prints one CSV row per date, including gaps. No install step or Docker required.

```bash
./oura zip export.zip --columns sleep_seconds,hrv_ms,steps
```

**Using automatic sync?** With the full stack running, these commands read the same database as the dashboards.
They make no calls to Oura and require no additional credentials.

```bash
./oura status                         # Check imports and ring freshness
./oura week --hrv-history             # Compare the last 7 finished days with the previous 7
./oura gaps --days 90                 # Find gaps and dates with 24+ hours of non-wear
./oura export activity --last 30      # Write the Activity CSV to stdout
./oura export daily --last 7 --columns sleep_seconds,hrv_ms,steps
(umask 077 && ./oura year --previous > "$HOME/oura-sleep-year.html")
```

The HTML report contains private nightly readings. The [CLI guide](docs/cli.md) covers custom periods, JSON output, private files and exit codes.
You can also [export 90 days of stress, recovery and overnight SpO₂](docs/cli.md#export-stress-recovery-and-oxygen-for-90-days).
For events missing from Oura, the importer has a separate [read-only comparison](docs/reconciliation.md).

## What changed in your sleep?

* **How did last night compare?** The home page compares time asleep, deep sleep and heart rate
  variability (HRV) against the previous 28 days. Each card shows how many nights contributed.
  With just the ZIP, [compare one night in your browser](docs/sleep-year.md#compare-one-night-with-the-previous-28-days).
  Switch **Measure** to lowest heart rate, breathing rate or temperature deviation.
  Choose **Workouts** to compare the night after a logged workout with other nights, or
  **Weekends** to compare Saturday and Sunday with weekdays.
* **Did I sleep better after walking more?** In **Overview**, open [Compare next-day scores](docs/exports.md#check-the-dates-behind-a-correlation).
  See each day’s step count beside the following morning’s sleep score. You can also compare
  HRV with the next day’s readiness. The table gives both dates for every pair.
* **Was I awake when my heart rate climbed?** Open **Sleep** → [Explore the Night](docs/exports.md#check-a-nighttime-reading).
  Tap a point to see the stage Oura recorded at that time, including awake time before and after sleep.
  Switch to HRV on the same clock, or look up the exact reading in the table.
* **How regular is my sleep?** Open **Sleep Schedule** to see your usual bedtime and wake-up time,
  how much they vary, and how far the middle of your night shifts on weekends.
* **How much sleep came from naps?** In **Sleep**, open [Total sleep with naps](docs/exports.md#count-naps-and-other-sleep)
  to see the main night and additional sleep separately. [See the chart](docs/images/sleep-with-naps.png).
* **What changed around a habit?** In **Context** → **Tags**, turn on **Explore scores around a tag**.
  Choose a tag and **Next day** to compare HRV, lowest heart rate, time asleep, sleep latency and
  two scores. Each row has its own count. A missing tag may simply mean you forgot to log it.

![A sample night with a heart rate of 65 bpm during an awake stage at 02:40](docs/images/night.png)

| Bedtimes and wake-up times | Before and after a logged event |
| --- | --- |
| [![A month of sleep schedules, weekday and weekend midpoints and usual times](docs/images/schedule.png)](docs/images/schedule.png) | [![Sleep, readiness and four night measurements with and without a reading tag](docs/images/tags.png)](docs/images/tags.png) |

## Read a week of sleep

In **Overview**, [compare the last two complete weeks](docs/images/week.png) and check how many days
contributed to each average. For a closer look, pick the lowest **Score** in the
[Grafana Sleep dashboard](http://127.0.0.1:3000/d/oura-sleep/sleep) and read across that row.
The [pandas example](docs/exports.md#compare-deep-sleep-scores-and-hours) pairs deep sleep points
with the actual hours of deep sleep.

![Seven nights with each daily sleep score and all seven contributors, from deep sleep to total sleep](docs/images/contributors.png)

<details>
<summary>Do I fall asleep faster on weekends? Which days had the most steps?</summary>

| Time to fall asleep | Steps by day of the week |
| --- | --- |
| [![Median sleep latency of 20 minutes on weekdays and 5 minutes on weekends](docs/images/latency.png)](docs/images/latency.png) | [![Steps calendar with 13,661 steps on the busiest day](docs/images/calendar.png)](docs/images/calendar.png) |
| In **Sleep**, it took 15 minutes less to fall asleep on weekends in this sample of 21 weekday and 9 weekend nights. [Check your medians from the CSV](docs/exports.md#compare-time-to-fall-asleep). | In [Activity](http://127.0.0.1:8501/Activity), switch **Trend** to **Calendar**. Each column is a week. Blue means zero steps and gray means no reading. |

</details>

## What you can explore

Use **Time Range** → **Custom dates** for a trip, a training block or a single day.
The dates follow you between pages. **All history** covers your local database or open files.
Direct API sessions can explore up to a year at a time.
With CSV files, you can explore the home page, Overview, Sleep, Readiness and Activity
depending on [which files you open](docs/setup.md#open-an-oura-export). Body, Heart Rate,
Context and Ring use the API or a synced database.

In Grafana, open **All dashboards** to switch between the eight views. **Overview** and **Sleep**
also have shortcuts at the top. If you already run Grafana, [import the eight dashboards](docs/operations.md#use-an-existing-grafana-instance)
and select your own read-only connection to this project’s PostgreSQL database.

![Grafana Overview with sleep and readiness scores, steps and sleep phases in the Last 30 days view](docs/images/grafana.png)

| Page | In Streamlit |
| --- | --- |
| Overview | Sleep, readiness, steps, stress and resilience. Check missing days, compare periods and download a printable report. |
| Sleep | Nightly phases, heart rate, HRV, naps, [bedtimes and regularity](docs/exports.md#read-your-sleep-schedule) and a [second device comparison](docs/exports.md#compare-two-devices). |
| Readiness | Oura’s score, temperature deviation and up to nine fields from the API or export. [Why these differ from the app](docs/exports.md#why-do-my-readiness-contributors-differ-from-the-app). |
| Activity | Step calendar, [five-minute activity blocks](docs/operations.md#five-minute-activity), time without the ring and sleep after each workout day. |
| Body | SpO₂, stress, recovery, cardiovascular age, pulse wave velocity and VO₂ max. A diamond marks the first reading whose [algorithm version](docs/operations.md#how-to-read-the-dashboards) differs from the last known one. |
| Heart Rate | See when your pulse changed, filter by source and [download the daily range](docs/exports.md#inspect-daily-heart-rate). |
| Context | Tags, sessions and rest mode. Inspect scores up to seven days either side of an event and compare the nights around a habit. |
| Ring | Battery level, charging and charger presence in the selected period. Current hardware, firmware and a profile without email. |

**Curious how a reading gets here?** A `contributors.move_every_hour` score of 85 appears as
**Move Hourly** in Streamlit and **Move Every Hour** in Grafana.
[Follow the field from the API to both dashboards](CONTRIBUTING.md#trace-one-reading-from-the-api-to-both-dashboards)
or review [device coverage](docs/setup.md#what-the-ring-demo-covers).

## Use the data elsewhere

Download nightly readings on the **home page** and daily CSV files in **Overview**, **Sleep**, **Readiness**, **Activity** and **Heart Rate**.
The selected time range applies to each download. Zero is a measurement. Blank cells mean a reading is missing.
In **Sleep**, download your [schedule CSV](docs/exports.md#read-your-sleep-schedule),
[calendar file (ICS)](docs/exports.md#add-your-nights-to-a-calendar) or a single night as JSON.
The JSON keeps the daily score separate from the main sleep session.

* **Missing Oura HRV in Intervals.icu?** [Prepare a Wellness CSV](docs/sleep-year.md#fill-a-gap-in-intervalsicu)
  from your ZIP for one reading and just the missing dates. Experimental, local download only.
* **Use last night in [Home Assistant](docs/home-assistant.md).** A dedicated database login reads
  one view with the latest night. A freshness check helps automations skip stale readings. Optional, on the same Linux host.
* **Compare a watch and a ring.** Open **Sleep** > **Compare with another device**.
  [Fill in the template or select your watch's annual CSVs together](docs/exports.md#compare-two-devices)
  to compare the same nights, even across New Year.
* **Preview up to seven nights of oxygen data.** Open **Body** > **Export nightly SpO₂** to review each nightly average and wake time.
  The [Apple Shortcuts guide](docs/apple-health.md) includes a sample file and a screenshot. The optional Apple Health
  import is experimental and still needs testing on an iPhone.

[Analyze your exports in pandas](docs/exports.md) · [See the database schema](postgres/init.sql) · [Check the API mapping](docs/operations.md#api-endpoints)

## Upgrade an existing installation

[Check your PostgreSQL version and test a backup](docs/operations.md#upgrade-an-existing-installation)
before updating the checkout. [Check that Git or the new ZIP still points to your database](docs/operations.md#update-the-code-and-check-the-database).
Follow the steps for [PostgreSQL 19](docs/operations.md#already-on-postgresql-19)
or [moving from 18 to 19](docs/operations.md#moving-from-postgresql-18-to-19).

Your existing Oura permissions still work. Older days keep their totals and gain five-minute
activity intervals [when imported again](docs/operations.md#five-minute-activity).

## Historical backfills

Review [what changed in a manual sleep import](docs/operations.md#manual-sleep-imports)
or reimport a collection over a date range with the [backfill guide](docs/operations.md#historical-backfills).
Read the notes about replacing older measurements before starting.

## Releases and contributions

[![CI](https://github.com/MaximeMichaud/oura-dashboard/actions/workflows/ci.yaml/badge.svg)](https://github.com/MaximeMichaud/oura-dashboard/actions/workflows/ci.yaml)
[![Release](https://img.shields.io/github/v/release/MaximeMichaud/oura-dashboard)](https://github.com/MaximeMichaud/oura-dashboard/releases)

Follow [GitHub releases](https://github.com/MaximeMichaud/oura-dashboard/releases) with **Watch** > **Custom** > **Releases**.
See the [changelog](CHANGELOG.md) for the offline reader, spreadsheet exports and dashboard changes in 0.6.0.

Got a question the dashboards cannot answer? [Suggest a feature](https://github.com/MaximeMichaud/oura-dashboard/issues/new/choose)
with a synthetic example, or [trace a metric through the code](CONTRIBUTING.md#trace-one-reading-from-the-api-to-both-dashboards).

[Configuration](docs/operations.md#configuration) · [Troubleshooting](docs/operations.md#troubleshooting) · [Report a vulnerability privately](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

The project code is available under the [MIT License](LICENSE). Third-party components keep their own licenses.

Oura Dashboard is an independent project and is not affiliated with Oura.
