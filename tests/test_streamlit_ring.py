"""Battery and charging belong to a sample. Ring configuration is a separate snapshot."""

import json
from datetime import date
from pathlib import Path
from unittest.mock import Mock

import pandas as pd
import pytest
from data import providers, ring
from data.api_provider import ApiProvider
from streamlit.testing.v1 import AppTest

PAGE = Path(__file__).parents[1] / "streamlit/pages/8_Ring.py"
OLD = {"set_up_at": "2023-02-01T15:00:00Z", "hardware_type": "gen3", "firmware_version": "2.9.1"}
NEW = {"set_up_at": "2026-12-20T15:00:00Z", "hardware_type": "or5"}


def page(monkeypatch, readings=(), configs=(), *, span=None):
    provider = ApiProvider("test")
    data = {"ring_battery_level": readings, "ring_configuration": configs, "personal_info": [{"height": 1.745}]}
    provider._fetch_cached = Mock(side_effect=lambda name, *args, **kwargs: data[name])
    monkeypatch.setattr(providers, "get_provider", lambda: provider)
    monkeypatch.setattr("components.sidebar.render_sidebar", lambda: None)
    app = AppTest.from_file(str(PAGE))
    app.session_state["user_timezone"] = "America/Toronto"
    app.session_state["start_date"], app.session_state["end_date"] = span or (date(2026, 11, 1),) * 2
    app.run(timeout=15)
    assert not app.exception
    assert sorted(call.args[0] for call in provider._fetch_cached.call_args_list) == sorted(data)
    return app


@pytest.mark.parametrize("missing", [None, pd.NA, float("nan"), "", "  "])
@pytest.mark.parametrize("field", ["hardware_type", "firmware_version"])
def test_configuration_cannot_borrow_a_missing_field_from_an_older_ring(missing, field):
    row = {**NEW, "firmware_version": "5.0", field: missing}
    info = ring.summarize(pd.DataFrame(), pd.DataFrame([row, OLD]))
    assert info[field] is None


@pytest.mark.parametrize("configs", [[NEW], [NEW, OLD], [OLD, NEW]])
def test_missing_firmware_and_an_older_selected_day(monkeypatch, configs):
    app = page(monkeypatch, configs=configs)
    metrics = {item.label: item.value for item in app.metric}
    assert metrics["Firmware"] == "N/A"
    assert metrics["Hardware"] == "Oura Ring 5"
    assert metrics["Height"] == "175 cm"
    assert any("latest ring configuration" in line.value for line in app.caption)
    assert any("selected range" in line.value for line in app.info)


def test_repeated_hour_has_distinct_charging_and_dock_states(monkeypatch):
    app = page(
        monkeypatch,
        [
            {"timestamp": "2026-11-01T06:15:00Z", "level": 100, "charging": False, "in_charger": True},
            {"timestamp": "2026-11-01T05:15:00Z", "level": 94, "charging": True, "in_charger": True},
            {"timestamp": "2026-11-01T05:00:00Z", "level": 0},
        ],
    )
    trace = json.loads(app.get("plotly_chart")[0].proto.spec)["data"][0]
    assert trace["hovertext"] == ["2026-11-01 01:00 EDT", "2026-11-01 01:15 EDT", "2026-11-01 01:15 EST"]
    assert trace["customdata"] == [["Unknown", "Unknown"], ["Yes", "Yes"], ["No", "Yes"]]
    assert "Charging: %{customdata[0]}" in trace["hovertemplate"]
    assert "In charger: %{customdata[1]}" in trace["hovertemplate"]
    assert app.caption[0].value.endswith(" · In charger, not charging")
    assert not app.dataframe
    app.session_state["battery_history"] = True
    app.run(timeout=15)
    assert not app.exception
    history = app.dataframe[0].value
    assert history["Time"].tolist() == trace["hovertext"][::-1]
    assert history["Battery (%)"].tolist() == [100, 94, 0]
    assert history["Charging"].tolist() == ["No", "Yes", "Unknown"]
    assert history["In charger"].tolist() == ["Yes", "Yes", "Unknown"]


def test_a_single_battery_reading_has_a_local_axis_label(monkeypatch):
    app = page(monkeypatch, [{"timestamp": "2026-11-01T05:00:00Z", "level": 0}])
    chart = json.loads(app.get("plotly_chart")[0].proto.spec)
    assert "markers" in chart["data"][0]["mode"]
    assert chart["layout"]["xaxis"]["ticktext"] == ["2026-11-01 01:00 EDT"]


def test_battery_points_never_connect_across_unobserved_days(monkeypatch):
    app = page(
        monkeypatch,
        [
            {"timestamp": "2027-01-02T14:00:00Z", "level": 12, "charging": False, "in_charger": True},
            {"timestamp": "2026-12-28T04:05:00Z", "level": 67},
        ],
        span=(date(2026, 12, 27), date(2027, 1, 2)),
    )
    chart = json.loads(app.get("plotly_chart")[0].proto.spec)
    (trace,) = chart["data"]
    assert trace["mode"] == "markers"
    assert trace["hovertext"] == ["2026-12-27 23:05 EST", "2027-01-02 09:00 EST"]
    assert trace["customdata"] == [["Unknown", "Unknown"], ["No", "Yes"]]
    assert chart["layout"]["yaxis"]["range"] == [0, 100]
