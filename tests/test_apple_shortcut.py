"""Static checks of the generated shortcut. Running it still needs a real iPhone."""

import plistlib
import re
import runpy
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).parents[1] / "scripts/build_apple_shortcut.py"
BUILDER = runpy.run_path(str(SCRIPT))
PREFIX = "is.workflow.actions."
LOG, FIND = "health.quantity.log", "filter.health.quantity"
BLOCKS = {"conditional", "repeat.each", "choosefrommenu"}
OFFLINE_ACTIONS = BLOCKS | {
    "alert",
    "appendvariable",
    "comment",
    "count",
    "date",
    "detect.date",
    "detect.dictionary",
    "detect.text",
    "exit",
    "file.select",
    "format.date",
    "gettext",
    "gettimebetweendates",
    "getvalueforkey",
    "text.match",
    "text.replace",
}
HEALTH_ACTIONS = {LOG, FIND, "properties.health.quantity", "adjustdate"}


def _actions(allow_health_writes):
    actions = BUILDER["build_shortcut"](allow_health_writes)["WFWorkflowActions"]
    return [
        (a["WFWorkflowActionIdentifier"].removeprefix(PREFIX), a["WFWorkflowActionParameters"])
        for a in plistlib.loads(plistlib.dumps(actions))
    ]


def _refs(value):
    """Yield every value reference nested in action parameters."""
    if isinstance(value, dict):
        if value.get("Type") in {"ActionOutput", "Variable"} and "Variable" not in value:
            yield value
        for child in value.values():
            yield from _refs(child)
    elif isinstance(value, list):
        for child in value:
            yield from _refs(child)


def _name(value):
    ref = next(_refs(value))
    return ref.get("OutputName") or ref["VariableName"]


def _named(actions, output):
    return next(params for _, params in actions if params.get("CustomOutputName") == output)


def _guards(actions, target):
    """Return the branch taken in each block around the only target action."""
    open_blocks, found = [], []
    for name, params in actions:
        mode = params.get("WFControlFlowMode")
        if name in BLOCKS and mode == 0:
            branch = "loop" if name == "repeat.each" else "menu"
            if name == "conditional":
                operand = params.get("WFNumberValue") or params.get("WFConditionalActionString")
                operand = _name(operand) if isinstance(operand, dict) else operand
                branch = (_name(params["WFInput"]), params["WFCondition"], operand)
            open_blocks.append([params["GroupingIdentifier"], branch])
        elif name in BLOCKS:
            assert open_blocks[-1][0] == params["GroupingIdentifier"], "blocks must nest"
            if mode == 1:
                open_blocks[-1][1] = params.get("WFMenuItemTitle", "otherwise")
            else:
                open_blocks.pop()
        elif name == target:
            found.append([branch for _, branch in open_blocks])
    assert not open_blocks
    assert len(found) == 1
    return found[0]


def test_default_build_has_no_health_action():
    names = {name for name, _ in _actions(False)}
    assert names <= OFFLINE_ACTIONS
    assert "file.select" in names


def test_import_build_only_adds_health_actions():
    names = {name for name, _ in _actions(True)}
    assert names <= OFFLINE_ACTIONS | HEALTH_ACTIONS
    assert names >= HEALTH_ACTIONS


def test_a_sample_is_logged_only_behind_every_check():
    assert _guards(_actions(True), LOG) == [
        ("Supported file", 100, None),
        "loop",
        ("SpO2", 3, "70"),
        ("SpO2", 1, "100"),
        ("Wake time check", 4, "Sleep end"),
        ("Seconds since waking", 3, "0"),
        ("Source", 4, "oura"),
        ("Existing sample", 101, None),
        "Save to Health",
    ]


@pytest.mark.parametrize(
    ("kind", "accepted"),
    [
        ("oura-spo2-v1/oura", True),
        ("oura-spo2-v1/demo", True),
        ("oura-spo2-v1/", False),
        ("oura-spo2-v1/OURA", False),
        ("oura-spo2-v1/oura-ring", False),
        ("oura-spo2-v2/oura", False),
        ("/oura", False),
    ],
)
def test_only_the_exact_schema_and_known_sources_are_supported(kind, accepted):
    params = _named(_actions(True), "Supported file")
    assert params["WFMatchTextCaseSensitive"] is True
    assert [_name(ref) for ref in params["text"]["Value"]["attachmentsByRange"].values()] == ["Schema", "Source"]
    assert bool(re.search(params["WFMatchTextPattern"], kind)) is accepted


def test_values_come_from_the_exported_fields():
    actions = _actions(True)
    keys = {p["CustomOutputName"]: p["WFDictionaryKey"] for name, p in actions if name == "getvalueforkey"}
    assert keys == {
        "Schema": "schema",
        "Source value": "source",
        "Time zone": "timezone",
        "Nights": "nights",
        "Day": "day",
        "SpO2": "spo2_percent",
        "Sleep end": "sleep_end",
    }
    assert _name(_named(actions, "Wake time")["WFInput"]) == "Sleep end"
    age = _named(actions, "Seconds since waking")
    assert (_name(age["WFTimeUntilFromDate"]), _name(age["WFInput"])) == ("Wake time", "Now")


def test_health_sample_uses_the_reviewed_percentage_and_time():
    actions = _actions(True)
    sample = _named(actions, "Saved sample")
    assert sample["WFQuantitySampleType"] == "Oxygen Saturation"
    assert sample["WFQuantitySampleQuantity"]["Value"]["Unit"] == "%"
    assert _name(sample["WFQuantitySampleQuantity"]) == "SpO2"
    assert _name(sample["WFQuantitySampleDate"]) == "Wake time"

    prompt = next(p["WFMenuPrompt"] for name, p in actions if name == "choosefrommenu" and p["WFControlFlowMode"] == 0)
    assert {_name(ref) for ref in prompt["Value"]["attachmentsByRange"].values()} == {"SpO2", "Day", "Sleep end"}


def test_the_duplicate_search_is_repeated_after_saving():
    actions = _actions(True)
    names = [name for name, _ in actions]
    before, after = [params for name, params in actions if name == FIND]
    assert names.index(FIND) < names.index(LOG) < len(names) - names[::-1].index(FIND) - 1
    assert before["WFContentItemFilter"] == after["WFContentItemFilter"]

    sample_type, dates = before["WFContentItemFilter"]["Value"]["WFActionParameterFilterTemplates"]
    assert sample_type["Values"]["Enumeration"]["Value"] == "Oxygen Saturation"
    assert (_name(dates["Values"]["Date"]), _name(dates["Values"]["AnotherDate"])) == ("Search start", "Search end")
    assert _named(actions, "Search start")["WFAdjustOperation"] == "Subtract"
    assert _named(actions, "Search end")["WFAdjustOperation"] == "Add"
    # A search that cannot find the new sample stops the import.
    assert _guards(actions, "exit")[-2:] == ["Save to Health", "otherwise"]


@pytest.mark.parametrize("allow_health_writes", [False, True])
def test_references_and_text_placeholders_resolve(allow_health_writes):
    known, variables = {}, {"Repeat Item"}
    for name, params in _actions(allow_health_writes):
        for ref in _refs(params):
            if ref["Type"] == "Variable":
                assert ref["VariableName"] in variables
            else:
                assert known[ref["OutputUUID"]] == ref["OutputName"]
        for value in params.values():
            if isinstance(value, dict) and value.get("WFSerializationType") == "WFTextTokenString":
                string, ranges = value["Value"]["string"], value["Value"]["attachmentsByRange"]
                assert set(ranges) == {f"{{{i}, 1}}" for i, char in enumerate(string) if char == "￼"}
        if name == "appendvariable":
            variables.add(params["WFVariableName"])
        if "UUID" in params:
            assert params["UUID"] not in known
            known[params["UUID"]] = params["CustomOutputName"]


def test_command_builds_a_reproducible_preview_unless_writes_are_requested(tmp_path, monkeypatch, capsys):
    def build(name, *options):
        monkeypatch.setattr(sys, "argv", [str(SCRIPT), str(tmp_path / name), *options])
        runpy.run_path(str(SCRIPT), run_name="__main__")
        return (tmp_path / name).read_bytes()

    preview = build("first.shortcut")
    assert preview == build("second.shortcut")
    assert b"health.quantity" not in preview
    assert "preview only, unsigned" in capsys.readouterr().out
    assert b"health.quantity.log" in build("import.shortcut", "--allow-health-writes")
    with pytest.raises(SystemExit):
        build("export.json")
    assert not (tmp_path / "export.json").exists()
