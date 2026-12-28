// Rebuild the public link preview and the documentation images. Only generated fixtures
// enter the viewer. There is no option to open an owner's export or database.
import { strict as assert } from "node:assert";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { screenshotExample } from "./year-fixtures.mjs";

const { through, year, count, previousCount, paired, buffer } = screenshotExample(process.argv.slice(2));

const path = (name) => fileURLToPath(new URL("../" + name, import.meta.url));
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({
    offline: true,
    locale: "en-US",
    timezoneId: "America/Toronto",
    viewport: { width: 1200, height: 630 },
  });
  await page.goto(new URL("../streamlit/year/index.html", import.meta.url).href);
  assert.equal(await page.isVisible("#welcome"), true);
  assert.equal(await page.locator("template").count(), 0);

  // Give the link card a title and a short description readable when scaled down.
  await page.addStyleTag({
    content: `
  .wrap{width:1064px} .top{min-height:0;height:0;flex-wrap:nowrap;border:0;position:relative;top:72px}
  nav, .intro .actions, .private, .apple-link, .feature, .formats, .daily-option, .more, #to-sheet, footer{display:none}
  .brand{font-size:25px;gap:11px} .brand svg{width:38px;height:38px}
  .intro{grid-template-columns:48fr 52fr;height:630px;min-height:0;padding:0}
  .intro h1{font-size:108px;margin:0 0 32px}
  .intro-text{padding-top:58px}
  .lead{font-size:26px;max-width:470px;line-height:1.42}
  .cover{width:102%;margin:0 -2% 0 0}
 `,
  });
  await page.locator("#start-year .lead").evaluate((n) => {
    n.textContent = "Open your Oura Ring export. Compare nights across years. Works offline.";
  });
  await page.screenshot({ path: path("streamlit/year/preview.png") });
  await page.reload();
  await page.setViewportSize({ width: 1160, height: 1200 });
  await page.locator("#picker").setInputFiles({ name: "test.csv", mimeType: "text/csv", buffer });
  await page.locator("#results").waitFor();
  assert.equal(await page.inputValue("#year"), String(year));
  assert.equal(await page.textContent("#file-count"), (previousCount + count) + " nights in this file");
  assert.equal(await page.textContent("#other-year"), "View " + (year - 1) + " · " + previousCount + " nights");
  if (paired >= 5) {
    assert.equal(await page.inputValue("#baseline"), String(year - 1));
    assert.ok(await page.isChecked("#matched"));
    assert.deepEqual(await page.locator("#periods small").allTextContents(), Array(2).fill(paired + " nights"));
  }
  console.log("Latest night", through, "· nights", count, "· paired dates", paired);
  await page.mouse.move(0, 0);
  const clip = await page.evaluate(() => {
    const start = document.querySelector("#results").getBoundingClientRect().top;
    const end = Math.max(
      document.querySelector(".months-section").getBoundingClientRect().bottom,
      document.querySelector("#selected").getBoundingClientRect().bottom,
    );
    return { x: 0, y: start, width: window.innerWidth, height: Math.ceil(end - start) + 32 };
  });
  assert.ok(clip.y >= 0 && clip.y + clip.height <= page.viewportSize().height);
  await page.screenshot({ path: path("docs/images/sleep-year.png"), clip });
  await page.locator("#relations summary").click();
  await page.selectOption("#relation-x", "wake");
  await page.locator("#relation-count", { hasText: count + " of " + count + " night" }).waitFor();
  if (count >= 14) await page.locator("#relation-score", { hasText: /Spearman/ }).waitFor();
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.activeElement.blur());
  await page.locator("#relations").evaluate((panel) => panel.scrollIntoView({ block: "center" }));
  const bounds = await page.locator("#relations").boundingBox();
  assert.ok(bounds.y >= 0 && bounds.y + bounds.height + 32 <= page.viewportSize().height);
  await page.screenshot({
    path: path("docs/images/sleep-correlations.png"),
    clip: { x: 0, y: Math.floor(bounds.y), width: 1160, height: Math.ceil(bounds.height) + 32 },
  });

  await page.click("#export");
  await page.click("#save-log");
  // Show two weeks from the same synthetic history, in each guide's language.
  for (const suffix of ["", "-fr"]) {
    if (suffix) {
      await page.click("#log-dialog .close");
      await page.click("#language");
      await page.click("#export");
      await page.click("#save-log");
    }
    await page.fill("#log-start", new Date(Date.parse(through) - 13 * 86400000).toISOString().slice(0, 10));
    await page.fill("#log-end", through);
    await page.check("#log-hours");
    await page.check("#log-heart");
    assert.equal(await page.locator("#log-page tbody tr").count(), 14);
    await page.mouse.move(0, 0);
    await page.locator("#log-page").screenshot({ path: path("docs/images/sleep-log" + suffix + ".png") });
  }
} finally {
  await browser.close();
}
