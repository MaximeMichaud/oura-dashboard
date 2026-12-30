"""Readiness charts: every contributor can be read, a zero is a value and a day without data stays a gap."""

import base64
import json
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from data import providers
from data.api_provider import ApiProvider
from streamlit.testing.v1 import AppTest

import streamlit as st

PAGE = Path(__file__).parents[1] / "streamlit/pages/3_Readiness.py"
CONTRIBUTORS = "Readiness Contributor Trends"
TEMPERATURE = "Temperature Trend"
FIRST, LAST = date(2025, 3, 3), date(2025, 3, 7)
GROUPS = {
    "Body": ["HRV Balance", "Resting HR", "Recovery Index", "Body Temp"],
    "Sleep": ["Previous Night", "Sleep Balance", "Sleep Regularity"],
    "Activity": ["Prev Day Activity", "Activity Balance"],
}
# The page lists its bars and its CSV columns in this order.
FIELDS = {
    "Activity Balance": "activity_balance",
    "Body Temp": "body_temperature",
    "HRV Balance": "hrv_balance",
    "Prev Day Activity": "previous_day_activity",
    "Previous Night": "previous_night",
    "Recovery Index": "recovery_index",
    "Resting HR": "resting_heart_rate",
    "Sleep Balance": "sleep_balance",
    "Sleep Regularity": "sleep_regularity",
}


def _day(offset, temperature=None, score=None, **contributors):
    """One Oura record, a number of days after the first one."""
    day = (FIRST + timedelta(days=offset)).isoformat()
    return {"day": day, "score": score, "temperature_deviation": temperature, "contributors": contributors}


@pytest.fixture
def readiness_page(monkeypatch):
    """Open the page on in-memory Oura records. Its downloads are kept in page.csv."""

    def start(*records, first=FIRST, last=LAST):
        provider = ApiProvider("test-token")

        def fetch(endpoint, start=None, end=None, **_kwargs):
            assert endpoint == "daily_readiness"
            return [row for row in records if str(start) <= row["day"] <= str(end)]

        provider._fetch = fetch
        csv = {}
        monkeypatch.setattr(providers, "get_provider", lambda: provider)
        monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
        monkeypatch.setattr("components.exports.download_csv", lambda name, content: csv.update({name: content}))
        st.cache_data.clear()
        app = AppTest.from_file(str(PAGE), default_timeout=20)
        app.csv = csv
        return _show(app, first, last)

    return start


def _show(app, first, last):
    app.session_state["start_date"], app.session_state["end_date"] = first, last
    return _checked(app.run())


def _checked(app):
    assert not app.exception, [str(error) for error in app.exception]
    return app


def _chart(app, title):
    charts = [json.loads(element.proto.spec) for element in app.get("plotly_chart")]
    return next((chart for chart in charts if chart["layout"].get("title", {}).get("text") == title), None)


def _values(raw):
    """Plotly ships numeric arrays as base64. Return plain numbers with None for gaps."""
    if isinstance(raw, dict):
        raw = np.frombuffer(base64.b64decode(raw["bdata"]), dtype=raw["dtype"])
    return [None if pd.isna(value) else float(value) for value in raw]


def _lines(app, title):
    """Values of each line by name, after checking that they share one calendar without a missing day."""
    chart = _chart(app, title)
    if chart is None:
        return {}
    for trace in chart["data"]:
        days = pd.to_datetime(trace["x"])
        assert list(days) == list(pd.date_range(days[0], days[-1]))
        assert not trace.get("connectgaps")
    return {trace["name"]: _values(trace["y"]) for trace in chart["data"]}


def _group(app):
    return app.segmented_control(key="readiness_contributors")


def _missing_note(app):
    return [item.value for item in app.caption if item.value.startswith("No readings in this period")]


def _temperature_card(app):
    html = next(item.value for item in app.markdown if ">Temperature Deviation</div>" in item.value)
    return html.split("font-weight:bold;", 1)[1].split(">", 1)[1].split("</div>", 1)[0]


def test_all_nine_contributors_can_be_charted_a_few_at_a_time(readiness_page):
    scores = {field: 60 + n for n, field in enumerate(FIELDS.values())}
    app = readiness_page(_day(0, **scores), _day(1, **scores))

    assert any("9 of 9 fields reported" in item.value for item in app.caption)
    assert any("December 2026" in item.value and "Oura app" in item.value for item in app.caption)
    assert _group(app).options == list(GROUPS)
    assert _group(app).value == "Body"
    seen = []
    for group, names in GROUPS.items():
        _checked(_group(app).select(group).run())
        lines = _lines(app, CONTRIBUTORS)
        assert list(lines) == names
        assert all(values == [scores[FIELDS[name]]] * 2 for name, values in lines.items())
        colors = [trace["line"]["color"] for trace in _chart(app, CONTRIBUTORS)["data"]]
        assert len(set(colors)) == len(names)
        assert not _missing_note(app)
        seen += names
    assert sorted(seen) == sorted(FIELDS)


@pytest.mark.parametrize(
    ("recorded", "groups"),
    [
        # Before the groups, these four never had a line. Alone, they left no chart at all.
        (
            ["Body Temp", "Previous Night", "Prev Day Activity", "Activity Balance"],
            {
                "Body": ["Body Temp"],
                "Sleep": ["Previous Night"],
                "Activity": ["Prev Day Activity", "Activity Balance"],
            },
        ),
        (["Activity Balance"], {"Activity": ["Activity Balance"]}),
        (["Sleep Regularity", "Recovery Index"], {"Body": ["Recovery Index"], "Sleep": ["Sleep Regularity"]}),
    ],
)
def test_incomplete_groups_show_what_was_recorded_and_name_the_rest(readiness_page, recorded, groups):
    app = readiness_page(_day(0, **{FIELDS[name]: 70 for name in recorded}), _day(1))

    assert _group(app).options == list(groups)
    assert _group(app).value == next(iter(groups))
    for group, names in groups.items():
        _checked(_group(app).select(group).run())
        assert _lines(app, CONTRIBUTORS) == {name: [70, None] for name in names}
        # Plotly has no legend for a single line, so the axis has to name it.
        label = _chart(app, CONTRIBUTORS)["layout"]["yaxis"]["title"]["text"]
        assert label == ("Points" if len(names) > 1 else f"{names[0]} (points)")
        (note,) = _missing_note(app)
        missing = [name for names in GROUPS.values() for name in names if name not in recorded]
        assert note == f"No readings in this period: {', '.join(missing)}."


def test_a_contributor_keeps_its_color_when_its_neighbors_are_missing(readiness_page):
    def colors(app):
        return {trace["name"]: trace["line"]["color"] for trace in _chart(app, CONTRIBUTORS)["data"]}

    everything = colors(readiness_page(_day(0, **dict.fromkeys(FIELDS.values(), 70))))
    partial = colors(readiness_page(_day(0, recovery_index=70, body_temperature=70)))

    assert partial == {name: everything[name] for name in ("Recovery Index", "Body Temp")}


def test_zeros_gaps_bars_and_csv_are_kept(readiness_page):
    app = readiness_page(
        _day(0, score=71, previous_night=0, sleep_balance=0),
        _day(1, score=0, previous_night=None, sleep_balance=0),
        # Nothing was recorded on the third day.
        _day(3, previous_night=55, sleep_balance=0),
        _day(4, score=80, previous_night=64, activity_balance=0),
    )

    _checked(_group(app).select("Sleep").run())
    assert _lines(app, CONTRIBUTORS) == {
        "Previous Night": [0, None, None, 55, 64],
        "Sleep Balance": [0, 0, None, 0, None],
    }
    # A day between two gaps has no line to belong to, so it needs a marker.
    assert {trace["mode"] for trace in _chart(app, CONTRIBUTORS)["data"]} == {"lines+markers"}

    bars = _chart(app, "Contributors (points)")["data"][0]
    assert dict(zip(bars["y"], _values(bars["x"]))) == {"Activity Balance": 0, "Previous Night": 64}
    assert any(item.value.startswith("2 of 9 fields reported. No value for Body Temp,") for item in app.caption)

    header, *rows = app.csv["readiness"].decode("utf-8-sig").splitlines()
    assert header == ",".join(["day", "score", *(f"{field}_score" for field in FIELDS.values())])
    assert [row.split(",")[0] for row in rows] == ["2025-03-03", "2025-03-04", "2025-03-06", "2025-03-07"]
    columns = pd.DataFrame([row.split(",") for row in rows], columns=header.split(","))
    kept = columns[["score", "previous_night_score", "sleep_balance_score", "activity_balance_score"]]
    assert [[float(cell) if cell else None for cell in row] for row in kept.to_numpy()] == [
        [71, 0, 0, None],
        [0, None, 0, None],
        [None, 55, 0, None],
        [80, 64, None, 0],
    ]


def test_the_chosen_group_follows_the_period_until_it_has_no_reading(readiness_page):
    app = readiness_page(_day(0, hrv_balance=70), _day(3, hrv_balance=72, activity_balance=0))

    _checked(_group(app).select("Activity").run())
    assert _lines(app, CONTRIBUTORS) == {"Activity Balance": [None, None, None, 0]}

    _show(app, FIRST + timedelta(days=2), LAST)
    assert _group(app).value == "Activity"
    assert _lines(app, CONTRIBUTORS) == {"Activity Balance": [0]}

    _show(app, FIRST, FIRST + timedelta(days=1))
    assert _group(app).options == ["Body"]
    assert _group(app).value == "Body"
    assert _lines(app, CONTRIBUTORS) == {"HRV Balance": [70]}


def test_a_new_score_never_inherits_an_old_factor_in_the_csv(readiness_page):
    first = date(2026, 12, 1)
    last = date(2026, 12, 30)
    app = readiness_page(
        {"day": str(first), "score": 70, "contributors": {"activity_balance": 0, "sleep_regularity": 79}},
        {"day": str(last), "score": 91, "contributors": {"unrecognized_field": 52}},
        first=first,
        last=last,
    )
    assert any(str(first) in item.value for item in app.caption)
    assert any("2 of 9 fields reported." in item.value for item in app.caption)
    header, older, newer = app.csv["readiness"].decode("utf-8-sig").splitlines()
    assert "unrecognized_field" not in header
    assert older == "2026-12-01,70,0,,,,,,,,79"
    assert newer == "2026-12-30,91,,,,,,,,,"


def test_a_period_without_contributors_has_no_chart_and_no_choice(readiness_page):
    app = readiness_page(_day(0, score=71, hrv_balance=None))

    assert not app.segmented_control
    assert _chart(app, CONTRIBUTORS) is None
    assert not _missing_note(app)
    assert any("Oura provides the score directly" in item.value for item in app.caption)
    assert any("None of the nine contributor fields" in item.value for item in app.caption)
    assert app.csv["readiness"].decode("utf-8-sig").splitlines()[1] == "2025-03-03,71,,,,,,,,,"


@pytest.mark.parametrize(
    ("deviation", "text"),
    [
        (-0.004, "0.00 °C"),
        (-0.0, "0.00 °C"),
        (0, "0.00 °C"),
        (0.004, "0.00 °C"),
        (-0.006, "-0.01 °C"),
        (-1.25, "-1.25 °C"),
        (None, "N/A"),
    ],
)
def test_a_deviation_that_rounds_to_zero_has_no_minus_sign(readiness_page, deviation, text):
    assert _temperature_card(readiness_page(_day(0, temperature=deviation, score=71))) == text


def test_the_zero_reference_crosses_days_without_inventing_a_temperature(readiness_page):
    # The second day has a record without a temperature. The third and fourth have no record.
    app = readiness_page(_day(0, temperature=-0.2), _day(1), _day(4, temperature=0.0))

    assert _lines(app, TEMPERATURE) == {"temp": [-0.2, None, None, None, 0], "baseline": [0, 0, 0, 0, 0]}
    temperature, reference = _chart(app, TEMPERATURE)["data"]
    assert temperature["mode"] == "lines+markers"
    assert (reference["mode"], reference["line"]["dash"]) == ("lines", "dash")
