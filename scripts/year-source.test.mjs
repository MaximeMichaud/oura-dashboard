import assert from "node:assert/strict";
import { test } from "node:test";
import { Script } from "node:vm";
import { inlineModule, inlineStyle, inlineTemplate } from "./year-source.mjs";

function compare(lines) {
  const source = lines.join("\n");
  const compact = inlineModule(source);
  assert.equal(compact.split("\n").length, lines.length);
  const run = js => new Script(js).runInNewContext();
  assert.equal(run(compact), run(source));
  return compact.split("\n");
}

test("inlining leaves both languages and punctuation inside strings intact", () => {
  const lines = [
    "  // The script keeps this line number.",
    '  const fr = "L’heure ( locale ) : 23 h 40, puis minuit";',
    "  const en = 'A (local), B = other, B - A. \"MIN + MAX\"';",
    "  const map = { fr, en };",
    "  JSON.stringify([map.fr, map.en]);",
  ];
  const result = compare(lines);
  assert.equal(result[0], "");
  assert.equal(result[3], "const map={fr,en};");
  assert.equal(inlineModule("export const answer = 5;"), "const answer=5;");
});

test("inlining preserves separate operators, keyword boundaries and automatic semicolons", () => {
  compare([
    "  let x = 8, y = 1, $delta = 5;",
    "  const a = x + +y - -y;",
    "  const b = x++ + ++y, c = x-- - --y;",
    "  const d = x-- > 1 ? .5 : $delta;",
    "  const half = (n) => n * .5;",
    "  function later() { return",
    "    1; }",
    "  JSON.stringify([x, y, a, b, c, d, half(x), typeof x, x in [x], later()]);",
  ]);
});

test("regexes, escaped quotes, nested templates, comments and continuations survive the build", () => {
  const lines = [
    '  const quote = "a \\" ( , ) + 2";',
    "  const regex = /: [a-z] +[+*]/;",
    "  const label = `about ${[1].map(n => `${n} h`)}",
    "  // bedtime = 23:30",
    "     8 h ( 23:30 + 8 )`;",
    '  JSON.stringify([quote, label, regex.test(": x +")]);',
  ];
  assert.deepEqual(compare(lines).slice(2, 5), lines.slice(2, 5));
  const escaped = ['const name = "A\\', "  // 2 + 2\\", ' + B";', "name;"];
  assert.deepEqual(compare(escaped), escaped);
  const comments = compare(["/* MIT License", "  // keep this", "*/", "42;"]);
  assert.equal(comments[1], "// keep this");
});

test("inline styles keep CSS values, selector boundaries, comments and line numbers", () => {
  const source = [
    '  .entry :is(a, button):hover { padding: 1em 2em; width: calc(100% - 3em); }',
    '    --label: { punctuation; keep: spaces; };',
    '    content: " {} ; , :   ";',
    '    /* a {',
    '      display: flex; }',
    '    */',
    '  color: var(--accent, #00b);',
  ];
  const result = inlineStyle(source.join("\n")).split("\n");
  assert.deepEqual(result, [
    ".entry :is(a,button):hover{padding:1em 2em;width:calc(100% - 3em)}",
    source[1].trimStart(), source[2].trimStart(), ...source.slice(3, 6),
    "color:var(--accent, #00b);",
  ]);
  for (const css of [
    '  content: "A\\\n    B";',
    "  --palette: red,\n    blue;",
    "  background: url(data:x,y);",
  ]) assert.equal(inlineStyle(css), css);
});

test("only the final separator before a closing brace can go", () => {
  const input = [
    ".tags {", "  margin: 0; padding: 1rem;", "}",
    ".code { content: ';}'; }", ".note { --test: 1; }",
    "/* .raw { color: red; } */",
    ".lines { color: red;", "  display: grid; }",
  ];
  assert.deepEqual(inlineStyle(input.join("\n")).split("\n"), [
    ".tags{", "margin:0;padding:1rem", "}",
    ...input.slice(3, 6),
    ".lines{color:red;", "display:grid}",
  ]);
});

test("compact around quotes and division without rewriting strings, comments or regexes", () => {
  const lines = [
    '  const label = "A / B";',
    "  const fmt = ' a + + b / c ';",
    '  const ratio = (8 + 2) / 4;',
    '  const text = label + " = " + ratio;',
    '  const regex = /a : b + c/;',
    '  const quoted = /"a + b"/.source;',
    '  const both = ratio / / A + B /.test(" A  B ");',
    '  const box = 12; // keep this comment',
    '  JSON.stringify([fmt, text, both, box, quoted, regex.source]);',
  ];
  const compact = compare(lines);
  assert.equal(compact[0], 'const label="A / B";');
  assert.equal(compact[1], "const fmt=' a + + b / c ';");
  assert.equal(compact[2], "const ratio=(8+2)/4;");
  assert.equal(compact[3], 'const text=label+" = "+ratio;');
  assert.deepEqual(compact.slice(4, 8), lines.slice(4, 8).map(s => s.trim()));
});

test("compact selector lists without changing a descendant or the spaces in a value", () => {
  const lines = [
    ".view, .report > .tool :is(a, button) { margin: 0 1em; }",
    "span { color: var(--text, rgb(30, 70, 90)); }",
    '  .copy::after { content: "a, b > c"; }',
    "  --spacing: 1px, 0;",
    "/* a, b > c */",
  ];
  assert.deepEqual(inlineStyle(lines.join("\n")).split("\n"), [
    ".view,.report>.tool :is(a,button){margin:0 1em}",
    "span{color:var(--text, rgb(30, 70, 90))}",
    lines[2].trimStart(), lines[3].trimStart(), lines[4],
  ]);
});

test("the offline template keeps labels, examples and spaces inside attributes intact", () => {
  const untouched = [
    '<button class="round close">A</button>',
    '<p title=\'<b class="note">\' class="two words"></p>',
    '<p data-fr=\' type="radio" id="item"\'></p>',
    '<template id="oura-year-data">example</template>',
    '<!-- role="button" id="item" -->',
    '<pre><b class="note">  Keep spaces</b></pre>',
    '<textarea>\n    <b class="note">A</b></textarea>',
    '<!-- <button class="go"> -->',
    '<script>const html = \'<p class="text">\'</script>',
    '<path class="edge"/>',
    '<div class="a&amp;b">',
    '<span class="">',
  ];
  for (const item of untouched) assert.equal(inlineTemplate(item), item);
  assert.equal(inlineTemplate('<button class="round close" id="more" type="button" aria-label="More tools">'),
    '<button class="round close" id=more type=button aria-label="More tools">');
  assert.equal(inlineTemplate('<p title=\'<b class="note">\' class="note"></p>'),
    '<p title=\'<b class="note">\' class=note></p>');
  assert.equal(inlineTemplate('<p class="hint" lang="en">A</p>\n   <svg aria-hidden="true"></svg>'),
    '<p class=hint lang="en">A</p>\n<svg aria-hidden=true></svg>');
});
