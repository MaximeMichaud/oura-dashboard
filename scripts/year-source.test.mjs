import assert from "node:assert/strict";
import { test } from "node:test";
import { Script } from "node:vm";
import { inlineModule } from "./year-source.mjs";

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
