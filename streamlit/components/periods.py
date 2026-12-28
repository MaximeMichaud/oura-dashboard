"""List incomplete days and compare two finished periods of the selected range."""

from datetime import date, timedelta

from data.hrv_variation import compare_with_history
from data.oura_files import FILES
from data.periods import FIELDS, compare, few_readings, gaps, read_days

import streamlit as st

MAX_DAYS = 366
MINUS = "\N{MINUS SIGN}"  # Screen readers can skip a hyphen before a number.
Period = tuple[date, date]

_VIEWS = ("Missing days", "Compare periods")
_KEYS = ("first_period", "second_period")
_LONG_LIST = 8  # Beyond this many days, the list scrolls inside the section.
# Name on screen, and the Oura collection behind each measurement.
_MEASURES = {
    "sleep_score": ("Sleep score", "daily_sleep"),
    "readiness_score": ("Readiness", "daily_readiness"),
    "steps": ("Steps", "daily_activity"),
    "sleep_seconds": ("Time asleep", "sleep"),
    "hrv_ms": ("HRV", "sleep"),
}


# -- Dates --


def default_periods(start: date, last: date) -> tuple[Period, Period] | None:
    """Split the most recent days in two equal halves. A single day can't be compared with anything."""
    length = min(((last - start).days + 1) // 2, MAX_DAYS)
    if length < 1:
        return None
    middle = last - timedelta(days=length)
    return (middle - timedelta(days=length - 1), middle), (middle + timedelta(days=1), last)


def period_problem(first: tuple, second: tuple, start: date, last: date) -> str | None:
    """Explain what to change before comparing, or return None when both periods can be used."""
    if len(first) != 2 or len(second) != 2:
        return "Choose a start date and an end date for both periods."
    for name, (begins, ends) in (("first", first), ("second", second)):
        if begins > ends:
            return f"The {name} period ends before it starts."
        if begins < start or ends > last:
            return f"The {name} period must stay between {start} and {last}."
        length = (ends - begins).days + 1
        if length > MAX_DAYS:
            return f"The {name} period has {length} days. Choose {MAX_DAYS} days or fewer."
    if second[1] < first[0]:
        return "The second period must be the later one. Swap the two periods."
    if second[0] <= first[1]:
        return f"The two periods overlap. Start the second one after {first[1]}."
    return None


# -- Text --


def _number(field: str, value: float) -> str:
    if field == "sleep_seconds":
        hours, minutes = divmod(round(value / 60), 60)
        return f"{hours} h {minutes:02} min" if hours else f"{minutes} min"
    if field == "steps":
        return f"{value:,.0f}"
    return f"{value:.1f} ms" if field == "hrv_ms" else f"{value:.1f}"


def _difference(row: dict) -> str:
    difference = row["change"]
    if difference is None:
        return "Not available"
    if row["metric"] == "sleep_seconds":
        # Subtract the displayed minutes so the difference always matches the two averages on screen.
        difference = (round(row["second"] / 60) - round(row["first"] / 60)) * 60
    if not difference:
        return "0.0 ms" if row["metric"] == "hrv_ms" else "No change"
    return f"{'+' if difference > 0 else MINUS}{_number(row['metric'], abs(difference))}"


def comparison_rows(result: dict, fields: tuple[str, ...]) -> list[tuple[str, ...]]:
    """Format each average with the number of days behind it. An absent reading never becomes a zero."""

    def average(row, period):
        value, days = row[period], result[period]["days"]
        reading = "No readings" if value is None else f"<strong>{_number(row['metric'], value)}</strong>"
        return f"{reading}<small>{row[f'{period}_days']} of {days} {'day' if days == 1 else 'days'}</small>"

    return [
        (_MEASURES[row["metric"]][0], average(row, "first"), average(row, "second"), _difference(row))
        for row in result["rows"]
        if row["metric"] in fields
    ]


def incomplete_days(days: list[dict], fields: tuple[str, ...]) -> list[tuple[str, str]]:
    """Name what each day lacks, newest first. Keep an absent main sleep apart from a night without HRV."""
    rows = []
    for gap in gaps(days):
        missing = [_MEASURES[field][0] for field in fields if field in gap["missing"]]
        if not missing and not gap["off_all_day"]:
            continue
        notes = ["No main sleep"] if "main_session" in gap["missing"] else []
        if gap["off_all_day"]:
            notes.append("Ring off for 24+ hours")
        text = "All readings" if len(missing) == len(fields) else ", ".join(missing) or "Nothing"
        rows.append((f"<time>{gap['day']}</time>", text + (f"<small>{' · '.join(notes)}</small>" if notes else "")))
    return rows[::-1]


def _table(caption: str, header: tuple[str, ...], rows: list[tuple[str, ...]], *, row_headers: bool = True) -> None:
    """Show a real table that still fits a phone. The cells hold fixed labels, dates and formatted numbers only."""

    def cells(row):
        first = f'<th scope="row">{row[0]}</th>' if row_headers else f"<td>{row[0]}</td>"
        return first + "".join(f"<td>{cell}</td>" for cell in row[1:])

    table = (
        f'<table class="oura-periods"><caption>{caption}</caption>'
        f"<thead><tr>{''.join(f'<th scope="col">{name}</th>' for name in header)}</tr></thead>"
        f"<tbody>{''.join(f'<tr>{cells(row)}</tr>' for row in rows)}</tbody></table>"
    )
    if len(rows) > _LONG_LIST:
        # Focus lets a keyboard scroll the list.
        table = f'<div class="oura-periods-scroll" role="region" aria-label="{caption}" tabindex="0">{table}</div>'
    st.html(
        """
        <style>
        .oura-periods {
          width:100%; border-collapse:collapse; font-size:.9rem; line-height:1.4; font-variant-numeric:tabular-nums;
        }
        .oura-periods caption {padding-bottom:.3rem; text-align:left; font-size:.875rem; opacity:.82}
        .oura-periods :is(th,td) {
          padding:.45rem .5rem .45rem 0; text-align:left; font-weight:400;
          border-bottom:1px solid color-mix(in srgb,currentColor 18%,transparent);
        }
        .oura-periods :is(th,td):last-child {padding-right:0}
        .oura-periods thead th {font-size:.875rem; vertical-align:bottom; opacity:.82}
        .oura-periods tbody tr:last-child > * {border-bottom:0}
        .oura-periods :is(strong,time) {white-space:nowrap}
        .oura-periods strong {font-weight:600}
        .oura-periods small {display:block; font-size:.78rem; opacity:.82}
        .oura-periods-scroll {
          max-height:22rem; overflow-y:auto; border-bottom:1px solid color-mix(in srgb,currentColor 18%,transparent);
        }
        @media (max-width:370px) {
          .oura-periods {font-size:.81rem}
          .oura-periods :is(th,td) {padding:.4rem .25rem .4rem 0}
          .oura-periods thead th, .oura-periods small {font-size:.76rem}
          .oura-periods strong {white-space:normal}
        }
        </style>
        """
        + table
    )


# -- The section --


def review_periods(provider, start: date, end: date, *, end_complete: bool) -> None:
    """Offer both views in one optional section. Closed, it makes no provider request."""
    section = st.expander("Check missing days or compare periods", key="period_review", on_change="rerun")
    if not section.open:
        return
    with section:
        files = st.session_state.get("provider_mode") == "export"
        last = end if end_complete else end - timedelta(days=1)
        if last < start:
            st.info(f"No finished day in this selection yet. {_other_dates(provider)}")
            return
        view = st.segmented_control(
            "View",
            _VIEWS,
            default=_VIEWS[0],
            required=True,
            key="period_view",
            label_visibility="collapsed",
            persist_state="session",
        )
        # A file that was never opened says nothing about the days, so its measurements are left out.
        fields = FIELDS
        if files:
            fields = tuple(field for field in FIELDS if _MEASURES[field][1] in provider.collections)
        if view == _VIEWS[0]:
            _show_missing_days(provider, start, end, last, fields)
        else:
            _show_comparison(provider, start, end, last, fields)
        if absent := [field for field in FIELDS if field not in fields]:
            names = {collection: name for name, collection in FILES.items()}
            choices = ", ".join(f"{_MEASURES[field][0]} ({names[_MEASURES[field][1]]})" for field in absent)
            st.caption(f"Not in the files you opened: {choices}. Clear files in the sidebar to add them.")


def _other_dates(provider) -> str:
    if hasattr(provider, "first_recorded_day"):
        return "For other dates, use Custom dates or All history in the sidebar."
    return "For other dates, use Custom dates in the sidebar, up to a year at a time with a live connection."


def _range_note(provider, start: date, end: date, last: date) -> str:
    """Say which days count, in which time zone, and why the final one may be left out."""
    note = f"{start} to {last}"
    if st.session_state.get("provider_mode") == "export":
        if last < end < provider.last_day:
            return note + ". Today is not included"
        return note + ("" if last == end else ". The last day in your files may be partial and is left out")
    if zone := st.session_state.get("user_timezone"):
        note += f" · {zone}"
    return note + ("" if last == end else ". Today is not included")


def _finished_days(provider, start: date, end: date, last: date) -> list[dict] | None:
    try:
        # A live connection has this exact range in cache for the charts. The unfinished day is dropped below.
        days = read_days(provider, start, end)
    except Exception:
        st.warning("Could not load these days. Check the connection, then try again here.")
        st.button("Try again", key="retry_periods")
        return None
    return [day for day in days if day["day"] <= last.isoformat()]


def _show_missing_days(provider, start: date, end: date, last: date, fields: tuple[str, ...]) -> None:
    days = _finished_days(provider, start, end, last)
    if days is None:
        return
    rows = incomplete_days(days, fields)
    total = f"{len(days)} {'day' if len(days) == 1 else 'days'}"
    missing = sum(any(day[field] is None for field in fields) for day in days)
    non_wear = sum(bool(day["off_all_day"]) for day in days)
    if missing:
        st.markdown(f"**{missing} of {total} {'is' if missing == 1 else 'are'} incomplete**")
    else:
        st.markdown(f"**No missing readings in {total}**")
    st.caption(f"{_range_note(provider, start, end, last)}.")
    _table(
        f"Days with a reading, out of {len(days)}",
        tuple(_MEASURES[field][0] for field in fields),
        [tuple(f"<strong>{sum(day[field] is not None for day in days)}</strong>" for field in fields)],
        row_headers=False,
    )
    if not rows:
        return
    more = ". Scroll to see them all" if len(rows) > _LONG_LIST else ""
    if non_wear:
        count = "1 day" if non_wear == 1 else f"{non_wear} days"
        st.caption(f"Oura reports at least 24 hours of non-wear on {count}. These dates appear even with all readings.")
    title = "Days to check" if non_wear else "Incomplete days"
    _table(f"{title}, newest first{more}", ("Date", "Missing"), rows)
    recorded = [day["day"] for day in days if any(day[field] is not None for field in fields)]
    if recorded and recorded[0] > start.isoformat():
        st.caption(f"The first reading in this range is on {recorded[0]}. Earlier days are listed too.")
    st.caption("Zero steps count as a reading. A missing score alone does not mean that a sync failed.")


def _pick_periods(defaults: tuple[Period, Period], start: date, last: date) -> list[tuple]:
    """Keep the chosen dates while they fit in the range. Otherwise reset both, so they never overlap by accident."""
    chosen = [st.session_state.get(key) for key in _KEYS]
    if None in chosen or any(not start <= day <= last for period in chosen for day in period):
        st.session_state.update(zip(_KEYS, defaults))
    return [
        column.date_input(
            label,
            min_value=start,
            max_value=last,
            key=key,
            format="YYYY-MM-DD",
            help=f"{rule} Both dates are included. Choose the same day twice for a single day.",
            persist_state="session",
            quick_select_options=False,
        )
        for column, key, label, rule in zip(
            st.columns(2),
            _KEYS,
            ("First period", "Second period"),
            (f"Up to {MAX_DAYS} days.", f"Up to {MAX_DAYS} days, after the first period."),
        )
    ]


def _show_variation(provider, first: list[dict], second: list[dict]) -> dict | None:
    if not st.toggle(
        "Compare HRV with earlier periods",
        key="period_hrv_history",
        help="Read earlier nights outside this selection. Both periods need at least 7 nights with HRV.",
    ):
        return None

    def read_hrv(start, end):
        frame = provider.sleep_hrv_trend(start, end)
        if frame.empty:
            return []
        return zip(frame["day"], frame["hrv"])

    limit = MAX_DAYS if st.session_state.get("provider_mode") == "api" else None
    try:
        variation = compare_with_history(first, second, read_hrv, limit=limit)
    except Exception:
        st.warning("Earlier HRV readings could not be loaded. The two averages above are still available.")
        st.button("Try again", key="retry_period_history")
        return None
    st.info(variation["text"])
    if variation["comparisons"]:
        st.caption(
            f"Earlier comparisons: {variation['comparisons']} (at least {variation['comparisons_needed']} needed). "
            "They use the same period lengths and gap. They overlap, so they are not independent."
        )
    return variation


def _show_comparison(provider, start: date, end: date, last: date, fields: tuple[str, ...]) -> None:
    defaults = default_periods(start, last)
    if defaults is None:
        st.info(f"Comparing takes at least two finished days. {_other_dates(provider)}")
        return
    first, second = _pick_periods(defaults, start, last)
    st.caption(f"Available: {_range_note(provider, start, end, last)}. {_other_dates(provider)}")
    if problem := period_problem(first, second, start, last):
        st.warning(problem)
        return
    days = _finished_days(provider, start, end, last)
    if days is None:
        return
    groups = [
        [day for day in days if begins.isoformat() <= day["day"] <= ends.isoformat()]
        for begins, ends in (first, second)
    ]
    result = compare(*groups)
    if not any(row["first_days"] or row["second_days"] for row in result["rows"] if row["metric"] in fields):
        st.info("No readings in either period.")
        return
    _table(
        "Daily averages and days with a reading",
        ("Measure", "First period", "Second period", "Difference"),
        comparison_rows(result, fields),
    )
    sparse = [
        _MEASURES[row["metric"]][0]
        for row in result["rows"]
        if row["metric"] in fields
        and any(few_readings(row[f"{key}_days"], result[key]["days"]) for key in ("first", "second"))
    ]
    if sparse:
        st.caption(
            f"Few readings for {', '.join(sparse)}. At least one average uses fewer than 7 days "
            "or less than half the period."
        )
    hrv_note = " The HRV difference uses unrounded averages." if "hrv_ms" in fields else ""
    st.caption(
        "Days without a reading are left out of the average, never counted as zero. "
        f"The difference is the second period minus the first.{hrv_note} It does not show a cause."
    )
    # Load the report only once there is something to put in it.
    from components.period_report import download_report

    variation = _show_variation(provider, *groups) if "hrv_ms" in fields else None
    download_report(*groups, variation=variation)
