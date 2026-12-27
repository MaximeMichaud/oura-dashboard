# Your year in sleep

[Open the viewer](https://maximemichaud.github.io/oura-dashboard/) · [Français](sleep-year.fr.md) · [Full dashboard](../README.md#quick-start)

**Did you sleep longer than on the same dates last year?** Open an Oura export, select a year
and choose **Time asleep**. Look at the count under each median. Choose **Only dates measured
in both years** to compare the same calendar dates. You can start with a single night.

[![Sleep year showing measured nights and the difference on matching dates, with synthetic test records](images/sleep-year.png)](https://maximemichaud.github.io/oura-dashboard/)

*The screenshot uses synthetic records to protect personal data. The viewer opens with no readings.*

## Get your own data

1. Sign in to [Oura Membership Hub](https://membership.ouraring.com/) with your Oura account.
   Open the menu and select **Export data** → **Request your data**.
2. When Oura emails you, download the ZIP from the Hub. [Oura's export guide](https://support.ouraring.com/hc/en-us/articles/360025441594-Export-Share-Your-Oura-Data)
   says a request can take up to ten days and is available even without an active membership.
   You can only see measurements that are present in your export.
3. [Open the viewer](https://maximemichaud.github.io/oura-dashboard/). Choose **Open my export**
   or drop the ZIP onto the page. The viewer reads the ZIP directory and extracts **only**
   `sleepmodel.csv`. If your browser unzipped the download, choose `App Data/sleepmodel.csv`.

The viewer needs a recent browser with JavaScript. It works without Docker, an API application
or your Oura password. It never connects to your ring. For automatic imports, see
[the separate OAuth setup](setup.md#authorize-oura).

## Work offline

Choose **Save offline HTML** before opening any data. Disconnect and open the saved
`oura-sleep-viewer.html` in your browser. You can also open [the same page in a checkout](../streamlit/year/index.html)
directly from disk. No local web server is needed.

* **Opening the page** loads a single HTML file. [GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages)
  receives your IP address when you visit the public site. External links open only when you follow them.
* **Opening your file** processes it in the tab. There is no upload, analytics or browser storage.
  Select **Clear** to remove the readings from the view and open a different file.
* **Save** downloads a private, **unencrypted** HTML report with all years you opened, including
  the dates and nightly measurements behind the chart. It leaves out the original files,
  record IDs and comments. Close the tab when finished. Clearing the view leaves files on disk.
* **Make a poster** creates a PNG. By default, strokes are arranged by value. The image omits
  calendar dates and numeric labels. It still reflects the distribution of your readings.
  The optional calendar includes the year, monthly positions, median, count and comparison
  when available. Review the preview before deciding whether to share it. Nothing is posted for you.

## Read the chart

Each stroke represents one main sleep on its Oura date. A short gray mark means the selected
measure is absent. Longer strokes show higher values within that year. Colors use the year's
range, so compare numbers across years. Zoom into a month to see individual dates or use
the date field and arrows. **See the nightly readings** provides a table.

* **Measures.** Choose time asleep, deep sleep, HRV, lowest heart rate, bedtime or wake-up.
  The controls show only the fields recorded for the selected year. The viewer uses the
  longest measured `long_sleep` per date in a Membership Hub file. Time asleep excludes
  time awake in bed. A nap is separate from a main night.
* **Coverage.** Each measure has its own start and end dates and count. A missing night never
  enters a median as zero. Zero deep sleep is a reading. Zero total sleep, heart rate or HRV
  is treated as missing. The year and month views use the same color scale.
* **Two years.** The comparison uses the first and last dates measured for the selected field
  in the selected year. The other year uses the same month and day boundaries. With matching
  dates enabled, missing readings are removed from both groups. February 29 can only match
  another February 29. The ring still shows all readings for the selected year.
* **One year.** The comparison splits the observed calendar span into two halves. When a period has an odd
  number of days, the middle day goes into the second half. A single date shows its reading.
* **Differences.** The later half minus the earlier half, the selected year minus the comparison
  year, or weekends minus weekdays. Changes compare the rounded medians. Each group needs
  five readings to show a difference. A change alone cannot explain its cause.
* **Clock times.** A 23:50 bedtime and a 00:10 bedtime are 20 minutes apart. Times use the
  offsets in the file. If all timestamps are UTC and the device is in another zone, the
  CSV viewer omits uncertain local times. A dashboard report uses [Sleep Schedule](exports.md#read-your-sleep-schedule)
  and its selected time zone when the original offset cannot be confirmed.

## Start from an existing dashboard

On the Streamlit home page, expand **Your sleep year**, choose a year and optionally
**Include previous year**. The sidebar range does not limit the report. With PostgreSQL
you can also [generate the same report from the terminal](cli.md#save-your-sleep-year).
A report from a test installation is marked as synthetic.

## Other formats and troubleshooting

| File | What to choose |
| --- | --- |
| Membership Hub | One ZIP or the original `sleepmodel.csv`. It needs `day`, `type` and `total_sleep_duration` in seconds. |
| Oura Dashboard | **See dates and download readings** → **Download nightly readings CSV** on the home page or `./oura export nights`. The CSV needs `day`, `sleep_minutes`, `deep_minutes` and `hrv_ms`. |
| Legacy Oura Trends | A daily CSV with `Date`, `Total Sleep Duration`, `Total Bedtime`, `Bedtime Start` and `Bedtime End`. Times must confirm durations in seconds. |

Choose one original UTF-8 file. The sleep CSV may be up to 64 MiB. For ZIP64, encrypted,
multipart or unsupported archives, extract the ZIP yourself and choose the sleep file.
Two conflicting versions of a night cause an error. Choose one original export and avoid
combining files. If some rows are unusable, the viewer displays a count.

A spreadsheet may change dates, encoding or column names. Retry with the original file.
If you [report a problem](https://github.com/MaximeMichaud/oura-dashboard/issues/new/choose),
include your browser and the error message. Keep your real ZIP, CSV, report and dates private.
