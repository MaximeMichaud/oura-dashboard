"""Build synthetic boundary cases in a fresh directory for validate-year-limits.mjs."""

import sys
import zipfile
from datetime import date, timedelta
from pathlib import Path
from unittest.mock import patch

MIB = 1024**2
LAST = date(2026, 12, 26)
START = b'<HealthData locale="en_CA">\n'
END = b"</HealthData>"
SLEEP = (
    '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Oura" '
    'startDate="{day} {start} -0500" endDate="{day} {end} -0500" '
    'value="HKCategoryValueSleepAnalysisAsleep{stage}"/>\n'
)


def health_size(folder):
    # Separate two nights by 3 GiB of unrelated data. Check both ends of the stream.
    def night(day):
        return SLEEP.format(day=day, start="00:00:00", end="07:30:00", stage="Core").encode()

    first = START + night(LAST - timedelta(days=1))
    last = night(LAST) + END
    (folder / "small.xml").write_bytes(first + last)
    other = (
        b'<Record type="HKQuantityTypeIdentifierStepCount" sourceName="Test" unit="count" '
        b'startDate="2026-12-25 01:00:00 -0500" endDate="2026-12-25 01:01:00 -0500" value="12"/>\n'
    )
    limit = 3 * 1024 * MIB
    count, tail = divmod(limit - len(first) - len(last), len(other))
    blocks, extra = divmod(count, 10000)
    chunk = other * 10000
    xml = folder / "export.xml"
    with xml.open("xb") as file:
        file.write(first)
        for _ in range(blocks):
            file.write(chunk)
        file.write(other * extra + b" " * tail + last)
        assert file.tell() == limit

    # A sparse file suffices for the size check, which precedes XML parsing.
    too_large = folder / "oversize.xml"
    with too_large.open("xb") as file:
        file.write(first)
        file.truncate(limit + 1)
    # Python normally switches to ZIP64 at 2 GiB. Both members fit in a 32-bit ZIP.
    with patch.object(zipfile, "ZIP64_LIMIT", 2**32 - 1):
        for name, source in (("export.zip", xml), ("large-health.zip", too_large)):
            with zipfile.ZipFile(folder / name, "x", zipfile.ZIP_DEFLATED, allowZip64=False, compresslevel=1) as z:
                z.write(source, "apple_health_export/export.xml")


def health_count(folder):
    # Eight hours at 30-second resolution. Reuse one day of stage transitions.
    def clock(i):
        return f"{i // 120:02}:{i // 2 % 60:02}:{i % 2 * 30:02}"

    samples = [
        SLEEP.format(day="DAY", start=clock(i), end=clock(i + 1), stage=("Core", "REM", "Deep", "Core")[i % 4])
        for i in range(960)
    ]
    complete, partial = divmod(2_000_000, len(samples))
    full = "".join(samples).encode()
    for filename in ("many.xml", "extra.xml"):
        with (folder / filename).open("xb") as file:
            file.write(START)
            for days in range(complete, -1, -1):
                block = full if days < complete else "".join(samples[:partial]).encode()
                file.write(block.replace(b"DAY", (LAST - timedelta(days=days)).isoformat().encode()))
            if filename == "extra.xml":
                file.write(samples[0].replace("DAY", (LAST + timedelta(days=1)).isoformat()).encode())
            file.write(END)


def membership(folder):
    # Pad an ignored JSON field, leaving a full, valid row at the end of every CSV.
    def day(i):
        return LAST - timedelta(days=3999 - i)

    files = {
        "sleepmodel": (
            "type;total_sleep_duration;deep_sleep_duration;average_hrv",
            lambda i: "long_sleep;27000;5400;55",
        ),
        "dailysleep": ("score", lambda i: str(82 + i % 10)),
        "dailyreadiness": ("score", lambda i: str(70 + i % 5)),
        "dailyactivity": ("steps;non_wear_time", lambda i: f"{5000 + i};1000"),
    }
    for name, (columns, values) in files.items():
        header = f"day;{columns};extra\n".encode()
        rows = [f"{day(i - int(name == 'dailyactivity'))};{values(i)};".encode() for i in range(4000)]
        padding = b'{"other":""}\n'
        space = 64 * MIB - len(header) - sum(map(len, rows))
        width, extra = divmod(space, len(rows))
        with (folder / f"{name}.csv").open("xb") as file:
            file.write(header)
            for i, row in enumerate(rows):
                value = b"a" * (width + (i < extra) - len(padding))
                file.write(row + padding.replace(b'""', b'"' + value + b'"'))
            assert file.tell() == 64 * MIB

    with (folder / "oversize.csv").open("xb") as file:
        file.truncate(64 * MIB + 1)

    for filename, names in (("daily.zip", files), ("partial.zip", files), ("oversize.zip", ["sleepmodel"])):
        with zipfile.ZipFile(folder / filename, "x", zipfile.ZIP_DEFLATED, compresslevel=1) as z:
            for name in names:
                csv = folder / f"{name}.csv"
                path = f"App Data/{csv.name}"
                if filename == "oversize.zip" or (filename == "partial.zip" and name == "dailyreadiness"):
                    z.writestr(path, csv.read_bytes() + b"\n")
                else:
                    z.write(csv, path)


if __name__ == "__main__":
    directory = Path(sys.argv[1])
    directory.mkdir(mode=0o700)
    health_size(directory)
    health_count(directory)
    membership(directory)
