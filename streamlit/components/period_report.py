"""Printable comparison of two periods, as one HTML page that opens without the dashboard."""

from datetime import date
from html import escape
from typing import NamedTuple

from data.periods import compare, few_readings, hrv_reading


class Measure(NamedTuple):
    name: str
    unit: str
    decimals: int
    about: str


MEASURES = {
    "sleep_score": Measure(
        "Sleep score", "points", 1, "Oura's daily score out of 100. It combines several sleep measurements."
    ),
    "readiness_score": Measure(
        "Readiness", "points", 1, "Oura's daily score out of 100. It combines several recovery measurements."
    ),
    "steps": Measure("Steps", "steps", 0, "Daily total. A recorded day with 0 steps counts as a reading."),
    "sleep_seconds": Measure("Time asleep", "min", 0, "Main sleep of each day. Naps are not included."),
    "hrv_ms": Measure("Heart rate variability", "ms", 1, "Average HRV during the main sleep of each day."),
}


def _duration(minutes: int) -> str:
    hours, rest = divmod(minutes, 60)
    return f"{hours} h {rest:02d} min" if hours else f"{rest} min"


def _average(metric: str, value: float) -> str:
    if metric == "sleep_seconds":
        return f"<strong>{_duration(round(value / 60))}</strong>"
    measure = MEASURES[metric]
    unit = measure.unit
    if value == 1 and unit in ("steps", "points"):
        unit = unit.removesuffix("s")
    return f"<strong>{value:,.{measure.decimals}f}</strong> {unit}"


def _reading(metric: str, value: float) -> str:
    if metric == "sleep_seconds":
        return _duration(round(value / 60))
    return f"{value:,.{MEASURES[metric].decimals}f}".removesuffix(".0")


def _change(row: dict) -> str:
    change = row["change"]
    if change is None:
        return "No data"
    duration = row["metric"] == "sleep_seconds"
    if duration:
        # Averages are printed in minutes, so subtract those minutes rather than the seconds.
        change = round(row["second"] / 60) - round(row["first"] / 60)
    if not change:
        return "0.0 ms" if row["metric"] == "hrv_ms" else "No change"
    sign = "+" if change > 0 else "\N{MINUS SIGN}"
    if duration:
        return f"<strong>{sign}{_duration(abs(change))}</strong>"
    return f"<strong>{sign}</strong>{_average(row['metric'], abs(change))}"


def _dates(span: dict) -> str:
    start, end = date.fromisoformat(span["start"]), date.fromisoformat(span["end"])
    last = f"{end:%b} {end.day}, {end.year}"
    if start == end:
        return last
    year = "" if start.year == end.year else f", {start.year}"
    return f"{start:%b} {start.day}{year} to {last}"


def _days(count: int) -> str:
    return f"{count} day" if count == 1 else f"{count} days"


def _limits(metric: str, periods: tuple[list[dict], list[dict]]) -> str:
    """Explain readings that the counts alone would hide."""
    if metric == "steps":
        label = "Days counted with at least 24 hours of reported non-wear"
        counts = [sum(day["steps"] is not None and bool(day["off_all_day"]) for day in days) for days in periods]
    elif metric == "hrv_ms":
        label = "Main sleeps without an HRV value"
        counts = [sum(day["hrv_ms"] is None and bool(day["main_session"]) for day in days) for days in periods]
    else:
        return ""
    return f" {label}: {counts[0]} first, {counts[1]} second." if any(counts) else ""


def _key(period: str) -> str:
    return f'<svg class="key {period}" aria-hidden="true"><circle cx="7" cy="7" r="5"/></svg>'


def _measure(row: dict, spans: dict, periods: tuple[list[dict], list[dict]]) -> str:
    metric = row["metric"]
    measure = MEASURES[metric]
    ranges = {}
    for period, days in zip(("first", "second"), periods):
        readings = [day[metric] for day in days if day[metric] is not None]
        if metric == "hrv_ms":
            readings = [hrv_reading(value) for value in readings]
        values = [float(round(value, measure.decimals)) for value in readings]
        if values:
            ranges[period] = min(values), max(values)
    lowest = min((low for low, _ in ranges.values()), default=0)
    width = max((high for _, high in ranges.values()), default=0) - lowest

    def place(value):
        return f"{(value - lowest) / width * 100 if width else 50:.1f}%"

    lanes = []
    for period in ("first", "second"):
        count, days = row[f"{period}_days"], spans[period]["days"]
        average, spread = "No readings", ""
        if period in ranges:
            low, high = ranges[period]
            average = _average(metric, row[period])
            spread = (
                f'<div><span>{_reading(metric, low)}</span><svg class="{period}" aria-hidden="true">'
                f'<line x1="{place(low)}" x2="{place(high)}" y1="8" y2="8"/>'
                f'<circle cx="{place(row[period])}" cy="8" r="5"/></svg><span>{_reading(metric, high)}</span></div>'
            )
        few = " <b>Few readings</b>" if few_readings(count, days) else ""
        lanes.append(
            f'<td class="period">{_key(period)}{period.title()}</td><td class="average">{average}</td>'
            f'<td class="count">{count} of {_days(days)}{few}</td><td class="spread">{spread}</td>'
        )
    return (
        f'<tbody><tr><th scope="rowgroup" colspan="5">{measure.name}'
        f"<p>{measure.about}{_limits(metric, periods)}</p></th></tr>"
        f'<tr>{lanes[0]}<td class="change" rowspan="2">{_change(row)}</td></tr>'
        f"<tr>{lanes[1]}</tr></tbody>"
    )


def render_report(first: list[dict], second: list[dict], *, demo: bool = False, variation: dict | None = None) -> str:
    """Return the whole page. Only aggregates are written to it, never a daily series."""
    result = compare(first, second)
    rows = [row for row in result["rows"] if row["first_days"] or row["second_days"]]
    # A session opened from files can lack a whole collection, so "0 of 30 days" would say too much.
    absent = ", ".join(MEASURES[row["metric"]].name for row in result["rows"] if row not in rows)
    if absent:
        absent = f"<p>No readings in either period: {absent}.</p>"
    title = f"Oura period comparison {result['first']['start']} to {result['second']['end']}"
    if demo:
        title = f"Demo {title}"
        notice = "Demo · Synthetic data only"
        privacy = "<strong>Demo data.</strong> Every reading is synthetic. A report of your own readings is private."
    else:
        notice = "Private health data"
        privacy = "<strong>Keep this file private.</strong> It contains health data. Choose who you share it with."
    periods = "".join(
        f"<div><dt>{_key(period)}{period.title()} period</dt>"
        f"<dd>{_dates(result[period])}</dd><dd>{_days(result[period]['days'])}</dd></div>"
        for period in ("first", "second")
    )
    few = ""
    if any(
        few_readings(row[f"{period}_days"], result[period]["days"]) for row in rows for period in ("first", "second")
    ):
        few = (
            "<li><strong>Few readings</strong> marks an average from fewer than 7 days or from less than half "
            "of the period. One unusual day can move it.</li>"
        )
    context = f"<li>{escape(variation['text'])}</li>" if variation else ""
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy"
 content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>{title}</title>
<style>{STYLE}</style>
</head>
<body>
<button type="button" onclick="window.print()">Print or save as PDF</button>
<main>
<header>
<p class="notice{" demo" if demo else ""}">{notice}</p>
<h1>Two periods compared</h1>
<p>Averages of daily Oura readings, with the number of days behind each one.</p>
<dl>{periods}</dl>
</header>
<table>
<thead><tr><th scope="col">Period</th><th scope="col">Average</th><th scope="col">Days with data</th>
<th scope="col">Lowest to highest day</th><th scope="col">Change</th></tr></thead>
{"".join(_measure(row, result, (first, second)) for row in rows)}
</table>
<section>
{absent}
<h2>How to read this page</h2>
<ul>
<li>Averages use only the days with a reading. Missing days are left out, never counted as zero.</li>
<li>The change is the second average minus the first. The HRV difference uses unrounded averages.</li>
<li>Bars run from the lowest to the highest day. The circle is the average. Both periods share one scale per measure.
A longer period often has a wider bar.</li>
<li>A change does not show a cause. Weekdays, travel, illness and ring wear can differ between periods.</li>
{context}
{few}
</ul>
</section>
<footer><p>{privacy}</p><p>Not medical advice.</p></footer>
</main>
</body>
</html>
"""


def download_report(first: list[dict], second: list[dict], *, variation: dict | None = None) -> None:
    """Offer the page for the two periods already loaded by the caller."""
    import streamlit as st

    demo = st.session_state.get("provider_mode") == "demo"
    prefix = "oura-demo" if demo else "oura"
    st.download_button(
        "Download demo report" if demo else "Download printable report",
        data=render_report(first, second, demo=demo, variation=variation),
        file_name=f"{prefix}-comparison-{first[0]['day']}-to-{second[-1]['day']}.html",
        mime="text/html",
        icon=":material/download:",
        help="One page to open in a browser, then print or save as PDF. Daily readings are not listed.",
        on_click="ignore",
    )
    st.caption(
        "Synthetic data. The report is marked as a demo."
        if demo
        else "This file contains health data. Keep it private."
    )


# A zero page margin stops browsers from printing the local file path. The padding of main replaces it.
STYLE = """
:root { color-scheme: light; --ink: #1b2430; --muted: #566273; --rule: #d9dee5; --first: #b8701f; --second: #2a5fb8; }
* { box-sizing: border-box; margin: 0; }
body { background: #eceff3; color: var(--ink); font: 13px/1.45 system-ui, "Segoe UI", Helvetica, Arial, sans-serif;
  padding: 24px 16px 48px; -webkit-text-size-adjust: 100%; }
main { background: #fff; max-width: 210mm; margin: 0 auto; padding: 12mm; border-radius: 4px;
  box-shadow: 0 1px 3px #1b243026, 0 12px 32px #1b243014; }
button { display: block; margin: 0 auto 20px; padding: 10px 18px; border: 0; border-radius: 6px; cursor: pointer;
  background: var(--ink); color: #fff; font: inherit; font-weight: 600; }
button:focus-visible { outline: 3px solid var(--second); outline-offset: 2px; }
h1 { margin-bottom: 4px; font-size: 30px; line-height: 1.2; letter-spacing: -.02em; }
header p { color: var(--muted); }
header .notice { float: right; margin: 7px 0 0 16px; padding: 3px 11px; border: 1px solid var(--ink);
  border-radius: 99px; color: var(--ink); font-size: 11px; font-weight: 600; }
header .demo { background: var(--ink); color: #fff; }
dl { display: grid; grid-template-columns: 1fr 1fr; gap: 24px; margin: 20px 0 24px; }
dl div { border-top: 3px solid var(--first); padding-top: 9px; }
dl div + div { border-color: var(--second); }
dt { font-weight: 600; }
dd { color: var(--muted); }
dt + dd { color: var(--ink); font-size: 18px; font-weight: 600; line-height: 1.4; }
svg { overflow: visible; }
svg circle { fill: #fff; stroke: var(--first); stroke-width: 2.5; }
svg.second circle { fill: var(--second); stroke: var(--second); }
.key { width: 14px; height: 14px; margin-right: 7px; vertical-align: -2px; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: 0 14px 0 0; text-align: left; }
thead th { padding-bottom: 6px; color: var(--muted); font-size: 11px; font-weight: 400; white-space: nowrap; }
thead th:last-child, .change { padding-right: 0; text-align: right; }
tbody { border-top: 1px solid var(--rule); break-inside: avoid; }
tbody th { padding: 9px 0 4px; font-size: 15px; line-height: 1.3; }
tbody th p { color: var(--muted); font-size: 11px; font-weight: 400; line-height: 1.45; }
tbody tr:last-child td { padding-bottom: 10px; }
td { color: var(--muted); font-size: 12px; line-height: 20px; white-space: nowrap; font-variant-numeric: tabular-nums; }
td strong { color: var(--ink); font-size: 15px; }
.count { line-height: 1.1; }
td b { display: block; color: var(--ink); font-size: 11px; }
.period { color: var(--ink); }
.spread { width: 100%; }
.spread div { display: flex; align-items: center; gap: 9px; font-size: 11px; }
.spread span { flex: 0 0 6em; }
.spread span:first-child { text-align: right; }
.spread svg { flex: 1 1 0; width: 0; min-width: 36px; height: 16px; }
.spread line { stroke: var(--first); stroke-width: 5; stroke-linecap: round; opacity: .35; }
.spread .second line { stroke: var(--second); }
tbody tr .change { padding-bottom: 10px; }
.change strong { font-size: 18px; }
section { border-top: 1px solid var(--rule); padding-top: 13px; break-inside: avoid; }
section p { margin-bottom: 13px; }
h2 { margin-bottom: 6px; font-size: 13px; }
ul { columns: 2; column-gap: 28px; padding-left: 14px; color: var(--muted); font-size: 11px; }
li { margin-bottom: 5px; break-inside: avoid; }
li strong, footer strong { color: var(--ink); }
footer { display: flex; justify-content: space-between; gap: 24px; margin-top: 10px; padding-top: 10px;
  border-top: 1px solid var(--rule); color: var(--muted); font-size: 11px; }
@media screen and (max-width: 800px) {
  body { padding: 12px 0 0; font-size: 15px; }
  button { margin-bottom: 12px; min-height: 44px; }
  main { padding: 24px 16px; border-radius: 0; box-shadow: none; }
  header .notice { float: none; display: inline-block; margin: 0 0 14px; font-size: 13px; }
  dl { grid-template-columns: 1fr; gap: 16px; }
  table { display: block; }
  thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  tbody { display: grid; grid-template-columns: auto 1fr auto; column-gap: 10px; padding: 18px 0; }
  tr { display: contents; }
  tbody th, .spread, .change { grid-column: 1 / -1; }
  tbody tr th, tbody tr td, tbody tr:last-child td { width: auto; padding: 0; }
  tbody th { font-size: 18px; }
  tbody th p { margin: 2px 0 10px; font-size: 13px; }
  td, .spread div { font-size: 14px; line-height: 24px; }
  td strong { font-size: 18px; }
  td b { font-size: 13px; line-height: 18px; }
  .count { line-height: 24px; text-align: right; }
  .spread { margin: 2px 0 12px; }
  .change { order: 1; }
  .change::before { content: "Change"; float: left; }
  .change strong { font-size: 20px; }
  h2 { font-size: 16px; }
  ul { columns: 1; font-size: 14px; }
  footer { display: block; font-size: 14px; }
}
@media screen and (max-width: 370px) {
  tbody { grid-template-columns: auto 1fr; }
  .average { text-align: right; }
  .count { grid-column: 1 / -1; font-size: 13px; line-height: 18px; }
  td b { display: inline; }
}
@page { margin: 0; }
@media print {
  /* With some system fonts, copying tabular digits from a WebKit PDF gives unreadable text. */
  body { background: none; padding: 0; font-family: Arial, Helvetica, sans-serif; }
  button { display: none; }
  main { max-width: none; padding: 8mm 10mm; box-shadow: none; }
  th, td { padding-right: 10px; }
  tbody th { padding: 4px 0 3px; }
  tbody tr:last-child td, tbody tr .change { padding-bottom: 6px; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}
"""
