# Preview nightly SpO₂ in Apple Shortcuts

[Back to the dashboard](../README.md) · [Other exports](exports.md) · [Shortcut source](../scripts/build_apple_shortcut.py)

**Experimental.** The dashboard can export nightly averages. The shortcut generator has been tested
locally, but the generated files have not been signed on a Mac or validated on an iPhone.
Start with the preview. It contains no Apple Health actions.

## Try the demo export

1. Run [the isolated test environment](../CONTRIBUTING.md#ui-validation) and open [Body](http://127.0.0.1:18502/Body).
2. Set the sidebar time zone to the one your phone uses. Choose **Last 30 days**.
3. Turn on **Export nightly SpO₂**. Review the table and select **Download demo SpO₂ JSON**.

![Seven synthetic nightly averages with local wake times and UTC offsets in the Body page](images/oxygen.png)

The file contains the last seven eligible nights in your selection, or fewer if there are gaps.
Those nights can span more than a week. Each percentage is Oura's
**average for the night**. The timestamp marks the end of the main sleep session. It does not indicate
when an individual oxygen reading was taken.

Here is a complete one-night example. Save it as `oura-demo-spo2.json` to inspect the format.

```json
{
  "schema": "oura-spo2-v1",
  "source": "demo",
  "timezone": "America/Toronto",
  "nights": [
    {"day": "2026-12-20", "sleep_end": "2026-12-20T06:35:00-05:00", "spo2_percent": 95.1}
  ]
}
```

Body uses the same daily average for the chart and the export. If Oura sends a date twice,
the last record received for that date replaces the earlier one. The file cannot show both versions.
Days without a usable average or wake time, and wake times in the future, are skipped.
The exporter accepts percentages above zero and up to 100. The shortcut uses a narrower
70 to 100 range to catch unit mistakes
such as entering 0.975 for 97.5%. This is a file check, not a health assessment.

## After travel

Choose the time zone your iPhone uses now. A wake time can move across midnight while
its **Oura day** stays the same. For example, 07:10 on December 29 in Tokyo is 17:10
on December 28 in Toronto. Both timestamps refer to the same instant.

* In the demo, the table shows both dates automatically when they differ.
* For your own data, the export initially skips those nights. If it would change the file,
  Body offers **Include wake times on the previous or next local date**. Turn it on and
  review both dates in the table. Leave it off if a wake time looks wrong.
* Each average stays attached to its original Oura day. The file records the instant of
  waking in the selected time zone, including the offset for that date. A difference
  of more than one calendar day is always excluded.

Personal filenames include the first and last Oura dates in the download. Both the name
and the contents can reveal private information.

## Build the preview

Run the generator from the project root with Python 3.10 or later. It uses the standard library.

```bash
python3 scripts/build_apple_shortcut.py "Oura SpO2 Preview.shortcut"
```

To test on an iPhone, review the source and sign the generated shortcut on a Mac.
[Apple's signing command](https://support.apple.com/guide/shortcuts-mac/run-shortcuts-from-the-command-line-apd455c82f02/mac)
sends a copy of the shortcut to Apple. The generator embeds no export or personal measurements.
Keep your JSON separate and private.

```bash
mkdir -p signed
shortcuts sign --mode anyone --input "Oura SpO2 Preview.shortcut" --output "signed/Oura SpO2 Preview.shortcut"
```

Open the signed shortcut on your iPhone. Inspect its actions, run it and select the demo JSON.
Compare the reported dates and percentages against the table in Body. A timestamp must round-trip
with the original UTC offset. A phone using another offset on that date can cause the night to be
skipped. If that happens, check [both dates in Body](#after-travel) before exporting again.
If the times still disagree, leave the affected night out.

## Optional device validation for Apple Health

The separate build below adds Health actions. **Keep the preview if you only want to inspect files.**
The import places one nightly average at the wake time, which can affect other apps that read
[oxygen samples from Health](https://developer.apple.com/documentation/healthkit/hkquantitytypeidentifier/oxygensaturation).
Only use a file from your own instance. Never change a demo file's source to `oura`.

```bash
python3 scripts/build_apple_shortcut.py --allow-health-writes "Oura SpO2 to Health.shortcut"
mkdir -p signed
shortcuts sign --mode anyone --input "Oura SpO2 to Health.shortcut" --output "signed/Oura SpO2 to Health.shortcut"
```

Check these steps on the target iPhone before relying on the import.

1. Inspect the Health actions in the editor. Confirm that the sample type is oxygen saturation,
   the unit is percent and both date bounds are populated in the search. Stop if an action is incomplete.
2. Open the demo file first. It must remain preview-only, with no Health writes. A future time or
   mismatched offset should be rejected. Unknown schemas and sources should stop the shortcut.
3. If you choose to import a real export, allow read and write access for the relevant type.
   The shortcut looks for existing samples within six hours either side of the wake time.
   A watch reading can also cause a skip. Restricted read access can hide an existing sample.
   The check cannot guarantee that duplicates are impossible.
4. Confirm **Save to Health** for a single real night. Choose **Skip this night** for the rest.
   Check the value, unit and local timestamp directly in Health. For example, 97.5% should display
   as 97.5%. Stop if the value differs or the shortcut cannot read it back.
5. Reopen that same file. Confirm that the saved night is skipped and no second entry appears.

The [generator tests](../tests/test_apple_shortcut.py) check the emitted action structure. Signing,
Health permissions, date parsing, percentage conversion and duplicate detection still require the
device checks above.
