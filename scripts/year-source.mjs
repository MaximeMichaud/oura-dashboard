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
    // A comment or regex needs at least two slashes on a line here.
    // Skip escapes too, so quoted strings have unambiguous boundaries.
    if (preserve || /\\|\/.*\//.test(line)) return line;
    return line.split(/("[^"]*"|'[^']*')/).map((chunk, index) => {
      if (index % 2) return chunk;
      // Punctuation separates tokens. Keep gaps between operators, e.g. x + +y.
      return chunk.replace(/ *([,:;()[\]{}]) */g, "$1")
        .replace(/(?<=[\w$]) +(?=[=<>+&|?!*\/-])|(?<=[=<>+&|?!*\/-]) +(?=[\w$])/g, "")
        // At a chunk boundary the next token is a quote or a line break.
        .replace(/(?<=[=<>+&|?!*\/-]) +$|^ +(?=[=<>+&|?!*\/-])/g, "");
    }).join("");
  }).join("\n");
}

// Only tighten punctuation in the plain styles we ship. A backslash can
// continue a string across lines. Custom properties can contain arbitrary text.
export function inlineStyle(css) {
  if (/\\|\burl\(|--[\w-]+ *:[^;}\n]*\n/i.test(css)) return css;
  let comment = false;
  return css.split("\n").map((line, i, lines) => {
    if (line.includes("/*") || line.includes("*/")) {
      comment = line.lastIndexOf("/*") > line.lastIndexOf("*/");
      return line;
    }
    if (comment) return line;
    const part = line.trimStart();
    if (/["'@]|--[\w-]+ *:/.test(part)) return part;
    // Keep descendant selectors and spaces between tokens, including calc().
    return part.replace(/^[^{};]+(?=\{)/, selector => selector.replace(/, +| +> +/g, space => space.trim()))
      .replace(/ *\{ *| *\}|; +/g, space => space.trim())
      .replace(/((?:^|[;{])-?[a-z][a-z-]*:) +/g, "$1")
      // The closing brace ends the declaration, even on the next line.
      .replace(/;(?=})/g, "")
      .replace(/;$/, /^ *}/.test(lines[i + 1]) ? "" : ";");
  }).join("\n");
}

// Compact the static template before inserting the script and styles.
// Keep raw text, examples, comments and quoted values inside tags intact.
// In HTML a single word or identifier can be used without quotes.
export function inlineTemplate(source) {
  return source.replace(
    /<!--[\s\S]*?-->|<(pre|code|textarea|script|style|title|listing|xmp)\b[^>]*>[\s\S]*?<\/\1\s*>|(?<=>)\n +(?=<)|<[a-z][\w-]*(?:[^'"<>]|"[^"]*"|'[^']*')*>/gi,
    (part, raw) => {
      if (raw) return part;
      if (part.startsWith("\n")) return "\n";
      if (!/^<[a-z]/i.test(part) || /^<template\b/i.test(part)) return part;
      // Consume other quoted strings whole. Attribute-like text in a
      // translation, an example or an accessibility label is literal.
      return part.replace(
        /"[^"]*"|'[^']*'| ((?:id|class|role|type|value|scope|autocomplete|tabindex|aria-[\w-]+)=)"([\w-]+)"(?=[ >])/gi,
        (whole, name, value) => name ? " " + name + value : whole,
      );
    },
  );
}
