// Rebuild the public link preview and the documentation images. Only generated fixtures
// enter the viewer. There is no option to open an owner's export or database.
import { strict as assert } from "node:assert";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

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
  .wrap{width:1064px} .top{height:0;border:0;position:relative;top:72px}
  nav, .intro .actions, .private, .apple-link, .feature, .formats, .more, footer{display:none}
  .brand{font-size:25px;gap:11px} .brand svg{width:38px;height:38px}
  .intro{grid-template-columns:48fr 52fr;height:630px;min-height:0;padding:0}
  .intro h1{font-size:108px;margin:0 0 32px}
  .intro-text{padding-top:58px}
  .lead{font-size:26px;max-width:470px;line-height:1.42}
  .cover{width:102%;margin:0 -2% 0 0}
 `,
  });
  await page.locator(".lead").evaluate((n) => {
    n.textContent = "Open your Oura Ring export. Compare nights across years. Works offline.";
  });
  await page.screenshot({ path: path("streamlit/year/preview.png") });
  await page.reload();
  await page.setViewportSize({ width: 1160, height: 1200 });
  await page.locator("#picker").setInputFiles({ name: "test.csv", mimeType: "text/csv", buffer: sample() });
  await page.locator("#results").waitFor();
  await page.locator("#matched").check();
  await page.mouse.move(0, 0);
  const clip = await page.evaluate(() => {
    const start = document.querySelector("#results").getBoundingClientRect().top;
    const end = document.querySelector(".months-section").getBoundingClientRect().bottom;
    return { x: 0, y: start, width: window.innerWidth, height: Math.ceil(end - start) + 32 };
  });
  await page.screenshot({ path: path("docs/images/sleep-year.png"), clip });
  await page.locator("#relations summary").click();
  await page.selectOption("#relation-x", "wake");
  await page.locator("#relation-score", { hasText: /Spearman/ }).waitFor();
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.activeElement.blur());
  await page.locator("#relations").evaluate((panel) => panel.scrollIntoView({ block: "center" }));
  const bounds = await page.locator("#relations").boundingBox();
  assert.ok(bounds.y >= 0 && bounds.y + bounds.height + 32 <= page.viewportSize().height);
  await page.screenshot({
    path: path("docs/images/sleep-correlations.png"),
    clip: { x: 0, y: Math.floor(bounds.y), width: 1160, height: Math.ceil(bounds.height) + 32 },
  });
} finally {
  await browser.close();
}

function sample() {
  let seed = 345;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stamp = (ts) => new Date(ts).toISOString().slice(0, 19) + "-05:00";
  const rows = [
    "day,type,total_sleep_duration,deep_sleep_duration,average_hrv,lowest_heart_rate,bedtime_start,bedtime_end",
  ];
  for (let i = 0; i < 731; i++) {
    const base = Date.UTC(2023, 0, 1 + i);
    const date = new Date(base);
    if (random() < 0.086 || (i > 496 && i < 511)) continue;
    const late = [6, 0].includes(date.getUTCDay());
    const minutes =
      369 + 45 * (i >= 365) + 25 * late + 100 * (random() - 0.5) + 36 * Math.sin(i * 0.028) + 50 * random();
    const sleep = Math.round(minutes * 60);
    const bed = base + Math.round(-48 + 45 * late + 120 * (random() - 0.5)) * 60000;
    rows.push(
      [
        date.toISOString().slice(0, 10),
        "long_sleep",
        sleep,
        Math.round((random() * 60 + 55) * 60),
        Math.round(35 + 26 * random()),
        Math.round(46 + 9 * random()),
        stamp(bed),
        stamp(bed + (sleep + 1620) * 1000),
      ].join(","),
    );
  }
  return Buffer.from(rows.join("\n"));
}
