#!/usr/bin/env python3
"""Build the unsigned iPhone shortcut that reads the dashboard's nightly SpO2 JSON export.

The default build only previews a file and contains no Health action. With
--allow-health-writes, files marked "source": "oura" can also be saved to Apple
Health, one confirmed night at a time. Demo files are never written.

The output has to be signed on a Mac before an iPhone accepts it:

    python3 scripts/build_apple_shortcut.py "Oura SpO2 Preview.shortcut"
    shortcuts sign --mode anyone --input "Oura SpO2 Preview.shortcut" --output signed.shortcut

Apple does not document the .shortcut format. Field names follow these public notes:
https://github.com/viticci/shortcuts-playground-plugin/tree/main/codex/skills/shortcuts-playground
"""

import argparse
import plistlib
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from uuid import NAMESPACE_URL, uuid5

# Comparison codes of the If action.
AT_MOST, AT_LEAST, IS, HAS_VALUE, IS_EMPTY = 1, 3, 4, 100, 101
# Comparison codes of the Find Health Samples filter.
FILTER_IS, FILTER_BETWEEN = 4, 1003

SUPPORTED_FILE = "^oura-spo2-v1/(demo|oura)$"
# Reject implausible input units, including fractions like 0.975. This is an import guard only.
LOWEST_PERCENT, HIGHEST_PERCENT = "70", "100"
# A later Oura sync can move the end of a night, so look well around it for an earlier import.
DUPLICATE_WINDOW_HOURS = "6"
HEALTH_TYPE = "Oxygen Saturation"
SAVE, SKIP = "Save to Health", "Skip this night"

ITEM = {"Type": "Variable", "VariableName": "Repeat Item"}
REPORT = {"Type": "Variable", "VariableName": "Report"}


def attachment(ref: dict) -> dict:
    """Pass one value to an action input."""
    return {"Value": ref, "WFSerializationType": "WFTextTokenAttachment"}


def tokens(*parts: str | dict) -> dict:
    """Mix literal text and values. Each value is anchored to a U+FFFC placeholder."""
    string, attachments = "", {}
    for part in parts:
        if isinstance(part, dict):
            attachments[f"{{{len(string)}, 1}}"] = part
            part = "￼"
        string += part
    return {"Value": {"string": string, "attachmentsByRange": attachments}, "WFSerializationType": "WFTextTokenString"}


def quantity(magnitude: str | dict, unit: str) -> dict:
    return {"Value": {"Magnitude": magnitude, "Unit": unit}, "WFSerializationType": "WFQuantityFieldValue"}


def as_number(ref: dict) -> dict:
    coercion = {"Type": "WFCoercionVariableAggrandizement", "CoercionItemClass": "WFNumberContentItem"}
    return {**ref, "Aggrandizements": [coercion]}


class Flow:
    """Append Shortcuts actions in order, with IDs that stay the same between builds."""

    def __init__(self) -> None:
        self.actions: list[dict] = []

    def _id(self, role: str) -> str:
        return str(uuid5(NAMESPACE_URL, f"oura-dashboard/apple-shortcut/{role}/{len(self.actions)}")).upper()

    def add(self, action: str, output: str | None = None, **parameters) -> dict:
        """Add an action and return a reference to its output."""
        uid = self._id("action")
        if output:
            parameters |= {"UUID": uid, "CustomOutputName": output}
        self.actions.append(
            {
                "WFWorkflowActionIdentifier": f"is.workflow.actions.{action}",
                "WFWorkflowActionParameters": parameters,
            }
        )
        return {"Type": "ActionOutput", "OutputUUID": uid, "OutputName": output}

    def comment(self, text: str) -> None:
        self.add("comment", WFCommentActionText=text)

    def value(self, dictionary: dict, key: str, output: str) -> dict:
        return self.add(
            "getvalueforkey",
            output,
            WFInput=attachment(dictionary),
            WFGetDictionaryValueType="Value",
            WFDictionaryKey=key,
        )

    def alert(self, title: str, *message: str | dict) -> None:
        self.add(
            "alert",
            WFAlertActionTitle=title,
            WFAlertActionMessage=tokens(*message),
            WFAlertActionCancelButtonShown=False,
        )

    def report(self, *line: str | dict) -> None:
        text = self.add("gettext", "Report line", WFTextActionText=tokens(*line))
        self.add("appendvariable", WFVariableName=REPORT["VariableName"], WFInput=attachment(text))

    @contextmanager
    def when(
        self, ref: dict, condition: int, operand: str | dict | None = None, *, otherwise: Callable[[], None]
    ) -> Iterator[None]:
        """Run the body only if the condition holds. A missing value goes to otherwise."""
        group = self._id("group")
        test = {"WFInput": {"Type": "Variable", "Variable": attachment(ref)}, "WFCondition": condition}
        if condition in (AT_MOST, AT_LEAST):
            test["WFNumberValue"] = operand
        elif condition == IS:
            test["WFConditionalActionString"] = operand
        self.add("conditional", GroupingIdentifier=group, WFControlFlowMode=0, **test)
        yield
        self.add("conditional", GroupingIdentifier=group, WFControlFlowMode=1)
        otherwise()
        self.add("conditional", GroupingIdentifier=group, WFControlFlowMode=2)

    @contextmanager
    def each(self, items: dict) -> Iterator[None]:
        group = self._id("group")
        self.add("repeat.each", GroupingIdentifier=group, WFControlFlowMode=0, WFInput=attachment(items))
        yield
        self.add("repeat.each", GroupingIdentifier=group, WFControlFlowMode=2)

    @contextmanager
    def confirm(self, *question: str | dict, otherwise: Callable[[], None]) -> Iterator[None]:
        """Ask before running the body. Closing the menu stops the whole shortcut."""
        group = self._id("group")
        menu = {"GroupingIdentifier": group, "WFControlFlowMode": 1}
        self.add(
            "choosefrommenu",
            GroupingIdentifier=group,
            WFControlFlowMode=0,
            WFMenuPrompt=tokens(*question),
            WFMenuItems=[SAVE, SKIP],
        )
        self.add("choosefrommenu", **menu, WFMenuItemTitle=SAVE)
        yield
        self.add("choosefrommenu", **menu, WFMenuItemTitle=SKIP)
        otherwise()
        self.add("choosefrommenu", GroupingIdentifier=group, WFControlFlowMode=2)


def find_sample(flow: Flow, start: dict, end: dict, output: str) -> dict:
    """Find one oxygen sample from any source that Shortcuts is allowed to read."""

    def row(field: str, operator: int, values: dict) -> dict:
        return {"Property": field, "Operator": operator, "Values": values, "Bounded": True, "Removable": False}

    sample_type = {"Value": HEALTH_TYPE, "WFSerializationType": "WFStringSubstitutableState"}
    rows = [
        row("Type", FILTER_IS, {"Enumeration": sample_type}),
        row("Start Date", FILTER_BETWEEN, {"Date": attachment(start), "AnotherDate": attachment(end)}),
    ]
    return flow.add(
        "filter.health.quantity",
        output,
        WFContentItemFilter={
            "Value": {
                "WFActionParameterFilterPrefix": 1,  # Every row must match.
                "WFActionParameterFilterTemplates": rows,
                "WFContentPredicateBoundedDate": False,
            },
            "WFSerializationType": "WFContentPredicateTableTemplate",
        },
        WFContentItemLimitEnabled=True,
        WFContentItemLimitNumber=1,
    )


def save_night(flow: Flow, day: dict, percent: dict, sleep_end: dict, wake_time: dict) -> None:
    """Save one checked night after a duplicate search and a confirmation."""

    def shifted(operation: str, output: str) -> dict:
        window = quantity(DUPLICATE_WINDOW_HOURS, "hr")
        return flow.add("adjustdate", output, WFDate=tokens(wake_time), WFAdjustOperation=operation, WFDuration=window)

    def stop_after_failed_check() -> None:
        flow.alert(
            "Check Apple Health",
            "The sample for ",
            day,
            " could not be found after saving. Later imports may create duplicates. "
            "Check Blood Oxygen in Health before running this shortcut again.",
        )
        flow.add("exit")

    flow.comment(f"Skip the night if Health already has a sample within {DUPLICATE_WINDOW_HOURS} hours of waking.")
    start, end = shifted("Subtract", "Search start"), shifted("Add", "Search end")
    existing = find_sample(flow, start, end, "Existing sample")
    with flow.when(
        existing, IS_EMPTY, otherwise=lambda: flow.report(day, ": skipped, Health already has a sample for this night")
    ):
        with flow.confirm(
            "Save ",
            percent,
            "% for ",
            day,
            " to Apple Health?\nSample time: ",
            sleep_end,
            "\nThis is Oura's average for the night, saved as one sample.",
            otherwise=lambda: flow.report(day, ": skipped by you"),
        ):
            flow.add(
                "health.quantity.log",
                "Saved sample",
                WFQuantitySampleType=HEALTH_TYPE,
                WFQuantitySampleQuantity=quantity(percent, "%"),
                WFQuantitySampleDate=tokens(wake_time),
            )
            flow.comment("The same search must now find the sample. If not, stop: it cannot prevent duplicates.")
            saved = find_sample(flow, start, end, "Sample read back")
            with flow.when(saved, HAS_VALUE, otherwise=stop_after_failed_check):
                stored, stored_at = (
                    flow.add(
                        "properties.health.quantity",
                        f"Saved {detail}",
                        WFContentItemPropertyName=detail,
                        WFInput=attachment(saved),
                    )
                    for detail in ("Value", "Start Date")
                )
                flow.report(day, ": saved, Health returned ", stored, " at ", stored_at)


def add_night(flow: Flow, source: dict, now: dict, allow_health_writes: bool) -> None:
    """Check one night, then preview it or offer to save it."""
    day = flow.value(ITEM, "day", "Day")
    percent = flow.value(ITEM, "spo2_percent", "SpO2")
    sleep_end = flow.value(ITEM, "sleep_end", "Sleep end")

    def skip(reason: str) -> Callable[[], None]:
        return lambda: flow.report(day, ": skipped, ", reason)

    def preview() -> None:
        flow.report(day, ": ", percent, "% at ", sleep_end, ", preview only")

    out_of_range = skip(f"SpO2 is not between {LOWEST_PERCENT} and {HIGHEST_PERCENT}%")
    with (
        flow.when(as_number(percent), AT_LEAST, LOWEST_PERCENT, otherwise=out_of_range),
        flow.when(as_number(percent), AT_MOST, HIGHEST_PERCENT, otherwise=out_of_range),
    ):
        # Shortcuts can misread a timestamp or its offset, so an unexpected time is never used.
        flow.comment("The wake time must read back exactly as written in the file, including its UTC offset.")
        wake_time = flow.add("detect.date", "Wake time", WFInput=attachment(sleep_end))
        written = flow.add(
            "format.date",
            "Wake time as text",
            WFDate=tokens(wake_time),
            WFDateFormatStyle="ISO 8601",
            WFISO8601IncludeTime=True,
        )
        # The dashboard writes +00:00 where Shortcuts may write Z.
        round_trip = flow.add(
            "text.replace",
            "Wake time check",
            WFInput=tokens(written),
            WFReplaceTextFind="Z",
            WFReplaceTextReplace="+00:00",
        )
        wrong_zone = skip(
            "its time could not be confirmed. Use this iPhone's time zone in Body. "
            "After travel, check the adjacent wake dates before exporting again"
        )
        with flow.when(round_trip, IS, tokens(sleep_end), otherwise=wrong_zone):
            age = flow.add(
                "gettimebetweendates",
                "Seconds since waking",
                WFTimeUntilFromDate=tokens(wake_time),
                WFInput=tokens(now),
                WFTimeUntilUnit="Seconds",
            )
            with flow.when(as_number(age), AT_LEAST, "0", otherwise=skip("its time is in the future")):
                if allow_health_writes:
                    with flow.when(source, IS, "oura", otherwise=preview):
                        save_night(flow, day, percent, sleep_end, wake_time)
                else:
                    preview()


def build_shortcut(allow_health_writes: bool = False) -> dict:
    flow = Flow()
    flow.comment(
        "Reads a nightly SpO2 file exported by Oura Dashboard. Nothing is sent over the network. "
        + (
            "Demo files are only previewed. Each night from Oura needs your confirmation before it is saved to Health."
            if allow_health_writes
            else "This version is a preview and never writes to Health."
        )
    )
    file = flow.add("file.select", "JSON file", SelectMultiple=False)
    text = flow.add("detect.text", "File text", WFInput=attachment(file))
    export = flow.add("detect.dictionary", "Export", WFInput=attachment(text))
    schema = flow.value(export, "schema", "Schema")
    source = flow.add("gettext", "Source", WFTextActionText=tokens(flow.value(export, "source", "Source value")))
    supported = flow.add(
        "text.match",
        "Supported file",
        text=tokens(schema, "/", source),
        WFMatchTextPattern=SUPPORTED_FILE,
        WFMatchTextCaseSensitive=True,
    )

    def unsupported() -> None:
        flow.alert("Unsupported file", "Choose the SpO2 JSON file downloaded from Oura Dashboard. Nothing was saved.")

    with flow.when(supported, HAS_VALUE, otherwise=unsupported):
        zone = flow.value(export, "timezone", "Time zone")
        nights = flow.value(export, "nights", "Nights")
        # Public samples disagree on the input name, so set both.
        count = flow.add(
            "count", "Night count", Input=attachment(nights), WFInput=attachment(nights), WFCountType="Items"
        )
        now = flow.add("date", "Now", WFDateActionMode="Current Date")
        flow.report("Source: ", source, "\nTime zone: ", zone, "\nNights: ", count)
        with flow.each(nights):
            add_night(flow, source, now, allow_health_writes)
        flow.alert("Oura SpO2", REPORT)

    return {
        "WFWorkflowName": "Oura SpO2 to Health" if allow_health_writes else "Oura SpO2 Preview",
        "WFWorkflowActions": flow.actions,
        "WFWorkflowClientVersion": "2700.0.4",
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowIcon": {"WFWorkflowIconGlyphNumber": 61440, "WFWorkflowIconStartColor": 431817727},
        "WFWorkflowHasOutputFallback": False,
        "WFWorkflowImportQuestions": [],
        "WFWorkflowInputContentItemClasses": [],
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowTypes": [],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the unsigned Oura SpO2 shortcut for iPhone.")
    parser.add_argument("output", type=Path, help="file to create, ending in .shortcut")
    parser.add_argument(
        "--allow-health-writes",
        action="store_true",
        help="add the confirmed Apple Health import for real Oura files (default: preview only)",
    )
    args = parser.parse_args()
    if args.output.suffix != ".shortcut":
        parser.error("output must end in .shortcut")
    args.output.write_bytes(plistlib.dumps(build_shortcut(args.allow_health_writes), fmt=plistlib.FMT_BINARY))
    kind = "Health import" if args.allow_health_writes else "preview only"
    print(f"Built {args.output} ({kind}, unsigned). Sign it on a Mac with 'shortcuts sign'.")


if __name__ == "__main__":
    main()
