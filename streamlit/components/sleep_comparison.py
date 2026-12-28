"""Compare Oura's sleep time with another device, from a CSV kept in the session only."""

import csv
import io
import re
from datetime import date, datetime, timedelta
from itertools import islice

import pandas as pd
from data.oura_files import picker_limit_mb
from streamlit.runtime.scriptrunner import get_script_run_ctx
from streamlit.typing import UploadedFile

import streamlit as st
from components.charts import COMPACT_TOOLBAR, daily_grid, line_chart
from components.theme import BLUE

MAX_MIB = 1
MAX_ROWS = 20_000  # Allow a full calendar even when a ring has more than ten years of history.
COLUMNS = ("day", "sleep_minutes")

_STATE = "sleep_comparison"
_SECTION = "sleep_comparison_section"
_DEVICES = {"oura": "Oura", "other": "Other device"}
_VIEWER_SOURCES = {"oura": "Oura", "apple-health": "Apple Health", "manual": "Entered by hand"}


class CsvError(ValueError):
    """A problem to fix in the file. The message is shown as is, so it never quotes a cell."""


# -- Reading the file --


def template_csv(start: date, end: date) -> bytes:
    """List every day of the period with an empty duration, ready to fill in."""
    days = pd.date_range(start, end).strftime("%Y-%m-%d")
    return "\n".join([",".join(COLUMNS), *(f"{day}," for day in days), ""]).encode("utf-8")


def read_minutes(data: bytes) -> dict[date, float]:
    """Read the minutes asleep for each day. A day without a value is left out, never set to zero."""
    return _read_csv(data)[0]


def _read_csv(data: bytes) -> tuple[dict[date, float], str | None, int]:
    """Return the days with measurements, viewer source and number of input rows."""
    if len(data) > MAX_MIB * 1024**2:
        raise CsvError(f"This file is larger than {MAX_MIB} MiB. Keep one row per day.")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise CsvError("This file can't be read as text. Save it as CSV UTF-8 from your spreadsheet.") from None

    # Spreadsheets write semicolons and decimal commas in many regions.
    semicolons = ";" in next(iter(text.lstrip().splitlines()), "")
    reader = csv.reader(io.StringIO(text, newline=""), delimiter=";" if semicolons else ",")
    filled = ((reader.line_num, cells) for row in reader if any(cells := [cell.strip() for cell in row]))
    try:
        rows = list(islice(filled, MAX_ROWS + 2))
    except csv.Error:
        raise CsvError("This file isn't a valid CSV. Start again from the template.") from None

    header = [cell.lower() for cell in rows[0][1]] if rows else []
    if header and header[0] == "day,sleep_minutes" and not any(header[1:]):
        raise CsvError(
            "Both headings are in the same cell. Import the template using a comma as the separator. "
            "Enter minutes in the second column."
        )
    # Custom viewer exports can leave out both clock columns. Keep checking
    # their source and preserving seconds even with just the duration selected.
    viewer = "viewer_source" in header
    if header.count("viewer_source") > 1:
        raise CsvError("Choose one original CSV from the sleep year viewer.")
    if viewer and "sleep_minutes" not in header:
        raise CsvError("Export the CSV again with Time asleep selected in the sleep year viewer.")
    if any(header.count(name) != 1 for name in COLUMNS):
        raise CsvError("The first line must name the day and sleep_minutes columns. Start from the template.")
    if len(rows) > MAX_ROWS + 1:
        raise CsvError(f"This file has more than {MAX_ROWS:,} rows. Keep one row per day.")

    lines, days, minutes = [], [], []
    origin = None
    for line, cells in rows[1:]:
        if any(cells[len(header) :]):
            # An unquoted decimal comma would otherwise drop its decimals unnoticed.
            raise CsvError(
                f"Line {line} has more values than the first line. Write decimals with a point, as in 405.5."
            )
        cells += [""] * (len(header) - len(cells))
        day, duration = (cells[header.index(name)] for name in COLUMNS)
        if viewer:
            source = cells[header.index("viewer_source")]
            if source == "demo":
                raise CsvError("This CSV contains synthetic nights. Choose a personal sleep export.")
            if source not in _VIEWER_SOURCES or (origin and source != origin):
                raise CsvError("Choose one original CSV from the sleep year viewer.")
            if source == "manual" and not re.fullmatch(r"[0-9]{1,4}", duration):
                raise CsvError(f"Line {line} needs whole minutes from your manual entries.")
            origin = source
        lines.append(line)
        days.append(day)
        # In a comma-delimited export, csv.reader keeps a decimal comma in one
        # cell only when it was quoted. Do not guess at thousands separators.
        if semicolons or re.fullmatch(r"[0-9]+,[0-9]{1,2}", duration):
            duration = duration.replace(",", ".")
        minutes.append(_read_duration(duration, line, viewer=viewer))

    known = [value for value in minutes if value is not None]
    if not known:
        raise CsvError("This file has no sleep time yet. Fill in sleep_minutes for at least one day.")
    if not viewer and max(known) <= 24:
        raise CsvError("These values look like hours. Enter minutes, for example 405 for 6 h 45 min.")

    first_line, nights = {}, {}
    for line, day, value in zip(lines, _read_days(days, lines), minutes):
        if day in first_line:
            raise CsvError(f"Lines {first_line[day]} and {line} both describe {day}. Keep one row per day.")
        first_line[day] = line
        if value is not None:
            nights[day] = value
    return nights, origin, len(days)


def _read_uploads(uploads: list[UploadedFile]) -> tuple[dict[date, float], str | None]:
    """Combine annual viewer files, never silently substituting one for another."""
    if sum(file.size for file in uploads) > MAX_MIB * 1024**2:
        raise CsvError(f"Select at most {MAX_MIB} MiB in total.")
    nights = {}
    years = set()
    source = None
    count = 0
    for file in uploads:
        readings, origin, rows = _read_csv(file.getvalue())
        count += rows
        if count > MAX_ROWS:
            raise CsvError(f"Select at most {MAX_ROWS:,} rows in total.")
        if len(uploads) > 1:
            if origin is None:
                raise CsvError("Choose one template, or annual CSVs from the sleep year viewer.")
            if source is not None and source != origin:
                raise CsvError("Use the same source for all years (Oura, Apple Health or manual entries).")
            file_years = {day.year for day in readings}
            if len(file_years) != 1 or years & file_years:
                raise CsvError("Choose one CSV per year from the sleep year viewer.")
            years.update(file_years)
        nights.update(readings)
        source = origin
    return nights, source


def _read_duration(text: str, line: int, *, viewer: bool = False) -> float | None:
    if not text:
        return None
    # A filled template can spell 1,200 or 1.200 for twelve hundred. A second
    # ordinary night would defeat the whole-column check for hours. Original
    # viewer files use up to four decimal places to preserve individual seconds.
    if viewer and not re.fullmatch(r"[0-9]+(?:\.(?:[0-9]{1,2}|[0-9]{4}))?", text):
        raise CsvError(
            f"Line {line}: sleep_minutes must be positive and at most 1440. "
            "Use the original CSV from the viewer without thousands separators."
        )
    if not viewer and not re.fullmatch(r"[0-9]+(?:\.[0-9]{1,2})?", text):
        raise CsvError(
            f"Line {line}: sleep_minutes must be between 1 and 1440. "
            "Use at most two decimal places and no thousands separators."
        )
    value = float(text)
    # The viewer writes explicit minutes and can include a single short interval from Health.
    if viewer and not 0 < value <= 1440:
        raise CsvError(f"Line {line}: sleep_minutes must be positive and at most 1440.")
    if not viewer and not 1 <= value <= 1440:
        raise CsvError(
            f"Line {line}: sleep_minutes must be between 1 and 1440. Leave it empty if nothing was recorded."
        )
    return value


def _read_days(texts: list[str], lines: list[int]) -> list[date]:
    """Read every date in the same order, because spreadsheets rewrite ISO dates in the regional one.

    A regional order is only accepted when it is the single one that fits the whole file.
    """

    def parse(text, order):
        try:
            return datetime.strptime(text.replace("/", "-").replace(".", "-"), order).date()
        except ValueError:
            return None

    iso, *regional = ([parse(text, order) for text in texts] for order in ("%Y-%m-%d", "%d-%m-%Y", "%m-%d-%Y"))
    if None not in iso:
        return iso
    possible = [days for days in regional if None not in days]
    if len(possible) == 1:
        return possible[0]
    if possible:
        raise CsvError("These dates could be day/month or month/day. Write them as YYYY-MM-DD, as in 2026-12-01.")
    raise CsvError(f"Line {lines[iso.index(None)]}: write the day as YYYY-MM-DD, as in 2026-12-01.")


# -- Comparing the nights --


def _oura_minutes(stages: pd.DataFrame) -> pd.Series:
    """Measured sleep only. Time in bed never stands in for it, and a main sleep of zero is a missing one."""
    sleep = stages.reindex(columns=["day", "total_sleep"])
    seconds = pd.to_numeric(sleep["total_sleep"], errors="coerce").astype(float)
    minutes = pd.Series(seconds.to_numpy() / 60, index=pd.DatetimeIndex(sleep["day"]))
    return minutes[minutes > 0]


def compare_nights(stages: pd.DataFrame, minutes: dict[date, float], start: date, end: date) -> pd.DataFrame:
    """Align both devices on the same day. A night known to only one of them keeps its row, without a difference."""
    selected = {pd.Timestamp(day): value for day, value in minutes.items() if start <= day <= end}
    other = pd.Series(list(selected.values()), index=pd.DatetimeIndex(list(selected)), dtype=float)
    nights = pd.DataFrame({"oura": _oura_minutes(stages), "other": other}).round(1)
    # Subtract the displayed values so the difference always matches them.
    nights["difference"] = (nights["oura"] - nights["other"]).round(1)
    return nights.rename_axis("day").sort_index().reset_index()


def comparison_summary(nights: pd.DataFrame) -> str:
    """Count the shared nights first, since the median says little about a handful of them."""
    shared = nights["difference"].dropna()
    parts = ["No night has a value from both devices"]
    if not shared.empty:
        median = round(float(shared.median()), 1)
        parts = [
            f"{len(shared)} night{'s' if len(shared) > 1 else ''} on both devices",
            f"Median difference {f'{median:+g}' if median else '0'} min",
        ]
    for column, name in (("other", "Oura"), ("oura", "the other device")):
        if missing := int(nights[column].isna().sum()):
            parts.append(f"{missing} only on {name}")
    return " · ".join(parts)


def sample_minutes(stages: pd.DataFrame, end: date) -> dict[date, float]:
    """Make up a watch for the demo. It misses some nights and records one that Oura doesn't have yet."""
    offsets = (-15, 8, -22, 4, -9)
    nights = {end: 412.0}
    for stamp, oura in _oura_minutes(stages).items():
        day = stamp.date()
        # Depend on the date alone, so changing the period never changes a night.
        if day.toordinal() % 9:
            nights[day] = oura + offsets[day.toordinal() % len(offsets)]
    return nights


# -- The section --


def _remember(**values) -> None:
    """Replace the comparison. A new upload number gives an empty file picker."""
    previous = st.session_state.get(_STATE, {})
    st.session_state[_STATE] = {"upload": previous.get("upload", 0) + 1, **values}


def _load_file(key: str) -> None:
    uploads = st.session_state.get(key)
    if not uploads:
        _remember(error="Choose a CSV with sleep times from the other device.")
        return
    try:
        if not all(isinstance(upload, UploadedFile) for upload in uploads):
            raise CsvError("A file is no longer available. Select all the files again.")
        nights, source = _read_uploads(uploads)
        _remember(nights=nights, source=source)
    except CsvError as error:
        _remember(error=str(error))
    finally:
        # Release every upload even if only one file in a selection is invalid.
        ctx = get_script_run_ctx()
        for upload in uploads:
            if isinstance(upload, UploadedFile):
                ctx.uploaded_file_mgr.remove_file(session_id=ctx.session_id, file_id=upload.file_id)


def _load_sample(provider, end: date) -> None:
    # Cover the longest period in the sidebar, so the sample follows every Time Range.
    stages = provider.sleep_duration_breakdown(end - timedelta(days=365), end)
    _remember(nights=sample_minutes(stages, end), sample=True)


def compare_devices(provider, start: date, end: date) -> None:
    """Offer an optional comparison. Closed, it makes no provider request."""
    demo = st.session_state.get("provider_mode") == "demo"
    if st.session_state.get(_STATE, {}).get("sample") and not demo:
        _remember()  # A made-up watch means nothing next to real nights.
    state = st.session_state.get(_STATE, {})
    # Streamlit forgets the section on another page. Reopen it while a comparison is loaded.
    st.session_state.setdefault(_SECTION, "nights" in state)
    section = st.expander("Compare with another device", key=_SECTION, on_change="rerun")
    if not section.open:
        return
    with section:
        if "nights" in state:
            _show_comparison(provider, state, start, end, demo)
        else:
            # Replace the whole form with the first result. Otherwise a slow
            # chart can leave a stale file input below the Clear button.
            with st.container():
                _show_file_picker(provider, state, start, end, demo)


def _show_file_picker(provider, state: dict, start: date, end: date, demo: bool) -> None:
    st.markdown("See the sleep time from a watch or another tracker next to Oura's, night by night.")
    st.caption(
        "Use a CSV with two columns: `day`, usually the date you woke up, "
        "and `sleep_minutes`, the time asleep in minutes. Don't use time in bed, which includes time awake."
    )
    with st.container(horizontal=True):
        st.download_button(
            "Download template",
            data=template_csv(start, end),
            file_name="sleep-comparison-template.csv",
            mime="text/csv",
            icon=":material/download:",
            help="Lists each day of the selected period. Leave sleep_minutes empty when nothing was recorded.",
            on_click="ignore",
        )
        if demo:
            st.button("Try a sample watch", icon=":material/watch:", on_click=_load_sample, args=(provider, end))
    key = f"sleep_comparison_file_{state.get('upload', 0)}"
    st.caption(
        "Using the sleep year viewer? Choose one CSV for the whole period with Time asleep selected, "
        "or select annual CSVs from the same device together, one per year. The viewer exports source A."
    )
    # Uploads can finish in separate reruns. Process the user's whole selection once.
    with st.form("sleep_comparison_files", clear_on_submit=True, border=False):
        st.file_uploader(
            "Sleep time from the other device",
            type="csv",
            accept_multiple_files=True,
            key=key,
            max_upload_size=picker_limit_mb(MAX_MIB),
        )
        st.form_submit_button("Compare selected CSVs", on_click=_load_file, args=(key,))
    if "error" in state:
        st.error(state["error"])
    st.caption(
        f"Up to {MAX_MIB} MiB ({MAX_MIB * 1024**2:,} bytes) and {MAX_ROWS:,} rows in total. "
        "The picker rounds up per file. Your Streamlit server keeps these values in memory "
        "until you clear them or end the session."
    )


def _show_comparison(provider, state: dict, start: date, end: date, demo: bool) -> None:
    nights = compare_nights(provider.sleep_duration_breakdown(start, end), state["nights"], start, end)
    if state.get("sample"):
        st.caption("Demo · The watch and the Oura nights are both synthetic.")
    elif demo:
        st.caption("Demo · Your file is compared with synthetic Oura nights.")

    if source := state.get("source"):
        years = {day.year for day in state["nights"]}
        label = _VIEWER_SOURCES[source]
        st.caption(f"Other device · {label} · {', '.join(map(str, sorted(years)))}")
        if source == "oura" and not demo:
            st.warning("The other file also comes from Oura. Check that you are comparing two different devices.")
        elif source == "apple-health":
            st.caption("Apple Health CSVs omit device names. Check that source A was the same watch in every file.")
        if any(year not in years for year in range(start.year, end.year + 1)):
            st.info("Some years in this period are missing. Clear the comparison to select the annual CSVs together.")
    elif not state.get("sample") and any(value <= 24 for value in state["nights"].values()):
        st.warning("Your CSV includes a night of 24 min or less. Check the units. For 7 h 30, enter 450 minutes.")
    st.button("Clear comparison", icon=":material/delete:", on_click=_remember)
    if nights.empty:
        st.info("No sleep time from either device in this period.")
    else:
        summary = comparison_summary(nights)
        st.markdown(summary)
        _show_nights(nights, summary)
    outside = sum(not start <= day <= end for day in state["nights"])
    if outside and not state.get("sample"):
        st.caption(f"Outside the selected period: {outside} night{'s' if outside > 1 else ''} from your file.")


def _show_nights(nights: pd.DataFrame, summary: str) -> None:
    fig = line_chart(
        daily_grid(nights).rename(columns=_DEVICES),
        "day",
        list(_DEVICES.values()),
        colors=[BLUE, "#D86714"],
        title="Sleep Time by Device",
        y_label="min",
        smooth=False,
    )
    st.plotly_chart(fig, width="stretch", config=COMPACT_TOOLBAR, alt=f"Sleep time by device. {summary}")

    values = nights[["oura", "other", "difference"]]
    decimals = "d" if (values.isna() | (values % 1 == 0)).all(axis=None) else ".1f"
    table = nights.sort_values("day", ascending=False)
    st.dataframe(
        table.assign(day=table["day"].dt.strftime("%Y-%m-%d")).rename(
            columns={"day": "Date", "difference": "Difference", **_DEVICES}
        ),
        column_config={
            "Date": st.column_config.Column(pinned=True),
            **{name: st.column_config.NumberColumn(format=f"%{decimals}") for name in _DEVICES.values()},
            "Difference": st.column_config.NumberColumn(format=f"%+{decimals}"),
        },
        hide_index=True,
        placeholder="",
        width="stretch",
    )
    st.caption("Minutes asleep. The difference is Oura minus the other device. An empty cell means no value.")
