"""Optional comparison with another device: file format, aligned nights, and what the session keeps."""

import base64
import json
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import Mock

import numpy as np
import pandas as pd
import pytest
from components.sleep_comparison import (
    MAX_MIB,
    MAX_ROWS,
    CsvError,
    compare_nights,
    comparison_summary,
    read_minutes,
    sample_minutes,
    template_csv,
)
from data import providers
from data.api_provider import ApiProvider
from data.demo_provider import DemoProvider
from data.oura_files import ExportProvider
from data.postgres_provider import PostgresProvider
from streamlit.runtime.memory_uploaded_file_manager import MemoryUploadedFileManager
from streamlit.testing.v1 import AppTest

import streamlit as st

STREAMLIT_DIR = Path(__file__).parents[1] / "streamlit"
SLEEP_PAGE = str(STREAMLIT_DIR / "pages/2_Sleep.py")
HEADER = b"day,sleep_minutes\n"
D1, D2, D3, D4 = (date(2026, 7, day) for day in range(1, 5))


def _file(*rows, header="day,sleep_minutes"):
    return "\n".join([header, *rows, ""]).encode()


def _stages(nights):
    return pd.DataFrame({"day": list(nights), "total_sleep": list(nights.values())})


# -- The file --


def test_template_lists_every_day_and_reads_back_once_filled():
    template = template_csv(date(2026, 2, 27), date(2026, 3, 1))
    assert template == HEADER + b"2026-02-27,\n2026-02-28,\n2026-03-01,\n"
    with pytest.raises(CsvError, match="no sleep time yet"):
        read_minutes(template)

    filled = template.replace(b"2026-02-28,", b"2026-02-28,405")
    assert read_minutes(filled) == {date(2026, 2, 28): 405}


@pytest.mark.parametrize(
    "data",
    [
        _file("2026-07-01,405", "2026-07-02,", "2026-07-03,430.5"),
        b"\xef\xbb\xbf" + _file("2026-07-01,405", "2026-07-02,", "2026-07-03,430.5").replace(b"\n", b"\r\n"),
        _file("2026-07-01;405", "2026-07-02;", "2026-07-03;430,5", header="day;sleep_minutes"),
        _file('2026-07-01,"405,0"', "2026-07-02,", '2026-07-03,"430,5"'),
        _file('"2026-07-01", 405 ', "", ",", "2026-07-02", "2026-07-03,430.5", header=" Day ,SLEEP_MINUTES"),
        # Other columns are ignored, whatever their order. Time in bed is one of them.
        _file(
            "480,2026-07-01,nap,405",
            "500,2026-07-02,,",
            "510,2026-07-03,,430.5",
            header="time_in_bed,day,note,sleep_minutes",
        ),
    ],
    ids=["template", "excel-utf8", "semicolons", "quoted-decimal-comma", "loose", "extra-columns"],
)
def test_common_spreadsheet_variants_give_the_same_nights(data):
    assert read_minutes(data) == {D1: 405, D3: 430.5}


VIEWER = "day,sleep_minutes,deep_minutes,hrv_ms,lowest_hr_bpm,start_hh_mm,end_hh_mm,viewer_source"


@pytest.mark.parametrize(
    ("separator", "duration"),
    [(";", "1,200"), (";", "1.200"), (",", '"1,200"'), (",", "1.200"), (",", "4e2"), (",", "1_200")],
)
def test_filled_templates_do_not_guess_thousands_or_scientific_notation(separator, duration):
    data = f"day{separator}sleep_minutes\n2026-12-31{separator}405\n2027-01-01{separator}{duration}\n"
    with pytest.raises(CsvError, match="Line 3.*two decimal places") as error:
        read_minutes(data.encode())
    assert duration not in str(error.value)


def test_template_decimals_across_new_year_and_full_precision_in_original_files():
    assert read_minutes(b'day,sleep_minutes\n2026-12-31,"405,55"\n2027-01-01,1200\n') == {
        date(2026, 12, 31): 405.55,
        date(2027, 1, 1): 1200,
    }
    assert read_minutes(_file("2026-07-01,405.0167,,,,,,apple-health", header=VIEWER)) == {D1: 405.0167}


@pytest.mark.parametrize("guide", ["sleep-year.md", "sleep-year.fr.md"])
def test_viewer_guide_example_is_a_streamlit_template(guide):
    text = (STREAMLIT_DIR.parent / "docs" / guide).read_text(encoding="utf-8")
    examples = [part.split("```")[0] for part in text.split("```csv\n")[1:]]
    (csv,) = [block for block in examples if block.startswith(("day,sleep_minutes\n", "day;sleep_minutes\n"))]
    other = read_minutes(csv.encode())
    assert other == {date(2026, 12, 31): 405.0, date(2027, 1, 2): 430.5}
    stages = pd.DataFrame({"day": pd.date_range("2026-12-31", periods=3), "total_sleep": [25200] * 3})
    differences = compare_nights(stages, other, date(2026, 12, 31), date(2027, 1, 2))["difference"]
    assert differences[0] == 15 and pd.isna(differences[1]) and differences[2] == -10.5


@pytest.mark.parametrize(("delimiter", "minutes"), [(",", "420.0167"), (";", "420,0167")])
def test_selected_csv_preserves_every_second_without_the_clock_columns(delimiter, minutes):
    header = delimiter.join(["day", "sleep_minutes", "viewer_source"])
    lines = [header, f"2026-12-31{delimiter}{minutes}{delimiter}oura", f"2027-01-01{delimiter}411{delimiter}oura"]
    data = "\n".join(lines)
    assert read_minutes(data.encode()) == {date(2026, 12, 31): 420.0167, date(2027, 1, 1): 411}
    with pytest.raises(CsvError, match="synthetic nights"):
        read_minutes(data.replace("oura", "demo").encode())
    with pytest.raises(CsvError, match="one original CSV"):
        read_minutes(data.replace("oura", "apple-health", 1).encode())
    with pytest.raises(CsvError, match="whole minutes"):
        read_minutes(data.replace("oura", "manual").encode())


@pytest.mark.parametrize("value", ["1.200", "1,200", "1 200", "1_200", "1e3", "1.12345"])
def test_viewer_duration_rejects_regrouped_or_unexpected_numbers(value):
    data = f"day;sleep_minutes;viewer_source\n2026-12-31;420;oura\n2027-01-01;{value};oura\n"
    with pytest.raises(CsvError, match="Line 3.*original CSV") as error:
        read_minutes(data.encode())
    assert value not in str(error.value)


def test_a_selected_csv_without_time_asleep_suggests_the_missing_measure():
    with pytest.raises(CsvError, match="Time asleep"):
        read_minutes(b"day,hrv_ms,viewer_source\n2026-12-31,48,oura\n")
    with pytest.raises(CsvError, match="one original CSV"):
        read_minutes(b"day,sleep_minutes,viewer_source,viewer_source\n2026-12-31,420,oura,demo\n")


def test_viewer_nights_keep_an_interval_shorter_than_a_minute():
    short = "2026-07-01,0.5,,,,07:00,07:00,apple-health"
    full = "2026-07-03,430.5,80,,,23:00,07:30,apple-health"
    assert read_minutes(_file(short, full, header=VIEWER)) == {D1: 0.5, D3: 430.5}
    assert read_minutes(_file(short, header=VIEWER)) == {D1: 0.5}
    with pytest.raises(CsvError, match="between 1 and 1440"):
        read_minutes(_file("2026-07-01,0.5", "2026-07-03,430.5"))


@pytest.mark.parametrize("value", ["0", "-2", "1441", "nan", "inf"])
def test_viewer_minutes_still_have_to_be_real_and_positive(value):
    with pytest.raises(CsvError, match="positive"):
        read_minutes(_file(f"2026-07-01,{value},,,,,,apple-health", header=VIEWER))


@pytest.mark.parametrize("source", ["demo", "manual", "unknown", "oura", ""])
def test_viewer_import_does_not_mix_devices_or_synthetic_readings(source):
    with pytest.raises(CsvError, match="original CSV|synthetic nights"):
        read_minutes(_file("2026-07-01,400,,,,,,apple-health", f"2026-07-03,390,,,,,,{source}", header=VIEWER))


@pytest.mark.parametrize(
    ("days", "expected"),
    [
        (["1/12/2026", "13/12/2026"], [date(2026, 12, 1), date(2026, 12, 13)]),
        (["12/1/2026", "12/13/2026"], [date(2026, 12, 1), date(2026, 12, 13)]),
        (["01.12.2026", "31.12.2026"], [date(2026, 12, 1), date(2026, 12, 31)]),
        (["2026/12/01", "2026-12-2"], [date(2026, 12, 1), date(2026, 12, 2)]),
    ],
)
def test_regional_dates_need_a_single_possible_order(days, expected):
    assert list(read_minutes(_file(*(f"{day},405" for day in days)))) == expected


@pytest.mark.parametrize(
    ("data", "message"),
    [
        (b"", "first line must name"),
        (b"\n\n", "first line must name"),
        (_file("2026-07-01,405", header="date,sleep_minutes"), "first line must name"),
        (_file("2026-07-01,480", header="day,time_in_bed"), "first line must name"),
        (_file("2026-07-01,405,1", header="day,sleep_minutes,Day"), "first line must name"),
        (HEADER, "no sleep time yet"),
        (_file("2026-07-01,405", "02/07/2026,410"), "Line 3: write the day as YYYY-MM-DD"),
        (_file("2026-02-30,405"), "Line 2: write the day as YYYY-MM-DD"),
        (_file("2026-07-01T00:00:00,405"), "Line 2: write the day"),
        (_file("2026-07-01,405", ",410"), "Line 3: write the day"),
        (_file("13/01/2026,405", "01/13/2026,410"), "Line 2: write the day"),
        (_file("01/12/2026,405", "02/12/2026,410"), "day/month or month/day"),
        (_file("2026-07-01,405", "", "2026-07-01,410"), "Lines 2 and 4 both describe 2026-07-01"),
        (_file("2026-07-01,", "2026-07-01,410"), "Lines 2 and 3 both describe"),
        (_file("2026-07-01,405,5"), "Line 2 has more values"),
        (_file("2026-07-01,7.5", "2026-07-02,6.75"), "look like hours"),
        (_file("2026-07-01,405", "2026-07-02,0"), "Line 3: sleep_minutes must be between 1 and 1440"),
        *(
            (_file(f"2026-07-01,{value}"), "Line 2: sleep_minutes must be between 1 and 1440")
            for value in ("-405", "1440.5", "24300", "nan", "inf", "7:05", "6h45", "N/A", '"1,234"')
        ),
        ("day,sleep_minutes\n2026-07-01,405\n".encode("utf-16"), "can't be read as text"),
        ("day,sleep_minutes,note\n2026-07-01,405,réveil\n".encode("latin-1"), "can't be read as text"),
        (b"PK\x03\x04\x14\x00\x06\x00\x08\x00\x00\x00!\x00\xb5\xff", "can't be read as text"),
        (HEADER + b'2026-07-01,"' + b"4" * 140_000, "isn't a valid CSV"),
    ],
)
def test_invalid_files_explain_what_to_fix(data, message):
    with pytest.raises(CsvError, match=message) as error:
        read_minutes(data)
    # Shown as Markdown on the page, so the message never repeats a cell.
    for cell in ("7:05", "24300", "réveil", "02/07/2026"):
        assert cell not in str(error.value)


def test_size_limits_are_inclusive():
    def rows(count):
        return _file(*(f"{date(2016, 1, 1) + timedelta(days=i)},405" for i in range(count)))

    assert len(read_minutes(rows(MAX_ROWS))) == MAX_ROWS
    with pytest.raises(CsvError, match="more than 20,000 rows"):
        read_minutes(rows(MAX_ROWS + 1))

    limit = MAX_MIB * 1024**2
    largest = _file("2026-07-01,405").ljust(limit, b"\n")
    assert read_minutes(largest) == {D1: 405}
    with pytest.raises(CsvError, match="larger than 1 MiB"):
        read_minutes(largest + b"\n")


# -- The comparison --


def test_three_nights_with_one_in_common_keep_their_gaps():
    nights = compare_nights(_stages({D1: 420 * 60, D2: 390 * 60}), {D1: 405, D3: 450}, D1, D3)

    assert nights["day"].dt.date.tolist() == [D1, D2, D3]
    assert nights["difference"].iloc[0] == 15
    assert nights["difference"].iloc[1:].isna().all()
    assert np.isnan(nights["other"].iloc[1]) and np.isnan(nights["oura"].iloc[2])
    assert comparison_summary(nights) == (
        "1 night on both devices · Median difference +15 min · 1 only on Oura · 1 only on the other device"
    )


@pytest.mark.parametrize(
    ("seconds", "minutes", "shown", "difference"),
    [
        (24300, 420, (405, 420), -15),
        (25200, 420, (420, 420), 0),
        (25230, 405, (420.5, 405), 15.5),
        (25200, 404.96, (420, 405), 15),  # The difference matches the two displayed values.
        (25200.0, 419.9, (420, 419.9), 0.1),
    ],
)
def test_difference_is_signed_and_matches_the_displayed_values(seconds, minutes, shown, difference):
    night = compare_nights(_stages({D1: seconds}), {D1: minutes}, D1, D1).iloc[0]
    assert (night["oura"], night["other"], night["difference"]) == (*shown, difference)


def test_missing_and_zero_oura_totals_stay_empty():
    stages = _stages({D1: None, D2: 0, D3: float("nan"), D4: 25200})
    nights = compare_nights(stages, {D1: 405, D2: 410}, D1, D4)
    assert nights["day"].dt.date.tolist() == [D1, D2, D4]
    assert nights["oura"].isna().tolist() == [True, True, False]
    assert nights["difference"].isna().all()
    assert comparison_summary(nights).startswith("No night has a value from both devices · 1 only on Oura · 2 only")


def test_only_the_selected_period_is_compared():
    far = {date(1, 1, 1): 400, date(9999, 12, 31): 400}
    nights = compare_nights(_stages({D2: 25200}), {D1: 400, D2: 410, D3: 420, D4: 430, **far}, D2, D3)
    assert nights["day"].dt.date.tolist() == [D2, D3]
    assert compare_nights(pd.DataFrame(), far, D1, D4).empty
    assert compare_nights(pd.DataFrame(), {D1: 400}, D1, D4)["other"].tolist() == [400]


@pytest.mark.parametrize(
    ("differences", "expected"),
    [([15, -5], "+5 min"), ([-15, -20, 3], "-15 min"), ([10, -10], "0 min"), ([0, -0.0], "0 min"), ([1.5, 2], "+1.8")],
)
def test_summary_reports_a_signed_median(differences, expected):
    nights = pd.DataFrame({"oura": 400.0, "other": 400.0, "difference": differences})
    assert f"{len(differences)} nights on both devices · Median difference {expected}" in comparison_summary(nights)


def _api(monkeypatch):
    provider = ApiProvider("test-token")
    records = [
        {"day": "2026-07-01", "type": "long_sleep", "total_sleep_duration": 25200, "time_in_bed": 28800},
        {"day": "2026-07-01", "type": "late_nap", "total_sleep_duration": 3600, "time_in_bed": 3900},
        # Only time in bed is known for this night, so the sleep time stays unknown.
        {"day": "2026-07-02", "type": "long_sleep", "total_sleep_duration": None, "time_in_bed": 28800},
    ]
    provider._fetch_cached = Mock(return_value=records)
    return provider


def _postgres(monkeypatch):
    rows = {"day": [D1, D2], "total_sleep": [25200, None], "awake": [1.0, 1.0]}
    query = Mock(return_value=pd.DataFrame(rows))
    monkeypatch.setattr("data.postgres_provider.query_df", query)
    st.cache_data.clear()
    return PostgresProvider()


@pytest.mark.parametrize("source", [_api, _postgres])
def test_both_personal_sources_compare_the_measured_sleep_time(monkeypatch, source):
    stages = source(monkeypatch).sleep_duration_breakdown(D1, D3)
    nights = compare_nights(stages, {D1: 405, D2: 410}, D1, D3)
    assert nights["day"].dt.date.tolist() == [D1, D2]
    assert nights["oura"].iloc[0] == 420 and pd.isna(nights["oura"].iloc[1])
    assert nights["difference"].iloc[0] == 15 and pd.isna(nights["difference"].iloc[1])


def test_demo_matches_the_sleep_time_of_each_night_and_its_sample_has_gaps_on_both_sides():
    provider = DemoProvider()
    end = provider._end
    everything = provider.sleep_duration_breakdown(end - timedelta(days=365), end)
    sample = sample_minutes(everything, end)
    nights = compare_nights(provider.sleep_duration_breakdown(end - timedelta(days=30), end), sample, D1, end)

    for night in nights.dropna(subset=["oura"]).itertuples():
        assert night.oura * 60 == provider.sleep_session(night.day.date())["total_sleep"]
    recent = nights.loc[nights["day"] >= pd.Timestamp(end - timedelta(days=30))]
    assert recent["oura"].isna().sum() == 1 and recent["other"].isna().sum() >= 3
    assert (recent["difference"] > 0).any() and (recent["difference"] < 0).any()

    week = sample_minutes(provider.sleep_duration_breakdown(end - timedelta(days=7), end), end)
    assert week.items() <= sample.items()
    # The sample follows the same rules as a file.
    assert read_minutes(_file(*(f"{day},{value:g}" for day, value in sample.items()))) == sample


# -- The page --


@pytest.fixture
def open_page(monkeypatch):
    """Open Sleep with the section already unfolded, as after a tap."""

    def start(provider=None, mode="demo", period=None, section=True):
        monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
        provider = provider or DemoProvider()
        monkeypatch.setattr(providers, "get_provider", lambda: provider)
        page = AppTest.from_file(SLEEP_PAGE, default_timeout=20)
        page.session_state["provider_mode"] = mode
        first, last = period or (provider._end - timedelta(days=30), provider._end)
        page.session_state["start_date"], page.session_state["end_date"] = first, last
        if section:
            page.session_state["sleep_comparison_section"] = True
        return _run(page)

    return start


def _run(page):
    page.run()
    assert not page.exception, [error.value for error in page.exception]
    return page


def _section(page):
    return next(block for block in page.expander if block.label == "Compare with another device")


def _button(page, label):
    return next((button for button in page.button if button.label == label), None)


def _upload(page, data):
    page.file_uploader[0].upload("watch.csv", data, "text/csv")
    _button(page, "Compare selected CSVs").click()
    return _run(page)


def _annual(day, minutes=405, source="apple-health"):
    return _file(f"{day},{minutes},,,,,,{source}", header=VIEWER)


def _select_years(page, *files):
    for number, data in enumerate(files):
        page.file_uploader[0].upload(f"unnamed-device-{number}.csv", data, "text/csv")
    _button(page, "Compare selected CSVs").click()
    return _run(page)


def test_empty_submission_and_unsubmitted_files_do_not_load_a_comparison(open_page):
    page = open_page()
    _select_years(page)
    assert "Choose a CSV" in page.error[0].value
    page.file_uploader[0].upload("first.csv", _annual("2025-12-31"), "text/csv")
    page.file_uploader[0].upload("second.csv", _annual("2026-01-01"), "text/csv")
    _run(page)
    assert "nights" not in page.session_state["sleep_comparison"]
    assert not _section(page).dataframe


def test_a_missing_upload_never_leaves_the_other_year_as_a_partial_comparison(open_page, monkeypatch):
    add_file = MemoryUploadedFileManager.add_file
    managers = []

    def lose_second_file(manager, session_id, file):
        add_file(manager, session_id, file)
        managers.append(manager)
        if len(managers) == 2:
            manager.remove_file(session_id, file.file_id)

    monkeypatch.setattr(MemoryUploadedFileManager, "add_file", lose_second_file)
    page = _select_years(open_page(), _annual("2026-12-31"), _annual("2027-01-01"))
    assert "no longer available" in page.error[0].value
    assert not _section(page).dataframe
    assert not any(files for manager in managers for files in manager.file_storage.values())


@pytest.mark.parametrize(("source", "label"), [("apple-health", "Apple Health"), ("manual", "Entered by hand")])
def test_two_watch_years_cover_one_period_across_new_year(open_page, source, label):
    first, last = date(2026, 12, 31), date(2027, 1, 2)
    sleep = _file(
        "2026-12-31,long_sleep,25200",
        "2027-01-01,long_sleep,24600",
        "2027-01-02,long_sleep,24000",
        header="day,type,total_sleep_duration",
    )
    provider = ExportProvider([("sleepmodel.csv", sleep)])
    page = open_page(provider, mode="api", period=(first, last))
    _select_years(page, _annual(last, 412, source), _annual(first, 410, source))
    assert any(f"{label} · 2026, 2027" in item.value for item in _section(page).caption)
    assert not page.error and not page.file_uploader
    table = _table(page).set_index("Date")
    assert table.loc[str(first), "Difference"] == 10 and table.loc[str(last), "Difference"] == -12
    assert pd.isna(table.loc["2027-01-01", "Difference"])
    assert "2 nights on both devices · Median difference -1 min · 1 only on Oura" in _section(page).markdown[0].value
    _button(page, "Clear comparison").click()
    _run(page)
    assert "nights" not in page.session_state["sleep_comparison"]
    assert not _section(page).dataframe
    _select_years(page, _annual(first))
    assert any("years in this period are missing" in item.value for item in _section(page).info)


@pytest.mark.parametrize(
    ("other", "message"),
    [
        (_annual("2026-07-01", 415), "one CSV per year"),
        (_annual("2026-08-01", 415), "one CSV per year"),
        (_annual("2025-07-01", source="oura"), "same source"),
        (_annual("2025-07-01", source="manual"), "same source"),
        (_annual("2025-07-01", source="demo"), "synthetic"),
        (_file("2025-07-01,400"), "viewer"),
        (b"unreadable", "first line"),
    ],
)
def test_invalid_years_do_not_load_a_partial_comparison(open_page, other, message):
    page = _select_years(open_page(), _annual("2026-07-01"), other)
    assert message in page.error[0].value
    assert "unnamed-device" not in page.error[0].value
    assert page.file_uploader and not _section(page).dataframe
    assert "nights" not in page.session_state["sleep_comparison"]


def test_multiple_viewer_files_share_upload_limits(open_page, monkeypatch):
    pair = (_annual("2025-07-01"), _annual("2026-07-01"))
    page = _select_years(open_page(), *(data + b" " * (530 * 1024) for data in pair))
    assert "1 MiB" in page.error[0].value
    monkeypatch.setattr("components.sleep_comparison.MAX_ROWS", 1)
    _select_years(page, *pair)
    assert "rows" in page.error[0].value
    assert "nights" not in page.session_state["sleep_comparison"]


@pytest.mark.parametrize("duration", ["0.5", "7.2", "405.5", ""])
def test_manual_annual_files_only_contain_whole_minutes(duration):
    with pytest.raises(CsvError, match="whole minutes"):
        read_minutes(_annual("2026-12-31", duration, source="manual"))


def test_viewer_source_is_visible_even_when_the_other_device_is_oura(open_page):
    page = open_page(mode="api")
    _upload(page, _annual(page.session_state["end_date"], source="oura"))
    assert any("also comes from Oura" in warning.value for warning in page.warning)


def _table(page):
    return _section(page).dataframe[0].value


def _values(raw):
    """Plotly ships numeric arrays as base64. Return plain numbers, with None for gaps."""
    if isinstance(raw, dict):
        raw = np.frombuffer(base64.b64decode(raw["bdata"]), dtype=raw["dtype"])
    return [None if pd.isna(value) else float(value) for value in raw]


def test_closed_section_is_optional_and_requests_nothing(open_page, monkeypatch):
    provider = DemoProvider()
    monkeypatch.setattr(provider, "sleep_phases_stacked", lambda *_: pd.DataFrame())  # Reads the same table.
    monkeypatch.setattr(provider, "sleep_duration_breakdown", Mock())
    page = open_page(provider, section=False)
    provider.sleep_duration_breakdown.assert_not_called()
    assert not _section(page).proto.expanded
    assert not page.file_uploader and _button(page, "Try a sample watch") is None


@pytest.mark.parametrize("header", ["day,sleep_minutes;", '"day,sleep_minutes",', "DAY,SLEEP_MINUTES;;"])
def test_single_cell_heading_explains_how_to_import_the_template(header):
    with pytest.raises(CsvError, match="same cell.*comma") as error:
        read_minutes(_file("private-notes,;405", header=header))
    assert "private-notes" not in str(error.value)


@pytest.mark.parametrize(("short", "warn"), [(24, True), (7.5, True), (24.01, False)])
def test_short_values_in_a_minutes_template_are_flagged_but_kept(open_page, short, warn):
    page = open_page()
    end = page.session_state["end_date"]
    _upload(page, _file(f"{end},{short}", f"{end - timedelta(days=1)},430"))
    assert not page.error
    assert any("24 min" in w.value and "450" in w.value for w in page.warning) == warn
    assert page.session_state["sleep_comparison"]["nights"][end] == short
    assert _table(page).set_index("Date").loc[str(end), "Other device"] == round(short, 1)
    _button(page, "Clear comparison").click()
    _run(page)
    assert not any("450" in w.value for w in page.warning)


def test_short_values_in_the_viewers_annual_csv_are_already_in_minutes(open_page):
    page = open_page()
    end = page.session_state["end_date"]
    _upload(page, _file(f"{end},7.5,,,,,,apple-health", header=VIEWER))
    assert not page.error
    assert _table(page).set_index("Date").loc[str(end), "Other device"] == 7.5
    assert not any("450" in w.value for w in page.warning)


def test_uploaded_nights_are_compared_then_cleared(open_page):
    provider = DemoProvider()
    end = provider._end
    page = open_page(provider)
    uploader = page.file_uploader[0]
    assert uploader.allowed_type == [".csv"]
    assert uploader.proto.max_upload_size_mb == 2  # The picker counts decimal MB, the reader accepts 1 MiB.

    night = end - timedelta(days=4)
    oura = provider.sleep_session(night)["total_sleep"] / 60
    _upload(page, _file(f"{night},{oura - 15:g}", f"{end},412", f"{end - timedelta(days=200)},400"))

    assert not page.file_uploader and not page.error
    table = _table(page).set_index("Date")
    assert list(table.columns) == ["Oura", "Other device", "Difference"]
    assert table.index.is_monotonic_decreasing and len(table) == 31
    assert table.loc[str(night)].tolist() == [oura, oura - 15, 15]
    assert table["Difference"].notna().sum() == 1
    assert pd.isna(table.loc[str(end), "Oura"]) and table.loc[str(end), "Other device"] == 412
    captions = [caption.value for caption in _section(page).caption]
    assert "Outside the selected period: 1 night from your file." in captions
    assert "Demo · Your file is compared with synthetic Oura nights." in captions
    assert "1 night on both devices · Median difference +15 min" in _section(page).markdown[0].value

    chart = json.loads(_section(page).get("plotly_chart")[0].proto.spec)
    assert [trace["name"] for trace in chart["data"]] == ["Oura", "Other device"]
    assert all(trace["connectgaps"] is False for trace in chart["data"])
    other = _values(chart["data"][1]["y"])
    assert len(other) == 31 and [value for value in other if value is not None] == [oura - 15, 412]

    _button(page, "Clear comparison").click()
    _run(page)
    assert page.file_uploader and not _section(page).dataframe
    assert "412" not in str(page.session_state["sleep_comparison"])


def test_invalid_file_keeps_the_picker_and_the_error_goes_away_with_a_valid_one(open_page):
    page = open_page()
    first_picker = page.file_uploader[0].key
    _upload(page, _file("2026-07-01,time in bed"))
    assert [error.value[:7] for error in page.error] == ["Line 2:"]
    # A new picker, so the browser doesn't keep listing the rejected file.
    assert page.file_uploader[0].key != first_picker and not _section(page).dataframe

    _upload(page, _file(f"{page.session_state['end_date']},412"))
    assert not page.error and len(_table(page)) == 31


def test_upload_is_dropped_once_read_and_values_stay_in_their_session(open_page, monkeypatch):
    managers = []
    add_file = MemoryUploadedFileManager.add_file

    def record(manager, session_id, file):
        add_file(manager, session_id, file)
        managers.append(manager)
        assert manager.file_storage[session_id]

    monkeypatch.setattr(MemoryUploadedFileManager, "add_file", record)
    page, neighbour = open_page(), open_page()
    _upload(page, _file(f"{page.session_state['end_date']},412"))
    assert managers and not any(files for manager in managers for files in manager.file_storage.values())
    _upload(page := open_page(), b"not a table")
    assert page.error and not any(files for manager in managers for files in manager.file_storage.values())
    _select_years(page, _annual("2025-08-01"), b"not a table", _annual("2026-08-01"))
    assert page.error and not any(files for manager in managers for files in manager.file_storage.values())
    _select_years(page, _annual("2025-08-01"), _annual("2026-08-01"))
    assert not page.error and not any(files for manager in managers for files in manager.file_storage.values())

    _run(neighbour)
    assert neighbour.file_uploader and "sleep_comparison" not in neighbour.session_state


def test_sample_watch_needs_no_account_and_never_meets_real_nights(open_page):
    page = open_page()
    _button(page, "Try a sample watch").click()
    _run(page)
    assert len(_table(page)) == 31 and _table(page)["Difference"].notna().sum() > 20
    captions = [caption.value for caption in _section(page).caption]
    assert "Demo · The watch and the Oura nights are both synthetic." in captions
    assert not any("Outside" in caption for caption in captions)

    # Every period of the sidebar uses the same made-up nights.
    recent = _table(page).set_index("Date")["Other device"]
    page.session_state["start_date"] = page.session_state["end_date"] - timedelta(days=365)
    _run(page)
    assert len(_table(page)) == 91
    pd.testing.assert_series_equal(_table(page).set_index("Date")["Other device"].loc[recent.index], recent)

    # Connecting a ring in the same session drops the sample and stops offering it.
    page.session_state["provider_mode"] = "api"
    _run(page)
    assert not _section(page).dataframe and page.file_uploader
    assert _button(page, "Try a sample watch") is None


def test_comparison_survives_page_and_period_changes(monkeypatch):
    provider = DemoProvider()
    app = AppTest.from_file(str(STREAMLIT_DIR / "app.py"), default_timeout=20)
    app.session_state["provider"], app.session_state["provider_mode"] = provider, "demo"
    _run(app).switch_page("pages/2_Sleep.py")
    _run(app)
    app.session_state["sleep_comparison_section"] = True
    _upload(_run(app), _file(f"{app.session_state['end_date'] - timedelta(days=20)},412"))
    assert "Outside" not in " ".join(caption.value for caption in _section(app).caption)

    app.switch_page("pages/8_Ring.py")
    _run(app).switch_page("pages/2_Sleep.py")
    _run(app)
    assert _section(app).proto.expanded and "412" in _table(app)["Other device"].astype(str).str.cat()

    next(box for box in app.sidebar.selectbox if box.label == "Time Range").select("Last 7 days")
    _run(app)
    assert _table(app)["Other device"].isna().all()
    captions = [caption.value for caption in _section(app).caption]
    assert "Outside the selected period: 1 night from your file." in captions


def test_period_without_oura_nights_still_shows_and_clears_the_file(open_page):
    provider = ApiProvider("sample")
    provider._fetch_cached = lambda *_: []
    page = open_page(provider, mode="api", period=(D1, D3))
    _upload(page, _file("2026-07-02,405.5"))
    assert _table(page)["Date"].tolist() == ["2026-07-02"] and _table(page)["Oura"].isna().all()
    assert "No night has a value from both devices" in _section(page).markdown[0].value

    page.session_state["start_date"] = D3
    _run(page)
    assert not _section(page).dataframe
    assert "No sleep time from either device in this period." in [info.value for info in _section(page).info]

    _button(page, "Clear comparison").click()
    _run(page)
    assert page.file_uploader


@pytest.mark.parametrize(("minutes", "formats"), [("405", ("%d", "%+d")), ("405.5", ("%.1f", "%+.1f"))])
def test_decimals_only_show_when_a_night_has_some(open_page, minutes, formats):
    page = open_page()
    _upload(page, _file(f"{page.session_state['end_date'] - timedelta(days=1)},{minutes}"))
    frame = _section(page).dataframe[0].proto
    columns = json.loads(frame.columns)
    assert frame.placeholder == ""
    assert columns["Other device"]["type_config"]["format"] == formats[0]
    assert columns["Difference"]["type_config"]["format"] == formats[1]
