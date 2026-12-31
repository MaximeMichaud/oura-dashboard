# Changelog

## Unreleased

* [Open an older Oura Trends CSV](docs/sleep-year.md#other-formats-and-troubleshooting) to compare bedtime with REM sleep. The viewer also reads light sleep and average resting heart rate when the file includes them.

* [Export all tags in one Oura history to Excel](docs/sleep-year.md#find-the-dates-of-an-oura-tag). The private workbook includes tag names and start dates. The CSV for one tag still contains dates only.

* [Turn an Oura ZIP into daily CSV or JSON](docs/cli.md#read-an-oura-zip-offline) with `./oura zip` and Node.js. Pick the dates and columns to include. The command uses the offline viewer’s file readers.

* [Compare two Oura exports](docs/sleep-year.md#compare-two-oura-exports) before replacing an older ZIP. Check the main sleep duration for each Oura date and see which nights are only in one file.
* [Find the highest five-minute HRV reading](docs/sleep-year.md#highest-hrv-by-night) across your selected nights, even across New Year. The chart also names the dates for each week, month or year you inspect.
* The Apple Watch and weekly steps guides ask before a language change clears your entries.

* Export stress, recovery and overnight SpO₂ from [Streamlit Home](docs/exports.md#choose-daily-csv-columns) with a live connection or automatic sync. In the [terminal](docs/cli.md#export-stress-recovery-and-oxygen-for-90-days), choose any of the three extra columns with `--columns`. Existing CSV and JSON exports keep the same defaults.

* Stage times are estimated from bedtime. Look for ≈ in the chart and table. Stage CSV files now end with `assumed_start`, set to 1, including in UTC.

* [Export daily stress and recovery time or average overnight SpO₂](docs/sleep-year.md#daily-spreadsheet-columns) to Excel or CSV. Choose the measurements before opening your ZIP. You can also compare average time in each stress and recovery zone on weekdays and weekends.

* On totals and device comparison cards, the printed address now opens the same empty tool as the QR code.
* [See how much of your sleep was deep or REM](docs/sleep-year.md#what-percentage-of-a-month-was-deep-or-rem-sleep) over any date range. Trends shows the average duration per night, the share of time asleep and the number of nights with a reading.
* [Read overnight movement codes](docs/sleep-year.md#read-movement-codes-during-sleep) alongside sleep stages when a full series is available. The chart and CSV mark the start time as estimated.

* [See your average HRV](docs/sleep-year.md#average-hrv-over-several-months) across the selected dates in Trends. Each night with a reading counts once, even when the chart shows weekly or monthly medians.
* [Check your export](docs/sleep-year.md#check-the-dates-in-your-oura-zip) and include nights in the daily table without choosing the files again. If only the sleep CSV in the ZIP is damaged, reopen the ZIP with nights unchecked to see your scores and steps.
* Save the nights you entered for your watch as a two-column CSV. Reopen it with your Oura ZIP later, even if you entered the nights across New Year.

## [0.6.0](https://github.com/MaximeMichaud/oura-dashboard/compare/v0.5.0...v0.6.0) (2026-12-31)

[Download the empty offline viewer](https://github.com/MaximeMichaud/oura-dashboard/releases/download/v0.6.0/oura-sleep-viewer.html)
or [read the release notes](https://github.com/MaximeMichaud/oura-dashboard/releases/tag/v0.6.0).
For Docker, use `OURA_IMAGE_TAG=0.6.0` with the `v0.6.0` checkout. The database schema is unchanged from v0.5.0.

### Changes since 0.5.0

* When a preview blocks JavaScript, the empty viewer links to the export instructions and a saved report explains how to [reopen it](docs/sleep-year.md#work-offline).
* Fix rounding when two decimal readings fall on either side of a half-tenth. For example, nightly HRV values of 10.1 and 10.2 ms now give a displayed median of 10.2 ms.

* [Compare a night with the previous 28 days](docs/sleep-year.md#compare-one-night-with-the-previous-28-days) in the offline viewer. See time asleep, deep sleep and HRV beside the median and number of earlier nights with each reading.
* [Export temperature deviation](docs/sleep-year.md#daily-spreadsheet-columns) from `dailyreadiness.csv` in °C. Choose it before you open the ZIP to see signed values, zeros and gaps by date in Excel or CSV.
* [Daily totals](docs/sleep-year.md#make-one-card-with-my-sleep-steps-and-triple-crowns) show the last reading for each series that stops early. Only the selected date range appears on the card.
* When you [compare two weeks](docs/sleep-year.md#compare-two-periods) after entering nights by hand, the comparison, card and CSV now keep the blank mornings at the end of your latest week.
* [Check your last seven days](docs/sleep-year.md#how-close-did-i-get-to-my-sleep-goal) under the 14-day goal. See nights on target, total sleep and your average per recorded night across New Year.
* [Make your own card](docs/sleep-year.md#work-offline) from the address on a shared image. Step totals, crowns, naps and sleep charts now point straight to their empty tools.
* [Start from a private checkout](docs/setup.md#checkout-permissions). The Python images keep their code readable by the app. Setup checks the PostgreSQL and Grafana mounts before you connect Oura.
* [Check the first import](docs/setup.md#check-your-first-import) from the Docker host. Main nights can appear while other collections load. Setup now distinguishes a refused sleep score request from an outage. `make status` includes stopped services.
* [Readiness](docs/exports.md#why-do-my-readiness-contributors-differ-from-the-app) now explains why the fields in Streamlit, Grafana and the CSV can differ from the Oura app after its December 2026 update.

* If Oura returns [invalid_scope](docs/setup.md#if-oura-shows-invalid_scope), the setup helper and Streamlit now explain which permissions to check.

* [Check missing heart rate and HRV readings](docs/sleep-year.md#follow-heart-rate-and-sleep-stages-through-one-night) from bedtime to wake-up. The CSV now includes time in bed. Samples exactly at wake-up are excluded even when the timestamps include fractions of a second.
* [Track daytime heart rate](docs/sleep-year.md#daytime-heart-rate-by-day-week-or-month) from Oura readings labeled `awake`. Inspect daily means, medians and ranges or export weekly and monthly summaries with the number of days measured.
* [Compare average and highest HRV](docs/sleep-year.md#highest-hrv-by-night) from your original Oura file. Check the sample count and jump from a weekly, monthly or yearly median to the night with the highest reading.
* [Follow average heart rate](docs/sleep-year.md#track-sleep-and-hrv-over-time) from the Oura sleep file across nights. The app can show a different average.

* [Paste up to 14 nights](docs/sleep-year.md#enter-nights-without-a-file) from a spreadsheet. Review wake dates and durations before adding anything to the report. Reopened an older copy? Select **Today** to add recent nights without losing earlier ones.
* [See your sleep average with and without a marked night](docs/sleep-year.md#leave-a-night-out-of-your-sleep-average). Choose a year or set your own dates, then save the unmarked nights to Excel or CSV without changing the original report.
* Check overlapping workouts by their UTC times and row numbers in the CSV for the selected dates.
* [Find the latest, longest and shortest nights](docs/sleep-year.md#monthly-and-annual-sleep-totals) in the report year. Check the date and time asleep down to the second, then select a night on the chart.
* [Find your highest Oura scores](docs/sleep-year.md#when-was-my-highest-oura-sleep-score) for one year or the whole export. Pick any tied date to see the other two scores that day.
* [Find past workouts](docs/sleep-year.md#find-past-workouts) in your Oura ZIP by date or activity. Count sessions and days separately and save dates, activity codes and durations as CSV.
* The [Excel and CSV guide](https://maximemichaud.github.io/oura-dashboard/oura-export/) and tool search now distinguish steps on the activity date from steps on the day before a night.
* Open your Oura ZIP once and reuse it in seven tools in the same tab. Choose **Keep my ZIP in this tab** before opening your sleep report. Each tool still waits for you to ask before reading its files.
* [Compare bedtimes by weekday](docs/sleep-year.md#which-days-of-the-week-do-i-sleep-the-longest). Each weekday, month and weekend now uses its own readings to find the median around midnight. A shift on another day could previously reverse the weekday and weekend comparison. The report and detailed poster also flag shifts when bedtime and wake-up would give conflicting directions.
* [Filter sleep trends](docs/sleep-year.md#track-sleep-and-hrv-over-time) by weekdays or weekends. Counts and CSV exports follow the same report dates on both charts.
* The terminal setup now starts listening for the Oura callback before printing the link, even when you pipe the output to a file.

* [Share two sleep medians](docs/sleep-year.md#compare-two-periods) as an image, with counts and the difference. The viewer leaves out dates, tag names and individual nights.
* [Look up Oura tag dates](docs/sleep-year.md#find-the-dates-of-an-oura-tag) by month or see which tags started on a date, even without sleep records.
* [Compare sleep and HRV after workouts](docs/sleep-year.md#compare-sleep-after-workouts) from the Oura ZIP or `workout.csv` (beta). Preview one to seven nights per activity date, even if you never added a tag.
* [Compare nights by Oura tag](docs/sleep-year.md#compare-nights-with-an-oura-tag) in the offline viewer (beta). Preview the same date or the next day before adding marks. Names and marks stay out of saved reports.

* [Count Oura crowns](docs/sleep-year.md#how-many-oura-crowns-did-i-earn) from daily scores in the ZIP. Check triple crown dates, export the scores as CSV or make a card with just the year and counts.

* [Explore Oura heart rate readings](docs/sleep-year.md#export-heart-rate-readings-by-time) beyond the sleep window. Choose a time zone and save the selected minutes or days as CSV. This separate beta tool reads only the heart rate files in your ZIP.

* [Share a sleep calendar](docs/sleep-year.md#count-nights-on-a-sleep-calendar) or a year card. The title and viewer address fit a centered square crop. Each preview lets you copy the link to the empty tool without sending the image.

* [Compare sleep with your own goal](docs/sleep-year.md#how-close-did-i-get-to-my-sleep-goal) from one entered night or 14 dates in your report. See the time below and above your goal separately, even across New Year. [Compare one night with your goal and Oura’s Sleep Need](https://maximemichaud.github.io/oura-dashboard/oura-sleep-goal/) without a file.

* See separate main sleep records on the same Oura date, even without a heart rate or stage chart. Follow the end date to the record and see which sleep counts in the report.
* [Check which date Oura used](docs/sleep-year.md#which-day-does-oura-use) when sleep ended the evening before. The viewer shows the recorded end date for that night and alongside a watch comparison, while keeping Oura’s date in the CSV.

* [Open an Oura ZIP offline from standalone Streamlit](docs/setup.md#open-an-oura-export). Download the empty HTML viewer and choose your ZIP in the browser. Only the CSV option sends files to your Streamlit server.

* [Open extracted Oura files in Streamlit](docs/setup.md#open-an-oura-export) with tabs, semicolons or commas. The reader accepts `sleep.csv` and two-date suffixes without renaming the files.

* [Export a week of readings](docs/cli.md#choose-a-week-of-daily-readings) with `./oura export daily`. Choose the columns and dates for a CSV or JSON file. Sleep, HRV, scores and steps stay on their Oura dates, including days without a night.

* [Choose daily CSV columns on Home](docs/exports.md#choose-daily-csv-columns) from your files, a live Oura connection or the local database. Preview a day, see how many dates have each reading and check whether the file ends on a potentially incomplete day.

* [Add up Apple Watch sleep stages](https://maximemichaud.github.io/oura-dashboard/apple-health-sleep-csv/) or [open a Health ZIP or XML](https://maximemichaud.github.io/oura-dashboard/#apple-spreadsheet) to export one row per night to Excel or CSV.
* The Apple Health spreadsheet now shows time zone warnings, and the saved report counts skipped readings only for the device you selected.
* Check the nights and shared wake dates for Apple Health sources before opening a report. The [Excel and CSV shortcut](https://maximemichaud.github.io/oura-dashboard/#spreadsheet) now opens the column picker for Health exports and manually entered nights too.
* Open **Tools** → **Share the empty tool** to show a QR code for a public tool or guide. Neither the file name nor your readings are part of the link.
* Keep the weekday with an Oura or Garmin time when moving back through the week. A rejected file drop leaves your report and any edits in place and explains what to do next.

* [Add up sleep including naps and split nights](docs/sleep-year.md#how-much-did-i-sleep-including-naps-and-split-nights) by month or year (beta). The separate CSV lists the Oura dates left out and why.
* [Count naps by month and year](docs/sleep-year.md#how-many-naps-did-i-take-this-year) from an Oura ZIP. Check the dates and exclusions, save a private CSV or share a PNG showing only the year and count.

* Swapping axes keeps the same pairs, even on consecutive nights. A scattered bedtime or wake-up schedule can no longer bring back a misleading clock correlation.

* [Compare Oura and Garmin sleep durations](docs/sleep-year.md#compare-oura-ring-and-garmin-connect) locally. [Enter one night or a week](https://maximemichaud.github.io/oura-dashboard/oura-vs-garmin/) or use extracted Garmin sleep JSON files (beta). The viewer lists skipped dates and keeps the watch readings out of your saved HTML report.

* [Compare two measures](docs/sleep-year.md#explore-correlations) on the same night or one calendar day apart. Choose Spearman’s rank correlation or Pearson’s linear correlation. Check both dates in the chart and paired CSV.

* [Check steps by week](docs/sleep-year.md#count-steps-by-month-and-year) across all years and download daily counts with each weekly total. See which dates were left blank after checking wear time and conflicting readings.
* [Total steps by month and year](docs/sleep-year.md#count-steps-by-month-and-year) from an Oura ZIP or `dailyactivity.csv`. See how many days contributed to each average, save a month or year as a PNG and download the 12 months as CSV. In the [daily table](https://maximemichaud.github.io/oura-dashboard/#daily-csv), keep Steps selected to check any week or date range. Without a ZIP, [add up a week](https://maximemichaud.github.io/oura-dashboard/oura-steps/) by hand.

* [See when you usually go to bed and wake up](https://maximemichaud.github.io/oura-dashboard/#sleep-clock) on a 24-hour clock. Check the counts for any half hour or save the year as a PNG.
* Jump straight to a comparison, chart or export from **Tools**. An open report lists the tools available for its readings. Back and Forward between tools on the same page keep the report open until you clear it.
* Keep the option to include nights when retrying a daily export. See which nightly measurements are missing or unreadable before you download.
* Read ambiguous bedtime and wake-up trends as separate dots on a 24-hour scale. Weekly and monthly views also check individual nights for changes of schedule, even with missing hours. Date comparisons keep both medians visible when the direction is unclear.

* [Export overnight heart rate, HRV or sleep stages](https://maximemichaud.github.io/oura-dashboard/oura-sleep-stages/) from your Oura ZIP. Check the times and durations of each awake period or download the recorded stages for up to 28 dates. Nightly summaries and private HTML reports still omit the series.
* [Plot two sleep trends](https://maximemichaud.github.io/oura-dashboard/#sleep-trends) on the same dates and download daily values or weekly and monthly medians with their reading counts.
* See which daily CSV is duplicated inside a ZIP or a selection of files. Check the column names when a sleep file has an unexpected header.

* [Choose daily columns](docs/sleep-year.md#export-daily-scores-and-steps) for Excel or CSV. Optionally put sleep, stages, HRV, lowest heart rate and times alongside scores and steps. Each measure keeps its own Oura date.

* Open a single `sleep.csv` or a sleep or daily CSV with two dates in its name under `App Data`. If the sleep rows have the wrong number of columns, the viewer explains why it cannot read them.

* Keep scores and steps separate when two folders in a ZIP have names that differ only in case. File names still accept upper or lower case.

* [Compare sleep stages across nights](docs/sleep-year.md#compare-sleep-stages-across-nights) from an Oura ZIP. Align up to 28 dates by time since bedtime or local clock. Jump to a whole hour and inspect the stage under the marker.
* Type a date from another year to open the right night. The arrows now cross New Year when both years are in the file.

* [Explore sleep correlations](docs/sleep-year.md#explore-correlations) across years or over the last 30 or 90 days in your file. The chart and paired CSV use the same dates.

* Open a saved report even if the file manager added `.txt`. The viewer distinguishes a damaged copy from an empty tool and gives directions if you picked a ZIP. Calendar and sleep total images include the year in their filenames.

* [Find your Oura Year in Review](https://maximemichaud.github.io/oura-dashboard/oura-year-in-review/) or build a summary from your own dates. Open the calendar, compare two periods or mark individual nights straight from the viewer’s home page.

* Keep **Your sleep year** in place when the comparison controls first load in Streamlit, so a click can open the panel even on a slow connection.

* [Add up your sleep by month and year](docs/sleep-year.md#monthly-and-annual-sleep-totals). Save a CSV with twelve monthly rows or make a year card that leaves out dates and individual nights.

* [Reopen a private HTML report](https://maximemichaud.github.io/oura-dashboard/#reopen) with the latest viewer, even when a phone shows only a file preview. Make a calendar or print a sleep log from nights saved with v0.5.0 or Streamlit.

* [Check which dates an Oura ZIP covers](docs/sleep-year.md#check-the-dates-in-your-oura-zip), including after a membership ends. See the first and last usable dates for each measure and open readable daily files even when a different file is missing or damaged.

* [Export daily sleep, readiness and activity scores and steps](docs/sleep-year.md#export-daily-scores-and-steps) to Excel or CSV from an Oura ZIP, even without a recorded night. This beta keeps steps on their original date. A full day without the ring leaves steps blank, even if a duplicate row gives a count.

* [Import the eight dashboards into an existing Grafana instance](docs/operations.md#use-an-existing-grafana-instance). Choose the PostgreSQL connection for your Oura history without changing your default data source.

* [Count nights on a calendar](docs/sleep-year.md#count-nights-on-a-sleep-calendar) for a duration you choose. Inspect monthly totals and consecutive nights, including ties, or save the calendar as a PNG.

* [Copy a public link](docs/sleep-year.md#work-offline) or use your device’s share menu to recommend a tool or guide, even from a saved report. No private file names, dates or measurements are included.

* Open older Trends files with a Windows degree sign in the temperature header. If a timestamp lost its UTC offset, the viewer now points to the two columns to check.
* [Find your sleep history after Oura on the Web](https://maximemichaud.github.io/oura-dashboard/oura-on-the-web/). Check the columns and units in a Trends CSV, request a fresh ZIP or go straight to the [correlation chart](https://maximemichaud.github.io/oura-dashboard/#correlations).

* [Mark nights on a calendar](docs/sleep-year.md#mark-nights) to compare scattered dates with the rest of your nights. Your marks stay in the open report.

* [Compare two periods](docs/sleep-year.md#compare-two-periods) in the offline viewer. Pick your own dates or two consecutive weeks and check which nights contributed to each median.

* [Follow one night](docs/sleep-year.md#follow-heart-rate-and-sleep-stages-through-one-night) in the browser. Open your original Oura ZIP to see sleep stages alongside heart rate or HRV, including gaps and awake time. The overnight readings stay out of saved reports.

* [Check one night of Oura and Apple Watch sleep](https://maximemichaud.github.io/oura-dashboard/oura-vs-apple-watch/) by entering the durations from both apps. Leave unknown readings blank.

* [Compare sleep stages](docs/sleep-year.md#compare-sleep-stages-on-oura-ring-and-apple-watch) between Oura Ring and Apple Watch. See which recorded more on shared dates and download the differences in seconds. The comparison keeps the second device out of your saved report.

* [Print a sleep log](docs/sleep-year.md#print-a-sleep-log) or save a PDF for up to 31 dates. Start with time asleep and choose any other readings to include. Dates without measurements stay blank.

## [0.5.0](https://github.com/MaximeMichaud/oura-dashboard/compare/v0.4.1...v0.5.0) (2026-12-28)

Open your Oura ZIP or Apple Health export in the [offline viewer](docs/sleep-year.md#work-offline).
Compare your sleep on matching dates, check a single night or export selected readings to Excel or CSV.
For automatic sync, try [guided setup](docs/setup.md#guided-setup) and [the terminal reader](docs/cli.md).

**Upgrading an existing installation?** [Test a backup before updating](docs/operations.md#upgrade-an-existing-installation).
The migration adds two optional columns for five-minute activity data. [Existing days keep their totals](docs/operations.md#five-minute-activity).

### Changes since 0.4.1

* Recognize revised Oura nights in Apple Health even when a valid stage contains an empty record. Keep both versions for review when a damaged stage at either edge could explain a shorter night. Flag joined periods over 24 hours.

* Show how to reopen a saved report in a browser when a file preview has JavaScript disabled.

* Keep the selected night and its text in place when resizing a device comparison or correlation plot.

* Make the project code available under the [MIT License](LICENSE). The offline viewer and both application images include the notice.

* Choose **Include light and REM sleep** in Streamlit or run `./oura year --stages` to add stage durations to a private report. You can see how many nights have each reading before saving.

* Download the sleep year with the options selected at the click, even just after removing a year or the scores. Streamlit no longer gives the browser a cacheable link to the report.

* [Check the sleep stages for one night](docs/sleep-year.md#check-one-night) or compare a stage across the year. Open your Oura ZIP or Apple Health export and save the recorded durations as XLSX or CSV.

* Read quoted decimal commas and AM/PM times after a spreadsheet saves the CSV. Keep **Open my export** in view when the browser is zoomed in.

* Reopening **Your sleep year** in Streamlit resets the file to the year and options shown. A collapsed panel could previously keep an extra year or daily scores in a private download from CSVs.

* Keep readings such as `47,125` ms and `12 345` steps when reopening a viewer CSV after a spreadsheet edit. Count unreadable cells by measurement and flag ambiguous sleep durations.

* [Go straight from your Oura ZIP to Excel or CSV](https://maximemichaud.github.io/oura-dashboard/#spreadsheet). Check the available years and any import warnings before you download.

* Show the HRV reading date alongside its next-day readiness date in Overview. Keep scores visible across missing nights and make points near the plot toolbar easier to inspect.

* Align date labels with the matching nights on the two-device chart, including short periods across New Year.

* [Export nights as XLSX or CSV](docs/sleep-year.md#choose-dates-and-columns-xlsx-or-csv) in the offline viewer. Choose the dates, readings and CSV decimal separator. Keep time asleep to reopen selected nights, including dates across years.

* Open the selected two weeks on the matching year, including December when January already has entries. Keep keyboard focus on the next step after a manual download.

* Keep the selected night and two weeks when editing older entries. Replace the next value when pressing Enter, and keep the warning about unsaved edits until you confirm the download.

* Confirm a change of dates before moving the entry boxes. Warn before discarding typed nights and show when a private report needs a new copy.

* Withhold correlations when sleep schedules put bedtimes and wake times in conflicting orders or span at least 12 hours on the clock. Keep each pair on the chart and in the CSV.
* Keep the selected pair in view when swapping axes or changing the coefficient or language.

* [Enter time asleep](https://maximemichaud.github.io/oura-dashboard/#enter-nights) while you wait for your Oura export. Compare two weeks, save a private report and reopen it to add nights.

* Keep the Oura date in Grafana's daily tooltips even when the browser and PostgreSQL disagree about a local clock change.

* Compare two devices across New Year with **All years**. The offline viewer flags nights outside the selected year and includes the full comparison in the CSV.
* Explain how to split the template headings in a spreadsheet and warn about short values that could be hours entered as minutes.
* Compare your ring with a [watch CSV](docs/sleep-year.md#compare-two-sources) in the offline viewer. The two-column template also works in Streamlit. Both readers flag ambiguous decimal and thousands separators in filled templates.
* Keep the Apple Health error and retry button visible on small screens. Explain when the browser cannot access the original file.
* Show the measurement date on Grafana summary cards and tie daily trend tooltips to the date of each reading. Missing readings leave gaps, including on narrow screens.
* Check the original Compose project before upgrading from Git or a ZIP. Allow older importers time to save an authorization in progress before the backup.
* Keep the Change column inside the margins on A4 and Letter, even with a wide fallback font or few readings over a long period.
* Limit Docker build inputs to application files. Git now ignores new CSV, ZIP and XML files, including renamed downloads.
* Give the optional calendar poster a distinct filename, `oura-sleep-details.png`, to help you choose the right image to share.
* In Grafana, date the Activity cards, preserve empty days between bars and keep each heart rate dot tied to its own time and source.
* Show individual battery readings in Streamlit and Grafana. Include UTC offsets in the Grafana charging table when the clock repeats an hour.
* In Grafana Context, show all sessions in range, flag missing times with a blank duration and count only the selected days of each rest period.
* Keep Grafana's sleep stages, steps and readiness trend on the dates you select, including **Yesterday** and **Previous month**.
* Show the number of measured days in each week, date the stress and bedtime cards, and keep missing readings separate from zeros in [Grafana](docs/operations.md#how-to-read-the-dashboards).
* Choose scores and steps directly in the Oura export guide. If a file fails to open, retry from the keyboard with instructions for the files you chose.
* Read sleep and readiness scores and previous-day steps from an unpacked Oura export. [Select the CSVs together](docs/sleep-year.md#add-scores-and-steps) in the offline viewer.
* Count overlapping workout minutes once per Oura day in Grafana. Show local dates across midnight and keep incomplete totals blank. Give steps and walking distance separate axes.
* Include unnamed workouts in the activity table and type breakdown in both dashboards.
* Make Home Assistant wait for a successful import before acting on new sleep or readiness readings. [Update the view](docs/home-assistant.md#update-change-the-password-or-restore) to apply the change without rotating the password.
* Explain how to retry a manual command after an interrupted OAuth refresh. Keep free-form error details out of the importer logs.
* In Body, review wake times that fall on a different date after travel. Keep the original Oura day and export the instant in your phone’s time zone.
* Reject sleep timestamps without an offset during sync so the database cannot supply the wrong time zone.
* Stop an import if it loses its PostgreSQL lock. Retry saving a rotated OAuth token after a database outage without overwriting a newer authorization.
* Send import values separately from SQL and limit the details PostgreSQL logs when it rejects a row.
* Skip the public IP lookup that Streamlit used to display a server address at startup.
* In Overview, count only days with missing readings as incomplete. List dates with at least 24 hours of reported non-wear separately, even when all readings are present.
* Keep days without readings visible through the end of the selected period on Home. Show a one-day personal range and keep main nights with only heart or breathing rate when that measure is selected.
* Leave gaps for negative heart rate and HRV samples in Sleep. Explain why the nightly low can differ from the chart.
* Pick up end dates added to older multi-day tags by checking the configured tag history once a day.
* Keep successful imports current after a time zone change, even if the new local date is earlier.
* Flag future sync times and show each collection’s status beside its name in Grafana. An import from the future keeps the optional Home Assistant sensor from triggering.
* Report a pending main sleep update in [`./oura status`](docs/cli.md#read-the-import-status). With `--strict`, the command exits with code 4 until the dashboard catches up.

* [Check for sleep sessions Oura no longer returns](docs/reconciliation.md#check-a-night-that-looks-too-long) without deleting a night or nap.
* Keep valid nights visible if a sleep record is malformed or authorization expires mid-import. Stop a manual import or check with Ctrl+C and retry it safely.
* Give the importer up to 90 seconds to save a replacement OAuth token during shutdown. Omit request URLs with page tokens from debug logs.
* Count sync delays from the last successful date. Handle repeated keys without sending the same day or instant twice in one bulk statement.
* Keep optional ring alerts accurate when another collection is late or a sync outage coincides with a reminder.
* Show bedtimes or wake-up times exactly 12 hours apart without calling either one earlier in the sleep year viewer and poster.
* Skip the sleep lookup for today's workouts in Activity. Earlier workout days still show the following night's sleep and HRV.
* Keep every selected date in the sleep schedule CSV and table. Mark widely split schedules as “Varies” and calculate the ± margin from the displayed times.
* Stop the background importer with `make down` and include its output in `make logs` after guided setup.
* Open CSVs up to the full 32 MiB limit for Oura exports and 1 MiB for watch comparisons in Streamlit.
* Let `make setup` reuse the callback port after an Oura connection closes. A program still listening on the port blocks setup.
* Run `./oura` inside a shell loop or a piped script without losing the next input lines.
* Respect the browser's text size in the sleep year viewer. On narrow screens, larger labels move outside the ring and the download buttons stay in view.
* Start Streamlit's annual report with the latest year that has a measured main sleep in your files or database.
* Keep the requested page, date range and time zone when retrying a database connection.
* Check that the dashboard and importer can read their entry points before guided setup asks for Oura credentials.
* Reach all eight Grafana dashboards from any view. Read the full card titles and follow the dates on the steps charts.
* Read counts and percentages under the workout, session and heart rate charts in Grafana. Categories with equal counts now have distinct slices.
* Count the end date as part of the 30 days of steps and seven days of readiness in Grafana.
* Skip Grafana's suggested plugin downloads on fresh installations. Existing plugins stay in place.
* Compare HRV using unrounded averages and check up to a year of earlier nights when a short comparison has gaps.
* Round average sleep directly to minutes in Overview, terminal tables and printable reports. Keep the average marker inside the measured range.
* See how many nights your file contains across years and open another year directly from the top of the sleep viewer. Check the reading for the date shown before moving the arrows.
* Read the value of every slice in the legend, including small slices that cannot fit a label.
* Keep steps and scores when an activity duration is missing or unreadable. See the measured times and which ones are missing in Activity.
* Keep the import button in place while fonts load. Check the live connection instructions without losing the CSVs you selected.
* Keep the selected time zone in the URL when switching pages quickly.
* Clear a watch comparison in Sleep and load another CSV immediately.
* Keep the nightly readings table open when you switch measures. Prepare the CSV when you open the table so it reflects your latest selection.
* See the exact date and minutes for each sleep latency reading alongside the seven-day average. Count missing days, see short delays in seconds and download a daily latency CSV.
* Show awake stages and readings at both ends of the main night in Sleep and Grafana. In Streamlit, inspect the samples in a table or hide the outer awake periods. Run `make migrate` on existing PostgreSQL 19 installations to update Grafana's night view.
* Compare watch readings across New Year in Sleep by selecting both annual CSVs together. Read quoted decimal commas in spreadsheet templates.
* Label the recorded date on single-night sleep charts and include years when sleep patterns or nap totals cross New Year.
* Keep the most recent activity readings and the last group of contributors visible when a newer day is incomplete. Label older values with their dates.

* Keep valid nights when an Oura CSV also contains an impossible duration. Show missing times, daily file coverage and incomplete import warnings in saved sleep years.
* Keep the selected time zone in the URL even when opening Sleep immediately from the home page. Carry custom dates through to Overview when only a daily score is available.
* Keep battery and heart rate charts available across clock changes even when PostgreSQL uses local time. Show each session, tag and rest mode timestamp with the offset for that date in the selected time zone.
* Separate charging from charger presence in Ring. Check each sample in Streamlit and Grafana, including missing states. Show unavailable firmware or hardware as N/A.
* Explain how to import dashboard CSV files in a spreadsheet with a decimal point, including when the system uses a decimal comma.

* Zoom in to check the sleep poster before sharing. The PNG keeps its full size and fits long labels without squeezing the text.
* Keep the full year in view when a single measure covers just one month. Remember the selected correlation measures even when that section is closed.
* Keep the Oura client ID visible when switching pages during sign-in, including in WebKit.
* Wrap Streamlit charts and cards to fit beside the sidebar. Label a single night with its date and keep both years visible when a sleep schedule crosses New Year.
* Keep the date being typed in the sleep viewer. A leading zero could turn March 3 into March 30. Keep keyboard focus visible when choosing a month, reaching a year boundary or clearing a file.
* Label weekly bars with their Monday, leave empty weeks visible and round each tooltip the same way as the seven-day cards. On narrow charts, the toolbar now sits above the title.
* Leave gaps between heart rate samples, keep source colors consistent and label averages with their first reading. Streamlit groups long histories for faster zooming. The daily CSV still uses every reading.
* Leave gaps in resilience for unmeasured days. Show the breathing disturbance index out of 100, VO₂ max in mL/kg/min and cardiovascular age up to 100 years in Streamlit and Grafana.
* Mark an observed change in Oura's algorithm even when the previous known version predates the selected period. Identify today's stress and recovery durations as partial.
* Keep cards and daily charts in sync after an import. **Refresh readings** reloads the source in the current session.
* Keep daily scores and resilience levels when the contributors are null, and stress durations when the summary is blank.
* Explore all nine readiness contributors by group. The temperature baseline now crosses missing days while readings stay blank.
* Keep the sleep schedule and nap downloads and the comparison controls in place while tables and charts load.
* Show local dates on activity blocks that fall outside the Oura day. Display workout times in the selected time zone, count overlapping minutes once per day and leave unknown durations blank.
* Use the last activity record for a day and the last version of a workout when Oura repeats them across API pages.
* Keep both copies of a repeated midnight on the right day in Heart Rate and Ring. Count corrected samples once and round heart rate averages consistently in live and synced views.
* Count tags that started before the selected dates in Context. Compare sleep and readiness without reading activity, and explain why **Next day** needs two dates.
* Put the latest measured night first in the home table. Keep the CSV button in place as the table opens and omit empty dates from the file, matching the terminal.
* Retry an interrupted Oura API read in the same Streamlit session. Show how long to wait when requests are limited and keep unfinished collections out of downloads.
* Add sleep and naps in seconds before rounding. Account for overlapping intervals even when an episode lacks a duration. The CSV flags overlaps between different Oura dates and leaves those totals blank.
* Keep nonpositive nightly HRV averages out of Streamlit and Grafana trends, weekly averages and comparisons. The next-day table shows each pair in date order, even for unsorted files.
* Keep the other two scores and the sleep year available when Oura declines access to a daily collection. The affected score is marked unavailable.
* Distinguish variable sleep schedules from missing times in correlation groups. Read daily files with trailing semicolons and match the language and month buttons to their spoken labels.
* Release the PostgreSQL import lock before disconnecting so an immediate retry can start after an import or a missing-record check.
* [Pair each night with the previous day's steps](docs/sleep-year.md#add-scores-and-steps) and its sleep and readiness scores. Opt in when opening an Oura ZIP, in Streamlit or with `./oura year --daily`. The private HTML, nightly CSV and paired CSV keep the selected readings.
* Require an explicit choice of a second Health source. Identify possible duplicate ring data, mark revised or ambiguous dates and suggest another year when it has more shared nights.
* Try other years with matching dates before comparing two halves of a history. Identify isolated clock readings that make a correlation ambiguous.
* Copy the empty viewer's public link from a private report without including any measurements.
* Keep local times consistent over New Year and use separate bedtime and wake-up offsets in CSV and direct API sessions. Hide ambiguous clock comparisons and skip invalid sleep durations over 24 hours.
* Use the browser time zone by default in standalone sessions, identify readings that Oura refuses to share and release prepared downloads when you clear your files.
* Show missing sleep stages explicitly and keep incomplete nights out of phase percentages.
* Fit Grafana's sleep timeline to the recorded stages so that short nights stay legible on a phone.
* [Compare a ring and a watch](docs/sleep-year.md#compare-two-sources) on the same dates, from an Oura export and Apple Health or two sources in Health. Export nightly differences without merging the sources.
* [Explore correlations](docs/sleep-year.md#explore-correlations) between two sleep measures in the browser and save the pairs as CSV.
* [Save all nights for one year](docs/sleep-year.md#save-your-nights-as-a-spreadsheet) as a spreadsheet from the browser. Reopen the CSV with clock times and source type preserved.
* Use Apple Health time zone metadata when available, flag uncertain clock times and detect likely Oura rewrites of a night. Accept older Oura Trends CSV headers when timestamps confirm the units.
* Run `make setup` to [connect a new installation](docs/setup.md#guided-setup). Confirm your time zone and local ports, generate passwords and authorize Oura from the same terminal.
* [Open your sleep year](docs/sleep-year.md) from an Oura ZIP or sleep CSV in a single offline HTML file. Compare matching dates, inspect individual nights and create a PNG poster. The viewer works in English and French.
* Send only the poster preview to your device’s share menu where supported. Dates and numbers are off each time you open the preview.
* Download a private sleep year from Streamlit or run `./oura year --previous` to include the preceding calendar year. Each report shows how many nights were measured.
* Compare matching calendar dates by default, including when years have different gaps. Compare the two halves of short histories across New Year's Day. Saved files reopen on the selected comparison.
* Estimate sleep from one source in an [Apple Health export](docs/sleep-year.md#use-an-apple-health-export) while waiting for an Oura ZIP. The browser reads the file locally.
* Register new OAuth applications in the Oura developer portal. Existing Oura Cloud applications keep a separate edit link.
* Read your history from the [local CLI](docs/cli.md). Check import and ring status, find gaps, compare periods and export nights, scores, activity, workouts or tags to CSV or JSON.
* Compare two periods in Overview and save a [printable report](docs/exports.md#compare-two-periods). Optionally compare HRV differences with earlier periods of the same lengths and spacing.
* Include naps in a separate daily sleep total and CSV. Download main sleep times as an [iCalendar file](docs/exports.md#add-your-nights-to-a-calendar).
* Allow [Home Assistant](docs/home-assistant.md) to read the latest main night through an optional, dedicated database view.
* [Check for events missing from Oura](docs/reconciliation.md) without deleting records. Keep response URLs and page tokens out of retry messages.
* **Script compatibility**. One-off imports now exit with status 1 on failure or a skipped run. Unknown or repeated collections exit with status 2 before connecting. Check the exit status before running an export.
* Run Streamlit and Grafana with the same read-only PostgreSQL role in Compose. Only the importer receives Oura credentials. Standalone Streamlit still supports direct OAuth.
* Open an Oura Membership Hub export in standalone Streamlit (beta). Explore your own sleep history in one session using CSV files, with optional scores, steps and workouts.
* Choose custom dates for charts and downloads. Open all history in PostgreSQL or a file session. Completed historical periods include their final day in weekly averages.
* [Use prebuilt images](docs/setup.md#use-published-images) for the importer and Streamlit in Compose. Local builds remain the default.
* Include the last requested day of sleep, activity and workouts in both the importer and the direct API dashboard. Use the recorded Oura date for workouts near midnight.
* Open a connected user's latest night or guide a new user through Oura authorization. An unavailable database or expired connection never falls back to sample data.
* Compare six nightly measures with the previous 28 days, nights after workouts and weekends. Export the daily readings and groups used in each comparison.
* Start a disposable 90-day demo of Streamlit and Grafana with `make demo`. The sample stack has its own database and no importer.
* Explore sleep phases alongside heart rate or HRV, see the latest nap separately and compare weekday and weekend sleep latency.
* Compare complete weeks, inspect pairs of consecutive dates, and see which days and readiness contributors are missing.
* Explore bedtimes and wake-up times, variation and weekend shifts. Download the calendar with local clock times and elapsed minutes.
* Compare two scores and four overnight measurements around a tag, with counts for each group. Compare workouts with the following night.
* Compare sleep duration with a second device from a temporary CSV. Explore a step calendar, time without the ring and five-minute activity blocks when recorded by Oura.
* Download dashboard CSVs, a selected night's summary and up to seven SpO₂ averages. A separate experimental Apple Shortcuts generator defaults to preview only. Apple Health writes still need device validation.
* Show the daily score alongside sleep contributors in Grafana, preserve gaps in daily trends and exclude today's partial steps from weekly averages.
* Check which scores are available today and see when the latest usable values were recorded. Keep demo readings consistent when changing the time range.
* Report distinct days added, updated and unchanged for manual daily sleep imports. Omit rejected row values from database error summaries.
* Save PostgreSQL history with [`make backup`](docs/backup.md). Each archive is checked by restoring into an isolated database and comparing the contents of every included table.
* Opt in to [webhook alerts](docs/alerts.md) for missed imports and for a ring with no heart rate or battery readings in 48 hours. The default stack has no delivery address.

Upgrading from 0.4.1 adds two nullable columns to `daily_activity` automatically.
Existing totals are preserved and no new OAuth permissions are required. See [five-minute activity](docs/operations.md#five-minute-activity) for older dates.

## [0.4.1](https://github.com/MaximeMichaud/oura-dashboard/compare/v0.4.0...v0.4.1) (2026-12-25)

Oura Dashboard 0.4.1 is a documentation release. It completes the PostgreSQL 19 upgrade guide and corrects the command-line examples. Application code, dashboards and the database schema are unchanged since 0.4.0.

### Documentation

* Add a PostgreSQL 18 backup and restore check before the upgrade. The commands preserve existing backups and scratch databases and compare the number and date range of nights before removing the test copy.
* Run the CLI examples through Compose. The previous `python -m oura_ingest.cli` form failed from the repository root and did not load `.env`.
* Explain how Renovate's Monday schedule and limit of two pull requests per hour can delay updates. Identify which updates merge automatically and which require review. The rules are unchanged.
* Give the 0.4.0 entry separate upgrade notes, the retry and scheduler fixes it left out, and a full changelog link.

### Validation and Maintenance

* Test the upgrade from 0.3.1 with synthetic data, including the rollback to PostgreSQL 18 with both dashboards.
* Check that the backup procedure stops on an existing directory, a database name collision or a mismatch between the source and the restored history.

### Upgrade Notes

* Upgrading from 0.4.0 requires no database migration and no new OAuth authorization.
* Installations still on PostgreSQL 18 must follow the [upgrade instructions](README.md#upgrade-an-existing-installation). Take the backup before updating the checkout.

**Full Changelog:** https://github.com/MaximeMichaud/oura-dashboard/compare/v0.4.0...v0.4.1

## [0.4.0](https://github.com/MaximeMichaud/oura-dashboard/compare/v0.3.1...v0.4.0) (2026-12-25)

Oura Dashboard 0.4.0 adds 30-second sleep phases, pulse wave velocity and targeted history imports, and moves Compose to PostgreSQL 19.

**Upgrading from PostgreSQL 18 requires an offline migration.** Back up the database and configuration
and verify the backup before starting the updated stack. Follow the [upgrade instructions](README.md#upgrade-an-existing-installation).

### Features

* Display 30-second sleep phases in Grafana and Streamlit when Oura supplies a usable sequence. Retain five-minute history and align HR and HRV to their own timestamps.
* Show pulse wave velocity in m/s on Body. Streamlit also displays sleep analysis details, overnight battery alerts, and the time and charge state of the latest battery reading.
* Track the Oura algorithm version for cardiovascular age and pulse wave velocity. Inspect the version timeline in Grafana or the change markers in Streamlit.
* Reimport older history for a single dated endpoint with `--once --endpoint sleep --backfill-from YYYY-MM-DD`.
* Protect new OAuth connections with PKCE S256 and verify the callback state. Standalone Streamlit now accepts the full callback URL. Existing connections need no new approval.

### Bug Fixes

* Keep the first HRV comparison in a date range, select the same primary sleep session across providers, and calculate trailing weeks using calendar days.
* Preserve missing measurements and real zeros separately. Break traces at missing samples and show isolated readings.
* Keep the most recent available cardiovascular age in Overview and Body. If several Oura documents disagree for one day, leave the conflicting measurement blank and keep the other readings.
* Cover repeated hours at local midnight, handle mixed offsets in Context, and label repeated hours on sensor charts.
* Keep the chosen night and sidebar filters when changing views. Preserve the timezone across reloads and keep chart legends clear of titles on mobile.
* Record interrupted syncs and authentication failures without advancing the cursor. Prevent simultaneous runs, pick up OAuth rotations between runs, and reject incomplete API pages.
* Retry gateway timeouts, accept HTTP dates in `Retry-After`, and keep the sync scheduler running when PostgreSQL is briefly unavailable.

### Performance Improvements

* Batch PostgreSQL writes and reuse one prepared heart rate snapshot per Streamlit API render.

### Validation and Maintenance

* Use Python 3.15 for both services and test PostgreSQL 18 and 19.
* Update Grafana to 13.4.1, Streamlit to 1.69.0 and Plotly to 7.3.0. Pin Pillow to the [upstream fix for CVE-2026-137940](https://github.com/python-pillow/Pillow/commit/f1d7ae17507a9131ee5f7599dd045a6ef4d40e08) pending fixed wheels.
* Run browser checks against both the demo and seeded PostgreSQL data. Label same-repository pull requests and require approval before major PostgreSQL upgrades.

### Upgrade Notes

* Compose now uses PostgreSQL 19. Stop the stack on 18 and run `make upgrade-postgres` once. The original 18 cluster remains available for rollback **before** writes and OAuth rotations resume.
* Apply the schema migration before starting updated applications. Old rows keep their five-minute phases. To fill new fields and reconcile older readings, review the [backfill instructions](README.md#historical-backfills). A reimport can clear values the API no longer supplies.

**Full Changelog:** https://github.com/MaximeMichaud/oura-dashboard/compare/v0.3.1...v0.4.0

## [0.3.1](https://github.com/MaximeMichaud/oura-dashboard/compare/v0.3.0...v0.3.1) (2026-11-07)

Oura Dashboard 0.3.1 fixes historical date ranges, missing score days, stale API results, and clipped chart legends. It also includes dependency and runtime maintenance since 0.3.0.

### Bug Fixes

* Keep timestamp-based Oura requests within the 30-day UTC limit across daylight-saving transitions in both ingestion and Streamlit.
* Expire Streamlit API caches after five minutes and isolate cached results by account and selected timezone.
* Preserve sleep and readiness scores for days without activity records.
* Show failed or never-completed synchronizations accurately instead of marking recent failed attempts as fresh.
* Respect the selected historical period and timezone in Grafana, and calculate seven-day averages using calendar days and preceding history.
* Keep sleep, activity, and state legends readable in Grafana and Streamlit, with enough room for labels and values.
* Select the installed PostgreSQL driver correctly and use the JSON form of the Streamlit container healthcheck.

### Validation and Maintenance

* Wait for rendered panels and completed datasource requests during browser validation, and verify that long dashboards actually scroll.
* Support browser checks behind private HTTPS and keep temporary browser artifacts under `TMPDIR`.
* Include regression tests for DST boundaries, cache expiration and isolation, missing activity days, synchronization failures, and historical Grafana queries.
* Update Grafana to 13.2.4 and refresh Python, frontend, browser-test, and GitHub Actions dependencies.

### Upgrade Notes

* Upgrading from 0.3.0 does not require a database reset or a new OAuth authorization. Preserve existing volumes and configuration when recreating application containers.
* Date and display fixes do not automatically backfill gaps older than the configured synchronization overlap. Use a targeted historical sync when older records are available from Oura.

**Full Changelog:** https://github.com/MaximeMichaud/oura-dashboard/compare/v0.3.0...v0.3.1

## [0.3.0](https://github.com/MaximeMichaud/oura-dashboard/compare/v0.2.0...v0.3.0) (2026-07-10)

Oura Dashboard 0.3.0 adds first-class OAuth support, eight additional Oura API collections, three new dashboards, persistent token rotation, and full-stack release validation. Legacy personal access tokens remain supported.

### Highlights

* Connect through Oura OAuth while retaining `OURA_TOKEN` as a backwards-compatible fallback ([71949fd](https://github.com/MaximeMichaud/oura-dashboard/commit/71949fd0dde295df0c43ee63badde7c6402bfbe0))
* Explore heart rate, context, and ring data through dedicated Streamlit pages and Grafana dashboards ([f728362](https://github.com/MaximeMichaud/oura-dashboard/commit/f728362138bf09361399ef82167baa41a4daf120), [7f3740f](https://github.com/MaximeMichaud/oura-dashboard/commit/7f3740fb953f8c0f5ae6fa1371724f779d39684b))
* Keep rotated OAuth credentials encrypted and synchronized across restarts ([5f3c24c](https://github.com/MaximeMichaud/oura-dashboard/commit/5f3c24cdc7d77aca686cf9d25d1b5478e797a728))
* Validate the real Docker Compose stack, every Streamlit page, and every Grafana panel in CI ([3cb166c](https://github.com/MaximeMichaud/oura-dashboard/commit/3cb166cdd8af4f834b6979a51c8f6f5f916f8579), [862bd45](https://github.com/MaximeMichaud/oura-dashboard/commit/862bd452f1cffeec0464f9307865b1c91a3233dd))

### Breaking Changes

* **PostgreSQL 18:** PostgreSQL was upgraded from 16 to 18. PostgreSQL 16 data volumes cannot be mounted directly by PostgreSQL 18. Existing installations must use a standard `pg_dump`/`pg_restore` major-version migration or recreate their local volumes and re-import Oura data ([738de8b](https://github.com/MaximeMichaud/oura-dashboard/commit/738de8bdc234de002aaa44999ade29ea7c0f39e2), [6bdea99](https://github.com/MaximeMichaud/oura-dashboard/commit/6bdea99aaebe8a39d9b2d62ea179a5279c0b4861))
* **Local-only ports by default:** Grafana and Streamlit now bind to `127.0.0.1`. Set `BIND_ADDRESS=0.0.0.0` only when LAN access is required and the host is protected by an appropriate firewall ([51b946e](https://github.com/MaximeMichaud/oura-dashboard/commit/51b946e44dd6057df32deed08a7b852e15d286ae))

### Upgrade Notes

1. Back up the PostgreSQL database and keep a secure copy of `.env` before updating. Never commit that file.
2. For an existing PostgreSQL 16 installation, migrate with `pg_dump`/`pg_restore`. To discard local database and Grafana state and rebuild everything from Oura instead, run `docker compose down -v` followed by `make up-full`. This reset is destructive.
3. Review `.env.example` for the new OAuth, Grafana database, binding, and synchronization variables. Existing `OURA_TOKEN` configurations continue to work without creating an OAuth application.
4. To use OAuth, register a current Oura application with `http://localhost:8765/callback` as its redirect URI, set `OURA_CLIENT_ID` and `OURA_CLIENT_SECRET`, then run `make oauth-setup`.
5. Start or recreate the complete stack with `make up-full`, then verify services and endpoint cursors with `make status`.

### Features

* Add OAuth authorization, CSRF state validation, local callback handling, refresh support, and an interactive setup command ([71949fd](https://github.com/MaximeMichaud/oura-dashboard/commit/71949fd0dde295df0c43ee63badde7c6402bfbe0))
* Add ingestion for `heartrate`, `ring_battery_level`, `ring_configuration`, `session`, `tag`, `enhanced_tag`, `rest_mode_period`, and `personal_info` ([f728362](https://github.com/MaximeMichaud/oura-dashboard/commit/f728362138bf09361399ef82167baa41a4daf120))
* Add Heart Rate, Context, and Ring views to both Streamlit and Grafana ([7f3740f](https://github.com/MaximeMichaud/oura-dashboard/commit/7f3740fb953f8c0f5ae6fa1371724f779d39684b))
* Add an idempotent migration service that applies schema and Grafana role changes before application services start ([51b946e](https://github.com/MaximeMichaud/oura-dashboard/commit/51b946e44dd6057df32deed08a7b852e15d286ae))
* Add PostgreSQL-backed OAuth token persistence so refresh-token rotation survives container recreation ([5f3c24c](https://github.com/MaximeMichaud/oura-dashboard/commit/5f3c24cdc7d77aca686cf9d25d1b5478e797a728))

### Security

* Encrypt persisted OAuth token state with PostgreSQL `pgcrypto` and prevent Grafana from reading it ([5f3c24c](https://github.com/MaximeMichaud/oura-dashboard/commit/5f3c24cdc7d77aca686cf9d25d1b5478e797a728), [51b946e](https://github.com/MaximeMichaud/oura-dashboard/commit/51b946e44dd6057df32deed08a7b852e15d286ae))
* Use a dedicated read-only PostgreSQL role for Grafana instead of the ingestion account ([51b946e](https://github.com/MaximeMichaud/oura-dashboard/commit/51b946e44dd6057df32deed08a7b852e15d286ae))
* Restrict published service ports to localhost by default and bind the OAuth callback to loopback only ([51b946e](https://github.com/MaximeMichaud/oura-dashboard/commit/51b946e44dd6057df32deed08a7b852e15d286ae))
* Move runtime images to Alpine and retain dependency, secret, static-analysis, and container-image security scans ([b6bfb8b](https://github.com/MaximeMichaud/oura-dashboard/commit/b6bfb8b1eb8a83f73232c6d45dcb70c47c54cf56))
* Avoid storing the account email returned by `personal_info`.

### Bug Fixes

* Use Oura's current Cloud authorization endpoint and API token endpoint, resolving OAuth failures for newly registered applications ([#46](https://github.com/MaximeMichaud/oura-dashboard/issues/46), [51b946e](https://github.com/MaximeMichaud/oura-dashboard/commit/51b946e44dd6057df32deed08a7b852e15d286ae))
* Preserve successful endpoint cursors when another endpoint fails, and expose per-endpoint failures without reporting a false healthy state ([51b946e](https://github.com/MaximeMichaud/oura-dashboard/commit/51b946e44dd6057df32deed08a7b852e15d286ae))
* Handle malformed token responses, expired legacy tokens, pagination cycles, bounded rate-limit retries, singleton API payloads, and timezone-aware datetime ranges ([51b946e](https://github.com/MaximeMichaud/oura-dashboard/commit/51b946e44dd6057df32deed08a7b852e15d286ae))
* Fix the Sleep contributors table when Matplotlib is not installed and make navigation favicons consistent across Streamlit pages ([3a1a81d](https://github.com/MaximeMichaud/oura-dashboard/commit/3a1a81d623998b1e33115316f5f914638f8e342d))
* Use the PostgreSQL 18-compatible data directory layout ([6bdea99](https://github.com/MaximeMichaud/oura-dashboard/commit/6bdea99aaebe8a39d9b2d62ea179a5279c0b4861))

### Reliability and Performance

* Separate short lookback windows for day-based and high-volume time-series endpoints, reducing unnecessary heart-rate downloads while preserving late-arriving records ([51b946e](https://github.com/MaximeMichaud/oura-dashboard/commit/51b946e44dd6057df32deed08a7b852e15d286ae))
* Make endpoint upserts, retries, and synchronization accounting deterministic and independently testable ([cad75b0](https://github.com/MaximeMichaud/oura-dashboard/commit/cad75b0c7c285d1a8eb143572a2fd2061661e031))
* Remove the unused Matplotlib runtime dependency after replacing Pandas gradient styling with native formatting ([d46b6f2](https://github.com/MaximeMichaud/oura-dashboard/commit/d46b6f279bb2c929e2456e9699b3999fe12a3a2c))

### Quality Assurance

* Run integration tests against the actual Docker Compose topology, automatically migrated schema, read-only Grafana datasource, and Streamlit health endpoint ([3cb166c](https://github.com/MaximeMichaud/oura-dashboard/commit/3cb166cdd8af4f834b6979a51c8f6f5f916f8579))
* Seed representative data and exercise every Streamlit page and every Grafana panel in headless browser tests ([862bd45](https://github.com/MaximeMichaud/oura-dashboard/commit/862bd452f1cffeec0464f9307865b1c91a3233dd))
* Enforce 93% branch-aware coverage. The current suite contains 251 tests and reports 99.77% statement coverage and 99.26% branch-aware coverage ([9d3163d](https://github.com/MaximeMichaud/oura-dashboard/commit/9d3163d609ba2af3b9037ef536d1471a06ab2605))
* Complete a live OAuth authorization, callback, token exchange, persistence, refresh, and API-access smoke test against a newly registered Oura application.

### Dependencies and Tooling

* Upgrade PostgreSQL from 16 to 18 and Grafana from 12.3.3 to 13.1.0 ([738de8b](https://github.com/MaximeMichaud/oura-dashboard/commit/738de8bdc234de002aaa44999ade29ea7c0f39e2), [5091dea](https://github.com/MaximeMichaud/oura-dashboard/commit/5091dead4a8f1a1b76e4e9f92197e1d9e459c526))
* Consolidate dependency updates under Renovate and remove redundant auto-merge approval logic so required checks remain the merge gate ([90ef2c3](https://github.com/MaximeMichaud/oura-dashboard/commit/90ef2c3f926a6c086b4f289d24eb9b824613c8d1), [137794c](https://github.com/MaximeMichaud/oura-dashboard/commit/137794cb47a6d07c8749117db7b50f1ec4e2d6ac))

### Compatibility

* Existing personal access tokens remain supported through `OURA_TOKEN`.
* OAuth and legacy-token configurations can coexist; OAuth takes over when a valid OAuth token is available.
* Fresh installations are initialized automatically by the migration service.
* `ring_configuration` support includes current Oura Ring 4 data when the Oura API returns it. An empty response is valid for accounts or devices where Oura exposes no configuration record.

### Known Limitations

* OAuth still requires an Oura developer application and one interactive browser approval per account.
* Grafana requires synchronized Oura data; only the Streamlit interface provides demo data when credentials are unavailable.
* Oura app-only features such as Live Activity Tracking, Lab Uploads, Locate, and Metabolic Health are not available through the public Oura API v2 and are therefore not included in this release.

### Acknowledgements

Thanks to [@volcs0](https://github.com/volcs0) for reporting the OAuth endpoint incompatibility in [#46](https://github.com/MaximeMichaud/oura-dashboard/issues/46).

**Full Changelog:** https://github.com/MaximeMichaud/oura-dashboard/compare/v0.2.0...v0.3.0

## [0.2.0](https://github.com/MaximeMichaud/oura-dashboard/releases/tag/v0.2.0) (2026-03-27)


### Features

* add CLI flags, chunked streaming, and sync overlap guard ([2ec27d9](https://github.com/MaximeMichaud/oura-dashboard/commit/2ec27d9318d5a663466ce49beb7ae1d4b27e0067))
* add schema hardening, sync_history, and security improvements ([c6fba72](https://github.com/MaximeMichaud/oura-dashboard/commit/c6fba7293ae3c690c3f03bbad3e7d69d36bc8df8))
* add sleep_primary materialized view and improve wait_for_db logging ([4ec1c8b](https://github.com/MaximeMichaud/oura-dashboard/commit/4ec1c8bbc05d136f203534862d00c445169c9dac))
* add Streamlit dashboard frontend ([1c941b9](https://github.com/MaximeMichaud/oura-dashboard/commit/1c941b94073d972077964ea0d7af24409b690255))
* add sync status, weekly trends, activity targets, alerting, and integration tests ([b704d71](https://github.com/MaximeMichaud/oura-dashboard/commit/b704d7109f19ddc3cf22a6b98415d4e9a28f8866))
* Docker hardening, healthchecks, and cleanup ([b7d7063](https://github.com/MaximeMichaud/oura-dashboard/commit/b7d706386769cacf1b88d83b2659767278559104))
* fix stat panels time range, add VO2 Max panels, fix unit labels ([420b8a4](https://github.com/MaximeMichaud/oura-dashboard/commit/420b8a4e95dbfeca82f3c1e60835d5690638dade))


### Bug Fixes

* address 12 issues found during full codebase audit ([3c59142](https://github.com/MaximeMichaud/oura-dashboard/commit/3c5914212cf13f62c4569c14cc9b5615b41d5cd6))
* **ci:** remove polling loop from auto-merge workflow ([8f79008](https://github.com/MaximeMichaud/oura-dashboard/commit/8f790083def8771932130743f46aa8df9ce20fe9))
* **ci:** resolve auto-merge, security and dependabot failures ([82e7a82](https://github.com/MaximeMichaud/oura-dashboard/commit/82e7a826260c8574df3f3d378f09f77663a70cc4))
* **ci:** trigger CI on release-please PR branch ([1f415b8](https://github.com/MaximeMichaud/oura-dashboard/commit/1f415b8db19cbe8e820722f8eae66ba0c436aa3c))
* correct table count and document all env vars in README ([6bb3d8d](https://github.com/MaximeMichaud/oura-dashboard/commit/6bb3d8d03ae0c0770b44ba9e11a28d41d5aeb46e))
* **deps:** update tenacity requirement from &lt;9,&gt;=8.2 to &gt;=8.2,&lt;10 in /ingestion ([#2](https://github.com/MaximeMichaud/oura-dashboard/issues/2)) ([0634bd5](https://github.com/MaximeMichaud/oura-dashboard/commit/0634bd5ddb9a9f7e353fe0fd122cc0ca2489768a))
* fix Grafana datasource auth and VO2 Max API path ([8ab6c95](https://github.com/MaximeMichaud/oura-dashboard/commit/8ab6c955f0e00ed85f330fd35cc5b755a5a702d9))
* handle NULL last_sync_date in _get_start_date to prevent resync blockage ([6d3f9b6](https://github.com/MaximeMichaud/oura-dashboard/commit/6d3f9b67f2ee721dd00c6ab0e8375af810b69e70))
* harden API client retry logic and sync error handling ([1088980](https://github.com/MaximeMichaud/oura-dashboard/commit/1088980ee8150e27ccff6780d90d07c7df9bd92a))
* persist sidebar timezone and time range across pages and refreshes ([d1e6624](https://github.com/MaximeMichaud/oura-dashboard/commit/d1e662429fcfde4e1f5a7591092512dae596b650))


### Performance Improvements

* consolidate duplicate Grafana queries across 3 dashboards ([ae5938c](https://github.com/MaximeMichaud/oura-dashboard/commit/ae5938cf494e03a1259728305062fdebe69f29b2))
