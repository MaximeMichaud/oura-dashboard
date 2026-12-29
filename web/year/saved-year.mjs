// Treat selected HTML as text. Only the viewer's embedded night data is portable.
// Never create a document, attach elements or run scripts from the chosen file.
export const SavedYear = (() => {
  const startTag = "<" + 'template id="oura-year-data">';
  const endTag = "</template>";
  const empty = "<!" + "--OURA_YEAR_DATA-->";
  const fail = (code) => { throw Object.assign(new Error(code), { code }); };

  function decodeBytes(base64) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(base64);
    return Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
  }

  function decode(base64) {
    const value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(decodeBytes(base64)));
    if (!["dashboard", "apple-health", "manual", "demo"].includes(value?.source))
      fail("INVALID_REPORT");
    // openReport applies the same date and measurement checks as for a fresh export.
    return value;
  }

  async function read(file) {
    if (file.size > 32 * 1024 ** 2) fail("TOO_BIG");
    const text = await file.text();
    const start = text.indexOf(startTag);
    if (start < 0) fail(text.includes(empty) ? "EMPTY_VIEWER" : "INVALID_REPORT");
    const offset = start + startTag.length;
    const end = text.indexOf(endTag, offset);
    if (end < 0 || text.includes(startTag, offset)) fail("INVALID_REPORT");
    return decode(text.slice(offset, end).trim());
  }
  return { read, decode, decodeBytes };
})();
