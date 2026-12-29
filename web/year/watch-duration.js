// Accept an explicit duration. Bare numbers have no unit. Only stages can be zero.
function seconds(raw, allowZero) {
  const value = raw.trim();
  if (!value) return null;
  const time = /^(\d{1,2})\s*:\s*(\d{2})(?:\s*:\s*(\d{2}))?$/.exec(value)
    ?? /^(\d{1,2})\s*h(?:rs?|ours?|eures?)?(?:\s*(\d{1,2})(?:\s*m(?:in(?:s|utes?)?)?)?)?$/i.exec(value);
  const minutes = /^(\d{1,4})\s*m(?:in(?:s|utes?)?)?$/i.exec(value);
  let duration;
  if (time) {
    const [, h, m = "0", s = "0"] = time;
    if (Number(m) >= 60 || Number(s) >= 60) return NaN;
    duration = Number(h) * 3600 + Number(m) * 60 + Number(s);
  } else if (minutes) {
    duration = Number(minutes[1]) * 60;
  } else return NaN;
  return duration <= 86400 && (allowZero || duration > 0) ? duration : NaN;
}
