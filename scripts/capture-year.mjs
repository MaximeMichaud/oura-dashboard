// Rebuild the public link preview and the documentation images. Only generated fixtures
// enter the viewer. There is no option to open an owner's export or database.
import { strict as assert } from "node:assert";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { comparisonExample, ouraZip, overnightExample, screenshotExample, stageMapExample } from "./year-fixtures.mjs";

const { through, year, count, previousCount, paired, buffer } = screenshotExample(process.argv.slice(2));

const path = (name) => fileURLToPath(new URL("../" + name, import.meta.url));
// Keep the linked previews small, using the same canvas as Save PNG.
async function preview(page, name) {
  const png = await page.locator("#print").evaluate((poster) => {
    const thumbnail = document.createElement("canvas");
    thumbnail.width = 440;
    thumbnail.height = 550;
    const ctx = thumbnail.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(poster, 0, 0, thumbnail.width, thumbnail.height);
    return thumbnail.toDataURL("image/png").split(",")[1];
  });
  await writeFile(path("docs/images/card-" + name + ".png"), png, "base64");
}

const browser = await chromium.launch({ headless: true });
try {
  const settings = { offline: true, locale: "en-US", timezoneId: "America/Toronto" };
  const page = await browser.newPage({ ...settings, viewport: { width: 1200, height: 630 } });
  await page.goto(new URL("../streamlit/year/index.html", import.meta.url).href);
  assert.equal(await page.isVisible("#welcome"), true);
  assert.equal(await page.locator("template").count(), 0);

  // Give the link card a title and a short description readable when scaled down.
  await page.addStyleTag({
    content: `
  .wrap{width:1064px} .top{min-height:0;height:0;flex-wrap:nowrap;border:0;position:relative;top:72px}
  nav, .intro .actions, .private, .file-options, .apple-link, .feature, .formats, .daily-option, .more, #to-sheet, footer{display:none}
  .brand{font-size:25px;gap:11px} .brand svg{width:38px;height:38px}
  .intro{grid-template-columns:48fr 52fr;height:630px;min-height:0;padding:0}
  .intro h1{font-size:108px;margin:0 0 32px}
  .intro-text{padding-top:58px}
  .lead{font-size:40px;max-width:488px;line-height:1.23;text-wrap:balance}
  .cover{width:102%;margin:0 -2% 0 0}
 `,
  });
  await page.locator("#start-year .lead").evaluate((n) => {
    n.textContent = "Enter one night by hand or open your Oura ZIP.";
  });
  assert.equal(await page.locator(".intro-text :is(button, a, input):visible").count(), 0);
  await page.screenshot({ path: path("streamlit/year/preview.png") });
  await page.reload();
  // Leave room for the weekly breakdown and the full marked-night comparison in both languages.
  await page.setViewportSize({ width: 1160, height: 1800 });
  async function openNights(view) {
    await view.locator("#picker").setInputFiles({ name: "test.csv", mimeType: "text/csv", buffer });
    await view.locator("#results").waitFor();
    assert.equal(await view.inputValue("#year"), String(year));
    assert.equal(await view.textContent("#file-count"), (previousCount + count) + " nights in this file");
    assert.equal(await view.textContent("#other-year"), "View " + (year - 1) + " · " + previousCount + " nights");
    if (paired >= 5) {
      assert.equal(await view.inputValue("#baseline"), String(year - 1));
      assert.ok(await view.isChecked("#matched"));
      assert.deepEqual(await view.locator("#periods small").allTextContents(), Array(2).fill(paired + " nights"));
    }
  }
  await openNights(page);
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
  // Keep the ring readable in narrow README columns. The desktop image includes the paired medians.
  const phone = await browser.newPage({
    ...settings, viewport: { width: 390, height: 930 }, deviceScaleFactor: 2,
  });
  await phone.goto(new URL("../streamlit/year/index.html", import.meta.url).href);
  await openNights(phone);
  const mobileClip = await phone.evaluate(() => {
    const ring = document.querySelector("#dial").getBoundingClientRect();
    const margin = (innerWidth - ring.width) / 2;
    return { x: 0, y: Math.floor(ring.top - margin), width: innerWidth, height: Math.ceil(ring.height + 2 * margin) };
  });
  assert.ok(mobileClip.y >= 0 && mobileClip.y + mobileClip.height <= phone.viewportSize().height);
  await phone.screenshot({ path: path("docs/images/sleep-year-mobile.png"), clip: mobileClip });
  await phone.close();

  for (const suffix of ["", "-fr"]) {
    if (suffix) await page.click("#language");
    await page.locator("#trends > summary").click();
    await page.locator("#trend-first").fill(year + "-01-01");
    await page.selectOption("#trend-unit", "week");
    await page.selectOption("#trend-second", "hrv");
    await page.locator("#trend-position").press("End");
    await page.locator("#trend-position").press("ArrowLeft");
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement.blur());
    const labels = await page.locator("#trend-charts h3").allTextContents();
    assert.deepEqual(labels, suffix ? ["Médiane · Sommeil", "Médiane · VFC"] : ["Median · Time asleep", "Median · HRV"]);
    await page.locator("#trends").screenshot({ path: path("docs/images/sleep-trends" + suffix + ".png") });
    await page.locator("#trends > summary").click();
    await page.locator("#totals > summary").click();
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement.blur());
    await page.locator("#totals").screenshot({ path: path("docs/images/sleep-totals" + suffix + ".png") });
    await page.locator("#totals > summary").click();
    await page.locator("#calendar > summary").click();
    await page.locator("#calendar-grid button").last().waitFor();
    await page.click("#calendar-poster");
    const [image] = await Promise.all([page.waitForEvent("download"), page.click("#save-poster")]);
    assert.equal(image.suggestedFilename(), `oura-sleep-calendar-${year}.png`);
    await image.saveAs(path("docs/images/sleep-calendar" + suffix + ".png"));
    if (!suffix) await preview(page, "calendar");
    await page.click("#poster-dialog .close");
    await page.locator("#calendar > summary").click();

    await page.locator("#timing > summary").click();
    await page.click("#timing-poster");
    const [clock] = await Promise.all([page.waitForEvent("download"), page.click("#save-poster")]);
    assert.equal(clock.suggestedFilename(), `oura-sleep-clock-${year}.png`);
    await clock.saveAs(path("docs/images/sleep-clock" + suffix + ".png"));
    if (!suffix) await preview(page, "clock");
    await page.click("#poster-dialog .close");
    await page.locator("#timing > summary").click();
    await page.click("#choose-periods");
    assert.equal(await page.inputValue("#b-end"), through);
    assert.ok(await page.isVisible('#ranges-table tr[data-measure="sleep"]'));
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement.blur());
    const dialog = page.locator("#ranges-dialog");
    assert.ok(await dialog.evaluate((d) => d.clientHeight === d.scrollHeight));
    await dialog.screenshot({ path: path("docs/images/compare-periods" + suffix + ".png") });
    await page.click("#ranges-marks");
    await page.click("#mark-stretch");
    for (const offset of [23, 20, 7, 6, 2]) {
      const day = new Date(Date.parse(through) - offset * 86400000).toISOString().slice(0, 10);
      await page.selectOption("#mark-month", day.slice(0, 7));
      await page.click('#mark-days button[data-day="' + day + '"]');
    }
    assert.ok(await dialog.evaluate((d) => d.clientHeight === d.scrollHeight));
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement.blur());
    assert.ok(await page.isVisible("#mark-sheet"));
    await dialog.screenshot({ path: path("docs/images/marked-nights" + suffix + ".png") });
    await page.click("#mark-clear");
    await page.click("#ranges-back");
    await page.click("#ranges-dialog .close");
  }
  await page.click("#language");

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

  await page.reload();
  await page.mouse.move(0, 0);
  await page.click("#apple-start");
  await page.locator("#apple-file").setInputFiles({
    name: "export.xml", mimeType: "text/xml", buffer: comparisonExample(through),
  });
  await page.selectOption("#apple-second", "1");
  await page.click("#apple-show");
  await page.waitForSelector("#source-rows tr");
  if (await page.locator('#source-period option[value="all"]').count())
    await page.selectOption("#source-period", "all");
  await page.selectOption("#source-measure", "deep");
  assert.deepEqual(await page.locator("#source-balance b").allTextContents(), ["4", "1", "7"]);
  assert.deepEqual(await page.locator("#source-stats b").allTextContents(), ["+6 min", "10 min 30 s"]);
  for (const suffix of ["", "-fr"]) {
    if (suffix) await page.click("#language");
    await page.mouse.move(0, 0);
    await page.locator("#source-plot canvas").press("End");
    await page.evaluate(() => {
      document.activeElement.blur();
      document.querySelector("#source-title").scrollIntoView();
    });
    const plot = await page.locator("#source-plot").boundingBox();
    assert.ok(plot.y > 0 && plot.y + plot.height + 14 < page.viewportSize().height);
    await page.screenshot({
      path: path("docs/images/compare-deep" + suffix + ".png"),
      clip: { x: 0, y: 0, width: 1160, height: Math.ceil(plot.y + plot.height) + 14 },
    });
  }

  // Include the stage export controls and the privacy note below all 14 nights.
  await page.setViewportSize({ width: 1080, height: 1280 });
  for (const suffix of ["", "-fr"]) {
    const lang = suffix ? "fr" : "en";
    await page.goto(new URL("../streamlit/year/index.html?lang=" + lang + "#overnight", import.meta.url).href);
    const previous = new Date(Date.parse(through) - 86400000).toISOString().slice(0, 10);
    const first = overnightExample(previous).toString().trimEnd();
    const last = overnightExample(through).toString().split("\n")[1];
    await page.locator("#picker").setInputFiles({
      name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(first + "\n" + last + "\n"),
    });
    await page.waitForSelector("#trace-dialog[open]");
    assert.ok(await page.isEnabled("#trace-earlier"));
    assert.ok(await page.isDisabled("#trace-later"));
    await page.locator("#trace-extremes button").last().click();
    assert.equal(await page.textContent("#trace-time"), "02:25:00");
    assert.equal(await page.textContent("#trace-value"), "82 bpm");
    assert.equal(await page.textContent("#trace-phase"), suffix ? "Éveil" : "Awake");
    await page.setViewportSize({ width: 1080, height: 1880 });
    await page.click("#trace-near summary");
    await page.fill("#near-time", "02:25");
    await page.click("#near-go");
    assert.deepEqual(await page.locator(".near-exact b").allTextContents(), ["82 bpm", "52 ms"]);
    assert.deepEqual(await page.locator(".near-series button b").allTextContents(),
      ["64 bpm", "82 bpm", "51 bpm", "51 ms", "52 ms", "53 ms"]);
    await page.mouse.move(0, 0);
    const dialog = page.locator("#trace-dialog");
    assert.ok(await dialog.evaluate((box) => box.clientHeight >= box.scrollHeight));
    assert.ok(await page.isVisible("#trace-range summary"));
    const displayed = new Date(through).toLocaleDateString(suffix ? "fr-CA" : "en-US", {
      year: "numeric", month: "short", day: "numeric", timeZone: "UTC",
    });
    assert.equal(await page.textContent("#trace-heading"), displayed);
    await dialog.screenshot({ path: path("docs/images/overnight" + suffix + ".png") });
    await page.setViewportSize({ width: 1080, height: 1280 });

    // Visiting the same fragment keeps the previously opened file.
    await page.reload();
    await page.locator("#picker").setInputFiles({
      name: "sleepmodel.csv", mimeType: "text/csv", buffer: stageMapExample(through),
    });
    await page.click("#trace-map");
    await page.locator("#map-slider").fill("7200");
    assert.deepEqual(await page.locator("#map-counts span").allTextContents(), suffix
      ? ["Profond 1", "Léger 5", "Paradoxal 6", "Éveil 0"] : ["Deep 1", "Light 5", "REM 6", "Awake 0"]);
    assert.equal(await page.locator("#map-list .map-grid").count(), 14);
    assert.equal(await page.locator("#map-list button:enabled").count(), 12);
    await page.evaluate(() => document.activeElement.blur());
    await page.mouse.move(0, 0);
    const map = page.locator("#map-dialog");
    assert.ok(await map.evaluate((box) => box.clientHeight >= box.scrollHeight));
    await map.screenshot({ path: path("docs/images/overnight-stages" + suffix + ".png") });

    await page.keyboard.press("Escape");
    await page.locator("#trends > summary").click();
    await page.click("#trend-bed-pair");
    assert.equal(await page.locator("#trend-charts canvas").count(), 1);
    assert.match(await page.innerText("#trend-overlap"), /\b13\b/);
    await page.locator("#trend-position").fill("5");
    await page.mouse.move(0, 0);
    await page.evaluate(() => document.activeElement.blur());
    await page.locator("#trend-view").screenshot({ path: path("docs/images/time-in-bed" + suffix + ".png") });
  }

  // Use only the screenshot month. Missing days stay blank and no fixture
  // enters a downloaded report or the empty viewer.
  const month = through.slice(0, 7);
  const scoreFiles = ["dailysleep", "dailyreadiness", "dailyactivity"].map((file, i) => {
    const rows = ["day;score"];
    for (let d = 1; d <= Number(through.slice(8)); d++) {
      if (d === 9 || (d === 18 && i === 2)) continue;
      const score = 71 + (d * (5 + i) + 3 * d * d + i) % 24;
      rows.push([month + "-" + String(d).padStart(2, "0"), score].join(";"));
    }
    return { name: file + ".csv", mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) };
  });
  for (const suffix of ["", "-fr"]) {
    const view = await browser.newPage({ ...settings, viewport: { width: 660, height: 1900 } });
    const lang = suffix ? "fr" : "en";
    await view.goto(new URL("../streamlit/year/index.html?lang=" + lang + "#crowns", import.meta.url).href);
    await view.locator("#crowns-picker").setInputFiles(scoreFiles);
    const box = view.locator("#crowns-calendar");
    await box.locator("summary").press("Enter");
    assert.equal(await view.inputValue("#crowns-year"), String(year));
    assert.equal(await view.inputValue("#crowns-month"), String(Number(month.slice(5))));
    assert.equal(await view.locator("#crowns-grid [aria-pressed=true] time").getAttribute("datetime"),
      through.endsWith("-09") ? month + "-08" : through);
    await view.evaluate(() => document.activeElement.blur());
    await view.mouse.move(0, 0);
    await box.screenshot({ path: path("docs/images/score-calendar" + suffix + ".png") });
    await view.close();
  }

  // A separate activity-only file shows that step counts need no sleep sessions.
  const activity = ["day;steps;non_wear_time"];
  let totalSteps = 0;
  const firstDay = Date.parse(year + "-01-01");
  for (let date = firstDay, i = 0; date <= Date.parse(through); date += 86400000, i++) {
    const day = new Date(date);
    if (i % 23 === 8 || day.getUTCMonth() === 3) continue;
    const base = 6600 + 1800 * Math.sin((i - 70) / 57);
    const steps = Math.round(base + (i * 6343 % 3200) + (day.getUTCDay() === 6 ? 2100 : 0));
    totalSteps += steps;
    activity.push([day.toISOString().slice(0, 10), steps, 1000].join(";"));
  }
  for (const suffix of ["", "-fr"]) {
    const view = await browser.newPage({ ...settings, viewport: { width: 900, height: 1440 } });
    await view.goto(new URL("../streamlit/year/index.html?lang=" + (suffix ? "fr" : "en") + "#step-totals", import.meta.url).href);
    await view.locator("#steps-picker").setInputFiles({
      name: "dailyactivity.csv", mimeType: "text/csv", buffer: Buffer.from(activity.join("\n")),
    });
    await view.waitForSelector("#steps-data");
    assert.equal(await view.inputValue("#steps-year"), String(year));
    assert.equal(await view.locator("#steps-months tbody tr").count(), 12);
    const shown = await view.innerText("#steps-summary strong");
    assert.equal(Number(shown.replace(/\D/g, "")), totalSteps);
    const dialog = view.locator("#steps-dialog");
    assert.ok(await dialog.evaluate(d => d.clientHeight >= d.scrollHeight));
    await view.evaluate(() => document.activeElement.blur());
    await view.mouse.move(0, 0);
    assert.ok(await view.isVisible("#steps-weeks summary"));
    await dialog.screenshot({ path: path("docs/images/step-totals" + suffix + ".png") });
    await view.click("#steps-poster");
    assert.equal(await view.inputValue("#poster-period"), String(year));
    const [card] = await Promise.all([view.waitForEvent("download"), view.click("#save-poster")]);
    assert.equal(card.suggestedFilename(), `oura-steps-${year}.png`);
    await card.saveAs(path("docs/images/step-card" + suffix + ".png"));
    if (!suffix) await preview(view, "steps");
    await view.close();
  }

  // Use the same nights and step readings as the other published cards.
  // Only dates in both sets get three scores.
  const nights = new Set(buffer.toString().split("\n").slice(1).map(row => row.slice(0, 10)));
  const scores = ["day;score"];
  const ready = ["day;score"];
  const movement = ["day;steps;non_wear_time;score"];
  let crowns = 0, shared = 0;
  for (const [i, row] of activity.slice(1).entries()) {
    const day = row.slice(0, 10);
    const points = [72 + i * 7 % 24, 75 + i * 5 % 22, 73 + i * 13 % 25];
    movement.push(row + ";" + points[2]);
    if (!nights.has(day)) continue;
    shared++;
    if (points.every(n => n >= 85)) crowns++;
    scores.push(day + ";" + points[0]);
    ready.push(day + ";" + points[1]);
  }
  const zip = ouraZip({
    "sleepmodel.csv": buffer.toString(), "dailyactivity.csv": movement.join("\n"),
    "dailysleep.csv": scores.join("\n"), "dailyreadiness.csv": ready.join("\n"),
  });
  for (const suffix of ["", "-fr"]) {
    const view = await browser.newPage(settings);
    const lang = suffix ? "fr" : "en";
    await view.goto(new URL("../streamlit/year/index.html?lang=" + lang + "#daily-csv", import.meta.url).href);
    await view.check("#days-sleep");
    await view.setInputFiles("#days-picker", zip);
    await view.selectOption("#days-month", String(year));
    await view.click("#days-poster");
    const warning = (await view.innerText("#poster-warning")).replace(/[\s,]/g, "");
    for (const value of [count + "/", totalSteps, crowns + "·" + shared + "/"])
      assert.ok(warning.includes(value), warning);
    await preview(view, "daily" + suffix);
    await view.close();
  }
} finally {
  await browser.close();
}
