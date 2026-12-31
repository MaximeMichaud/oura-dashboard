// Keep names and line numbers for offline debugging. A leading space can be
// data in a continued string or a template, including a nested one.
export function inlineModule(source) {
  const part = source.replace(/^export const /gm, "const ");
  if (/\\\r?\n|\r(?!\n)|[\u2028\u2029]/.test(part)) return part;
  const lines = part.split("\n");
  // Protect every line from the first backtick through the last, inclusive.
  const first = lines.findIndex(line => line.includes("`"));
  const last = lines.findLastIndex(line => line.includes("`"));
  const preserve = /\/\*|copyright|license|@preserve|SPDX-|©/i.test(part);
  return lines.map((line, i) => {
    if (i >= first && i <= last) return line;
    if (!preserve && /^ *\/\/ /.test(line)) return "";
    line = line.replace(/^ +/, "");
    // A slash may begin a comment or regular expression. Skip escapes too,
    // so any remaining string is a single, plainly delimited token.
    if (preserve || /[\\/]/.test(line)) return line;
    return line.split(/("[^"]*"|'[^']*')/).map((chunk, index) => {
      if (index % 2) return chunk;
      // Punctuation separates tokens. Keep gaps between operators, e.g. x + +y.
      return chunk.replace(/ *([,:;()[\]{}]) */g, "$1")
        .replace(/(?<=[\w$]) +(?=[=<>+&|?!*-])|(?<=[=<>+&|?!*-]) +(?=[\w$])/g, "");
    }).join("");
  }).join("\n");
}
