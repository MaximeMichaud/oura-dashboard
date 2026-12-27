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
