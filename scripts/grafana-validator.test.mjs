import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const validator = fileURLToPath(new URL("./validate-dashboards.mjs", import.meta.url));

for (const seeded of [false, true]) {
  test("a failed dashboard leaves every other check running, " + (seeded ? "seeded" : "live"), async (t) => {
    let active = 0;
    let peak = 0;
    const requested = [];
    const server = createServer((req, res) => {
      active += 1;
      peak = Math.max(active, peak);
      const uid = req.url.split("/").at(-1);
      requested.push(uid);
      // Mix a thrown JSON error with two ordinary HTTP failures. None launches a browser.
      setTimeout(() => {
        active -= 1;
        res.writeHead({ broken: 200, absent: 404, offline: 503 }[uid]);
        res.end("missing dashboard");
      }, 150);
    });
    t.after(() => server.close());
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const env = { ...process.env, GRAFANA_URL: "http://127.0.0.1:" + server.address().port };
    const args = [validator, ...(seeded ? ["--seeded"] : []), "broken", "absent", "offline", "absent"];
    await assert.rejects(promisify(execFile)(process.execPath, args, { env, timeout: 30000 }), (error) => {
      assert.equal(error.code, 1);
      assert.match(error.stderr, /broken/);
      assert.match(error.stderr, /absent: dashboard API returned 404/);
      assert.match(error.stderr, /offline: dashboard API returned 503/);
      assert.match(error.stderr, /Dashboard validation failed with 3 issue/);
      return true;
    });
    assert.deepEqual(requested.sort(), ["absent", "broken", "offline"]);
    assert.equal(peak, seeded ? 2 : 1);
  });
}
