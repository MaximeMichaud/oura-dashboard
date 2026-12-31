# Your year in sleep

[Open the viewer](https://maximemichaud.github.io/oura-dashboard/) · [Sleep by month](https://maximemichaud.github.io/oura-dashboard/#sleep-totals) · [HRV over time](#average-hrv-over-several-months) · [Français](sleep-year.fr.md) · [Full dashboard](../README.md#quick-start)

**Waiting for your ZIP?** [Enter your nights](https://maximemichaud.github.io/oura-dashboard/#enter-nights)
if your app shows sleep duration. [Check your own goal](#how-close-did-i-get-to-my-sleep-goal)
with a single night. Five nights in each week let you compare two weeks.

**Did you sleep longer than on the same dates last year?** [Compare two years](https://maximemichaud.github.io/oura-dashboard/#compare-years)
using one export. With a report open, choose **Tools** and **Two years, same dates**.
This turns matching back on for the current measure. Check both years
and the number of nights under each median. The difference needs five dates in common.
Use **Change report year** to switch the year you’re comparing. If a file warning appears,
read it first, then scroll down to the comparison. With fewer than five matching dates
you’ll still see the years, without a difference. Try `compare HRV over two years` in **Tools**,
then select HRV on the report itself.

Open [**Tools**](https://maximemichaud.github.io/oura-dashboard/#find-tool) and type a question such as `how many steps this year`,
`my longest night` or `how many naps`. You can also search for `Garmin`, `Apple Excel`, `tags`,
`offline`, `Docker` or a file name such as `dailyactivity.csv`. Keep the dates if present,
for example `dailyreadiness_2026-01-01_2026-12-31.csv`. If you include the file name
in a question, choose a tool from the suggestions. The search runs on your device
and clears when you close the menu or leave the page.
Choose **Privacy** to see what the viewer reads before you pick a file. If your ZIP
has just arrived, try `I got my ZIP, now what?` and choose **Check an Oura ZIP**.
Share **Find a tool** to send the empty search box. Your question stays out of the link.

For just one month, try `export my sleep in March`, `sleep CSV 2026-03` or `print a sleep report for March`.
Choose the year and month under **Month** and check both dates. The search leaves the dates unchanged.
To include steps on their activity dates, use [Daily scores and steps](https://maximemichaud.github.io/oura-dashboard/#daily-csv)
and select **Add nights** before opening the ZIP.

Looking at a spreadsheet? [Find a file or column in your ZIP](https://maximemichaud.github.io/oura-dashboard/oura-export-files/).
Search for `HRV`, `steps` or a column header to see its unit and which date the viewer uses.
The guide needs no file. Its share button sends the guide address alone.

Enter opens a single matching tool. With several matches, Enter moves to the
first one. If only part of a question matches or a word looks misspelled, the
menu may offer suggestions. Tap one or press Tab, then Enter. A year in your
question does not change the dates in your report. Links marked with an arrow
open a new tab only when you activate them.

Once you open your nights, the menu lists the views available in your report. You can go
from the calendar to a comparison without opening your file again.
To keep a copy, search for `save my report` and choose **Private HTML report**.
The HTML keeps nightly totals. It leaves out your marks and the timeline within each night.
To see the timeline again, search for `inside one night` or `sleep stages across nights`.
Open your original Oura ZIP or `sleepmodel.csv` in the new tab. A stage comparison needs
at least two nights with stage readings.
If you ask how to get your ZIP, follow the link to open the tool in a new tab.
Your report stays in the first tab. **Show all tools** clears only the search.

Try `missing nights` to check your ZIP, or `tell a friend` to copy the public link to
an empty tool. Searching for `wipe my info` opens no files and deletes nothing.
Choose **Privacy** to read how to clear the screen and what happens to downloads.

**Want to open your ZIP just once?** Before you open it, check **Keep my ZIP in this tab**.
Then go to **Tools** → **Other tools for your files** and pick a tool for steps, crowns,
naps, workouts, heart rate, tag dates or a daily spreadsheet. Choose **Use report ZIP** to read
that tool’s files. For example, looking up your naps does not open your heart rate file.
The shortcut appears only for files the viewer can identify in the same folder as your
sleep data. You can always choose a ZIP or CSV yourself.

**Tools** → **Forget ZIP** removes the shortcuts and keeps your report open. Clearing
the report, leaving or reloading the page also removes them. The ZIP stays on your
device. The viewer never puts it in a saved report.

If you use Back or Forward between tools on this page, close any open dialog to
see the new tool. Dropping another file onto an open report leaves the report in place.
To compare a watch with your ring, choose **Tools** → **Two devices**. To open a
different report, save any manual entries first, then select **Clear**.

[![Sleep year showing measured nights and the difference on matching dates, with synthetic test records](images/sleep-year.png)](https://maximemichaud.github.io/oura-dashboard/)

*The screenshot uses synthetic records to protect personal data. The viewer opens with no readings.*

## Get your own data

1. Sign in to [Oura Membership Hub](https://membership.ouraring.com/) with your Oura account.
   Open the menu and select **Export data** → **Request your data**.
2. When Oura emails you, download the ZIP from the Hub. [Oura's export guide](https://support.ouraring.com/hc/en-us/articles/360025441594-Export-Share-Your-Oura-Data)
   says a request can take up to ten days and is available even without an active membership.
   You can only see measurements that are present in your export.
3. [Open the viewer](https://maximemichaud.github.io/oura-dashboard/). Choose **Open my export**
   or drop the ZIP onto the page. By default it reads the directory and extracts only
   the sleep CSV. If your browser unzipped the download, choose `App Data/sleepmodel.csv`.

**Different file names?** In `App Data`, the viewer also accepts `sleep.csv` and file names
with two dates, such as `sleepmodel_2026-01-01_2026-12-31.csv`. The same suffix works for
the three daily CSVs. The viewer uses the dates in the rows. Keep the original columns.
If you see several files of one type, unzip the archive and choose one file per type
from the same export. The viewer doesn’t join parts of an export.

The viewer needs a recent browser with JavaScript. It works without Docker, an API application
or your Oura password. It never connects to your ring. For automatic imports, see
[the Docker setup guide](https://maximemichaud.github.io/oura-dashboard/self-host-oura-dashboard/)
and [OAuth instructions](setup.md#authorize-oura).

On Android, use the ZIP from Oura Membership Hub. If the file picker doesn’t show it under
**Recent**, open the menu and look in **Downloads**. The
[Health Connect backup](https://support.google.com/android/answer/15323271?hl=en)
is a different format used to transfer records between Android devices. The viewer leaves that database unopened.
If you chose it by mistake, select **How to get the Oura ZIP** on the home screen.
While you wait, [enter your nights](https://maximemichaud.github.io/oura-dashboard/#enter-nights)
if your app shows time asleep.

## Check the dates in your Oura ZIP

Keep your previous ZIP when you request a fresh one. A higher night count can hide a missing
date or a different sleep duration. Open the new ZIP first and [compare the two exports](#compare-two-oura-exports)
before you discard the earlier copy.

You can [request your data without a subscription](https://maximemichaud.github.io/oura-dashboard/oura-without-subscription/).
[Oura](https://support.ouraring.com/hc/en-us/articles/4409086524819-Oura-Membership) doesn’t specify
which measurements you’ll get for dates after your membership ends.

1. [Check your ZIP](https://maximemichaud.github.io/oura-dashboard/#check-export). Select one original
   ZIP from Membership Hub or choose the [extracted CSVs](#already-unzipped) together.
   The browser checks up to four files on this device.
2. Choose a start date, for example the first day without a subscription. Each row gives the number
   of dates with a reading from that day onward, plus the first and last. There may be gaps.
   When all readings predate your selection, you’ll see the last known date.
3. Look below the dates for missing files, unreadable files, skipped rows or conflicting values.
   **View my nights** and **Daily scores and steps** reopen the full available history. The date
   filter applies only to the check. Closing it clears the result.
   If the check finds both nights and daily readings, you can check **Add nights to the
   daily table** before choosing **Daily scores and steps**. This works with a ZIP or
   separate CSVs. For active calories or temperature deviation, start from
   [Daily scores and steps](https://maximemichaud.github.io/oura-dashboard/#daily-csv) instead.
   To reuse this ZIP in other tools, check the box just above
   **View my nights**. It reflects your choice on the start screen, and you can change
   it here before opening your nights. **Tools** → **Forget ZIP** releases
   the file and keeps your nights open.

A sleep file with no usable main duration is listed separately from an unreadable CSV.
If two versions of the same night disagree, the viewer leaves out the entire sleep file.
If a daily CSV can’t be read, choose **Open readable daily files only** to use the others.
The daily table names each excluded file. A date with at least 24 hours of non-wear has
no step count, even if another row for that date reports steps.

Sleep duration, deep, light and REM sleep, HRV and the lowest and average heart rates come from the longest valid
main sleep on each date in `sleepmodel.csv`. The three scores and steps use the dates in
`dailysleep.csv`, `dailyreadiness.csv` and `dailyactivity.csv`. A score can exist without a
night. A sleep score alone won’t tell you how long you slept.

This checks what the viewer can read. It can’t identify the cause of a gap, determine your
membership status or predict the contents of another ZIP.

### Compare two Oura exports

1. In [Check your ZIP](https://maximemichaud.github.io/oura-dashboard/#check-export), choose the
   newer Oura ZIP or its original `sleepmodel.csv`.
2. Expand **Compare two Oura exports** and choose the earlier ZIP or sleep CSV for the same person.
3. Open a group to see the dates. The left time is from the earlier file, the right time from
   the newer one. A dash means the viewer found no usable main sleep duration for that date in that file.

The comparison uses all Oura dates, even those before the start date you selected above.
It takes the longest readable main sleep per date, down to the second. It excludes naps.
If the files cover different periods, dates at either end may appear on just one side.
Check the count of skipped rows too. A shorter second sleep can take the place of an
unreadable longer one. These results cannot tell you whether Oura removed or revised a night.

The viewer keeps the files separate. Opening a report or spreadsheet uses the newer selection.
To check an old private HTML report, [reopen it](https://maximemichaud.github.io/oura-dashboard/#reopen)
in another tab and compare the sleep logs by date. A report made from rounded values may differ by seconds.

### Already unzipped?

[Safari on Mac can unpack a ZIP when it downloads it](https://support.apple.com/guide/safari/download-items-from-the-web-sfri40598/mac).
On iPhone or iPad, look in [Files → Browse → iCloud Drive → Downloads](https://support.apple.com/en-us/102440).
If the ZIP is there, select it directly in the viewer.

If you have a folder instead, choose **Check ZIP or CSVs**. In a single
`App Data` folder, select one or more of `sleepmodel.csv` (or `sleep.csv`),
`dailysleep.csv`, `dailyreadiness.csv` and `dailyactivity.csv`. Keep the original
names, including any pair of dates. The viewer can’t verify that the files
belong to the same person. **Not selected** means the check didn’t read that
file. It may still be in your folder. A dash in the day count means there was no
file to count or the viewer couldn’t read it. **0 days** means the file was read
but no usable reading for that measure fell within the selected dates.

**View my nights** opens just the sleep file. **Daily scores and steps** opens the
readable daily CSVs and includes the nights only if you checked the box.
The other files aren’t kept. To include scores in a sleep
report, [select the files together on the start screen](#add-scores-and-steps).

## Enter nights without a file

If your app shows sleep durations, [enter your nights](https://maximemichaud.github.io/oura-dashboard/#enter-nights)
while you wait for the ZIP.

1. To change the last wake-up date, edit **Through** and select **Show these weeks**.
   Each button covers seven days. **Cancel** keeps the dates you were viewing.
2. Pick a week. **Enter time asleep** takes you to its most recent morning.
   Enter hours and minutes for each morning you have a reading for.
   For exactly seven hours, enter `7` and `00`. You can also paste a duration such as `7:05`.
   Leave both boxes blank for a missing night. Use time asleep, excluding time awake in bed.
   With two or more nights in the selected week, check the total and average per recorded night
   below the entries. The seven days stay together across New Year.
3. Select **View my report** to keep your edits in this tab. You can start with one night.
   At the top, check the duration for one night or the total and average for the nights you entered in the selected year.
   If you entered nights in December and January, switch years to see each total. Blank dates stay out of the average.
   With at least five entries in each week, **Two weeks** compares the medians, even if
   one week starts in December and ends in January.

**Already using a spreadsheet?** Copy two adjacent columns for up to 14 rows in the weeks
shown. Put the wake date first (`2026-12-30`) and time asleep second (`7:05`, `7:05:00` or
`7 h 05`). Paste into any hours or minutes box. The date on each row decides where it
goes. A date with an empty duration leaves that night alone. Use whole minutes only.
If Calc shows `07:05:00 AM`, format the cells as durations (`[H]:MM:SS`) before copying.
The viewer rejects AM and PM and any visible nonzero seconds.
For numeric minutes such as `425`, include the two column names `day` and `sleep_minutes`
in the selection.

For dates such as `03/04/27`, choose day first or month first for the whole list. The
year must match one of the two weeks. Check the weekdays and durations in the preview,
especially if the sheet hides rows or seconds. Only new nights appear. Select **Add
these nights** to confirm or **Cancel** to leave every box unchanged. A duplicate date,
an invalid row or a different duration already entered for a date stops the entire paste.

Use **Edit my nights** to add or correct a reading. When you reopen an older copy,
choose **Today** to bring the two weeks up to this morning. If they already end
today, you can type or paste right away. For other weeks, set **Through** before pasting.

Tap a filled box once to replace its number or tap again to place the cursor. Changing the dates keeps earlier
entries. **Outside these two weeks** takes you back through the older nights and then
returns to the latest ones. Checking an older night this way keeps the weeks in the report.
To compare the weeks you are editing instead, select **Use these weeks**. The report opens
on the year of the last recorded night in those weeks. Empty days still count toward
the seven-day windows.

**There is no autosave.** Choose **Save a copy** and **Download private HTML**.
Check your downloads and select **I have the file**. If the download failed, choose
**Try again**. The viewer cannot tell whether your browser saved the file. A browser
may skip the warning when you leave, especially on a phone.

If you edit a saved report, reopen the newest copy next time. The original file stays
unchanged. The viewer keeps manual entries separate from imports.

## Add scores and steps

For scores and steps on the date Oura recorded them, [export a daily table](#export-daily-scores-and-steps).

**Did you sleep longer on nights after more walking?** Check **Add scores and previous-day steps**
before choosing **Open my export**. You can do this on the start page or in
[Get my Oura ZIP](https://maximemichaud.github.io/oura-dashboard/#oura-export).

* **Still have the ZIP?** Open it as is. The reader looks for three optional CSVs in the
  same folder as `sleepmodel.csv`. File names can be upper or lower case. Folder names must match exactly.
* **Already unzipped it?** In `App Data`, select `sleepmodel.csv` and one or more of the files
  below in a single selection. For steps alone, select `sleepmodel.csv` and `dailyactivity.csv`.
  * On Android, touch and hold the first file, then tap the others. Check the file count
    before confirming your selection.
  * On a computer, hold Ctrl (⌘ on a Mac) while selecting files, or drop them together on the page.

Use the original file names from **one export**. The reader matches by date and cannot
verify who the files belong to. When you combine separate CSVs, the private HTML report
keeps this reminder without saving file names. Older reports may lack the reminder.
Each CSV can be up to 64 MiB. Dates without a measured
main sleep stay empty. If you select only the daily CSVs on the start page, follow the
shortcut to **Daily scores and steps** and select them there. The viewer does not keep
the files from a failed import. **Keep my ZIP** applies only to a ZIP.

| File | What appears for a night dated January 1 |
| --- | --- |
| `dailysleep.csv` | January 1 sleep score |
| `dailyreadiness.csv` | January 1 readiness score |
| `dailyactivity.csv` | December 31 steps, even if the report starts in January |

In **Explore correlations between two measures**, choose **Previous day’s steps** and
**Time asleep**. Check the number of paired nights. The two groups show how your median
sleep differed on lower and higher step days.

* **Daily readings** shows coverage in the selected year. An absent or unreadable file
  leaves the other measures available. Skipped rows and conflicting dates cover the entire
  file. Identical values count once and conflicting values for one date stay blank.
* The viewer accepts whole scores from 1 to 100. It excludes steps on days with at least
  24 hours of non-wear. Zero steps count only when the export reports less than 24 hours of non-wear.
  Weekends refer to the date of the night, so Saturday shows Friday's steps.
* [Naps can change both scores](https://support.ouraring.com/hc/en-us/articles/1500009653181-Nap-Detection).
  A [readiness score](https://support.ouraring.com/hc/en-us/articles/360025589793-Readiness-Score)
  already reflects sleep. A correlation can partly reflect how a score is calculated.
* **Save** keeps these readings with the nights. The annual CSV adds `sleep_score`,
  `readiness_score` and `previous_day_steps` when available. You can reopen it here.

### Compare active calories with REM sleep

In [Correlations](https://maximemichaud.github.io/oura-dashboard/#correlations),
check **Add scores and previous-day steps**, then **Add the previous day’s active calories**.
Open your Oura ZIP and choose **Active calories and REM sleep**. This puts
**Previous day’s active calories** on X and **REM sleep** on Y. **Day after activity**
pairs December 31 activity with the night Oura dates January 1. **Two days later**
moves Y to January 2. The shortcut keeps your period, day filter and correlation method.
It appears only when the two measures are available.

Only `active_calories` in `dailyactivity.csv` supplies this [estimate in kcal](https://support.ouraring.com/hc/en-us/articles/360025576833-How-Oura-Measures-Steps-Activity).
The same wear rules as for steps apply. Partial wear can understate activity.
[Oura’s activity and sleep days overlap](https://partnersupport.ouraring.com/hc/en-us/articles/29160913203219-Understanding-the-Different-Types-of-Oura-Days-in-Oura-API-Data).
The dates alone cannot tell you which came first. Check time asleep too, as longer
nights leave more time for REM. The plot cannot establish a cause.

The pairs CSV includes `active_calories_day`. The private HTML and annual CSV
keep the matched values, named `previous_day_active_calories` in the CSV.
Uncheck the column to leave it out of a custom spreadsheet.

## How many Oura crowns did I earn?

[Count crowns and find your triple crown days](https://maximemichaud.github.io/oura-dashboard/#crowns).
Choose your Oura ZIP, or select `dailysleep.csv`, `dailyreadiness.csv` and
`dailyactivity.csv` together from a single export. Even one of these files works.
From **Daily scores and steps**, **Scores and crowns for the whole file**
uses the daily files already open, across all dates and columns. If selecting CSVs here,
leave out the nightly file (`sleepmodel.csv` or `sleep.csv`). A zero score counts as missing.
If one daily CSV is unreadable but another has scores, choose **Open readable files**
to count the available scores. The viewer names the excluded files and marks the total
as partial on screen and on the card. The CSV leaves the missing scores blank.
If a file fails its ZIP integrity check, download a fresh archive to recover those scores.

### When was my highest Oura Sleep Score?

In **Tools**, try `my highest sleep score` and choose **Score calendar and crowns**.
Open **My highest scores**. Sleep, Readiness and Activity each use
their own days with a score, including scores below 85. If you reached the same
high more than once, pick a date to see your other two scores that day. A dash
means that score is missing.

The search starts in the selected year. Check **All years in these files**
to include older and newer dates in this export. The highest score in a partial
export can differ from your all-time high. Changing the year resets this box.
The annual card and CSV still use the year selected at the top.

### How do the three scores compare by week or month?

Open **My weekly or monthly scores**. Each column shows its median score out of 100
and the number of days used. If Monday has only a Sleep Score, it counts for sleep
alone. To put the three columns on equal footing, check **Only use days with all
three scores**. That Monday then drops out. A dash means no score qualified for
that column. If each column has readings but the dates differ, the row gives the
number of days shared by all three. Three counts of `1/7` can mean a different day
for each score. In that case the row says **0 shared**. The calendar and crown counts
stay the same.

By default, weeks run Monday through Sunday within the selected year. If you have
scores from several years, check **All years in this table** to keep the week of
December 28, 2026 through January 3, 2027 together. The table and **Medians CSV**
then cover every year in the files. The calendar and **Scores and crowns CSV**
stay on the selected year. Choosing another year resets the table to that year.

The denominator counts calendar days in the week or month, even when the export
ends earlier. Empty periods between the first and last score stay visible.
**Medians CSV** saves the periods in date order. Check `basis` for
`available` or `all_three` and `days_with_all_three` for the overlap.
For a spreadsheet that expects `85,5`, select **Medians CSV with decimal commas**.
This uses semicolons between columns and only affects the medians file.
The viewer uses the daily scores in your files. Other reports may use different
dates or averages.

### Check a date

Open **Daily score calendar** to see a whole month of Sleep, Readiness or Activity Scores.
Weeks start on Monday. Changing the year keeps the score you selected and opens
its latest month in that year. If that score is missing all year, you see the last
month with other scores. Choose a day to read all three scores together. The arrows
move by one day or one week within the month. Home and End go to its first and last dates.
Underlined scores earned a crown. A dash means there's no usable score, including when two
values disagree. The monthly median uses only the scores shown. The count beside it is
out of all dates in the calendar month, even if the export ends partway through it.

[<img src="images/score-calendar.png" width="420" alt="Synthetic December 2026 calendar. Sleep scores on 25 dates, median 83. December 9 has no score.">](https://maximemichaud.github.io/oura-dashboard/#crowns)

*Example with synthetic data. December 26 has a Sleep Score of 93, Readiness of 72
and Activity of 75. It earns one crown.*

* Each [score of 85 or higher earns one crown](https://support.ouraring.com/hc/en-us/articles/360025589793-Readiness-Score).
  For each category the viewer shows crowns out of available scores. The total counts
  every crown, up to three on the same date. The three scores use Oura’s `day` field.
* A **triple crown day** here means all three scores on one date reached 85.
  Expand **Which days had three crowns?** to check the dates and scores.
  The monthly table counts dates with at least one score. The **Triples** column
  uses only dates with all three scores. A dash means there's nothing to count.
  A zero means scores were present, but none qualified.
* For example, Sleep 85 and Readiness 91 with Activity missing give two crowns.
  This date stays out of the triple crown calculation. Duplicate scores count
  once. Conflicting scores leave only the affected category blank.
* If the file reports at least 24 hours of non-wear on a date, the viewer
  skips steps and active calories but keeps any valid Activity Score. Check
  the warning above the table for the count across all years. Select a date
  in the calendar to check it. The CSV files omit the non-wear flag.
* **Scores and crowns CSV** includes the three scores on each date with a usable
  score in the selected year. `crowns_observed` counts the qualifying scores.
  `triple_crown` is 1 for yes, 0 for no and blank for an incomplete date.
  Keep the CSV private. **Preview year card** shows the year and counts. Under
  each category, `12 / 20` means 12 crowns from 20 scores. A dash means that
  category has no scores. With one date the counts describe that day.
  Copy the empty tool link to leave out even the totals.

These are calendar-year counts from your files. The last day may be incomplete.
[Oura’s reports](https://support.ouraring.com/hc/en-us/articles/360046061373-Oura-Reports)
can cover different dates. [How Oura calculates Readiness](https://support.ouraring.com/hc/en-us/articles/360025589793-Readiness-Score)
can change over time. The viewer uses the recorded scores as they are.

## Find past workouts

[Find my workouts by activity](https://maximemichaud.github.io/oura-dashboard/#workouts)
(beta) opens your Oura ZIP or `App Data/workout.csv`. To count last year's runs, choose
the year under **Period** and pick the running activity your export uses. For yoga in
November, choose the month and **Yoga**. You can also set **From** and **To** across years.

* **Workouts** counts the sessions in your selection. Two on the same date count as
  two workouts on one day. The bars open the most frequent activities. **Activity**
  lists all the types in the file, with their counts for the selected dates.
* The list starts with your latest workouts. **Show more** adds older dates.
  **Save selected workouts as CSV** includes the whole selection, oldest first, even
  before you expand the list. Each row gives the Oura date (`day`), original activity
  code (`activity`) and elapsed time (`duration_seconds`). Keep this file private.
  Copying the tool link shares an empty viewer. Saved sleep reports omit the sessions.
* The dates come from Oura. Each duration runs from `start_datetime` to
  `end_datetime`, including breaks, rounded to the nearest second. Both timestamps
  need a UTC offset. When workouts overlap in your selection, the total stays
  hidden. Expand the list of overlapping workouts to see the activities and their
  start and end times in UTC. The row numbers point to the CSV you download for
  this selection (header in row 1). Check for duplicates before adding durations.
* The viewer counts identical dates, activities and start and end instants once,
  even across IDs. Two different versions of the same ID stop the import. It skips
  malformed rows and shows the count for the file. Missing workouts are unknown.
* Only `workout.csv` is extracted. It may have a two-date suffix in App Data.
  Limits are 64 MiB and 40,000 rows. Routes, labels and notes stay out of the results.
  To see your pulse during a session, [open heart rate readings](https://maximemichaud.github.io/oura-dashboard/#heart-rate-csv) separately.

### Compare sleep after workouts

Did you sleep longer after running? You can check sleep and HRV together, even
if you never tagged a run.

1. Open [Mark nights](https://maximemichaud.github.io/oura-dashboard/#mark-nights)
   with your Oura ZIP. To pick the file just once, check **Keep my ZIP in this tab**
   before you open it. Choose dates or leave the last 28 dates selected.
2. Choose **Use Oura workouts (beta)**, then **Use report ZIP** if available.
   You can also select the same ZIP again or its `workout.csv`. Only that CSV is
   read at this step. Check that the sessions and nights belong to the same person.
3. Choose the running activity from your export. **All activities** combines every
   type when there are several. Two sessions on one Oura date count as one day.
4. For an evening run on December 31, choose **Next day** and **3** consecutive
   nights to check January 1, 2 and 3. Pick **Same date** if the workout and the
   first night share an Oura date. You can choose 1 to 7 nights. Overlapping dates
   count once and a missing January 2 never brings in January 4.
5. Open **Compare these nights with my other nights**. Group B covers those dates
   in the selected period. Group A covers all other dates and may include other
   activities or workouts that went unrecorded. Each difference needs five readings
   per group. A difference alone cannot tell you what caused it.

Change activity to update the comparison without changing your marks. **Add**
combines the recorded nights with existing marks. **Undo** removes the last
batch and keeps the current date range. Your saved HTML omits workouts and marks.
The [comparison CSV](#mark-nights) includes dates and groups without activity names.

## Count steps by month and year

**How many steps did I take this year, and how many days did my ring record?**
Waiting for your file? [Add up a week of steps](https://maximemichaud.github.io/oura-dashboard/oura-steps/).
Enter the daily counts you have, or paste seven cells in Monday, one per line.
Leave missing days blank. When pasting a week with no Sunday reading, put a hyphen (`-`)
in that cell so the last line can be distinguished from a line ending.
A zero counts as a day. The calculator rounds the average to the
nearest whole step and clears your entries when you leave. The public link opens it empty.

[Open the step counter](https://maximemichaud.github.io/oura-dashboard/#step-totals)
and choose your Oura ZIP or its `dailyactivity.csv`. It works without a sleep
file. The ZIP stays on your device. Only the activity CSV is extracted.

**Which days counted each week?** Open **Weekly steps and daily counts**.
Weeks run Monday to Sunday across the whole file, even at New Year. Choose
a block of up to eight weeks, newest first. Open any week to see its seven
dates. A week with four recorded days shows 4/7 and averages those four
days. A recorded zero counts. An empty week has no total or average.

Search **Tools** for `non_wear_time` or `missing steps` to reach the step counter.
**Why are some step counts missing?** lists up to 40 dates at a time across
the file, newest group first. If several rows have the same date, the viewer
checks them together. A usable copy can fill an empty cell. A date left
blank can have more than one flag, such as conflicting counts and at least
24 hours of reported non-wear. A zero needs evidence of wear.
Rows with unreadable dates or columns are counted separately. The weekly
view also marks dates with no readable row. These checks stay out of the
CSV and the card. If no step counts are usable, you can still open the checks
below the error message. Totals, CSV and card require at least one reading.

**Save all weeks as CSV** includes every week from the first reading to the
last, oldest first, regardless of the year or block on screen. Each row has
both dates, the number of measured days, total steps, the rounded average
per measured day and seven daily counts. Missing readings stay blank.
Use the [daily table](#export-daily-scores-and-steps) for a rolling seven
days, a different start day or an exact date range.

1. Choose a year. The total includes each recorded date once. If the file
   spans several years, the line below also gives the total for all of them.
2. Read **Days** as days measured out of calendar days. For example, **25/31**
   means 25 days have step counts. The daily average uses those 25 days.
   A month with no readings shows a dash. The last day may be incomplete.
3. Choose **Save 12 months as CSV**. Each row gives the month, calendar days,
   measured days, total steps and average per measured day, rounded to the
   nearest whole step. Use the [daily table](#export-daily-scores-and-steps)
   for individual dates. You can also open the monthly totals from that table
   without choosing your ZIP again. The totals use the whole file.
4. Choose **Preview my steps as a PNG** for the selected year or a month with
   readings. If several years have readings, **All years** covers the first
   through the last recorded date in the file. The arc shows the fraction of
   days measured. The average uses measured days only, including recorded zeros.
   Check the image before sharing. It shows counts without listing dates.
   With one measured day the total is that day's step count.

[<img src="images/step-totals.png" width="406" alt="Monthly step counts in a synthetic 2026 example. April has no readings and May has 29.">](https://maximemichaud.github.io/oura-dashboard/#step-totals)

[<img src="images/card-steps.png" width="320" alt="Step card for a synthetic 2026 example with 315 of 365 days measured.">](images/step-card.png)

*Example with synthetic data through December 26, 2026. The 315 days with
readings add up to 2,678,484 steps, an average of 8,503 per day.*

Steps on December 31 count in December, even if there is no January 1 sleep
record. The viewer leaves out conflicts and days with at least 24 hours of
non-wear. A zero counts when the reported non-wear time is less than 24 hours.
**Copy link to the empty tool** gives someone the same starting point without
your file name, step counts or dates.

## Export daily scores and steps

**Want the steps you took on December 31, even if there was no sleep record?**
[Open the daily export (beta)](https://maximemichaud.github.io/oura-dashboard/#daily-csv).
It keeps the dates in Oura’s daily files. The [nightly export](#save-your-nights-as-a-spreadsheet)
puts those same steps beside the sleep dated January 1.

For repeat exports, [convert your ZIP in the terminal](cli.md#read-an-oura-zip-offline)
with the same rules for sleep, steps and missing dates.

1. To get sleep and activity in one spreadsheet, check **Add nights from sleepmodel.csv**
   before opening your file. To see kcal on each activity date, check **Add active calories**.
   For the difference from your Oura temperature baseline, check **Add temperature
   deviation (°C)**. Choose **Stress and recovery time** or **Average overnight SpO₂**
   for [those daily readings](#daily-spreadsheet-columns). Leave all options unchecked
   for daily scores and steps alone.
2. Choose **Open ZIP or CSVs**. Open your [Oura ZIP](#get-your-own-data) or select the
   original CSVs together from one person's `App Data` folder. Include `sleepmodel.csv`
   if you checked **Add nights**. When you select separate CSVs, the browser cannot tell
   whether they came from the same export. Check their origin before combining them.
   If the viewer lists a daily CSV it cannot read,
   choose **Open readable files** to continue without those readings, or **Cancel** to start over.
   A daily file that fails decompression or its ZIP integrity check is left out
   in full. No readings are recovered from it. If the ZIP becomes unreadable,
   the viewer stops. The viewer checks the requested files for duplicate names
   and, in a ZIP, for files in different folders. Either problem stops the import.
3. Choose a **Year or month** or enter dates, then pick columns. The menu lists years and
   months with at least one reading before you filter by column. If the files begin or end
   during that period, **Date range limited by files** shows the available dates.
   The dates cover all files together. If steps stop on February 20 but nights continue
   into March, you can still select all of February. Check the day count beside **Steps**.
   Check **From** and **Through**. Missing readings inside the range stay blank.
   **Last 7 days** and **Last 30 days** end on the last date in the daily files
   or, if you added nights, on the last valid main sleep when that is later.
   Keep **Steps** checked to see the total, recorded days and average for the selected dates.
   The number beside each column counts days with readings in your selection. For example,
   choose **Deselect all**, then check **Steps**, **Time asleep** and **HRV**.
4. Check the preview. Your last day may be incomplete. Choose **Excel (XLSX)** or **CSV**,
   then **Download**. Every date in the range gets a row, even if all its cells are blank.
   At least one selected measurement must have a reading in the range.

### Make one card with my sleep, steps and triple crowns

Already viewing your Oura sleep totals? Under **Monthly totals**, choose
**Card with sleep, steps and triple crowns**. This selects **Add nights**
and the report year. Choose **Use report ZIP** if you kept the ZIP, or open it
again. The table reads the files separately. If that year has no readings,
select a different year or date range before exporting.

To start without a report, follow these steps.

1. Open [Daily scores and steps](https://maximemichaud.github.io/oura-dashboard/#daily-csv).
   To include sleep or active calories on the card, check **Add nights** or
   **Add active calories** before opening your ZIP.
2. Select a year, a month or your own dates. **All dates** includes every year in
   the files you opened. Use the checkboxes below the totals to choose what to show.
3. Choose **Preview my totals as a PNG**. You need at least two totals with readings.
   Keep all three score columns checked for triple crowns. Each of the three scores
   must reach 85 on the same date. A date missing any score is left out of that count.

The rings show the fraction of selected dates with readings. Each total has its own
count. Steps and active calories keep their activity date. Sleep includes only the
longest main sleep on each date. If a series ends before the last selected date,
the table shows its last reading in the selected range. For triple crowns, this is
the last day with all three scores, even if none earned a crown. These individual
dates stay off the card.

**The PNG includes the date range and totals.** Review it before sharing. The optional
QR code and **Copy link** both lead to the empty tool. No file or measurement is in
the link. The PNG is named `oura-totals.png`.

[<img src="images/card-daily.png" width="320" alt="Oura totals from a synthetic 2026 export. 318 nights, 315 days with steps and 276 with all three scores.">](https://maximemichaud.github.io/oura-dashboard/#daily-csv)

*Example with synthetic data. Of the 276 dates with three scores, 48 earned a triple crown.*

### Daily spreadsheet columns

| Original file | Required columns | Output after `day` |
| --- | --- | --- |
| `dailysleep.csv` | `day`, `score` | `sleep_score` |
| `dailyreadiness.csv` | `day` and either `score` or, if selected, `temperature_deviation` | `readiness_score` and optionally `temperature_deviation_c` |
| `dailyactivity.csv` | `day` and at least one of `score`, `steps` or, if selected, `active_calories` | `activity_score`, `steps` and optionally `active_calories` |
| `dailystress.csv` (optional) | `day` and either or both of `stress_high` and `recovery_high` | `stress_high_seconds`, `recovery_high_seconds` |
| `dailyspo2.csv` (optional) | `day`, `spo2_percentage` | `spo2_average_percent` |

**Stress and recovery time** keeps the number of seconds in each high zone on
the date in the file. For example, `5400` means 1 h 30 min. A recorded zero counts.

**Was my stress time higher on weekends?** Choose dates in the daily table, then
open **Stress and recovery · weekdays and weekends**. Compare average time per
recorded day, rounded to the nearest second. For each zone, the two counts give
days with a reading out of the selected dates from Monday to Friday or Saturday
and Sunday. Six hours over three measured weekdays and four over two weekend days
both average two hours a day. Check for gaps in wear time before drawing conclusions.
The spreadsheet keeps the original seconds for each date.

**Average overnight SpO₂** gives one percentage per Oura date. A cell containing
`97.5`, `{"average":97.5}` or `{'average':97.5}` gives 97.5 in Excel.
Use the number as is. Percentage formatting would show 9,750%.

Check each option before opening the ZIP. When choosing CSVs separately, include
only the files you want. Check that durations are whole seconds from 0 to 86,400
and percentages are above 1 and at most 100. The viewer cannot detect minutes
labelled as seconds. Missing values and conflicting readings for the same date
leave that cell blank. These columns stay off the totals card. The daily files
do not give the time of an oxygen change or a stressful event.

With **Add temperature deviation (°C)**, the [daily table](https://maximemichaud.github.io/oura-dashboard/#daily-csv)
reads `temperature_deviation` on the readiness date. For example, `-0.17` means
0.17 °C below your [Oura baseline](https://support.ouraring.com/hc/en-us/articles/360025587493-Body-Temperature).
Zero means the reading was at baseline. A missing value stays blank. A score can be
missing on a day with a deviation, and vice versa. The viewer leaves out the separate
three-day trend and cannot recover an absolute temperature. The deviation appears only
in the table and its Excel or CSV download. You can select it as the only column beside
the date. The totals card omits it.

With **Add active calories**, December 31 stays December 31, even when January 1
has no sleep record. Only the `active_calories` column supplies this estimate in kcal.
To [compare activity with the next night](#compare-active-calories-with-rem-sleep),
use the separate option in the sleep report. Each tool has its own settings.

With **Add nights**, the viewer uses the longest valid main sleep on each Oura date.
Keep the sleep duration column selected to see total time asleep, the average per
recorded night and the number of nights out of all selected dates.
A nap or a night without a duration adds no readings. When two rows have the same
ID, or both lack IDs and have the same date and times, conflicting totals stop the
import. Use a single original export. The notes above the preview count missing
or unusable values across all retained main nights, even outside your date range.

The extra CSV columns are
`sleep_seconds`, `deep_seconds`, `light_seconds`, `rem_seconds`, `hrv_ms`, `lowest_hr_bpm`,
`bedtime_hh_mm` and `wake_time_hh_mm`. The viewer adds `average_hr_bpm` if the file supplies
a nightly average. For [time in bed](#time-in-bed-and-time-asleep), select
`time_in_bed_seconds` when available. In Excel, durations are numeric and display as
h:mm:ss. Times use a 24-hour clock. For CSV, choose commas with a decimal point
(`47.5`) or semicolons with a decimal comma (`47,5`). If the sleep file is missing
or unusable, the viewer unchecks **Add nights** and explains how to reopen just
the daily files. Selecting an unrelated file by mistake keeps the box checked.

An absent daily file or measure leaves an empty column. The viewer keeps scores from 1 to
100. It leaves steps and active calories blank for 24 hours or more of reported
non-wear. Zero for either reading needs a `non_wear_time` below 86,400 seconds. Conflicting values leave just
that cell blank. The warnings cover all files, even after you narrow the dates.

The beta recognizes these column names. Check the preview against your originals,
especially if your export has different headers. Use files from one person and one
export. Closing the window clears this table from the viewer. The downloaded file
is for a spreadsheet and cannot reopen a sleep report.

### Fill a gap in Intervals.icu

If your Oura scores synced but HRV is missing, you can prepare just the missing
dates from your original Oura ZIP. This is an experimental **local CSV download**.
The viewer has no connection to your athlete account.

1. [Open the daily table](https://maximemichaud.github.io/oura-dashboard/#daily-csv),
   check **Add nights from sleepmodel.csv**, then open your ZIP or its sleep file.
2. Start with one date that has a gap. Leave the column you want checked.
   Under **Fill a gap in Intervals.icu**, choose that reading. Check the header,
   the dates and the first and last values. Use **Review every date and value**
   to check the full list before choosing **Download Wellness CSV**.
3. Review the file before sharing it with a service. An import can replace other
   readings for that field and date. Back up your current data first. To try the
   file, use [Options → Wellness](https://forum.intervals.icu/t/download-and-upload-wellness-csv/4179)
   on the Intervals.icu calendar. Check that date before exporting a longer range.

The first column is `date` (Oura’s `day`, YYYY-MM-DD). The second is **one** of
`hrv` (average HRV in ms), `restingHR` (lowest sleeping heart rate in bpm),
`avgSleepingHR` (average heart rate from the file in bpm) or `sleepSecs`
(seconds asleep). Missing readings and non-integer minimum heart rates are
skipped. The file uses commas and a decimal point in either language.

Only the longest main sleep on each Oura date contributes to the file. The preview
marks included dates with another recorded main sleep or a nap, and nights with
a known local wake date different from the Oura date. Those notes stay out of
the CSV. If two main sleeps lasted 4 h and 3 h 30, the file uses 14,400 seconds.
[Intervals.icu’s Oura sync](https://forum.intervals.icu/t/oura-sync-imports-sleep-score-readiness-but-never-hrv-or-resting-hr-likely-the-end-date-exclusive-quirk-on-ouras-detailed-sleep-endpoint/130825/3)
adds sleep periods together and can give a different result.
[A later sync or reconnection](https://forum.intervals.icu/t/oura-ring-integration/4288/30)
can change values again. The CSV format has been checked offline. An import into a live account has not been tested.

## Use an Apple Health export

If you [already sync Oura sleep to Apple Health](https://support.ouraring.com/hc/en-us/articles/360025438734-Apple-Health-Integration),
you can use those records while you wait. This is an alternative for the browser viewer only.

1. In Health on iPhone, tap your picture or initials. Choose
   [Export All Health Data](https://support.apple.com/guide/iphone/share-your-health-data-iph5ede58c3d/ios).
   Save the ZIP to a private location. **It contains your entire Health export.**
2. Choose [Use an Apple Health export](https://maximemichaud.github.io/oura-dashboard/#apple-health).
   Choose the ZIP or the extracted `export.xml`. The browser scans that XML on your device and
   keeps only sleep intervals. For extra privacy, [save the empty viewer first](#work-offline).
3. Choose a sleep source. Check the number of nights and the first and last wake dates.
   If you switched watches, check the dates for each name. If names look alike, both menus
   number the choices. The numbers identify entries in this file only. Health records under
   one identical name count as one source, even after a change of watch. You can also
   [compare two sources](#compare-two-sources). Check how many wake dates they share before
   you choose **See my nights**. The saved HTML omits source names and raw intervals.

For a spreadsheet, open [Apple Health to Excel or CSV](https://maximemichaud.github.io/oura-dashboard/#apple-spreadsheet).
Choose the Health ZIP or XML. After **See my nights**, choose dates and columns.
Only the first source (A) goes into the spreadsheet. Check its skipped records and
time zone warning before downloading. The comparison shows separate warnings for A and B.
Rows without an identifiable or selectable source appear only as a count in the source picker.
If a report saved by an older viewer includes other sources in its skipped count, reopen the
original Health export to check the count for your device.
Have all three sleep stages for one night? [Check their total](https://maximemichaud.github.io/oura-dashboard/apple-health-sleep-csv/)
and see how it looks in both file formats. Leave awake time out.

The viewer **estimates** sleep from the selected source. It joins sleep segments up to
90 minutes apart. Gaps and awake time add nothing, and overlapping seconds count only once.
If a long record connects two nights and the resulting period spans more than 24 hours,
the viewer flags the problem and skips that period. Check the dates in Health or use your Oura ZIP.
For each wake date, it keeps the longest measured period, even if the only record is a nap.
Sleep start and end come from the first and last moments asleep. Core, deep and REM sleep
appear only if each second asleep has one unambiguous stage. The viewer does not infer
HRV or heart rate from other Health records.

Two details can change what you see.

* **Local time.** The viewer uses each sleep record's `HKTimeZone` if it can read it.
  Otherwise it keeps the offsets in the XML and flags the uncertainty. These can reflect the
  time of export. A clock change or a trip can shift the hour or even the wake date.
* **Revised nights.** Some Oura records in Health look like [two versions of the same night](https://github.com/tryVital/vital-ios/pull/389).
  The viewer counts no time for empty intervals or intervals longer than 24 hours.
  An unreadable first or last stage can make a rewrite look shorter. The viewer keeps
  both versions for review if it can place the damaged record at the missing edge.
  It checks up to 90 minutes before the old start and through the old end. It needs
  a source and a readable start to do this. It ignores damage clearly tied to an older write.
  It groups records by sync version or, if absent, a shared creation time. To use the
  latest version alone, it needs continuous sequences with distinct stages. Their
  starts must fall within 90 minutes of the start of the latest version. That version must
  overlap at least half of each earlier sequence and cannot end more than 90 minutes
  before an earlier one. This is an estimate. For ambiguous records, the viewer keeps
  the original intervals, counts overlaps once and gives awake intervals priority.
  Check the dates marked **Revised**, **Check versions** or **Check stages** in the
  nightly table. A flag can also refer to a shorter sleep on that date. Multiple changes
  totaling more than five minutes can trigger a warning even if each one is small.

The XML limit is 3 GiB and two million sleep records. Use **Cancel** to stop a large import.
If the ZIP format is unsupported, unzip it first and choose the main XML, leaving out the
CDA summary. If Health has only time in bed, use the Oura export instead.

## Compare two sources

**How far apart are your ring and watch on nights you wore both?**
[Compare the same nights](https://maximemichaud.github.io/oura-dashboard/#compare-devices).
Open the Oura ZIP or CSV, or choose **Enter a night** to type the ring's readings.
If you already entered your nights on the home page, choose **Compare with my watch**
in the report. The nights you typed are still there.
Your report is A. Under **Compare with another device**, add your watch as B.
Check the [date used by Oura](#which-day-does-oura-use) if you sleep during the day or travel.

* **Enter nights from my watch** works with a Galaxy Watch, Pixel Watch, Fitbit or any
  watch that shows time asleep. Use the main sleep on the wake date. Leave out naps and
  awake time. Subtracting clock times can be off by an hour when the clocks change.
  If you [sync Oura with Health Connect](https://support.ouraring.com/hc/en-us/articles/10786105824531-Health-Connect-by-Android-Integration),
  check that the reading in the other app came from the watch. The viewer cannot open
  Samsung Health, Google Takeout or Health Connect archives.
  Choose **Compare** for the gap on each shared date. **Add or edit watch nights**
  lets you correct B or change weeks without losing earlier entries.

* **Choose from Apple Health** lets you pick your watch from the Health ZIP or XML.
  Selecting Oura again could compare your ring with a copy of its own readings.
  A private HTML report now remembers whether A was recognized as a ring or an Apple Watch,
  so the Oura warning still works after reopening it. Old reports and CSVs may lack this
  information. Check both sources before interpreting a zero difference.
* **Open Garmin nights** compares [Garmin Connect sleep files](#compare-oura-ring-and-garmin-connect)
  by date, excluding time awake.
* **Download CSV template** gives you the dates from your first night through your last,
  including days without a reading. Fill in your watch’s minutes asleep, excluding time
  awake in bed. Leave missing readings blank. Save as UTF-8 CSV and choose **Open filled CSV**.
  A watch’s original export may have different columns. Copy only the wake date and minutes
  asleep into the template. You can use the same template in [Streamlit](exports.md#compare-two-devices).

Your spreadsheet should show `day` and `sleep_minutes` in separate cells. If they appear
together, import the template again with a comma as the separator. Enter **450** for 7 h 30.
If one value looks like hours (24 minutes or less), check the units. The viewer keeps that
short reading when other nights exceed 24 minutes.

If both devices already write to Apple Health, you can start with the Health export alone.
Choose two different sources before selecting **See my nights**. The first is A.

For example, a watch that recorded 6 h 45 min on December 31 and 7 h 10 min 30 s on
January 2, with no reading on January 1, gives this file.

```csv
day,sleep_minutes
2026-12-31,405
2027-01-01,
2027-01-02,430.5
```

Use one row per wake date in `YYYY-MM-DD` format. Use 1 to 1440 minutes with up to two decimal
places and no thousands separators. At least one value must exceed 24 to catch a column of hours.
With a decimal comma, use `2027-01-02;430,5` with a semicolon header or `2027-01-02,"430,5"`
with a comma header. The viewer rounds minutes to the nearest second. The file can hold several
years, up to 20,000 dates and 1 MiB. For a longer span the template lists just the selected year.

When you enter watch nights by hand, the comparison starts on **Full entry period**, from the first through the last
date you entered for B, including gaps and dates across New Year.

**Waiting for your Oura ZIP?** Before you clear the report, choose **Save watch nights (CSV)**.
Keep `watch-nights.csv` private. It contains every wake date and duration you entered for B,
in minutes, even if you are viewing just one month. The private HTML report keeps only A.
When your ZIP arrives, [open it as A](https://maximemichaud.github.io/oura-dashboard/#compare-devices)
and choose **Open filled CSV** for B. You can edit this file in a spreadsheet.
The differences CSV uses seconds and includes both sources. It cannot be reopened as B.

For a file, the comparison starts with the year above. Choose a month to narrow it down or **All years**
to include every date from either device. Four shared dates in December and four in January
then give you one median across eight pairs. If the watch has dates in a year missing from
the ring, they appear under **B only**. The circle stays on the year you chose above.
Choosing another report year limits the comparison to that year. If editing A moves the report
to a different year, **Full entry period** and **All years** keep their dates.
Editing the watch entries (B) returns to **Full entry period**. Choose **All years** again
to include nights from A outside those dates.

**Did one device record a nap instead?** If B comes from Apple Health, the viewer
checks the actual times when both files include them. It compares the periods selected
for that date, from sleep start to end in Health or from bedtime to wake-up in the
original Oura file. If they have no time in common, even if one ends exactly when
the other starts, look for **No overlap**. Check the two ranges in UTC in the table.
Both readings stay in the differences CSV. The gap is blank, and the date contributes
nothing to the plot, medians or card. Three comparable nights and five separate naps
give you three differences and no median.

A partial overlap can still mean different amounts of sleep. Without both ranges,
including after reopening a private HTML report or a nightly CSV, the viewer pairs
readings by date alone. Reopen the original files for the time check.

On each compared date, **B − A** is positive if B
recorded more sleep. For instance, 7 h 20 from A and 7 h 35 from B gives +15 min.
With one to four pairs, the summary shows the difference for each date.
With at least five pairs the viewer shows the median of those differences and the median
of their absolute values. The second figure shows how far apart the devices are even when
positive and negative differences cancel. Neither tells you which device is more accurate.

### Compare Oura Ring and Garmin Connect

**Without an export**, [compare one night or a week](https://maximemichaud.github.io/oura-dashboard/oura-vs-garmin/).
Enter time asleep for the same wake day or paste seven spreadsheet rows starting on Monday,
Oura on the left and Garmin on the right. You get the first difference from one pair. Both
medians appear with five matching nights. When you paste a single column with no
Sunday reading, put a hyphen (`-`) in that cell before copying. A final line break
alone does not count as a seventh row. Leaving the calculator, switching languages
or reloading clears your entries. Opening the export comparison starts a fresh comparison.

**With files**, you can cover several years.

1. [Open your Oura ZIP, sleep CSV or saved HTML report](https://maximemichaud.github.io/oura-dashboard/#compare-devices).
   If there are warnings, review them and choose **Add another device**.
2. Unzip your [Garmin account export](https://support.garmin.com/en-US/?faq=W1TvTPW8JZ6LfJSfK512Q8).
   Under `DI_CONNECT/DI-Connect-Wellness`, find the files ending in `_sleepData.json`.
   Choose **Open Garmin nights** and select those files for one profile, keeping their original
   names. The viewer does not need your whole Garmin archive or a Garmin login.
3. Check **Skipped Garmin dates** and compare a few nights with Garmin Connect.
   Choose **All years** to include a trip or week spanning New Year.
   A positive difference means Garmin recorded more time asleep.

**Beta.** This reader follows [reported file layouts](https://blog.runalyze.com/allgemein-en/import-your-garmin-history/)
and [examples of missing fields](https://github.com/fiddur/aurboda/issues/2091).
It has been tested with generated files. Some [older histories](https://github.com/luketmoss/thrive/issues/160)
have few nights with stages. If your nights are missing, try the CSV template above.

* The date comes from `calendarDate`. Only `AUTO_CONFIRMED_FINAL` and `ENHANCED_CONFIRMED_FINAL`
  qualify. Sleep is deep + light + REM in seconds. This sum plus awake time must match the
  GMT interval exactly, up to 24 hours. An absent REM field is allowed only if the other
  fields already account for the interval. The viewer never adds entries from a separate nap list.
* This comparison shows duration only. Records with the same date, interval and duration
  count once. Conflicting dates are left out. If two remaining dates share the exact
  same GMT interval, neither enters the comparison. The viewer also skips a calendar date
  more than one day from the GMT wake date. It never reassigns the night to a different date.
  The counts for files cover all years, even
  when the chart shows a month. Up to 64 files, 64 MiB and 20,000 records in total.
* **Clear source B** clears the Garmin comparison. Only the differences CSV includes individual readings from both devices.
  Your saved HTML report keeps A. Reopen the Garmin files to compare again.

### Compare sleep stages on Oura Ring and Apple Watch

In the [current web viewer](https://maximemichaud.github.io/oura-dashboard/#apple-health),
open the Health export, choose Oura for A and Apple Watch for B, then select **See my nights**.
In **Compare sleep by source**, switch **Time asleep** to **Deep sleep** or **REM sleep**.
The menu shows measures available from both devices. You can compare **Core sleep** between
two Health sources. The viewer keeps Oura’s light sleep separate from Apple’s Core.
The watch CSV template and the v0.5.0 download compare time asleep only.

![Synthetic December 2026 example. Oura recorded more deep sleep on four dates, Apple Watch on seven and the readings matched once.](images/compare-deep.png)

Both devices tracked all 14 nights in this example. Only 12 dates have a deep sleep reading
on both devices. The watch recorded more on seven, the ring on four and both agreed on one.
The median difference was +6 min. On December 26, the ring recorded 1 h 18 and the watch
recorded 1 h 36, a difference of +18 min.

Each measure has its own paired dates. A zero counts. For example, if Health records a stage
for every second asleep but none is deep, deep sleep is zero. A dash means the duration is
unknown. **Neither** counts dates with sleep but no usable reading for this stage on either device.

Check the table for missing dates and mismatched sleep periods. In an Apple Health column,
**Other sleep excluded** means more than one period ended on that date and only the longest
sleep counted. **Check stages** can explain a missing value when phases overlap. These notes
appear in the viewer. **Save differences CSV**
covers the selected measure and period, even when the table spans several pages. It includes
dates recorded by only one source, with blanks for missing values. All durations
are in seconds. Keep this file private. The HTML report, nightly CSV and year poster include only A.
**Clear source B** removes the comparison from the tab.

### How often do the devices agree within a few minutes?

With five or more comparable dates, choose **Preview my sleep gap card** in the [device comparison](https://maximemichaud.github.io/oura-dashboard/#compare-devices).
The card shows the median absolute difference and how often the two durations are within 5, 15 or
30 minutes. The counts overlap. A gap of exactly 5 minutes counts in all three bars. At 5 minutes
and 1 second, it counts only in the last two. Each bar uses the unrounded readings for the selected
measure and period. Only dates with that reading on both sides count. Dates marked **No overlap** are excluded.

Check any warnings above the preview before sharing. In particular, check time zones and
possible revisions in Health. A gap of zero could mean that both sources used readings from
the same ring. The PNG omits warnings, dates, source names and individual nights.
It cannot tell you which device is more accurate. The optional QR code opens the empty tool.
Use **Copy link to the empty tool** to send just its public address.

## Compare one night with the previous 28 days

[How did last night compare?](https://maximemichaud.github.io/oura-dashboard/#last-night)
Open your export, a saved HTML report or enter your nights. Check the date first.
The link goes to the latest main sleep in the file, which may be older than yesterday.
If a notice appears, read it and choose **See my last night**. In an open report,
use **Tools** → **Last night vs the previous 28 days**. For a different night,
choose its date below the circle and expand **Compare this night**.

**Copy link to the empty tool** lets someone else compare their own latest night.
The link contains no dates or readings. It leaves your comparison open.

You’ll see time asleep, deep sleep and heart rate variability (HRV) when available.
Each row compares that night with the median of its own earlier readings. For 3 January,
the window runs from 6 December through 2 January, even if you’re viewing only January.
Missing nights leave gaps. The viewer never reaches further back to make up 28 readings.

Check the count under each value. A median needs at least five earlier nights with
that reading. If the selected night has no reading, you can still see the median,
with no difference. The difference uses the displayed values, rounded to minutes for
sleep and tenths of a millisecond for HRV. A higher or lower value describes one night
and does not establish a trend.

## Monthly and annual sleep totals

[How many hours did I sleep this year?](https://maximemichaud.github.io/oura-dashboard/#sleep-totals)
Open your export, a private HTML report or your own entries. In an open report,
expand **Monthly totals** below the chart. Pick **Report year** for a different year.

Look below the months for the latest, longest and shortest nights **in that year**.
On a narrow screen, the link above the table takes you there. Check the dates.
An older file may end well before last night, and a partial recording can look
unusually short. Ties use the exact time asleep in seconds. The viewer shows the
most recent date and the number tied. Pick a date to check it on the chart.
Individual dates stay off the monthly CSV and the annual card.

Choose **Monthly averages** to read every month across years, most recent first.
A row with 2/31 means the average uses two nights out of 31 possible dates, even
if your export starts or ends mid-month. A dash means no recorded night. **All
months as CSV (seconds)** saves the counts, totals and averages from the earliest
through the latest recorded month, oldest first. Missing months stay in the file.

For a trip, a season or any period across years, choose **Total and average for other dates**.
In the [spreadsheet picker](https://maximemichaud.github.io/oura-dashboard/#spreadsheet),
keep **Time asleep** checked. Set the dates and read the result without downloading a file.
For example, two nights of 8 h and 7 h across three dates give 15 h in total and
7 h 30 min per recorded night. The missing night stays out of the average.

[![Monthly breakdown of 318 synthetic nights in 2026](images/sleep-totals.png)](https://maximemichaud.github.io/oura-dashboard/#sleep-totals)

In this example the 318 recorded nights add up to 2,329 h 46 min 10 s.
Dividing by 318 gives an average of 7 h 19 min 35 s, rounded to the nearest
second. The ring chart shows the **median**, 7 h 18 min. Both use the same nights.

* A single night is enough. Blank dates add nothing to the count or the total.
  Each night carries the same weight, including in a month with only one reading.
  Zooming or switching to HRV leaves the totals for the full year in view.
* The report date decides the month. The Oura ZIP reader counts one main sleep per date
  and excludes separate naps. Other sources follow their own [night selection rules](#use-an-apple-health-export).
  The dates in a partial export can end before December 31.
* **Monthly CSV in seconds** saves twelve rows. A month with no reading has a count of
  zero and empty durations. To display the total as a duration in Excel or Calc,
  enter `=C2/86400` in E2 if C2 has a value and apply the format `[h]:mm:ss`.
  The brackets keep hours above 24. Leave E blank wherever C is blank.
* **Make a year card** previews a PNG with the year, night count, total sleep and average.
  The arc shows the average out of 24 hours. The night count is out of the entire year,
  including dates still to come. Apple Health estimates and hand entries are labeled.
  Individual dates and months stay private. With a single night, the total reveals its duration.
  The card always uses the main report, even with a second device open.
  The year in the filename helps you tell your cards apart, for example `oura-sleep-totals-2026.png`.

Looking for [Oura’s 2026 Year in Review](https://ouraring.com/blog/2026-year-in-review/)?
In the Oura app, open the menu on **Today** and choose **Reports** then **Yearly**.
[Oura’s requirements](https://support.ouraring.com/hc/en-us/articles/360046061373)
include an October 1 activation cutoff and more than 60 nights of data that year.
[If the report is missing](https://maximemichaud.github.io/oura-dashboard/oura-year-in-review/),
you can add up the nights in your own file from the first recorded night.
Search for `missing yearly review` in **Tools** to open the guide while keeping your report in its tab.

## How many naps did I take this year?

[Count your naps](https://maximemichaud.github.io/oura-dashboard/#naps) with your Oura ZIP or
`App Data/sleepmodel.csv`. Choose a year to see the number of naps, days with a nap
and total time asleep by month. Two naps on one day count twice, but add only one day.
**Check dates** lists the dates behind the totals, including rejected readings.
The private CSV gives sleep in seconds. A blank count means every candidate on that
date was left out.

* The tool uses [Oura’s sleep types](https://cloud.ouraring.com/v2/static/json/openapi-1.44.json)
  `sleep` and `late_nap` on the `day` in your file. A short sleep can be part of a split night.
  An evening nap can fall on the next day, even in a new year. The count may differ
  from Oura’s Year in Review. The main sleep report still excludes separate naps.
* Each nap needs `total_sleep_duration` in whole seconds, greater than zero and no longer
  than the interval from `bedtime_start` to `bedtime_end`. That interval must be at most
  24 hours. Both timestamps need a UTC offset or `Z`. An invalid or missing interval
  prevents counting other naps on that Oura date. Under **Check dates**, † marks a
  counted nap date with an uncertain interval on the previous or next date. Check
  for a possible overlap before using the totals. This reminder only appears on screen.
* Two naps with the same Oura date, valid start and end times and sleep duration count
  once, even with different IDs. For the same ID, **Excluded** counts each conflicting
  version. Two different durations give two exclusions. A `deleted` row with the same
  ID also excludes the nap. The viewer excludes naps that overlap another nap or a long
  sleep. Intervals can touch. A star marks a
  month with exclusions. If all naps were excluded, the month shows `– *`, even
  with valid long sleeps. A dash on its own means no usable reading. Zero means
  sleep records but no reported naps. Gaps in wear or an incomplete
  export can lower the total.
* Check how many calendar dates have a nap or a main sleep entry. The counter
  includes dates flagged for review. It cannot tell how long you wore the ring.
  This context and any warnings stay on screen.
  **Preview annual nap card (PNG)** shows only the year and count. Anyone with the PNG can
  see both. The link to the empty tool carries neither. Close the nap window to
  clear its results. A saved sleep report and the nightly CSV have no nap records.

### How much did I sleep including naps and split nights?

Open [Naps](https://maximemichaud.github.io/oura-dashboard/#naps) with your **original Oura ZIP or sleep CSV**.
Choose the year, expand **Sleep including naps and split nights (beta)**, then pick
the whole year or a month.

If your original Oura file is already open, choose **See sleep including naps and
split nights** in **Monthly totals**. Select the same file or choose **Use report ZIP**
if you kept it in the tab. The window opens the subtotal for the report year if that
year is in the file. Check the year shown. Changing it here leaves your report untouched.

For example, two long sleeps of 4 h and 3 h 30 and a nap of 20 min on one Oura date
give **7 h 50**. The main report keeps 4 h. The new subtotal separates the longest
`long_sleep` on each date, the other long sleeps and the naps. It adds time asleep
in seconds, even when an interval spans a clock change. The date comes from `day`.

**Dates set aside** tells you what to check. The combined subtotal leaves out the
whole date if any sleep has a missing or invalid duration or interval, conflicting
versions of an ID or an overlap. An overlap across two dates excludes both.
More than 24 hours of recorded sleep on one date also needs review.
The nap count above can still include a valid nap from a date set aside here.
Only dates with a recognized sleep record and a valid day enter the count.
Gaps and unreadable rows can make this a partial total.

**Daily sleep with naps (CSV)** is private. The three parts and their sum are in
seconds. A blank part means no such sleep was counted. Check `status` before using a row.
Only `ok` rows carry durations. Other rows give one reason for review
(`incomplete`, `conflict`, `overlap` or `over_24h`). Keep your original export
to repeat the calculation. This CSV and the main sleep report cannot recreate the
individual intervals.

## Count nights on a sleep calendar

[Open your sleep calendar](https://maximemichaud.github.io/oura-dashboard/#sleep-calendar)
or expand **Sleep calendar, longest run and goal** in your report. Set **Nightly goal** to any duration
from one minute to 24 hours. Seven hours is just the starting value.
Changing **Report year** changes the whole report.

Each row shows one month. The count at the right is the number of nights that reached
your duration out of the nights recorded that month. Pick a month to check the times
in hours, minutes and seconds. A night of 6:59:59 can round to 7 h 00 on the main chart
and still fall one second short on the calendar.

Select an underlined date to open that night’s chart. Close it to return to the
same row. The circle keeps the date you picked. Only nights with usable stage,
heart rate or HRV readings in the original Oura file have a chart. A saved HTML
report keeps nightly totals only.

* The calendar uses time asleep from your main night, even if the circle shows HRV or
  you zoomed into a month. When comparing devices, only source A counts.
* A circle reaches the duration. A dash falls short. An empty square means no reading.
  Missing dates interrupt a run and stay out of the total. Runs stop at New Year.
  If several runs tie for longest, expand **Equally long runs** to see all the dates.
* **Preview calendar PNG** shows the image before you save it. It reveals the year,
  duration, counts and daily pattern. The image draws empty squares only for gaps between
  the first and last readings. Dates outside that span stay blank. **Share PNG** sends
  just the image. To recommend the calendar without your readings, choose **Copy link to the empty tool**.
  Your chosen duration stays in the tab and resets when you reopen the report.
  A calendar saved for 2026 is called `oura-sleep-calendar-2026.png`.

In this synthetic example, 218 of 318 nights reached seven hours. The longest run
lasted 17 nights, from April 25 through May 11.

<img src="images/sleep-calendar.png" width="480" alt="Calendar of synthetic nights in 2026. The run ends when the readings stop on May 12.">

### How close did I get to my sleep goal?

[Check a single night against two targets](https://maximemichaud.github.io/oura-dashboard/oura-sleep-goal/).
Enter the time asleep and your own goal. Add your Oura Sleep Need if you want to compare both.
The calculator clears when you leave. For a longer period, use the viewer below.

[Enter one night](https://maximemichaud.github.io/oura-dashboard/#enter-nights), choose **View my report**,
then **Compare with my goal**. Or open your export in the [sleep calendar](https://maximemichaud.github.io/oura-dashboard/#sleep-calendar)
and select **14-day goal**. Set **Nightly goal** to the duration you want to compare against.

* **14 days through** includes the date you choose and the 13 dates before it, even across New Year.
  The date affects only this view. **Latest recorded night** takes you to the last reading in the file.
* With one night, compare its duration to your goal. With two or more, see each difference and
  the number of nights that reached your goal. Missing nights stay out of the count.
* **7 days** shows the last week of those 14 days, ending on the same date. With at least two
  recorded nights in that week, you’ll see how often you met your goal, total sleep and the
  average per recorded night. If you left a date blank, an older night won’t take its place.
* For an 8-hour goal, 6 h 45 and 8 h 30 give 1 h 15 below and 30 minutes above.
  The viewer adds up the two sides separately. Only the main sleep from source A counts.

The goal stays in this tab. It resets when you reopen your report. It doesn’t change your Oura scores.
[Oura’s Sleep Debt](https://support.ouraring.com/hc/en-us/articles/46233324892691-Sleep-Debt)
uses an estimated sleep need, includes short sleep sessions and gives recent days more weight.

## When do I usually go to bed?

[Open your sleep clock](https://maximemichaud.github.io/oura-dashboard/#sleep-clock)
with an Oura ZIP, an Apple Health export or a saved report with times.
If your file is already open, choose **My sleep clock**. Use **Report year**
to switch years throughout the report.

* Read clockwise from midnight. Each bar counts nights in one half hour.
  The bars for bedtime and wake-up use the same scale.
* For Oura, the clock counts the start and end of time in bed
  (`bedtime_start` and `bedtime_end`). You may have been awake at either end.
  The viewer does not add [sleep latency](https://support.ouraring.com/hc/en-us/articles/360057792293-Sleep-Contributors)
  to bedtime. For Apple Health, the two times are the estimated start and end of sleep.
* Tap a bar or move the slider with the arrow keys. **See all 48 half hours**
  gives both counts, including ties. The year follows the night’s date, so
  a bedtime on December 31 may count toward January 1. The viewer uses
  the local times shown in your report. A missing time is skipped on that
  side only. Durations alone cannot supply either time.
* **Preview clock PNG** shows the distribution, year and most frequent
  half hours. It leaves out individual dates, but your routine can still
  be recognizable. To share the empty tool, select **Sleep clock** under
  **Share the tool**.

In this synthetic example, 86 of 318 bedtimes fell between 23:00 and 23:29.
The most frequent wake-up window was 07:00 to 07:29, with 69 nights.

<img src="images/sleep-clock.png" width="480" alt="A 24-hour clock for 2026 with purple bars around 23:00 and green bars around 07:00.">

## Compare two periods

[Pick two periods in your browser](https://maximemichaud.github.io/oura-dashboard/#compare-dates)
to see how your sleep differed at home and away. If your file is already open, choose
**Compare dates** below the yearly comparison. This also works with nights
you entered yourself.

1. Set **A** to the earlier stay and **B** to the later one. Include the first and last waking
   dates you want to count. You can leave a gap, use different lengths or cross New Year's Day.
   The periods cannot overlap.
2. Read each row separately. **6 / 7** means six values went into the median for seven dates.
   You need at least five readings on each side to see the difference for that measure.
3. Open **Check the dates counted** and pick a measure to see the values and the missing dates.

[![Two weeks of sleep including one missing night and a 27-minute increase in median sleep](images/compare-periods.png)](https://maximemichaud.github.io/oura-dashboard/#compare-dates)

*In this example with synthetic nights, median sleep went from 7 h 52 to 8 h 19.
The second week had 27 minutes more sleep and 5 ms lower HRV at the median.*

**Two weeks** compares consecutive seven-day periods ending on the latest night in your file.
If you entered nights by hand and the last night falls in the second week you chose,
**Two weeks** keeps that week's end date, including any blank mornings at the end.
**Two 28-day periods** always ends on the latest recorded night.
Both presets use your full history, even when you zoom into a month or change the year
above the chart. With two devices open, only the first contributes.

To compare December with January, select December under **A** and January under **B**.
Each **Month** list includes every month with a recorded night. The date fields cover
the entire calendar month, even if recording started or stopped partway through.
Check the counts for each measurement. To compare just the first ten days of each
month, change the two end dates. You can also compare the same month in different years.

The change is B minus A using the displayed medians. Clock changes take the shorter path
around midnight. For example, 23:50 to 00:10 is 20 minutes later. **Varies** means there is
no typical time for that group. **Unclear direction** keeps the two times visible
without saying earlier or later when they differ by exactly 12 hours or the two
clocks disagree on the order of bedtime and wake-up. Missing readings stay out of the calculation.
An observed change does not establish its cause.

To check the figures in a spreadsheet, open **Check the dates counted**, choose one
measure and select **Download this measure as CSV**. This private file lists every date
in A and B, across all pages. A blank means the reading is missing. If your spreadsheet
uses a decimal comma, tick **CSV with decimal commas** before saving. Columns will use
semicolons. Otherwise the file uses commas between columns and a decimal point.
Calculate each median on its own group of rows, identified by `period`. Skip blanks.
Durations are in seconds. For bedtime or wake-up, use the [clock calculation](#check-a-median-bedtime).
Steps and active calories include the previous day's date in `activity_day`.
With two devices, only the first contributes.

With five recorded nights on each side, choose **Preview my sleep comparison** below
the table. The image shows the two sleep medians, the nights counted out of the dates
selected and the difference. It works for [marked nights](#mark-nights) too. The two arcs
use the same 24-hour scale. Check the figures before sharing. Dates, tag names and other
measurements stay out of the PNG. **Copy link to the empty tool** opens the same comparison
for someone to use with their own nights.

The viewer keeps your dates while this report is open. A saved HTML report contains all
your nights from the first device and leaves out your comparison settings.
For a printable comparison of **averages**, use [Streamlit](exports.md#compare-two-periods).

### Check a median bedtime

The midpoint of 23:50 and 00:10 is midnight. A spreadsheet can give you noon.
Choose bedtime or wake-up and tick **Include minutes for the median**. The CSV keeps
the original `HH:MM` and adds `minutes_for_median`. The viewer finds the largest gap
between clock times in each group and adds 1,440 minutes to times before the cut.
In this example the two values become 1,430 and 1,450.

Copy just one group's numbers to a fresh column. A median can include hidden rows.
If the numbers fill D2 to D8, use `=MOD(ROUND(MEDIAN(D2:D8);0);1440)/1440` in
LibreOffice Calc and format the result as `HH:MM`. Use your local argument separator.
If the group shows **Varies**, the extra cells are blank. Skip groups with no numbers.

## Mark nights

Did you sleep differently after evening workouts? [Mark those nights](https://maximemichaud.github.io/oura-dashboard/#mark-nights)
even if they were weeks apart. With a report open, choose **Compare dates** → **Mark nights**.

1. Use **Change dates** to set the window. It starts with up to 28 days ending on the latest
   night in your file. Pick **All history** or set your own dates to look further back.
   If the file spans several years, **Nights by year** sets the window from the first
   recorded night to the last in that year. It keeps the report year and marks outside
   the window unchanged. Only marks within the window count.
2. Mark the date in the viewer. For Oura this is usually the day you woke up. For a late workout on December 31 followed by sleep until
   January 1, choose January 1. Pick it again to remove the mark. On a keyboard, use the
   arrows to move between dates and Space to mark a night.
3. For a trip, choose **Mark a range** and pick the first and last wake-up dates, even in
   different months. **Cancel range** leaves your earlier marks intact. **Undo** reverses
   the last completed edit. **Clear all marks** also removes marks outside the current window.
4. Compare **B** (marked nights) with **A** (other nights in the window). Crossed-out dates
   have no night. Marking one keeps it in B as a missing date. **Check the dates counted**
   shows which readings contributed. A difference needs five readings per group for that measure.

[![Seven marked dates compared with 19 other nights in December](images/marked-nights.png)](https://maximemichaud.github.io/oura-dashboard/#mark-nights)

*In this synthetic example the seven marked nights had 12 minutes less sleep and 8 ms
higher HRV at the median. Two of the other 21 dates had no night.*

Only the first device contributes. An unmarked night could be
one you forgot to mark, and the difference cannot tell you what caused it. Your marks last
until you clear the report or leave the page. They stay out of the saved HTML report.

The optional CSV under **Check the dates counted** identifies your marks. Its `group`
column distinguishes `B_marked` from `A_other` on every date in your window. The file
does not say why a night was marked. Keep it private. The [clock calculation](#check-a-median-bedtime)
works separately for marked nights and other nights.

To share the two medians without naming what you marked, use
[the comparison card](#compare-two-periods). The labels are **Other nights** and **Marked nights**.

### Leave a night out of your sleep average

If the ring recorded only part of a night, [mark its date](https://maximemichaud.github.io/oura-dashboard/#mark-nights)
in the period you want to check. **Average sleep per night** shows the mean of all
recorded nights and the mean without the marked nights. Each night has the same
weight. A missing date contributes to neither mean. You need at least one recorded
night in each group. The five-reading threshold applies to the medians below.

**Export unmarked nights** opens the spreadsheet for those dates. Check the range
and columns, then save an XLSX or CSV. It leaves out each marked row, including
the previous day's activity on that row. It keeps the usual export settings and
adds `unmarked` to the filename. To inspect the remaining nights in a separate
report, include **Time asleep** and open the CSV in a fresh copy of the viewer.
The original report, Oura data and private HTML backup still include every night.

### Find the dates of an Oura tag

[Open tag dates](https://maximemichaud.github.io/oura-dashboard/#tag-dates) (beta).
Choose your ZIP or tag CSV files, then a tag. You don't need any sleep records.
With nine or more tags, filter the list by name or code. For example, enter `walk` to find
a code containing that word. In the list, ␣ marks repeated spaces in a name. Check the dates
if two names look alike. The latest year with this tag appears first. Each row starts on the
first of the month.
A bright mark means an event started on that date, even if you used the tag several times
that day. The numbers below the row list those days.

To start with a date, open **Which tags started on this date?** The viewer starts on
the night selected in your Oura report, or the latest tag date if you opened the tag
files alone. Use **Previous day** to check the evening before a wake date. Only the
start date counts, even for a tag that lasts several days. Pick a result to see that
tag’s calendar for the year you looked up. This clears the name filter and leaves
your report and marked nights unchanged.

Below the calendar, **Download CSV** saves the selected year. If your tag spans more
than one year, **CSV · All years** saves the whole list. Each row of `oura-tag-dates.csv`
has a single `start_day` in `YYYY-MM-DD` format. The dates never shift to match a sleep
period. A walk on December 31 stays on December 31 even if you mark January 1. No tag name,
identifier or comment is included. The dates can still be sensitive. Rename the file privately
before downloading another tag.

**Want all your tags in Excel?** In the same tool, open **Excel · All tags in this history**
and choose **Save names and dates (XLSX)**. Keep `oura-tags.xlsx` private. It includes
every readable tag and year in the history you chose, even if you searched for one name
or selected one year. If your ZIP offers two tag histories, **Change file** lets you
check the other one. Their dates can differ. Save each workbook under a different
name so you can tell them apart.

Each row pairs a start date with an Oura code or a custom name. A repeated tag counts
once per day. Two different tags that day give two rows. Filter **Date** to see both.
Comments, event identifiers and sleep records stay out of the workbook.

A gap only means the selected history has no readable start for this tag on that day. You
might have done the activity without tagging it. A multi-day event counts on its first
day only. Months without a start date are hidden. Close the list before showing anyone
your screen. The link to the empty tool contains no tag name or date.

### Compare nights with an Oura tag

[See how a tag can point to the next night](https://maximemichaud.github.io/oura-dashboard/oura-tags/#night).
For workouts without a tag, [choose an activity from your ZIP](#compare-sleep-after-workouts).

Did you sleep longer after an evening workout? This beta can mark dates for you.
[Oura dates a tag from the beginning of the event](https://support.ouraring.com/hc/en-us/articles/360038676993-Using-Tags),
which can be a day earlier than the night in your report.

1. Go to [Mark nights](https://maximemichaud.github.io/oura-dashboard/#mark-nights).
   Check **Show my tags if I open an Oura ZIP (beta)**, then open the ZIP. This reads
   nights and tags from the same `App Data` folder. Leave it unchecked for sleep alone.
   If the ZIP contains two tag histories, choose one.
2. The comparison starts with the last 28 dates in the file or the whole file if shorter.
   For a custom period or a report that is already open, set the dates first, then choose
   **Use an Oura tag (beta)**. Select **Use report ZIP** if available, or choose the ZIP
   for the same person.
3. Choose a tag. Open **Start dates by month** to see when you used it, year by year,
   even outside the report window. Two workouts on one day count as one day. Only months
   with this tag appear.
4. For an evening workout on December 31, choose **Next day** to mark January 1.
   For a tag already dated January 1 about that night, choose **Same date**.
5. Leave **Consecutive nights** at **1** or choose up to **7**. For the three nights
   after a December 31 workout, choose **Next day** and **3**. The preview shows
   January 1, 2 and 3. If January 2 is missing, January 4 does not replace it.
   If two workouts point to the same night, both dates appear on one row.
6. The preview opens on the first page with a date in your period, if any.
   Use **Previous** for earlier dates or preview the whole sleep history.
7. Open **Compare just this tag with my other nights**. Compare sleep, HRV and the
   other available measurements in one table. **B** includes all dates linked to
   this tag in the period, even missing nights. **A** includes all other dates.
   Each median shows how many readings went into it. A difference needs at least
   five readings per group. Choose another tag to refresh the comparison without
   changing your marks or the period in the calendar.
8. If you want to mark the dates, check the preview before choosing **Add**. It
   applies the period and adds recorded nights to any marks you already have.
   The calendar, card and comparison CSV then use all your marks together.
   In the example above, January 2 counts in **B** in the preview. **Add** skips
   that missing night. It stays in **A** on the calendar and in the CSV unless
   you marked it by hand. The date counts can change without changing the medians.
   **Undo** removes the last batch and keeps the period. Closing without adding
   leaves your calendar unchanged.

The viewer groups all marked nights together. For three nights per workout, you get
one median for the group. The number of workouts can be much smaller than the number
of marked nights. The viewer uses the recorded start dates and the length you choose.
It never infers repetitions or uses the event’s end date to extend a group.
Check the preview against your app, especially if you work nights.
Closing the picker discards the tag names and the preview. The viewer never uses notes as
labels. The private **Excel · All tags in this history** workbook includes tag names.
Both CSV files omit names. The comparison CSV identifies marked nights. The tag CSV
lists event start dates, before any shift to the next night.

<details>
<summary>Supported tag files and limits</summary>

The ZIP must contain an `App Data` folder. You can also choose the original CSV files from
one folder. The viewer cannot tell if extracted files belong to different people.

* `tag.csv` needs `day` and `tags` (a JSON array). Choose `customtagtype.csv` with it
  to match custom identifiers in UUID format to names using `id` and `name`. If two IDs in that
  file share a name, the viewer leaves both out, even if you used only one.
* `enhancedtag.csv` needs `start_day` and `tag_type_code`. Custom tags need the code `custom`
  and a `custom_name`. A name without a code counts as a skipped row. Notes alone are ignored.
* Custom names lose leading and trailing spaces. The viewer treats an accented letter the same
  whether its accent is encoded separately or with the letter. `Café`, `café` and `Cafe` stay
  separate. After this step, names over 160 UTF-16 units are skipped. Some emoji count as two or more.
* Preset codes start with `tag_`. Unrecognized codes, ambiguous custom names, invalid dates
  and conflicting versions of an event can leave dates out. The picker reports skips.
* Use UTF-8 with semicolons, commas or tabs. Limits are 8 MiB per CSV, 40,000 events, 100 codes
  per event, 100,000 codes overall and 1,000 different tags.

Export formats can vary. These layouts were tested with synthetic files. You can always
mark individual dates on the calendar without opening a tag file.

</details>

## Track sleep and HRV over time

[Open your sleep trends](https://maximemichaud.github.io/oura-dashboard/#sleep-trends).
To include your sleep and readiness scores in the charts, check **Add scores and previous-day steps**
before opening your Oura ZIP. With a report already open, expand
**Track one or two measures over time** below the calendar.

### Average HRV over several months

In [Trends](https://maximemichaud.github.io/oura-dashboard/#sleep-trends), open your Oura ZIP or an
older Trends CSV with **Average HRV**. Set **First measure** to **HRV** (or **Average HRV** if
five-minute highs are available), **Compare with** to **None** and **Report days** to **All days**.
Set **From** and **To** to the dates you want.

* **Average HRV for selected nights** uses each recorded nightly average once, regardless of how
  you group the chart. It follows the dates, day filter and same-night setting. The count shows
  nights with a reading out of the selected dates. Missing readings stay out of the average.
* **By month** shows the median of the nightly averages in each month.
* To check the overall average yourself, choose **Each night** and **Save trends CSV**.
  Average the numbers in `hrv_ms`. Leave missing cells blank. Each recorded night counts once.

For example, October 1, 2025 through June 30, 2026 gives 273 rows if your file spans both dates.
With these settings, `=COUNT(C2:C274)` gives the number of nights with HRV.
If the count is positive, `=AVERAGE(C2:C274)` gives their average in milliseconds.
Averaging the nine monthly medians gives each month equal weight and can give a different result.

**When was my HRV highest?** With the same settings and at least one reading, `=MAX(C2:C274)`
gives the highest nightly average. `=INDEX(A2:A274,MATCH(MAX(C2:C274),C2:C274,0))`
finds its first date. For the five-minute high, use [the samples in your ZIP](#highest-hrv-by-night).

### Are my bedtimes getting more consistent?

In [Trends](https://maximemichaud.github.io/oura-dashboard/#sleep-trends), choose
**Bedtime**, then **Last 90 days**. This shows **Each night**. Look at earlier
and later nights together on the same scale. Two weeks can have the same median
bedtime even if one varies by several hours and the other by a few minutes.
A missing night tells you nothing about your schedule.

Choose **Wake-up** to check mornings. For Oura, these times mark the limits of
time in bed. Apple Health uses **Sleep start** and **Sleep end**. You need a file
with times. Durations alone cannot show when you went to bed.

### Time in bed and time asleep

Open your Oura ZIP and choose **Compare sleep and time in bed**. The solid line
shows sleep, the dashed line shows time in bed including time awake. The shortcut
uses the same nights for both. If you switch that option off, weekly, monthly or yearly
medians can cover different nights. In that case the viewer draws separate charts.

![On December 22, 2026, the sleep line reads 7 h 35 and the time in bed line reads 8 h.](images/time-in-bed.png)

*Example with synthetic data. The break on December 20 is a missing night.*

The viewer checks `time_in_bed` in the longest main sleep against
`bedtime_start` and `bedtime_end`, including both UTC offsets. In an older
Trends CSV it checks `Total Bedtime`. The duration in seconds must match the
elapsed time within one second, cover the sleep and stay within 24 hours.
Conflicting copies, missing timestamps and invalid values leave this cell
blank. No clock subtraction fills in a missing duration. The shortcut appears
when at least one night has a usable value. Apple Health and manual entries
do not supply this measure.

If the UTC offset changes between bedtime and wake-up, check the selected date or
the nightly table. From 23:12 at UTC−05:00 to 07:40 at UTC−04:00, the elapsed time
is 7 h 28 min. The clock times alone suggest 8 h 28 min. The viewer shows the
offsets for the main sleep from the original file. When you export a clock column,
a note flags affected nights in the selected dates. The CSV, workbook and saved
HTML omit the offsets. Use **Time in bed** for the duration.

### Highest HRV by night

[Open Trends](https://maximemichaud.github.io/oura-dashboard/#sleep-trends) with your original Oura ZIP or
`sleepmodel.csv`. Choose **Average and highest HRV** to plot both on the same scale
when they share nights. If your file has only samples, choose **Highest HRV (5 min)**.
Switch to **Each night**, select a date and choose **See this night’s highest reading**
to open the chart at the first occurrence. If the high repeats, choose **Highest**
in the night view to cycle through the times.

For a week, month or year the chart shows the **median** of the nightly highs.
Two nights peaking at 60 and 120 ms give a median of 90 ms. **Open highest HRV**
below the chart displays the dates of the current week, month or year and opens
the highest reading in that group.

For the highest reading **across the entire date range**, even across New Year,
choose **Highest HRV for selected nights** above the chart. This button appears
when the chart spans multiple groups and has at least one reading. Both buttons
respect the day and same-night filters. Clear the same-night filter to include
nights without an average. If several nights share the high, the viewer shows
how many tied and opens the first. Close the night to return to the same chart point.

[Oura distinguishes average and maximum HRV](https://support.ouraring.com/hc/en-us/articles/360025441974-Heart-Rate-Variability).
The viewer reads the average from `average_hrv`. For the high, it uses the largest
five-minute `hrv` sample from bedtime up to, but excluding, the end of the longest
main sleep. When the series has no start time, it starts at bedtime. Missing slots
can hide a higher value. Your app may show a different number.

* Check **HRV readings** under the chart. With 38 of 84 readings, the high describes
  those 38 samples. Each night counts once in the weekly, monthly and yearly medians.
* **Save trends CSV** includes `peak_hrv_ms` for individual nights or
  `median_peak_hrv_ms` for a group. Check `hrv_samples` against `hrv_slots`.
  `incomplete_hrv_nights` and `assumed_hrv_start_nights` count nights with gaps
  and assumed starts among the included highs. With no high, the four counts stay blank.
* Only a series with a 300-second interval and a maximum from 0.01 to 1,000 ms
  qualifies. There is no estimate from the average. These highs are available in
  Trends and its CSV. Reopen the original file to use them after saving an HTML report.

### Heart rate and other trends

**How has my average sleeping heart rate changed?** Choose **Average heart rate (file)**
and **Lowest heart rate** to follow both on the same dates. Each night uses the longest
main sleep in your Oura ZIP or sleep CSV. The average comes from `average_heart_rate` in the
ZIP or `Average Resting Heart Rate` in an older Oura Trends CSV. [Oura calculates it from 30-second readings](https://cloud.ouraring.com/v2/static/json/openapi-1.44.json).
The app averages five-minute blocks, so its number can differ. The viewer leaves the average
blank when it’s missing, unreadable or disputed. It never estimates it from the heart rate chart.

* Choose **Time asleep** and **HRV** (**Average HRV** when highs are available), or choose **None** for a single chart.
  Sleep and HRV have separate scales. Follow the vertical line to read the two values
  for the same dates.
* Set **From** and **To**, including both dates. **Last 90 days** ends on the last
  measured night in the file. Choose **All dates** to follow several years.
  The year and month above the charts stay as they were.
* To check just the weekends, set **Report days** to **Sat and Sun**. Switch
  to **Mon to Fri** to see the same range on weekdays. The date is the one
  on the report. A Friday night filed under Saturday counts as Saturday,
  together with Friday’s steps or active calories. This filter affects only
  these charts and their CSV. **All dates** extends the range. **All days**
  removes the filter.
* Choose **By week** or **By month** to see the median for each period.
  Each dot covers one Monday to Sunday week or one calendar month, clipped
  to your dates. A group can have just one reading. Check the count beside
  each value. For example, 4/7 means four nights measured in seven dates.
  With weekends selected, 1/2 means one measured night out of two weekend
  dates. By default, each chart uses every reading it has.
* Choose **By year** to see a separate dot for each year with a median.
  Each night counts once. Each fraction shows nights used out of 365 or 366 days,
  even when you select a shorter period or weekends. The rows below the charts
  show how many dates you selected and which months contributed. A year with no
  readings stays in place. If one year has only winter readings, compare the same
  dates in two years using **Choose report year**. Pick the measure above the
  circle and the other year under **Compared with**, then check **Only dates
  measured in both years**. The report uses all days of the week and
  drops the date and reading filters from Trends. Its date range runs from the first
  to the last matching date for the measure you choose. The same date can fall on
  a weekend one year and a weekday the next. For a weekends-only comparison, keep
  **Sat and Sun** in Trends and check which months are represented.
* Two counts of 4/7 can have just one night in common. **Date range** shows
  how many nights have both readings, and how many have just one. The cursor
  also shows the overlap for the selected week, month or year when readings differ.
  Check **Use the same nights for both charts** to compare only those nights.
  In this example both counts become 1/7. Dates stay in place, including gaps.
  A night with just one reading shows **Only reading, excluded** for that measure.
  A period with **No nights with both readings** can still have readings
  on separate dates. Uncheck the option to see them. Choosing **None** for
  the second measure turns the option off. So does choosing the current second
  measure as the first, which clears the second chart.
* Choose **Explore correlations** below the charts to plot one point per night with both
  readings. The number on the button counts these nights. Even from a monthly view, Pearson’s r
  uses the individual nights. The two measures, dates and **Report days** carry over.
  [Check the pairs](#explore-correlations) or save them as a CSV. This button is unavailable
  for **Highest HRV (5 min)**.
* Tap a chart or move the slider with the arrow keys. Switch to **Each night**
  to check individual dates. A genuine zero gets a dot. Missing readings stay blank.
  Widely scattered clock times can show **Varies** instead of a median.
* If you switch between day and night shifts, the direction of a change can be
  ambiguous on a 24-hour clock. When a series spans at least 12 hours or the two
  clocks put a night’s start and end in inconsistent order, the viewer shows the
  affected times as separate dots on a fixed scale from 00:00 to 24:00.
  The viewer checks individual nights even when you group them by week, month or year.
  It applies the day filter and, if selected, keeps only nights with both
  readings before checking clock times. If a bedtime or wake-up is missing, it only draws a
  line when the observed hours still give a consistent order.

[![Weekly sleep and HRV medians in a synthetic 2026 history](images/sleep-trends.png)](https://maximemichaud.github.io/oura-dashboard/#sleep-trends)

In this example, the week of December 14 to 20 has seven readings for each measure.
Median sleep was 8 h 14 min 44 s and median HRV was 50 ms. A week without readings
in May leaves a gap in both charts.

The chart shades dates outside the filter. The arrows skip them but stop on
selected dates with no reading. The CSV omits groups with no selected dates.
A filtered CSV adds `report_days` (`mon_fri`, `sat_sun` or `all`) and `selected_dates`
(the number of matching dates in the group, including missing readings).
Yearly CSVs always include these columns and `calendar_days_in_year` (365 or 366).
The cursor and the list below the charts show the first and last dates used
for each measure. These may be months apart with no readings in between.
The annual CSV keeps the selected bounds in `from` and `to`. It adds the
actual bounds and twelve monthly counts per measure, for example
`sleep_first_date`, `sleep_last_date` and `sleep_count_01` through `sleep_count_12`.
With no readings, the two dates stay blank and all twelve counts are zero.
With the same nights selected, the filename includes `paired` and
`both_readings_only` is 1. A week with no shared readings has two blank values
and two counts of zero.

**Save trends CSV** exports the two date limits of each group, the selected
values and their separate counts. It uses seconds for durations, 24-hour clock
times, a comma between columns and a decimal point. For numbers such as `47,5`,
select **CSV with decimal commas**. This separates columns with semicolons.
The viewer keeps bedtimes
and wake times to the minute. A median can fall halfway between minutes.
**Varies** leaves the value blank with a nonzero count. Only measured main nights
can contribute scores or [the previous day’s steps](#add-scores-and-steps).
For activity on its own dates, including dates with no night, choose the
[daily table](#export-daily-scores-and-steps). To plot individual pairs of readings
against each other, use [correlations](#explore-correlations).

## Explore correlations

[Open your file for a correlation chart](https://maximemichaud.github.io/oura-dashboard/#correlations).
The viewer shows import warnings first and tells you if there is only one measure in the file.

Open **Explore correlations between two measures** below the monthly chart. Choose two
measures from the same source. Try **Wake-up** and **Time asleep** for the selected year,
then narrow the view to a month. Tap a point or use the arrow keys to check the date.

Under **Period**, select **Choose dates** to cross New Year. For example, seven paired
nights in December and seven in January meet the 14-pair minimum together. Both dates
are included. **Last 30 days** and **Last 90 days** end on the most recent night in the
file. **All dates** goes back to the first night. If only sleep duration is available
in the selected year, the chart starts with all dates that you opened. The dates here
affect the chart, group medians and paired CSV. The year at the top stays the same.

Use **Report days** to look at weekdays or weekends. With custom dates, **16 / 53 days**
means 16 calendar dates match the filter. Only nights with both readings produce a point.
The filter follows the night’s report date even for previous-day activity. For adjacent
nights both dates must match. For example, Saturday can pair with Sunday under **Sat and Sun**,
but Sunday cannot pair with Monday. A filtered CSV has `mon_fri` or `sat_sun` in its filename.

![Wake-up time and sleep duration on 318 synthetic nights in 2026](images/sleep-correlations.png)

In this example, all 318 nights in 2026 have both readings. Only 290 have a matching date
in 2025. The scatter plot uses all 318 because it pairs two readings from the same night.
**Save paired readings CSV** contains the points in the current view, with dates, units in
the headers and clock times in 24-hour format. By default the file uses commas
between columns and a decimal point. Select **CSV with decimal commas** for `47,5`
and a semicolon between columns.

**Does my HRV tend to be higher after a longer night?** Choose **Time asleep** on X and
**HRV** on Y. Start with **Same night**. Change **Night on Y** to **Next night** to pair
sleep on December 31 with HRV on January 1. **Previous night** pairs that sleep with
HRV on December 30. Choose a period containing both dates. A missing night breaks the pair.
Check the dates and counts each time. The set of nights can change with the setting.
Selecting the measure on the other axis swaps X and Y. **Next night** switches to
**Previous night** and vice versa, so you keep the same pairs.

With adjacent nights the viewer first counts pairs of consecutive recorded dates,
then checks for X on one date and Y on the other. Eight Saturday and Sunday
weekends give 16 nights but only eight pairs. If one Sunday lacks Y, seven
pairs remain when Y is on the next night.

When both readings come from one night, time in bed includes time asleep, and
sleep includes its stages. A strong correlation can result from that overlap alone.

In the shifted CSV, `x_night` and `y_night` are the two night dates. If you include
**Previous day’s steps**, `steps_day` gives the calendar day before the night on that axis.
Choose **Steps and sleep** to pair Monday’s steps with the night Oura dates Tuesday.
When one axis shows steps or active calories, the menu uses the activity date as its
starting point. **Activity date** pairs those steps with Monday’s sleep, **Day after activity**
with Tuesday’s and **Two days later** with Wednesday’s. Swapping the axes keeps those dates.
The day filter still applies to night dates. With **Day after activity** and **Sat and Sun**,
the steps come from Friday and Saturday. Check the dates on the plot before interpreting the result.

Under **Correlation**, choose which question you want to ask.

* **Spearman's ρ** compares how the two measures rank the nights. A value near +1 means
  higher values tend to go together. Near −1, the order tends to reverse. A value near
  zero can still hide a curved pattern. This cannot establish cause and effect.
* **Pearson’s r** measures how closely the points follow a straight line. A rising
  line gives a positive value and a falling line a negative one. A single outlier can
  change r. Compare the chart with the ranks before drawing a conclusion.
* The viewer withholds both coefficients for fewer than 14 pairs, a constant measure or ambiguous clock
  order. For readability it can also split nights into two groups by the horizontal
  measure. Matching displayed values stay together, so group sizes can differ. Each
  group needs five readings. The group medians do not enter either calculation.

For example, compare seven nights from 22:00 to 05:00 with seven from 09:00 to 17:30.
On a clock, 09:00 is 11 hours after 22:00, but 17:30 is closer to 05:00 in the
opposite direction. The viewer checks nights with both times recorded. If these
two orders conflict or the shortest arc covering either set spans at least 12 hours,
the points and CSV stay available. Both coefficients and the groups are hidden.
At 05:00 and 17:00, for instance, a single 06:00 reading cannot tell us which
shift comes first. Swapping axes or changing the coefficient or language keeps
the pair you selected on the chart.
Clock times alone cannot tell which way a shift moved if both times moved by more
than 12 hours. Compare one schedule at a time. The CSV keeps the actual clock times.
A spreadsheet can reverse the sign if it sorts 00:10 before 23:50. For a cluster
around midnight, count both times from the previous noon before recalculating.

## Which day does Oura use?

The viewer follows the `day` column of your Oura export. [Oura’s sleep day](https://support.ouraring.com/hc/en-us/articles/360025445574-Sleep-Score)
runs from 6 pm to 6 pm. Sleep that ends after 6 pm can count toward the next day.
For example, a sleep ending at 11 pm on December 31 can appear on January 1 of the next year.

Open the original Oura ZIP or sleep CSV. Under the ring chart, select the day the sleep ended
or type the date, even if that year has no nights in your report. If Oura filed the sleep under
another date, follow the link to that date. **Excluded sleep** opens the list of records
so you can see which sleep counted instead.
When the selected sleep ends on a different date, **Ended on** also appears next to the
night, on its overnight chart, under **Monthly totals** for a highlighted night and in
column A of a watch comparison. Only the original sleep export supplies this extra date. Check that your watch recorded the same sleep.
The comparison and CSV still use the Oura date.

If Oura lists multiple main sleeps on one day, expand **sleep records for this date**.
For example, you may see 3 h 12 asleep in the afternoon and 6 h 30 overnight. The report uses
6 h 30. The records can overlap, so the viewer never adds their durations together. Naps stay
in the [nap counter](https://maximemichaud.github.io/oura-dashboard/#naps).

These details come from the original file. The extra dates require a usable time with a
nonzero UTC offset. A UTC timestamp alone cannot tell the viewer which local day you woke up on.
The list shows up to eight records, with the one used in the report first. A saved HTML report
keeps the selected sleep and its Oura date without the other periods or extra dates.

## Export heart rate readings by time

[Open the heart rate CSV tool](https://maximemichaud.github.io/oura-dashboard/#heart-rate-csv) (beta)
to check a few minutes around a workout or compare the recordings before and after it.
It also works without a sleep file. To line up heart rate with sleep stages, use the
[overnight chart](#follow-heart-rate-and-sleep-stages-through-one-night) instead.

1. Choose **Open an Oura ZIP or heartrate.csv**. In a ZIP the tool looks for `heartrate.csv`
   or a sequence starting at `heartrate_0.csv`. It reads only those files. Check both ends of
   the date range. A missing part in the middle stops the import. A missing final part is
   undetectable. An extracted CSV, even a numbered one, opens on its own.
2. Check **Display time zone**. It starts with your device’s zone when available. Choose
   where you were for the period you want. This setting applies to the whole view.
3. Start on the last date in the file. **7 days**, **30 days** and **90 days** end on that date.
   Changing the time zone moves these ranges to the last local date. If you enter your own
   dates or times under **Dates and times**, they stay as entered in the new zone.
   The last minute is included. When clocks go back, choose the UTC offset for a repeated
   start or end time. A minute skipped in spring can’t be selected.
4. Keep **All readings** for individual points, or [compare daily means](#daytime-heart-rate-by-day-week-or-month).
   Tap a point or move through the readings with the arrow keys on the slider. The plot
   spaces points by elapsed time between the first and last reading. Missing samples stay
   missing. The slider advances one reading at a time, including points at the same instant.
5. Choose **Save CSV** for commas or **Semicolon CSV**. Keep the download private.
   **Clear** and closing the tool discard the readings. Copying the tool link includes
   no times, file or measurements.

Already have the CSV? [Convert a single timestamp](https://maximemichaud.github.io/oura-dashboard/oura-heart-rate-csv/)
without opening a file. The CSV preserves the instant in `time_utc`, ending in `Z`. It also gives `time_local` and
`utc_offset` (such as `UTC+02:00`) for the selected zone, `bpm` and Oura’s `source`. The tool keeps `awake`,
`workout`, `rest`, `sleep`, `live` and `session`. Other labels become `other`.
The labels alone cannot tell you when a night started or ended. [Oura describes gaps
in its heart rate graph](https://support.ouraring.com/hc/en-us/articles/4410656562579-Heart-Rate-Graph).

A copy with the same instant, bpm and original source counts once. Different readings at
the same instant stay separate, in amber on the plot and with `same_instant` set to `1`
in the CSV. For instance, two readings at 01:30 in different UTC offsets are different
instants. Sort by `time_utc` to keep them in order.

The reader expects UTF-8 CSV with `timestamp`, `bpm` and `source` on the first nonempty
line. It counts skipped rows if the column count differs, a time lacks a valid date
or offset, or bpm is not a positive whole number up to 65,535. Timestamps need `Z`
or a numeric offset other than `-00:00` and can have up to six fractional digits.
The reader accepts up to 128 MiB
of uncompressed heart rate files, four million readings and 150,000 input readings per
selection before copies are removed. For a large file, choose a shorter period.
Oura’s export contents can vary. This tool has been tested with generated files.

### Daytime heart rate by day, week or month

Open the [heart rate tool](https://maximemichaud.github.io/oura-dashboard/#heart-rate-csv).
Choose **Daily mean · awake** and **30 days**. Check the time zone, then use the slider
to read a day's mean, median, lowest and highest heart rate and sample count. This
includes only readings Oura labels `awake`. There can be long gaps during waking hours.
For a workout or a night, switch back to **All readings**.

Within one day, each reading counts equally. For example, a morning reading at 60 bpm
and one at 90 bpm at 17:00 give 75 bpm. A second reading at 90 bpm at 17:05 brings
the mean to 80 bpm. A change in sampling alone can move the average. To check which
hours were measured, switch to **All readings** and look at the times for `awake`.

**Weekly mean · awake** and **Monthly mean · awake** give each measured day equal weight.
For example, a day with one reading at 60 bpm and a day with nine at 80 bpm average
70 bpm together. The median is also taken over the daily means. The low and high are
the individual readings at the two extremes. Weeks start on Monday. The first and last
periods follow your selection, even if you start or stop partway through a day.

* Exact copies count once. When two `awake` readings disagree at one instant, the trend
  skips that instant and counts the conflict. Other sources have no effect. The limit
  of 150,000 rows applies to the selected `awake` readings before removing copies.
* Empty periods stay blank. If the whole range is empty, change the dates or view.
* The grouped CSV includes the time zone and UTC bounds. The end is the first instant
  **outside** the selection. Weekly and monthly files also give the mean and median
  of daily lows and of daily highs. Choose **CSV · decimal comma** for semicolons.
  Keep this file private.

## Follow heart rate and sleep stages through one night

[Open the overnight chart](https://maximemichaud.github.io/oura-dashboard/#overnight)
with your original Oura ZIP or `App Data/sleepmodel.csv`. The chart opens on the most recent
night with a usable series, even if the newest dates have only totals.

* Use the arrows **beside the date** to browse nights with the same chart. For example,
  choose **HRV**, then go back one night. If any dates in between have no HRV chart,
  you’ll see how many were skipped. Each night starts at its first entry.
* The arrows **under the chart** move one reading or stage at a time. The CSV always
  follows the date and series shown in the chart.
* Closing the chart returns to the original report date. To go straight to another date,
  choose it under the circle and select **Explore this night**.

![Synthetic Oura night on December 26, 2026. At 02:25 the ring shows Awake, 82 bpm and 52 ms HRV, with the readings five minutes before and after.](images/overnight.png)

### What was my heart rate when I woke up?

Drag across the chart or open **Look up a time**. In the example above, enter
`0225` or `02:25` and select **Look up**. Oura marked that instant **Awake**.
The chart shows 82 bpm with 64 bpm five minutes earlier and 51 bpm five minutes later.
The HRV reading at 02:25 is 52 ms. Select a reading or **Show this stage** to move the cursor.

* Use the chart’s 24-hour clock. If the chart shows elapsed time, `02:25` means
  **2 hours 25 minutes after bedtime**. You can include seconds as `02:25:30`.
  A time must be at or after bedtime and before the end of the sleep record.
* Each series keeps its own timestamps. The lookup shows the slots within one
  sampling interval on either side, up to 15 minutes. At 02:27 you may see 02:25
  and 02:30 without a reading at 02:27. Empty slots stay empty. A series without a
  start timestamp is marked as starting at bedtime by assumption.
* To find the peak without knowing the time, choose **Highest**. If a minimum or
  maximum occurs more than once, choose it again to visit the next occurrence.

* Switch between **Heart rate**, **HRV** and **Stages** when available. Use the arrows or
  **Read as a table** to select an individual reading. In **Stages**, each step covers one
  continuous stretch, including wakefulness at the start or end. The stage at the timestamp
  can change before the next reading. Changing views keeps your selected instant. When there’s
  no slot at that time, the chart identifies the nearest slot and shows its own time.
  The same warning appears when you tap the empty part before a series starts or
  after it ends. A slot recorded as empty shows **Missing**.
* Check the time scale before looking up a reading. If the file includes nonzero
  UTC offsets, a night recorded with `Z` or `+00:00` uses the UTC clock shown above
  the chart. If all timestamps are UTC and your device is on another offset at
  those dates, the chart uses elapsed time. In the readings CSV, `local_time`
  follows the clock on the chart and stays blank in elapsed mode. The column
  does not include the offset.
* Hover over the coloured bars to see when each stage started and ended, even between
  heart rate readings. Hover over the heart rate or HRV plot to preview a sample and its
  timestamp. Moving the pointer leaves the selected reading in place.
* To find **when Oura marked you awake**, choose **Awake times** below the chart.
  The shortcut appears if the file includes an awake stretch. It opens **Stages** →
  **See times by sleep stage** → **Awake**. In the example, the three stretches total 50 minutes. Only one, 02:15 to
  02:30, is between periods of sleep. The other two are at the start and end of the night.
  Choose a start time to find that stretch on the chart. You can also select **Deep**,
  **Light** or **REM** if present. The table groups adjacent readings of the same stage
  and rounds durations to the nearest second. The separate CSV keeps all recorded stages.
* The chart covers time in bed for the main sleep. Its scale follows the timestamps in the file.
  When the offset changes during the night or the local time is unknown, **+02:00:00** means
  two hours after bedtime. A series with no start time begins at bedtime, with a note.
* The chart counts the times a reading was expected between bedtime and wake-up.
  It follows the interval and start time in the file, including any offset from bedtime.
  A timestamp must include a UTC offset or `Z`. A reading exactly at wake-up is outside
  the window. A missing start time and an unreadable one are different. The chart assumes
  bedtime only when no start time is supplied. In that case, **≈** marks estimated times
  on the chart and in the readings table. The CSV flags the same series with `assumed_start=1`.
* For example, a reading every five minutes for eight hours gives 96 slots. If the series
  stops 90 minutes early, you see 78 of 96, just as if the last 18 slots were blank.
  Check the counts at the start, between readings and at the end. Even 96 of 96 describes
  the readings in the file. A higher value between readings could have gone unrecorded.
* A recorded zero stays zero. The chart and CSV keep numeric readings outside the
  limits used for nightly summaries and the chart flags them. The lowest sample can
  differ from Oura's nightly summary.
* For stages, the viewer checks coverage of time asleep and time in bed, with
  five minutes of tolerance, then prefers 30-second stages over five-minute stages on a tie.
  A short sequence leaves the remaining time unclassified. Check the note below the chart
  if the stages add up to more than time asleep or the series covers only part of the night.
  Stages beyond wake-up are cut off and flagged. The minimum and maximum come only from
  the readings shown.
* If two copies of the same session ID disagree only on the timeline, the viewer keeps
  the nightly totals and leaves out that chart. Conflicting totals for the same ID
  require a single original CSV.
* Different session IDs on the same date count as separate sleeps, even when their times
  match. The chart follows the longest main sleep. Ties use the first ID in sort order.
  Check the note if you expected a different timeline. The viewer never borrows a series
  from another session.
* The original ZIP or CSV stays on your device. The private HTML report, PDF, nightly and daily
  spreadsheets and poster omit the timeline. Reopen your Oura export to see it again.
  Apple Health, entered nights and CSVs of nightly totals do not supply this chart.
  For reports saved by the local dashboard, use [Sleep in Streamlit](exports.md#check-a-nighttime-reading).

### Read movement codes during sleep

[Open one night](https://maximemichaud.github.io/oura-dashboard/#overnight)
and choose **Movement** if your Oura export includes `movement_30_sec`.
Use **Look up a time** to see the code alongside the sleep stage when available.
Choose a code again to visit its next occurrence.

Each digit describes a 30-second slot. In [Oura’s sleep data](https://cloud.ouraring.com/v2/docs),
1 means no motion, 2 restless, 3 tossing and turning and 4 active. A code describes
the ring’s classification. It cannot tell you whether you were awake. Sleep stages
use a different codebook.

**Times are estimates, including UTC.** The sequence has no separate start time.
The viewer places the first code at bedtime and marks the times with ≈.
It needs one code per 30 seconds in bed, including a final partial slot. A matching
length cannot rule out a shift. An unknown digit, a length mismatch or conflicting
copies of the sequence leave movement unavailable. Other usable charts remain available.

### Download overnight heart rate, HRV or stages as CSV

If you have a single cell of sleep stage digits, [decode the stages](https://maximemichaud.github.io/oura-dashboard/oura-sleep-stages/)
with the matching column name. The tool counts full intervals from the start of the sequence.
For actual clock times and the cutoff at wake-up, use the original file.

Open the [overnight chart](https://maximemichaud.github.io/oura-dashboard/#overnight)
from your original Oura export. Pick a date with the series you want, then select
**Heart rate**, **HRV**, **Stages** or **Movement**.

For **one night**, choose **Download CSV** below the chart. For **several nights**,
open **Several nights in one UTC CSV** directly underneath. Check the dates or select
**All dates**, then download the current measure. The initial range ends on the night
you opened and covers up to 14 dates. A new night resets it. Only the longest main
sleep for each Oura date can contribute. The count shows how many dates have usable
readings. Missing series add no rows. Shorten the range if it exceeds 150,000 rows.
[Compare stages visually](#compare-sleep-stages-across-nights) for up to 28 dates.

Keep these files private. The range CSV adds two columns.

* `time_utc` is the start of the slot in UTC. Use it to line up devices. A reading
  at 23:30 on 31 December at UTC−05:00 gives `2027-01-01T04:30:00Z`, even if the
  date in Oura is already 1 January. Check `assumed_start` before matching samples.
  Keep `day` alongside `time_utc`. Overlapping nights on different Oura dates can
  include the same instant. Check for duplicates before joining on time alone.
* `utc_offset_minutes` is the offset in the file when both ends agree and the
  clock is available. A change during the night leaves this and `local_time` blank.
  There is no inference of your location or any unrecorded clock change.

Both exports use these fields.

* `day` is the sleep date in Oura, even before midnight. `elapsed_seconds` counts from
  bedtime. Use it to sort the file within each night. `local_time` is blank if local
  times are unknown or the UTC offset changes during the night.
* `heart_rate_bpm` or `hrv_ms` keeps one row per sample within the sleep window,
  including blanks. A measured zero stays zero. `interval_seconds` is the sampling
  interval. `assumed_start` is 1 if the series has no start timestamp and starts at
  bedtime in the chart. Treat those times as estimates. `time_in_bed_seconds` gives elapsed
  time from bedtime to wake-up, including any time awake. Use it to check where
  the series ends. There are no added rows for missing times outside the series.
* `movement_code` keeps the original digit. The last `duration_seconds` stops at
  wake-up. `assumed_start` is always 1 for movement.
* `stage` is `deep`, `light`, `rem` or `awake`. Each row covers one recorded interval
  (30 seconds or 5 minutes), with `duration_seconds` cut short at wake-up if needed.
  Stage codes have no separate start time. The viewer places the first code at
  bedtime and marks stage times with ≈. A missing start to the sequence could shift
  every stage. The last column of each stage CSV, `assumed_start`, is always 1,
  including in UTC. `check_stages` is 1 for nights marked with an asterisk in the comparison.
* `multiple_main_sleeps` is 1 if the ring recorded several main sleeps on that date.
  Only the chosen session is included. The CSV uses commas and a decimal point.
  To reopen a chart, use your Oura export. These files are for analysis.

## Compare sleep stages across nights

[Open the stage chart](https://maximemichaud.github.io/oura-dashboard/#sleep-stages) with your Oura ZIP
or sleep CSV. You need at least two nights with stage sequences. The link opens the most
recent 14 dates through the last night with stages. It starts at 03:00 if that hour is on
the local time axis. If none of the nights has a usable local clock, the chart starts
in **From bedtime**.

Under **Dates and alignment**, choose 7, 14 or 28 days and an end date. **Jump to** picks
a whole hour. The rows can span New Year and stop at the first night in your file.
The button under the circle shows the latest date with stages in the current view,
or the last date with stages in your file when this view has none. Select a night
with stages to end the comparison on that date.

![Two weeks of synthetic Oura nights with a marker two hours after bedtime, one missing date and one night without stages.](images/overnight-stages.png)

Two hours after bedtime in this example, the ring recorded **REM on 6 of the 12 nights**
with a reading. One date has no night and one has only totals. Each row uses the date
of the main sleep in your report.

* **From bedtime** lines up the start of each night. Switch to **Local time** to ask
  “What stage did my ring record at 03:00?” A night with an unknown local clock or a
  change in UTC offset stays blank in that view. Daytime sleep can wrap across noon.
* **Check time** means the start or end lacks a usable timestamp with a UTC offset,
  or the recorded sleep doesn’t fit between them. Neither view can place the stages.
  A night with totals alone shows **No stages**.
* Tap a strip or move the slider in 30-second steps. A five-minute stage keeps its
  original length. A dot means no reading at the marker. Choose a date with a reading
  to inspect that stage, then close the detail to return to the same instant.
* An asterisk flags an incomplete or inconsistent sequence or several main sleeps.
* **Visible stages · Download CSV** exports the recorded intervals for all the strips
  shown, in order from bedtime. It skips dates with no strip. Switch to **From bedtime**
  to include nights with an unknown local time or an offset change. The private HTML
  report keeps nightly totals. Reopen your Oura export to compare stages again.

## Print a sleep log

[Make a sleep log](https://maximemichaud.github.io/oura-dashboard/#sleep-log) from your Oura ZIP,
an Apple Health export or nights entered by hand. If your report is already open in the
current viewer, choose **Save** → **One-page sleep log (PDF)**.

1. Pick a month or set **From** and **Through**. Both dates count. For example,
   December 16 to January 15 fits on one page of 31 days.
2. Check the preview. It starts with time asleep. You can add available clock times,
   sleep stages, HRV and lowest heart rate. With two devices, only source A appears.
3. Choose **Print or save PDF**. Use portrait, A4 or Letter, at 100%. Turn off headers
   and footers so the file location stays off the page. Check the print preview before
   choosing a printer or **Save as PDF**. Keep the result private.

[![Two weeks of sleep in December 2026 with one blank date, bedtimes, HRV and lowest heart rate. Synthetic readings.](images/sleep-log.png)](https://maximemichaud.github.io/oura-dashboard/#sleep-log)

*The example uses synthetic readings. December 13 has no reading, so only the other
13 nights count toward the median. A measured zero stays visible. An asterisk marks
Apple Health nights to check in the viewer.*

To print offline, open the [current viewer](https://maximemichaud.github.io/oura-dashboard/)
and choose **Save offline HTML** before you disconnect. The viewer in version 0.5.0
predates this option. You can reopen a [nights CSV](#save-your-nights-as-a-spreadsheet)
from an older report in the current viewer.

## Save your nights as a spreadsheet

<a id="choose-dates-and-columns-xlsx"></a>

### Choose dates and columns (XLSX or CSV)

[Open the converter](https://maximemichaud.github.io/oura-dashboard/#spreadsheet).
For the extra columns, check **Add scores and previous-day steps** before choosing the ZIP.

1. Select **Open my export** and choose your Oura ZIP. The column picker opens automatically.
   If you already have a report open, choose **Save** → **Choose dates and columns (XLSX or CSV)**.
2. Keep the selected year or pick a **Month** with recorded nights. **MAR 2026**
   sets March 1 through 31. Only recorded nights in that month get a row.
   **Last 7 days** and **Last 30 days** end on the most recent night in the entire report.
   Choose **All years** or edit both dates to cross a year boundary.
   For example, December 15 through January 15 puts both sides of New Year in one file.
3. Select the measures you want. The number beside each one counts nights with a reading.
4. Pick a file format, then download it. Keep the file private.

Open the spreadsheet picker again to reuse the dates, columns and format of your last
download. If you switch years in the report, the dates follow the newly selected year.
Check the columns before sending anyone a file. The reset button selects the current
report year, checks all columns and switches to XLSX. Closing without downloading keeps
your last download settings. They disappear when you clear or reload the report and
are never included in a saved HTML report.

For a single value in the original `total_sleep_duration` column,
[convert seconds to hours and minutes](https://maximemichaud.github.io/oura-dashboard/oura-export/).
For example, 25,230 seconds becomes 7:00:30 in XLSX and 420.5 minutes in CSV.
Choose **Time in bed** to add the main sleep’s [time in bed](#time-in-bed-and-time-asleep)
to the workbook or as `time_in_bed_minutes` in the nightly CSV. Keep
`viewer_source` and the units intact to reopen the CSV.

| Format | What you get |
| --- | --- |
| **XLSX** | A workbook with numeric dates and durations. Open it in Excel or LibreOffice Calc. Sleep durations appear as hours, minutes and seconds. |
| **CSV · 420.5 min** | UTF-8 text with commas between columns and a decimal point. |
| **CSV · 420,5 min** | UTF-8 text with semicolons between columns and a decimal comma. |

Each row represents a night from source A with a known sleep duration. Missing readings
stay blank and measured zeros stay zero. You may get a row with only the date and, for CSV,
the source type if none of the selected measures were recorded that night.

You can average sleep durations in a spreadsheet. For typical bedtimes, use the viewer.
A spreadsheet average of 23:50 and 00:10 gives noon.

Choose the CSV that matches your spreadsheet’s decimal separator. For **CSV · 420.5 min**
you can also set the import language to **English (US)**. Check that a value like
`420.5` is a number before taking an average. Text cells can silently drop out of it.

To **reopen a selection** here, keep **Time asleep** in the CSV. Preserve the
`viewer_source` column and the original headers. The viewer does not read XLSX files.
Save the private HTML to keep all your nights and the charts.

### What percentage of a month was deep or REM sleep?

Open [Trends](https://maximemichaud.github.io/oura-dashboard/#sleep-trends), set **From**
and **To** to the month you want and choose **Deep sleep** or **REM sleep**.
Above the charts you’ll see the average duration per measured night, the percentage of
time asleep and the number of nights with that stage out of the selected dates.

For example, 1 hour of deep sleep in a 5-hour night and 2 in a 7-hour night give
an average of 1 h 30 per night. Deep sleep accounts for 3 of the 12 hours asleep, or 25%.
A night with no deep sleep reading contributes to neither sum. A recorded zero counts.

Choose both stages and check **Use the same nights for both charts** to compare
them on matching dates. Changing the grouping leaves the figures above the charts
alone. Each weekly, monthly or yearly point still shows a median duration. You can
also choose light sleep or Apple Health’s core sleep if your file includes it.
If the recorded stages exceed time asleep or a complete set falls short, the
reader flags the discrepancy and keeps the durations in the file.

**Check the percentage in a spreadsheet**

In [the spreadsheet tool](https://maximemichaud.github.io/oura-dashboard/#spreadsheet), select your month and **XLSX**.
Keep only **Time asleep**, **Deep sleep** and **REM sleep**, in addition to the date.
Check that sleep is in B, deep sleep in C and REM sleep in D.

For nights on rows 2 to 8, enter `=SUM(C2:C8)/SUMIF(C2:C8,"<>",B2:B8)` in an empty
cell and format it as a percentage. Replace all three 8s with your last row number.
For REM sleep, change both occurrences of `C2:C8` to `D2:D8`.

The formula includes only nights with a reading for the stage. Leave a missing value
blank and keep a recorded zero. If the stage is missing for every night,
there is no percentage to report. Adding the durations gives longer nights more weight.
Do not divide the two monthly medians to get this share.

If you checked **Use the same nights for both charts**, include only rows with both
stage readings. Keep the same dates and days of the week as in Trends. For deep sleep,
use `=SUMIFS(C2:C8,C2:C8,"<>",D2:D8,"<>")/SUMIFS(B2:B8,C2:C8,"<>",D2:D8,"<>")`.
For REM, change only the first `C2:C8` to `D2:D8`. Replace each 8 with your last row
number. Without a night with both readings, neither percentage is available.

### Save a year as CSV

Under **See the nightly readings**, choose **Save nightly readings CSV**. The file includes
all measured nights in the selected year from source A, even if the chart is zoomed to one
month. Each row has a date, minutes asleep, deep sleep in minutes, HRV in ms, lowest heart
rate in bpm, start and end times in 24-hour format and the source type. Missing readings
stay blank. The file adds `average_hr_bpm` and `time_in_bed_minutes` when those
readings are available in the year.
For Apple Health the times are the start and end of estimated sleep.
If recorded, the file adds `light_minutes` (Oura) or `core_minutes` (Apple Health) and
`rem_minutes`. Keep `viewer_source` so the viewer knows which names to use.

For a [spreadsheet](exports.md#open-a-csv-in-a-spreadsheet), import as UTF-8 with a comma
between columns and a decimal point.

You can reopen the CSV here or use its `day` and `sleep_minutes` columns in **Sleep** →
**Compare with another device** in Streamlit. Keep the file private. The CSV leaves out
device names, raw intervals and the checks on the original Health file. Save the HTML
report if you want to keep the checks or several years together.

For a [watch comparison across New Year](exports.md#compare-a-watch-across-new-year),
choose the watch as **source A**. Save one CSV with both months and **Time asleep**, or
select both annual files together in Streamlit. Use the same watch throughout.
Streamlit subtracts the watch reading from Oura's reading.

## Work offline

Open the [current viewer](https://maximemichaud.github.io/oura-dashboard/) and choose
**Save offline HTML** before opening any data. Disconnect and open `oura-sleep-viewer.html`
in your browser. This copy includes the sleep calendar, custom comparisons, overnight chart,
sleep log and comparisons of sleep stages across devices.
You can also open [the viewer in a checkout](../streamlit/year/index.html) directly from disk
or [host the empty viewer](setup.md#host-the-empty-viewer) as a single page on your server.

The [v0.6.0 download](https://github.com/MaximeMichaud/oura-dashboard/releases/download/v0.6.0/oura-sleep-viewer.html)
also opens ZIPs with dates in the sleep CSV filename. Both copies start empty
and work without a web server. The guides linked from the viewer need an internet connection.

If you see **Your Oura data** instead of the file picker, follow **How to get your Oura ZIP** for
the export steps. To open the ZIP, use a browser with JavaScript. If you see **Your private
sleep report**, you already have a saved report and can reopen it without the ZIP.

**On Android**, open the viewer and saved reports from **Downloads** with **Chrome**.
If the buttons don’t work in a file preview, [reopen your report](https://maximemichaud.github.io/oura-dashboard/#reopen)
in a browser. Choose **Open my HTML report**, then select the private file from your downloads.
You can also use **Reopen a saved HTML report** in the current offline viewer.

This works with reports from the v0.5.0 viewer, the current viewer and Streamlit (up to 32 MiB).
Only the embedded night data and your saved view are read. The old page’s scripts never run.
For example, open a v0.5.0 report to make a sleep calendar without finding your ZIP again.
For overnight heart rate, HRV or stage charts, reopen the original Oura export.
These detailed series aren’t saved in reports.

* **Opening the page** loads a single HTML file. [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)
  receives your IP address when you visit the public site. External links open only when you follow them.
* **Opening your file** processes it in the tab. There is no upload, analytics or browser storage.
  Select **Clear** before handing over your device. **Back** can restore the open report
  even after you leave the page. Leaving clears temporary marks and the separate
  file tools for heart rate, steps, crowns, naps, workouts, daily scores, tags and export checks.
  To use them again, select the file again. Clearing the viewer leaves downloaded files on your device.
* **Share the tool** starts with the public shortcut you followed. You can choose
  a different destination. For example, select **Compare periods** and **Copy public link** to pass on the
  [empty comparison tool](https://maximemichaud.github.io/oura-dashboard/#compare-dates).
  To open the same tool on a phone, choose **Tools** → **Share the empty tool** →
  **Show QR code**. The code contains only the public address shown underneath.
  The phone needs internet access to open it. The viewer uses the phone’s language.
  A guide keeps the language you chose. Your files and results stay on the first device.
  Show your screen only once the code is visible. Close it with **×** or **Esc**
  when you’re ready for your report to appear again.
  On supported devices, **Share link** opens your device’s share menu with just the URL.
  You choose the recipient. Check the address below the buttons first. It contains no file path, dates, selections or
  readings, even from a private report. If copying is blocked, select the address yourself.
* **Save** downloads a private, **unencrypted** HTML report with all years you opened, including
  the dates and nightly measurements behind the chart. It keeps your selected year, measure,
  comparison year or period in the main chart, language, zoom and selected night.
  If you pick a year for comparison and switch to a measure missing in that year,
  the viewer can show another year. Switch back to the original measure to recover
  your choice, even after reopening the report. An automatic choice stays automatic.
  The separate **Compare dates** tool and the trends panel reset when you reopen it. The two measures and period in the correlation
  panel are saved even when the panel is closed. The report leaves out the original files, source
  names, record IDs and comments. Close the tab when finished. Clearing the view leaves files on disk.
* **Make a poster** creates a PNG. By default, strokes are arranged by value. The image omits
  calendar dates and numeric labels. It still reflects the distribution of your readings.
  The optional calendar includes the year, monthly positions, median, count and comparison
  when available. The center uses all readings for the selected year. For a comparison
  between years, the two medians below use only matching dates while the box is checked.
  Uncheck it to see separate counts for nights in the comparison window. The dates can differ.
  Choose **Zoom** to inspect the details and scroll around the poster.
  Zoom changes only the preview. The PNG always contains the entire poster.
  Look for `oura-sleep-poster.png` to share the design without dates or numbers.
  The calendar with your measurements is saved as `oura-sleep-details.png`.
  To let someone make their own, use **Copy link to the empty tool** in the preview.
  The link opens the tool for that card, or the main viewer for a poster. It contains
  no file, dates, settings or readings. Paste it next to your image or share just the link.
  If you receive just the image, enter the full address at the bottom, including the part
  after `#` (for example, `#step-totals`), or scan the QR code if the card has one.
  **Share PNG** opens the device’s share menu with only the preview image. Choose a destination
  or cancel. The destination can keep a copy. If the browser does not support sharing files,
  **Save PNG** lets you keep the image or attach it yourself. Keep the HTML report private.

## Read the chart

The viewer opens the most recent year with a measured night. If your file crosses New Year,
the count below the title covers the selected year. The next line gives the total for the file
and a shortcut to the other year with the most nights. Use the year in the title to pick any year.

The poster and the annual CSV cover the selected year. Under **Save**, a private HTML report
keeps all years and a spreadsheet can cover any dates.

In **Monthly totals** and the annual **Sleep calendar**, a shortcut takes you to the
most recent other year with recorded nights. After your first January night, you can
jump straight to last year and back. Changing the year updates the whole report.

Oura’s [sleep day](https://partnersupport.ouraring.com/hc/en-us/articles/29160913203219-Understanding-the-Different-Types-of-Oura-Days-in-Oura-API-Data)
runs from 6 pm to 6 pm. The file usually dates a main night by the morning you woke up.
For example, a bedtime of 11:10 pm on December 31 can appear under January 1.

Each stroke represents one main sleep on its Oura date, or one estimated period on its wake date
for an Apple Health export. A short gray mark means the selected
measure is absent. Longer strokes show higher values within that year. Colors use the year's
range, so compare numbers across years.

On a small screen, two nights can be just a few pixels apart. Choose a month under **Zoom**,
then tap a stroke. Check the date in the center of the circle. You can also type an exact date,
use the arrows to move one day at a time or open **See the nightly readings** for a table.

Type the full date, including the year. The chart, table and annual downloads switch to
that year. If the selected measure has no values that year, the chart shows time asleep.
The arrows cross New Year when the file contains both years. If a whole year is missing,
pick a date in another year. The arrows never skip a year.

### Which days of the week do I sleep the longest?

[Compare my sleep by day of the week](https://maximemichaud.github.io/oura-dashboard/#sleep-by-weekday).

On an open report, choose **Time asleep** and expand **Monday to Sunday** under
**Weekdays & weekends**. Each row shows the median for that weekday and the
number of nights with a reading. For example, 35 / 52 on Monday means 35 of
the 52 Mondays in the report year have a reading. A missing night has no dot.
Dots at the same value can overlap. The scale covers the year's readings and
median markers. Zooming in on a month leaves this view on the whole year.
If your file spans New Year, use the year shortcut above the dots to switch
the entire report to the other year shown. The night count on the shortcut
includes all nights recorded that year, even those without the selected reading.

The weekday follows the date on the report. Check Monday for a Sunday night
that Oura dated Monday. For **Previous day’s steps** and **Previous day’s
active calories**, that same row shows Sunday activity paired with Monday's
nights. Change the measure to see which nights have HRV, heart rate or stage
data. When times vary too much for a typical bedtime or wake-up time, the
dots remain and there is no median line. For clock times the viewer finds the
largest gap between readings separately for each weekday, each month and
each side of the weekend comparison. A Tuesday shift cannot move Monday's median.
All rows share one axis, so nearby times can appear at opposite ends.
**Unclear direction** means the rounded clock times do not give a consistent
earlier or later shift from weekdays to weekends.

### Check one night

Pick a date below the circle to see time asleep by stage in hours, minutes and seconds.
For **Oura**, open the original ZIP or `sleepmodel.csv`. The viewer uses the light,
deep and REM durations from the same main sleep. **Apple Health** uses Core in place of Light.
Select a stage above the circle to compare its duration by month or year.

A recorded zero stays zero. The viewer flags a missing stage and never estimates it by subtraction. It draws the colored bar only when the three durations add up to time asleep.
The bar shows totals for that date. Open the [overnight chart](#follow-heart-rate-and-sleep-stages-through-one-night)
to see when the stages changed.

* **Measures.** Choose time asleep, a sleep stage, HRV, lowest or average heart rate, bedtime or wake-up.
  The controls show only the fields recorded for the selected year. The viewer uses the
  longest measured `long_sleep` per date in a Membership Hub file. Time asleep excludes
  time awake in bed. A nap is separate from a main night.
* **Coverage.** Each measure has its own start and end dates and count. A missing night never
  enters a median as zero. The viewer skips a sleep record if its total duration is missing
  or zero, even if HRV is present. Zero deep sleep is a reading. Zero heart rate or HRV is
  treated as missing. The year and month views use the same color scale.
* **Two years.** The default comparison includes only month and day pairs measured in both
  years for the selected field. February 29 can only match another February 29. The ring still shows all
  readings for the selected year. Uncheck **Only dates measured in both years** to compare all
  readings between the selected year's first and last measured dates in each year. Different gaps
  can change the direction of the difference. With matching off, the note shows the first and last
  dates actually counted for each year. Switching the report year can change the window.
  The viewer tries earlier years, newest first, then later years until it finds five matches.
* **History.** With a single year or fewer than five common dates in every comparison,
  the regular report splits the entire observed calendar span for that measure in half.
  **Two years, same dates** stays on a year comparison even below five matches. With only
  one year of the chosen measure it explains what is missing. This works across
  New Year's Day. The middle day of an odd span goes into the second half. A single date shows its
  reading. When multiple years are available, the comparison menu lets you switch between a year
  and **History**. The chart and poster always show just the selected year.
* **Differences.** The later half minus the earlier half, the selected year minus the comparison
  year, or weekends minus weekdays. Changes compare the rounded medians. Each group needs
  five readings to show a difference. A change alone cannot explain its cause.
* **Clock times.** A 23:50 bedtime and a 00:10 bedtime are 20 minutes apart. Times use the
  offsets in the file. If all timestamps are UTC and the device is in another zone, the
  CSV viewer omits uncertain local times. A dashboard report uses [Sleep Schedule](exports.md#read-your-sleep-schedule)
  and its selected time zone when the original offset cannot be confirmed.
  If your schedule moves from 22:00–06:00 to 09:30–18:30, the shortest way around
  the clock suggests a later bedtime and an earlier wake-up. Those directions would
  put wake-up before bedtime. The report and detailed poster keep the medians and
  say **Unclear direction**. Exactly 12 hours apart, the report gives the distance
  without choosing a direction.
* **Split schedules.** A bedtime or wake-up median appears only when more than 60% of the
  readings are within three hours of it. This avoids showing a typical bedtime between
  opposite shifts. You can still inspect each recorded time.
* **Inconsistent durations.** A night with more than 24 hours of sleep is skipped.
  If sleep exceeds the recorded time in bed by more than one second, the report keeps
  the duration and leaves the clock times blank. When the export has only a bedtime or only
  a wake-up time, you can still see that time. The missing one stays blank.

## Start from an existing dashboard

On the Streamlit home page, expand **Your sleep year**, choose a year and optionally
**Include previous year**. Turn on **Include scores and previous-day steps** for daily readings.
Deep sleep is included by default. To compare [light and REM sleep](#check-one-night),
choose **Include light and REM sleep**. The terminal offers the same choice with
[`./oura year --stages`](cli.md#save-your-sleep-year).

Closing the panel resets the year and options. Check the years and night counts
above the download button before you save the file. Streamlit sends the selected report to
your browser when you click **Download**. If your browser blocks it, allow downloads for
your dashboard and click again. **Clear files** cannot delete copies you saved.

With files or PostgreSQL, the newest year with a measured main sleep comes first.
A January night with HRV but no sleep duration is still available in **Sleep**.
A live connection checks the year you select, so the list can include empty years.

The sidebar range does not limit the report. If you select 2026, the second year can only be
2025. To compare 2026 with 2024 instead, open the original ZIP in the browser viewer.

For CSV imports, the report counts main sleep records with an unusable or missing duration.
If another main sleep on that date has a valid duration, the longest valid one is used.
A separate warning stays with the saved page when the source files had damaged rows.
Check the original import for details. A line without a readable date cannot be assigned to a year.

With PostgreSQL you can also [generate the same report from the terminal](cli.md#save-your-sleep-year).
A report from a test installation is marked as synthetic.

## Other formats and troubleshooting

**Oura on the Web** [closed on October 5, 2026](https://support.ouraring.com/hc/en-us/articles/4409086524819-Oura-Membership).
If you saved a Trends CSV, try the original file before editing it in a spreadsheet.
[Check the five columns or request a new export](https://maximemichaud.github.io/oura-dashboard/oura-on-the-web/).
The viewer checks each night against the elapsed time between the two timestamps, including
their UTC offsets. It skips a night if that interval differs from time in bed by more than
one second, or if time asleep exceeds time in bed.

Open one Trends file at a time. Keep the original `YYYY-MM-DD` dates and both UTC offsets.
For 7 h 12 of sleep, the Trends value is `25920` seconds. Check the units of each column,
especially if a spreadsheet has converted one to minutes (`432`) or hours (`7.2`). The timestamps
can confirm the unit of **time in bed** alone.

If present, the viewer reads `Deep Sleep Duration`, `Light Sleep Duration` and `REM Sleep Duration`
in seconds. Older files use `Deep Sleep Time`, `Light Sleep Time` and `REM Sleep Time`.
It also reads `Average HRV`, `Lowest Resting Heart Rate` and `Average Resting Heart Rate`.
A repeated header or conflicting copies of a night leave just the affected light sleep,
REM or average heart rate reading blank. If other sleep readings disagree, use a single
original CSV. Check that each stage is in seconds, even if time in bed is correct.

Scores and steps in this format are ignored. To see how bedtime and REM duration varied together,
open [Correlations](#explore-correlations), choose **Bedtime** and **REM sleep** for the same night
and check the number of pairs. A REM score alone has no duration.

If you only have a spreadsheet copy, save it as
CSV UTF-8. The viewer also recognizes an older single-byte degree sign in a Trends header
such as `Temperature Deviation (°C)` when the data rows are valid UTF-8.

| File | What to choose |
| --- | --- |
| Membership Hub | One ZIP or the original `sleepmodel.csv` with [optional daily CSVs](#add-scores-and-steps). The sleep file needs `day`, `type` and `total_sleep_duration` in seconds. |
| Oura Dashboard | **See dates and download readings** → **Download nightly readings CSV** on the home page or `./oura export nights`. The CSV needs `day`, `sleep_minutes`, `deep_minutes` and `hrv_ms`. |
| Legacy Oura Trends | A daily CSV with `Date`, `Total Sleep Duration`, `Total Bedtime`, `Bedtime Start` and `Bedtime End`. Older `Total Sleep Time` and `Deep Sleep Time` headers also work. Times must confirm durations in seconds. |

Keep `viewer_source` when you reopen a viewer CSV. Without it the viewer ignores times,
scores and steps. It lists the number of unused values per measurement on retained nights.
Cells that were already blank do not count toward that warning.

For the most reliable results, reopen the original download before a spreadsheet resaves it.
The viewer accepts times like `7:05`, `07:05:00` or `11:25:00 PM` and steps like `12 345`.
If your spreadsheet uses commas for both decimals and columns, keep the quotes around
values such as `"420,5"`. Enter `1200` minutes without grouping digits. Both `1,200` and `1.200` are ambiguous. An
unreadable time asleep counts as a skipped row and leaves out the whole night.

If a sleep duration looks unusually short, check the units. For example, 7 h 12 is
`432` in `sleep_minutes`, or `25920` seconds in an original Oura export.

Use the original UTF-8 files. Each CSV can be up to 64 MiB. For ZIP64, encrypted,
multipart or unsupported archives, extract the ZIP first. Select one copy of each file
from the same export. Two conflicting versions of a night cause an error. If some rows
are unusable, the viewer displays a count.

A spreadsheet may change dates, encoding or column names. Retry with the original file.
If you [report a problem](https://github.com/MaximeMichaud/oura-dashboard/issues/new/choose),
include your browser and the error message. Keep your real ZIP, CSV, XML, report and dates private.
