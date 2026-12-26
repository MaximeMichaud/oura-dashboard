// Run against an unconfigured Streamlit container. Never authorize a real account in this test.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";

const baseUrl = process.env.STREAMLIT_URL || "http://localhost:8503";
const chrome = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || "/opt/google/chrome/chrome";

test("an unconfigured installation asks for Oura access and never displays sample readings", async (t) => {
  const browser = await chromium.launch({ headless: true, executablePath: existsSync(chrome) ? chrome : undefined });
  t.after(() => browser.close());
  for (const [route, width] of [["", 1440], ["Sleep", 390], ["Overview", 390]]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const main = page.getByTestId("stMain");
    await page.goto(`${baseUrl}/${route}`);
    await main.getByRole("heading", { name: "Connect your Oura Ring", exact: true }).waitFor();
    await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
    assert.equal(await page.getByTestId("stException").count(), 0);
    assert.doesNotMatch(await main.innerText(), /synthetic|sample data|demo mode|latest night/i);
    await main.locator("code").filter({ hasText: "http://localhost:8765/callback" }).waitFor();
    assert.equal(await page.locator(".js-plotly-plot, [data-testid=stMetric], .oura-night").count(), 0);
    assert.equal(await main.locator('a[href="https://cloud.ouraring.com/oauth/applications"]').count(), 1);
    const client = main.getByRole("textbox", { name: "Client ID", exact: true });
    await client.fill("local-test-client");
    await client.press("Enter");
    await main.getByRole("button", { name: "Connect with OAuth" }).waitFor();
    if (route === "") {
      const authorize = main.getByRole("link", { name: "Authorize in Oura" });
      const url = await authorize.getAttribute("href");
      assert.equal(new URL(url).searchParams.get("client_id"), "local-test-client");
      await page.getByTestId("stSidebarNav").getByText("Sleep", { exact: true }).click();
      await page.waitForURL("**/Sleep*");
      await page.locator('[data-testid="stApp"][data-test-script-state="notRunning"]').waitFor();
      await main.getByRole("button", { name: "Connect with OAuth" }).waitFor();
      assert.equal(await client.inputValue(), "local-test-client");
      assert.equal(await authorize.getAttribute("href"), url);
    }
    assert.equal(await page.locator(".js-plotly-plot").count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2), false);
    await page.close();
  }
});
