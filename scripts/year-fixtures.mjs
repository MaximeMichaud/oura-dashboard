import { execFileSync } from "node:child_process";

export const ouraZip = (entries) => ({
  name: "export.zip", mimeType: "application/zip",
  buffer: execFileSync("python3", ["-c", `
import io, json, sys, zipfile
data = io.BytesIO()
with zipfile.ZipFile(data, 'w', zipfile.ZIP_DEFLATED) as z:
    for name, contents in json.load(sys.stdin).items():
        z.writestr('App Data/' + name, contents)
sys.stdout.buffer.write(data.getvalue())
`], { input: JSON.stringify(entries) }),
});

// Two overlapping sets of stages from one fictional night, exported in winter.
export function revisedNightXml(withVersion = false) {
  const parts = ["<HealthData>"];
  const stamp = (time) => "2024-07-" + (time.startsWith("2") ? "09 " : "10 ") + time + ":00 -0500";
  function series(starts, stages, written, version) {
    for (const [i, stage] of stages.entries()) {
      parts.push(
        '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Oura" ' +
          'startDate="' +
          stamp(starts[i]) +
          '" endDate="' +
          stamp(starts[i + 1]) +
          '" creationDate="' +
          stamp(written) +
          '" value="HKCategoryValueSleepAnalysisAsleep' +
          stage +
          '">',
        '<MetadataEntry key="HKTimeZone" value="America/Toronto"/>',
        withVersion ? '<MetadataEntry key="HKSyncVersion" value="' + version + '"/>' : "",
        "</Record>",
      );
    }
  }
  series(["22:00", "00:00", "01:00", "04:30"], ["Core", "Deep", "Core"], "04:35", 1);
  series(["22:30", "00:30", "01:45", "06:00"], ["Core", "Deep", "REM"], "06:30", 2);
  return [...parts, "</HealthData>"].join("");
}

// Limit published examples to Toronto's current date. Tests can still build future fixtures.
export function screenshotExample(args, now = new Date()) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto" }).format(now);
  const through = args[0] ?? today;
  if (through > today || args.length > 1)
    throw new Error("Use node scripts/capture-year.mjs [YYYY-MM-DD] with a date no later than today.");
  return { through, ...sleepYearExample(through) };
}

// Use real calendar bounds in generated screenshots. A leap year must not move
// the last date into January, and a partial year should have no future nights.
export function sleepYearExample(through) {
  const end = Date.parse(through + "T00:00:00Z");
  if (!Number.isFinite(end) || new Date(end).toISOString().slice(0, 10) !== through)
    throw new Error("Use YYYY-MM-DD for the last night.");
  const year = new Date(end).getUTCFullYear();
  const january = Date.UTC(year, 0, 1);
  const first = Date.UTC(year - 1, 0, 1);
  const dates = [new Set(), new Set()];
  let seed = 345;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stamp = (ts) => new Date(ts).toISOString().slice(0, 19) + "-05:00";
  const rows = [
    "day,type,total_sleep_duration,deep_sleep_duration,average_hrv,lowest_heart_rate,bedtime_start,bedtime_end",
  ];
  for (let i = 0, base = first; base <= end; i++, base += 86400000) {
    const date = new Date(base);
    const current = base >= january;
    const key = date.toISOString().slice(5, 10);
    const gap = random() < 0.086 || (current && key > "05-12" && key < "05-27");
    if (gap && key > "01-07" && base !== end) continue;
    dates[Number(current)].add(key);
    const late = [6, 0].includes(date.getUTCDay());
    const minutes =
      369 + 45 * current + 25 * late + 100 * (random() - 0.5) + 36 * Math.sin(i * 0.028) + 50 * random();
    const sleep = Math.round(minutes * 60);
    const bed = base + Math.round(-48 + 45 * late + 120 * (random() - 0.5)) * 60000;
    rows.push(
      [
        date.toISOString().slice(0, 10),
        "long_sleep",
        sleep,
        Math.round((random() * 60 + 55) * 60),
        Math.round(35 + 26 * random()),
        Math.round(46 + 9 * random()),
        stamp(bed),
        stamp(bed + (sleep + 1620) * 1000),
      ].join(","),
    );
  }
  return {
    year,
    previousCount: dates[0].size,
    count: dates[1].size,
    paired: [...dates[1]].filter((day) => dates[0].has(day)).length,
    buffer: Buffer.from(rows.join("\n")),
  };
}

// The same two weeks from two fictional sources in one Health export.
// Each omits the stages on a different date. The guide compares the other twelve.
export function comparisonExample(through) {
  const records = [];
  const changes = [9, -21, -12, 14, null, 0, 10, 6, -2, null, -25, 11, 6, 18];
  const stamp = (ms) => new Date(ms).toISOString().slice(0, 19).replace("T", " ") + " +0000";
  for (const [i, delta] of changes.entries()) {
    const midnight = Date.parse(through) - (changes.length - 1 - i) * 86400000;
    for (const watch of [false, true]) {
      const source = watch ? "Apple Watch" : "Oura";
      const deep = 60 + i % 5 * 6 + (watch ? delta ?? 0 : 0);
      const rem = 80 + i % 4 * 7;
      const sleep = 410 + (i * 17) % 70 + (watch ? (i % 5 - 2) * 4 : 0);
      const stages = delta == null && watch === (i === 4)
        ? [["Unspecified", sleep]]
        : [["Deep", deep], ["Core", sleep - deep - rem], ["REM", rem]];
      let at = midnight + 600000;
      for (const [stage, minutes] of stages) {
        const end = at + minutes * 60000;
        records.push(
          '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="' + source + '" value="HKCategoryValueSleepAnalysisAsleep' +
            stage + '" startDate="' + stamp(at) + '" endDate="' + stamp(end) +
            '"><MetadataEntry key="HKTimeZone" value="UTC"/></Record>',
        );
        at = end;
      }
    }
  }
  return Buffer.from("<HealthData>" + records.join("") + "</HealthData>");
}

// A separate timeline with a missing stretch, a gap of one sample and a
// peak while awake. The times come from the file's fixed UTC offset.
export function overnightExample(day) {
  const previous = new Date(Date.parse(day) - 86400000).toISOString().slice(0, 10);
  const stamp = previous + "T22:30:00-05:00";
  const codes = "444211111111112222222222233332222211111122222444222222223333333333322221111122222233333333333222224444";
  const seconds = (code) => 300 * (codes.split(code).length - 1);
  const pulse = [...codes].map((code, i) => {
    if ([11, 12, 13, 28, 32].includes(i)) return null;
    if (i === 47) return 82;
    if (i === 66) return 40;
    return Math.round(46 + 3 * Math.sin(i * .33) + 2 * Math.cos(i * .73) + [0, 1, 7, 12, 18][Number(code)]);
  });
  const series = (items) => JSON.stringify({ timestamp: stamp, interval: 300, items });
  const row = {
    day, type: "long_sleep",
    bedtime_start: stamp, bedtime_end: day + "T07:00:00-05:00",
    total_sleep_duration: seconds("1") + seconds("2") + seconds("3"),
    light_sleep_duration: seconds("2"), deep_sleep_duration: seconds("1"), rem_sleep_duration: seconds("3"),
    sleep_phase_5_min: codes, heart_rate: series(pulse),
    hrv: series(pulse.map((value, i) => value == null ? null : 32 + i % 27)),
  };
  return Buffer.from([Object.keys(row).join(";"), Object.values(row).join(";")].join("\n"));
}

// Fourteen calendar dates for the guide. One day is absent, another has totals only.
export function stageMapExample(through) {
  const rows = [];
  for (let i = 0; i < 14; i++) {
    if (i === 3) continue;
    const wake = Date.parse(through) - (13 - i) * 86400000;
    const stamp = (ms) => new Date(ms).toISOString().slice(0, 19) + "-05:00";
    const start = wake + (-90 + (i * 35) % 115) * 60000;
    const phases = [
      "4".repeat(1 + i % 3), "2".repeat(5 + (i * 7) % 8), "1".repeat(5 + i % 5),
      "2".repeat(3 + i % 5), "3".repeat(3 + i % 4), "2".repeat(7 + (i * 3) % 5),
      "1".repeat(4 + i % 8), "2".repeat(5 + i % 4), "4".repeat((i * 5) % 3),
      "2".repeat(7), "3".repeat(4 + i % 6), "2".repeat(5 + (i * 7) % 9),
      "1".repeat(i % 4), "2".repeat(8), "3".repeat(6 + (i * 7) % 8), "22", "4".repeat(i % 2),
    ].join("");
    const duration = (code) => 300 * (phases.split(code).length - 1);
    rows.push({
      day: stamp(wake).slice(0, 10), type: "long_sleep",
      bedtime_start: stamp(start), bedtime_end: stamp(start + phases.length * 300000),
      time_in_bed: phases.length * 300,
      total_sleep_duration: duration("1") + duration("2") + duration("3"),
      light_sleep_duration: duration("2"), deep_sleep_duration: duration("1"), rem_sleep_duration: duration("3"),
      sleep_phase_5_min: i === 7 ? "" : phases,
    });
  }
  return Buffer.from([Object.keys(rows[0]).join(";"), ...rows.map((row) => Object.values(row).join(";"))].join("\n"));
}
