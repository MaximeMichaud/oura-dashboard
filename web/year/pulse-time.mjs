// Shared by the heart rate viewer and the one-timestamp converter.
export const PulseTime = (() => {
  const second = 1000000, minute = 60 * second, day = 1440 * minute;

  function fail(code) {
    throw Object.assign(new Error(code), { code });
  }

  // Integer microseconds preserve the instant through parsing, sorting and CSV.
  // Limit the accepted grammar so a bare clock never uses the computer's zone.
  const iso = /^(20\d\d|2100)-(\d\d)-(\d\d)[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,6}))?)?(Z|([+-])(\d\d):?(\d\d))$/;
  function instant(value) {
    const m = iso.exec(value);
    if (!m) return null;
    const [, y, month, d, h, min, s = 0, fraction = "", , sign, hh = 0, mm = 0] = m;
    const offset = Number(hh) * 60 + Number(mm);
    if (offset > 840 || mm > 59 || (sign === "-" && !offset)) return null;
    const date = Date.UTC(+y, month - 1, +d, +h, +min, +s);
    const check = new Date(date);
    if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== +d) return null;
    return date * 1000 + Number(fraction.padEnd(6, "0")) - (sign === "-" ? -offset : offset) * minute;
  }

  function pad(n) { return String(n).padStart(2, "0"); }
  function offsetText(offset) {
    const n = Math.abs(offset);
    return (offset < 0 ? "-" : "+") + pad(Math.floor(n / 60)) + ":" + pad(n % 60);
  }
  function clock(at) {
    const base = new Date(Math.floor(at / 1000)).toISOString().slice(0, 19);
    const fraction = String(at % second).padStart(6, "0").replace(/0+$/, "");
    return base + (fraction ? "." + fraction : "");
  }

  function zone(name) {
    let format;
    try {
      format = new Intl.DateTimeFormat("en-US", { timeZone: name, timeZoneName: "longOffset" });
    } catch {
      fail("PULSE_ZONE");
    }
    function offsetAt(at) {
      if (name === "UTC") return 0;
      const end = format.format(Math.floor(at / 1000)).split(" ").at(-1);
      if (end === "GMT") return 0;
      const match = /^GMT([+-])(\d\d):(\d\d)$/.exec(end);
      if (!match) fail("PULSE_ZONE");
      return (match[1] === "+" ? 1 : -1) * (60 * +match[2] + +match[3]);
    }
    function local(at) {
      const offset = offsetAt(at);
      return { time: clock(at + offset * minute), offset: offsetText(offset) };
    }
    // Try the offsets on both sides of a possible clock change. Round-trip
    // each candidate so a skipped minute is never normalized to a different one.
    function possibilities(wall) {
      const offsets = new Set([offsetAt(wall - day), offsetAt(wall), offsetAt(wall + day)]);
      return [...offsets].map(offset => ({ at: wall - offset * minute, offset }))
        .filter(c => offsetAt(c.at) === c.offset)
        .sort((a, b) => a.at - b.at)
        .map(c => ({ at: c.at, label: "UTC" + offsetText(c.offset) }));
    }
    function edge(date, time, end) {
      const wall = instant(date + "T" + (time || "00:00") + "Z");
      if (wall === null || (time && !/^\d\d:\d\d$/.test(time))) fail("PULSE_DATE");
      if (time) {
        // A chosen last minute includes samples up to its very last microsecond.
        return possibilities(wall).map(c => ({ ...c, at: c.at + (end ? minute : 0) }));
      }
      // A whole day can have 23 or 25 hours. In a zone that skipped midnight
      // (or even a whole date), use the first real minute at or after midnight.
      const midnight = wall + (end ? day : 0);
      for (let i = 0; i <= 1440; i++) {
        const choices = possibilities(midnight + i * minute);
        if (choices.length) return [choices[0]];
      }
      fail("PULSE_DATE");
    }
    return { name, local, edge };
  }

  return { instant, zone, clock };
})();
