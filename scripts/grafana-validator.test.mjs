import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { phaseResponse } from "./sleep-window-response.mjs";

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

function query(body, outcome) {
  return {
    postData: () => body,
    failure: () => typeof outcome === "string" ? { errorText: outcome } : null,
    response: async () => typeof outcome === "string" ? null : outcome,
  };
}

test("an aborted duplicate can reuse the completed phase query for the same night and bounds", async () => {
  const valid = { ok: () => true };
  const canceled = query("night 1, 22:00-07:02", "net::ERR_ABORTED");
  const request = query("night 1, 22:00-07:02", valid);
  assert.equal(await phaseResponse([request, canceled, canceled]), valid);
  const fresh = { ok: () => true };
  assert.equal(await phaseResponse([request, canceled, query(request.postData(), fresh)]), fresh);
});

test("a canceled phase request cannot reuse another date, another range or a stale identical request", async () => {
  const valid = { ok: () => true };
  const canceled = query("night 1, 22:00-07:02", "net::ERR_ABORTED");
  await assert.rejects(phaseResponse([]), /Missing phase/);
  await assert.rejects(phaseResponse([canceled]), /No completed/);
  for (const other of ["night 2, 22:00-07:02", "night 1, 22:00-07:10"]) {
    await assert.rejects(phaseResponse([query(other, valid), canceled]), /No completed/);
    await assert.rejects(phaseResponse([query(canceled.postData(), valid), query(other, valid), canceled]), /No completed/);
  }
});

test("transport and HTTP failures still fail the check after a good response", async () => {
  const valid = query("same query", { ok: () => true });
  const failed = query(valid.postData(), "net::ERR_CONNECTION_FAILED");
  const unavailable = query(valid.postData(), { ok: () => false, status: () => 503 });
  await assert.rejects(phaseResponse([valid, failed]), /ERR_CONNECTION_FAILED/);
  await assert.rejects(phaseResponse([valid, unavailable]), /HTTP 503/);
});
