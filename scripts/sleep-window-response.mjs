import assert from "node:assert/strict";

// Resolving Grafana's time variables may issue and cancel several identical
// requests. Only a consecutive copy with the exact same SQL and bounds counts.
export async function phaseResponse(requests) {
  const last = requests.at(-1);
  assert.ok(last, "Missing phase timeline request");
  for (let i = requests.length - 1; i >= 0; i--) {
    const request = requests[i];
    if (request.postData() !== last.postData()) break;
    const response = await request.response();
    if (response) {
      if (!response.ok()) assert.fail(`Phase timeline returned HTTP ${response.status()}`);
      return response;
    }
    const error = request.failure()?.errorText;
    assert.equal(error, "net::ERR_ABORTED", `Phase timeline failed: ${error || "no response"}`);
  }
  assert.fail("No completed phase query for the final night and time range");
}
