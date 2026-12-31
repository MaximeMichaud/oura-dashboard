import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";
import { overnightExample, ouraZip } from "./year-fixtures.mjs";
import { publicCodes } from "../web/year/public-codes.mjs";

const dir = new URL("../streamlit/year/", import.meta.url);
const site = "https://maximemichaud.github.io/oura-dashboard/";
const paths = ["oura-export/", "fr/export-oura/", "oura-vs-apple-watch/", "fr/oura-et-apple-watch/", "oura-on-the-web/", "fr/oura-sur-ordinateur/",
  "oura-without-subscription/", "fr/oura-sans-abonnement/", "oura-year-in-review/", "fr/bilan-annuel-oura/",
  "oura-sleep-stages/", "fr/phases-sommeil-oura/", "oura-steps/", "fr/pas-oura/", "oura-vs-garmin/", "fr/oura-et-garmin/",
  "apple-health-sleep-csv/", "fr/sommeil-apple-sante-csv/", "oura-sleep-goal/", "fr/objectif-sommeil-oura/",
  "oura-heart-rate-csv/", "fr/frequence-cardiaque-oura-csv/", "oura-tags/", "fr/tags-oura/",
  "self-host-oura-dashboard/", "fr/heberger-oura-dashboard/", "oura-export-files/", "fr/fichiers-export-oura/"];

test("the welcome page links directly to every guide in the delivered HTML", async () => {
  const html = await readFile(new URL("index.html", dir), "utf8");
  const welcome = html.split(/<section id=(?:"welcome"|welcome)>/)[1].split(/<section id=(?:"results"|results) /)[0];
  const hrefs = [...welcome.matchAll(/<a [^>]*data-guide="[^"]+"[^>]*>/g)].map(([tag]) =>
    tag.match(/ href="([^"]+)"/)?.[1]);
  assert.deepEqual(new Set(hrefs), new Set(paths.filter(p => !p.startsWith("fr/")).map(p => site + p)));
});

test("all guides are reachable through same-language links without JavaScript or private parameters", async () => {
  const routes = new Map();
  for (const path of paths) {
    const html = await readFile(new URL(path + "index.html", dir), "utf8");
    const nav = html.match(/<nav class="related" aria-labelledby="related-title">([^]*?)<\/nav>/)?.[1];
    assert.ok(nav, path);
    const links = [...nav.matchAll(/<a href="([^"]+)">([^<]+)/g)];
    const destinations = new Set();
    for (const [, href, label] of links) {
      assert.ok(label.trim().length > 10);
      const url = new URL(href, site + path);
      const target = paths.find(p => site + p === url.href);
      assert.ok(target && target !== path, path + " " + url.href);
      assert.equal(path.startsWith("fr/"), target.startsWith("fr/"));
      destinations.add(target);
    }
    assert.equal(destinations.size, 2);
    routes.set(path, destinations);
  }
  for (const path of paths) {
    const seen = new Set([path]);
    for (const guide of seen) for (const next of routes.get(guide)) seen.add(next);
    assert.equal(seen.size, paths.length / 2, path);
  }
});

test("each canonical page has its own public preview and appears once in the sitemap", async () => {
  const xml = await readFile(new URL("sitemap.xml", dir), "utf8");
  const pages = ["", ...paths];
  assert.deepEqual([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort(), pages.map((p) => site + p).sort());
  const seen = new Set();
  for (const path of pages) {
    const html = await readFile(new URL(path + "index.html", dir), "utf8");
    assert.ok(html.includes('<link rel="canonical" href="' + site + path + '">'));
    // Link preview crawlers read the initial HTML, before any navigation or language switch.
    const fr = path.startsWith("fr/");
    const head = html.slice(0, html.indexOf("</head>"));
    assert.ok(Buffer.byteLength(html) < 1_000_000, path || "offline viewer");
    // Only guides have a dedicated public page. The viewer also becomes a private report.
    const rules = [...head.matchAll(/<meta name="robots" content="([^"]+)">/g)].map(m => m[1]);
    assert.deepEqual(rules, path ? ["max-image-preview:large"] : [], path);
    assert.ok(head.includes('<meta property="og:site_name" content="Oura Dashboard">'));
    assert.ok(head.includes('<meta property="og:locale" content="' + (fr ? "fr_CA" : "en_US") + '">'));
    if (path) assert.ok(head.includes('<meta property="og:locale:alternate" content="' + (fr ? "en_US" : "fr_CA") + '">'));
    assert.ok(head.includes('<meta property="og:image:type" content="image/png">'));
    const description = head.match(/property="og:description" content="([^"]+)"/)[1].slice(0, 80);
    if (!path) {
      assert.match(head, /property="og:title" content="Your year in sleep"/);
      assert.match(description, /one night.*Oura ZIP.*device/i);
    }
    if (path === "oura-sleep-goal/") assert.match(description, /no file/i);
    if (path === "fr/objectif-sommeil-oura/") assert.match(description, /sans fichier/i);
    assert.ok(html.includes('<meta property="og:url" content="' + site + path + '">'));
    assert.ok(html.includes('<meta property="og:image" content="' + site + path + 'preview.png">'));
    assert.match(html, /property="og:image:alt" content="[^"]+Oura[^"]*"/);
    assert.match(html, /name="twitter:card" content="summary_large_image"/);
    const file = await readFile(new URL(path + "preview.png", dir));
    assert.equal(file.toString("hex", 0, 8), "89504e470d0a1a0a");
    assert.equal(file.readUInt32BE(16), 1200);
    assert.equal(file.readUInt32BE(20), 630);
    assert.ok(html.includes('property="og:image:width" content="1200"'));
    assert.ok(html.includes('property="og:image:height" content="630"'));
    seen.add(createHash("sha256").update(file).digest("hex"));
  }
  assert.equal(seen.size, pages.length);
});

function mockShareMenu() {
  window.shares = [];
  Object.defineProperties(navigator, {
    canShare: { value: () => {
      if (window.shareMode === "bad") throw new Error("Unavailable");
      return window.shareMode !== "unsupported";
    } },
    share: { value: async (payload) => {
      window.shares.push(payload);
      if (window.shareMode === "wait") {
        await new Promise((resolve) => { window.resume = resolve; });
        throw new Error("Stale");
      }
      if (window.shareMode) throw new DOMException("Simulated", window.shareMode);
    } },
  });
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {

  test(engine + " keeps the selected tool and file picker in sync with browser history", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 360, height: 620 } });
    page.setDefaultTimeout(5500);
    const problems = [];
    page.on("pageerror", e => problems.push(e.message));
    page.on("request", r => { if (!/^(?:data|blob|file):/.test(r.url())) problems.push(r.url()); });
    page.on("filechooser", () => {});
    const enter = id => page.locator("#" + id).press("Enter");
    const go = async key => {
      await enter("tools");
      await page.locator('#tools-list [data-tool="' + key + '"]').press("Enter");
      await page.waitForSelector("#tools-dialog", { state: "hidden" });
    };
    const start = route => page.goto(new URL("index.html?lang=en#" + route, dir).href);
    const file = { name: "sleepmodel.csv", mimeType: "text/csv", buffer: overnightExample("2026-12-31") };
    await t.test("open a file, request a ZIP or start by hand on a small screen", async () => {
      for (const lang of ["fr", "en"]) {
        await page.goto(new URL("index.html?lang=" + lang, dir).href);
        await page.waitForSelector("#quick-start");
        for (const [width, height] of [[320, 454], [360, 560], [390, 664]]) {
          await page.setViewportSize({ width, height });
          for (const scale of [100, 130, 200]) {
            await page.evaluate(size => { document.documentElement.style.fontSize = size + "%"; }, scale);
            const ids = ["instructions", "quick-start"];
            if (scale === 100) {
              ids.push("choose");
              const watch = await page.locator('#start-year a[href="#compare-devices"]').boundingBox();
              assert.ok(watch.y > 0 && watch.y + watch.height <= height && watch.height >= 43.999);
            }
            for (const id of ids) {
              const box = await page.locator("#" + id).boundingBox();
              // Firefox can return 43.999985 for a 44 CSS pixel button.
              assert.ok(box && box.y >= 0 && box.y + box.height <= height && box.height >= 44 - 0.001,
                [lang, width, scale, id, JSON.stringify(box)].join(" "));
            }
          }
        }
        await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
        await enter("instructions");
        await page.waitForSelector("#help-dialog[open]");
        await page.keyboard.press("Escape");
        await page.waitForSelector("#help-dialog", { state: "hidden" });
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => document.activeElement.id), "quick-start");
        await page.keyboard.press("Enter");
        await page.waitForSelector("#quick-dialog[open]");
        await page.keyboard.press("Escape");
        await page.waitForSelector("#quick-dialog", { state: "hidden" });
        for (const next of ["include-daily", "reuse-zip", "choose"]) {
          await page.keyboard.press("Tab");
          assert.equal(await page.evaluate(() => document.activeElement.id), next);
        }
      }
      await page.setViewportSize({ width: 360, height: 620 });
      for (const [route, mode] of [["reopen", "report"], ["overnight", "trace"], ["sleep-stages", "stages"]]) {
        await start(route);
        await page.waitForSelector("#start-" + mode);
        assert.ok(await page.isHidden("#quick-start"));
        assert.ok(await page.isHidden("#apple-start"));
      }
      await start("welcome");
      await page.waitForSelector("#quick-start");
      assert.ok(await page.isVisible("#apple-start"));
    });
    await t.test("the four no-file calculators open the public pages in the chosen language", async () => {
      await start("welcome");
      for (const lang of ["en", "fr", "en"]) {
        if (await page.getAttribute("html", "lang") !== lang) await enter("language");
        const links = page.locator("#welcome [data-guide]");
        const expected = paths.filter(p => p.startsWith("fr/") === (lang === "fr"));
        const targets = await links.evaluateAll(items => items.map(link => link.href));
        assert.deepEqual(new Set(targets), new Set(expected.map(p => site + p)));
        const tools = page.locator(".by-hand a");
        assert.deepEqual(await tools.evaluateAll(items => items.map(link => link.dataset.guide)),
          ["week", "watch", "garmin", "healthguide"]);
        for (const link of await tools.all()) {
          assert.ok(await link.isVisible());
          assert.equal(await link.getAttribute("rel"), "noreferrer");
          assert.equal(await link.getAttribute("target"), "_blank");
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
    });

    await t.test("a Back action during the menu takes effect on close", async () => {
      await start("sleep-totals");
      await go("night");
      await page.waitForSelector("#start-trace");
      await enter("tools");
      await page.goBack();
      await page.waitForURL("**#sleep-totals");
      await page.keyboard.press("Escape");
      await page.waitForSelector("#start-totals");
      await page.goForward();
      await page.waitForSelector("#start-trace");
      await enter("tools");
      await page.goBack();
      await page.locator("#tools-list [data-tool=calendar]").press("Enter");
      await page.waitForSelector("#start-calendar");
      assert.equal(new URL(page.url()).hash, "#sleep-calendar");
    });
    await t.test("Back during an open night leaves it intact until Clear", async () => {
      await start("welcome");
      await page.waitForSelector("#start-year");
      await go("night");
      await page.waitForSelector("#start-trace");
      await page.setInputFiles("#picker", file);
      await page.waitForSelector("#trace-dialog[open]");
      await page.goBack();
      await page.waitForURL("**#welcome");
      assert.ok(await page.isVisible("#trace-dialog"));
      await page.keyboard.press("Escape");
      await page.waitForSelector("#results");
      assert.equal(await page.inputValue("#date"), "2026-12-31");
      await enter("clear");
      await page.waitForSelector("#start-year");
      assert.match(await page.getAttribute("#picker", "accept"), /html/);
    });
    await t.test("using a report tool cannot cancel Back before Clear", async () => {
      await start("sleep-totals");
      await go("calendar");
      await page.waitForSelector("#start-calendar");
      await page.setInputFiles("#picker", file);
      await page.waitForSelector("#results");
      await page.goBack();
      await page.waitForURL("**#sleep-totals");
      await go("share");
      assert.ok(await page.isVisible("#results"));
      await enter("clear");
      await page.waitForSelector("#welcome");
      assert.ok(await page.isVisible("#start-totals"));
      assert.equal(await page.inputValue("#link-to"), "totals");
    });
    await t.test("a second tap outside the QR code does not reveal the private report", async (caseTest) => {
      caseTest.after(async () => {
        await page.setViewportSize({ width: 360, height: 620 });
        await page.reload();
      });
      await page.setViewportSize({ width: 768, height: 1024 });
      await start("welcome");
      await page.waitForSelector("#start-year");
      await page.setInputFiles("#picker", file);
      await page.waitForSelector("#results");
      await enter("show-code");
      await page.waitForSelector("#phone-dialog[open]");
      await page.mouse.click(4, 4);
      assert.ok(await page.isVisible("#phone-dialog"));
      assert.ok(await page.isHidden("#results"));
      await page.locator("#phone-dialog .close").press("Enter");
      assert.ok(await page.isVisible("#results"));
      await enter("clear");
    });
    await t.test("reselecting the same view keeps focus on the file button", async () => {
      await start("welcome");
      await go("viewer");
      assert.equal(await page.evaluate(() => document.activeElement.id), "choose");
    });
    await t.test("the export button in help leaves saved-report mode", async () => {
      await start("reopen");
      await page.waitForSelector("#start-report");
      await go("coverage");
      await page.waitForSelector("#coverage-help");
      await enter("coverage-help");
      await page.waitForSelector("#help-dialog[open]");
      const dialog = page.waitForEvent("filechooser");
      await enter("help-dialog .pick");
      const chooser = await dialog;
      assert.match(await chooser.element().getAttribute("accept"), /\.zip/);
      await chooser.setFiles(file);
      await page.waitForSelector("#results");
      await enter("clear");
      await page.waitForSelector("#start-year");
    });
    await t.test("a hidden option stays off until the user goes back, and Clear forgets it", async () => {
      await start("welcome");
      await page.waitForSelector("#start-year");
      await page.check("#include-daily");
      await go("night");
      await page.waitForSelector("#start-trace");
      assert.ok(!await page.isChecked("#include-daily"));
      assert.ok(!await page.locator("#picker").evaluate(input => input.multiple));
      await enter("start-trace a");
      await page.waitForSelector("#start-year");
      assert.ok(await page.isChecked("#include-daily"));
      await page.setInputFiles("#picker", file);
      await page.waitForSelector("#results");
      await enter("clear");
      await go("night");
      await page.waitForSelector("#start-trace");
      await enter("start-trace a");
      await page.waitForSelector("#start-year");
      assert.ok(!await page.isChecked("#include-daily"));
    });
    await t.test("a second file cannot replace a report by accident, and the drop explains both options", async () => {
      await start("welcome");
      await page.setInputFiles("#picker", file);
      await page.waitForSelector("#results");
      const next = { name: "private-2025.csv", mimeType: "text/csv",
        buffer: Buffer.from("day,type,total_sleep_duration\n2025-12-31,long_sleep,21600") };
      await page.evaluate(() => {
        window.addEventListener("dragover", e => {
          const hint = document.getElementById("drop");
          window.fileHint = [e.dataTransfer.dropEffect, hint.hidden, hint.textContent];
        }, { once: true });
      });
      await page.locator("#year").drop({ files: next });
      const [effect, hidden, hint] = await page.evaluate(() => window.fileHint);
      assert.equal(effect, "none");
      assert.ok(!hidden);
      assert.match(hint, /Clear/);
      assert.match(hint, /Tools.*Two devices/);
      assert.doesNotMatch(hint, /private-2025/);
      assert.equal(await page.innerText("#notice"), hint);
      assert.equal(await page.inputValue("#year"), "2026");
      await go("source");
      await page.waitForSelector("#source-comparison[open]");
      await enter("clear");
      assert.ok(await page.isHidden("#notice"));
      assert.match(await page.textContent("#drop"), /Drop an Oura ZIP/);
      await page.locator("#welcome").drop({ files: next });
      await page.waitForSelector("#results");
      assert.equal(await page.inputValue("#year"), "2025");
      await enter("clear");
    });
    await t.test("cancelling a file drag leaves unsaved nights and their confirmation intact", async () => {
      await start("enter-nights");
      const boxes = page.locator("#quick-rows input");
      await boxes.first().fill("7");
      await boxes.nth(1).fill("10");
      // A browser may reject an external drop without dispatching a drop event.
      const reject = async (id, finishEntry = false) => page.evaluate(async ({ target, finishEntry }) => {
        let closed;
        if (finishEntry) {
          const editor = document.getElementById("quick-dialog");
          closed = new Promise(resolve => editor.addEventListener("close", resolve, { once: true }));
          document.getElementById("quick-view").click();
          if (editor.open) throw new Error("Entry editor did not close");
        }
        const node = document.getElementById(target);
        const drag = new Event("dragover", { bubbles: true, cancelable: true });
        Object.defineProperty(drag, "dataTransfer", { value: { types: ["Files"] } });
        node.dispatchEvent(drag);
        node.dispatchEvent(new Event("dragleave", { bubbles: true }));
        if (closed) await closed;
        return drag.dataTransfer.dropEffect;
      }, { target: id, finishEntry });
      assert.equal(await reject("quick-dialog"), "none");
      assert.match(await page.innerText("#quick-drop"), /Finish entering/);
      assert.ok(await page.isVisible("#quick-drop"));
      assert.equal(await boxes.nth(1).inputValue(), "10");
      await enter("quick-view");
      await page.waitForSelector("#results");
      const day = await page.innerText("#selected");
      assert.ok(await page.isHidden("#quick-drop"));
      assert.equal(await reject("results"), "none");
      assert.ok(await page.isVisible("#drop"));
      assert.match(await page.innerText("#drop"), /save your entries/);
      await page.waitForSelector("#drop", { state: "hidden" });
      await enter("clear");
      await page.waitForSelector("#discard-dialog[open]");
      await enter("discard-keep");
      assert.equal(await page.innerText("#selected"), day);

      // The close event can arrive after a new drag over the completed report.
      await enter("quick-edit");
      await page.waitForSelector("#quick-dialog[open]");
      assert.equal(await reject("results", true), "none");
      assert.ok(await page.isVisible("#drop"));
      assert.match(await page.innerText("#drop"), /save your entries/);
      assert.equal(await page.innerText("#selected"), day);
    });
    assert.deepEqual(problems, []);
  });

  test(engine + " lets a keyboard user go straight from a tool to another view of the same nights", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => { if (!/^(?:data|file|blob):/.test(r.url())) errors.push(r.url()); });
    page.on("download", () => errors.push("unexpected download"));
    await page.goto(new URL("index.html?lang=fr", dir).href);
    async function go(key) {
      await page.locator("#tools").press("Enter");
      await page.waitForSelector("#tools-dialog[open]");
      assert.equal(await page.locator("#tools-dialog").evaluate((d) => d.scrollWidth <= d.clientWidth), true);
      assert.doesNotMatch(await page.textContent("#tools-dialog"), /2026|2027|private-name/);
      await page.locator('#tools-list [data-tool="' + key + '"]').press("Enter");
      await page.waitForSelector("#tools-dialog", { state: "hidden" });
    }
    await go("share");
    assert.equal(await page.evaluate(() => document.activeElement.id), "link-to");
    assert.equal(await page.textContent("#public-address"), site);
    await go("days");
    await page.waitForSelector("#days-dialog[open]");
    await page.keyboard.press("Escape");
    await go("calendar");
    await page.waitForSelector("#start-calendar");
    await page.setInputFiles("#picker", {
      name: "private-name.csv", mimeType: "text/csv",
      buffer: Buffer.from("day,type,total_sleep_duration\n2026-12-31,long_sleep,25200\n2027-01-01,long_sleep,25800"),
    });
    await page.waitForSelector("#calendar[open]");
    const original = page.url();
    await go("totals");
    assert.equal(await page.evaluate(() => document.activeElement.closest("details").id), "totals");
    assert.equal(await page.textContent("#public-address"), site + "#sleep-totals");
    await go("source");
    await page.waitForSelector("#source-comparison[open]");
    assert.equal(await page.textContent("#public-address"), site + "#compare-devices");
    for (const key of ["marks", "dates"]) {
      await go(key);
      await page.waitForSelector(key === "marks" ? "#mark-panel" : "#ranges-fields");
      await page.keyboard.press("Escape");
    }
    await go("sheet");
    await page.waitForSelector("#sheet-dialog[open]");
    await page.keyboard.press("Escape");
    await go("share");
    assert.equal(await page.evaluate(() => document.activeElement.id), "link-to");
    assert.equal(await page.textContent("#public-address"), site + "#spreadsheet");
    assert.equal(page.url(), original);
    assert.equal(await page.inputValue("#year"), "2027");
    await page.click("#clear");
    await page.locator("#tools").press("Enter");
    assert.equal(await page.locator("[data-tool=save]").count(), 0);
    await page.keyboard.press("Escape");
    await page.waitForSelector("#tools-dialog", { state: "hidden" });
    assert.equal(await page.evaluate(() => document.activeElement.id), "tools");
    assert.deepEqual(errors, []);
  });

  test(engine + " opens the chosen calendar or comparison straight from the home page", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 640, height: 360 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => { if (!/^(?:data|file|blob):/.test(r.url())) errors.push(r.url()); });
    // Keep Playwright's native file chooser interception active across navigations.
    // Enabling it in the same turn as Enter can race Chromium's default action.
    let opened = 0;
    page.on("filechooser", () => { opened++; });
    const csv = ["day,type,total_sleep_duration",
      ...Array.from({ length: 14 }, (_, i) => "2026-12-" + (18 + i) + ",long_sleep,25200")].join("\n");
    const tools = [
      ["trends", "#sleep-trends", "#trends[open]"],
      ["calendar", "#sleep-calendar", "#calendar[open]"],
      ["timing", "#sleep-clock", "#timing[open]"],
      ["marks", "#mark-nights", "#ranges-dialog[open] #mark-panel"],
      ["ranges", "#compare-dates", "#ranges-dialog[open] #ranges-fields"],
    ];
    for (const [mode, hash, view] of tools) {
      await page.goto(new URL("index.html?lang=fr", dir).href);
      const link = page.locator("#" + mode + "-start");
      assert.equal(await link.getAttribute("href"), hash);
      await link.press("Enter");
      await page.waitForSelector("#start-" + mode);
      assert.equal(await link.isVisible(), false);
      const choose = page.locator("#choose");
      assert.ok(await choose.evaluate((button) => {
        const { top, bottom } = button.getBoundingClientRect();
        return document.activeElement === button && top >= 0 && bottom <= innerHeight + 1;
      }));
      const [picker] = await Promise.all([page.waitForEvent("filechooser"), page.keyboard.press("Enter")]);
      await picker.setFiles({ name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
      await page.waitForSelector(view);
      if (mode === "marks" || mode === "ranges") await page.keyboard.press("Escape");
      await page.click("#clear");
    }
    assert.equal(opened, tools.length);
    assert.deepEqual(errors, []);
  });

  test(engine + " picks a private Docker setup, a session or the empty viewer", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 560 } });
    const requests = [];
    page.on("request", r => { if (!/^(file|data):/.test(r.url())) requests.push(r.url()); });
    for (const path of paths.slice(24, 26)) {
      const lang = path.startsWith("fr/") ? "fr" : "en";
      const url = new URL(path + "index.html", dir).href;
      await page.goto(url);
      assert.equal(await page.locator("input:checked").inputValue(), "sync");
      assert.equal(await page.locator("input:not([type=radio]), textarea, form").count(), 0);
      const radio = page.locator('#route input[value="sync"]');
      await radio.focus();
      // Native radio groups do not wrap at the last choice in every engine.
      const route = ["sync", "csv", "zip", "site", "zip", "csv", "sync"];
      for (const [index, id] of route.entries()) {
        const selected = page.locator("#routes > div:visible");
        assert.equal(await selected.getAttribute("id"), "from-" + id);
        if (id === "sync") {
          assert.match(await selected.innerText(), /OAuth/);
          assert.match(await selected.innerText(), /Gen3/);
          const ssh = selected.getByRole("link", { name: /SSH/ });
          assert.equal(await ssh.getAttribute("href"),
            "https://github.com/MaximeMichaud/oura-dashboard/blob/main/docs/setup.md#run-on-a-home-server-over-ssh");
          assert.match(await ssh.innerText(), lang === "fr" ? /Serveur sans navigateur/ : /home server/);
          if (lang === "fr") assert.match(await ssh.innerText(), /en anglais/);
          const image = selected.getByRole("link", { name: /Grafana/ });
          assert.equal(await image.count(), 1);
          assert.equal(await image.getAttribute("href"),
            "https://github.com/MaximeMichaud/oura-dashboard/blob/main/docs/images/grafana.png");
          for (const link of [ssh, image]) {
            assert.ok(await link.evaluate(a => a.compareDocumentPosition(a.closest("#from-sync").querySelector("pre"))
              & Node.DOCUMENT_POSITION_FOLLOWING));
          }
          assert.equal(await selected.locator("code").textContent(),
            "git clone --branch v0.6.0 https://github.com/MaximeMichaud/oura-dashboard.git oura-home &&\ncd oura-home &&\nmake setup");
        } else if (id === "csv") {
          assert.equal(await selected.locator("pre code").textContent(),
            "docker run --rm -p 127.0.0.1:8502:8501 ghcr.io/maximemichaud/oura-dashboard/streamlit:0.6.0");
          assert.match(await selected.innerText(), /sleepmodel\.csv/);
          assert.equal(await selected.locator("a.start").getAttribute("href"),
            "https://github.com/MaximeMichaud/oura-dashboard/blob/v0.6.0/docs/setup.md#open-an-oura-export");
        } else {
          assert.equal(await selected.locator("a.start").getAttribute("href"),
            (lang === "fr" ? "../../" : "../") + "index.html?lang=" + lang);
          assert.doesNotMatch(await selected.innerText(), /docker run|make setup/);
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
        assert.equal(page.url(), url);
        if (index + 1 < route.length) await page.keyboard.press(index < 3 ? "ArrowRight" : "ArrowLeft");
      }
      for (const id of ["sync", "csv"]) {
        await page.locator('#route input[value="' + id + '"]').check();
        const selected = page.locator("#from-" + id);
        const code = selected.locator("pre code");
        const command = await code.textContent();
        await selected.locator("a.start").press("Shift+Tab");
        assert.ok(await code.evaluate(el => document.activeElement === el));
        assert.equal(await page.evaluate(() => getSelection().toString()), command);
        await code.click();
        await code.click();
        assert.equal(await page.evaluate(() => getSelection().toString()), command);
      }
      const guide = "https://github.com/MaximeMichaud/oura-dashboard/blob/";
      assert.equal(await page.locator('#connect a[href$="#finish-setup"]').getAttribute("href"),
        guide + "v0.6.0/docs/setup.md#finish-setup");
      assert.equal(await page.locator('#from-site a[href$="#host-the-empty-viewer"]').getAttribute("href"),
        guide + "main/docs/setup.md#host-the-empty-viewer");
      const scopes = page.locator("#oauth-scopes");
      const setup = await readFile(new URL("../docs/setup.md", import.meta.url), "utf8");
      const requested = /^personal daily [a-z0-9_ ]+$/m.exec(setup)[0];
      assert.equal(await scopes.count(), 1);
      assert.match(await scopes.locator("summary").innerText(), /invalid_scope/);
      await scopes.locator("summary").press("Enter");
      assert.equal(await scopes.locator(".scope-list").innerText(), requested);
      assert.equal(await scopes.locator("a").getAttribute("href"),
        guide + "main/docs/setup.md#if-oura-shows-invalid_scope");
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      // The four paths and both literal commands remain usable without scripts.
      const plain = await browser.newPage({ javaScriptEnabled: false, offline: true });
      await plain.goto(url);
      assert.equal(await plain.locator("#routes > div:visible").count(), 4);
      assert.equal(await plain.locator("#routes pre:visible").count(), 2);
      await plain.close();
    }
    assert.deepEqual(requests, []);
  });

  test(engine + " shares only a clean public link from a saved guide, including when copying fails", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 280, height: 560 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => { if (!/^(?:data|file):/.test(r.url())) errors.push(r.url()); });
    await page.addInitScript(() => {
      window.copied = [];
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async (s) => {
          if (window.copied.length) throw new Error("Clipboard unavailable");
          window.copied.push(s);
        } },
      });
    });
    await page.addInitScript(mockShareMenu);
    for (const path of paths) {
      const guide = new URL(path + "index.html?name=private#07h02", dir);
      await page.goto(guide.href);
      const route = await page.locator("#route").count() > 0;
      const input = route ? page.locator("#route input").nth(2) : page.locator("textarea, input").first();
      const original = /watch|garmin|apple|goal|objectif/.test(path) ? "07:12" : "24567";
      const interactive = !/subscription|abonnement|year-in-review|bilan-annuel|oura-tags|tags-oura/.test(path);
      assert.equal(await input.count(), interactive ? 1 : 0);
      if (route) await input.check();
      else if (interactive) await input.fill(original);
      const status = page.locator("#guide-status");
      const copy = page.locator(".hero + .guide-links #copy-guide");
      assert.ok(await copy.isVisible(), path);
      const project = page.locator(".guide-links #star-guide");
      assert.equal(await project.getAttribute("href"), "https://github.com/MaximeMichaud/oura-dashboard");
      assert.equal(await project.getAttribute("rel"), "noreferrer");
      assert.equal(await project.getAttribute("target"), "_blank");
      assert.match(await project.innerText(), path.startsWith("fr/") ? /étoile sur GitHub/ : /Star the project on GitHub/);
      assert.deepEqual(await page.evaluate(() => window.copied), []);
      await copy.press("Enter");
      assert.deepEqual(await page.evaluate(() => window.copied), [site + path]);
      assert.match(await status.innerText(), path.startsWith("fr/") ? /Lien copié/ : /Link copied/);
      await copy.click();
      const instruction = path.startsWith("fr/")
        ? "Lien non copié. Sélectionnez et copiez cette adresse"
        : "Link not copied. Select and copy this address";
      assert.equal(await status.innerText(), instruction + " · " + site + path);
      assert.deepEqual(await page.evaluate(() => window.shares), []);
      await page.locator("#share-guide").press("Enter");
      assert.deepEqual(await page.evaluate(() => window.shares), [{ url: site + path }]);
      assert.equal(await status.textContent(), "");
      if (route) assert.equal(await input.isChecked(), true);
      else if (interactive) assert.equal(await input.inputValue(), original);
      const links = await page.locator(".related a").evaluateAll(list => list.map(a => a.href));
      assert.equal(links.length, 2);
      for (const href of links) assert.ok(paths.some(folder => href === new URL(folder + "index.html", dir).href));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    assert.deepEqual(errors, []);
  });

  test(engine + " keeps a refused share in view and lets you select the address alone", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 360, height: 640 } });
    page.setDefaultTimeout(6000);
    await page.addInitScript(() => {
      Object.defineProperties(navigator, {
        share: { value: async () => { throw new Error("Unavailable"); } },
        canShare: { value: () => true },
        clipboard: { value: {
          writeText: () => new Promise((_, reject) => {
            window.refuse = () => reject(new Error("Refused"));
          }),
        } },
      });
    });
    const path = "fr/objectif-sommeil-oura/";
    await page.goto(new URL(path + "index.html?private=123#personal", dir).href);
    const share = page.locator("#share-guide");
    await share.evaluate(el => el.scrollIntoView({ block: "end" }));
    await share.press("Enter");
    const address = page.locator("#guide-status .manual-address");
    assert.equal(await address.innerText(), site + path);
    assert.ok(await address.evaluate(el => {
      const { top, bottom } = el.getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight + 1;
    }));
    // An inline address can wrap. Click a character instead of the centre of the bounding box.
    const at = await address.evaluate(el => {
      const range = document.createRange();
      range.setStart(el.firstChild, 11);
      range.setEnd(el.firstChild, 12);
      const r = range.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2];
    });
    const selection = () => page.evaluate(() => getSelection().toString());
    await page.mouse.dblclick(...at);
    assert.equal(await selection(), site + path);
    await page.mouse.click(...at);
    assert.equal(await selection(), site + path);

    // A keyboard user can copy just the link, even after selecting all.
    await page.locator("#star-guide").focus();
    await page.keyboard.press("Tab");
    assert.ok(await address.evaluate(el => el === document.activeElement));
    assert.equal(await selection(), site + path);
    await page.keyboard.press("Control+a");
    assert.equal(await selection(), site + path);

    const copy = page.locator("#copy-guide");
    await copy.press("Enter");
    await page.waitForFunction(() => !!window.refuse);
    await page.evaluate(() => {
      scrollTo(0, 0);
      window.refuse();
    });
    await page.waitForFunction(url => document.getElementById("guide-status").textContent === url,
      "Lien non copié. Sélectionnez et copiez cette adresse · " + site + path);
    assert.equal(await page.evaluate(() => scrollY), 0);

    // A late permission refusal must not replace an address selected meanwhile.
    await page.evaluate(() => { window.refuse = null; });
    await copy.press("Enter");
    await page.waitForFunction(() => !!window.refuse);
    await address.press("Enter");
    assert.equal(await selection(), site + path);
    await page.evaluate(() => window.refuse());
    assert.equal(await selection(), site + path);
    assert.equal(await address.getAttribute("aria-readonly"), "true");
  });

  test(engine + " reads stage codes locally and sends the chart link to an empty overnight viewer", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => { if (!/^(?:data|file):/.test(r.url())) errors.push(r.url()); });
    for (const [lang, path] of [["en", paths[10]], ["fr", paths[11]]]) {
      const guide = new URL(path + "index.html", dir);
      await page.goto(guide.href);
      assert.equal(await page.locator('input[type="file"]').count(), 0);
      const input = page.locator("#codes");
      assert.equal(await input.inputValue(), "");
      const output = page.locator("#sequence");
      assert.ok(await output.isHidden());
      await input.fill(" 411222334 ");
      assert.ok(await output.isHidden());
      await page.selectOption("#column", "300");
      assert.equal(await page.textContent("#total-slots"), "00:45:00");
      assert.deepEqual(await page.locator("#durations strong").allTextContents(), [
        "00:10:00", "00:15:00", "00:10:00", "00:10:00",
      ]);
      const position = page.locator("#position");
      await position.press("ArrowRight");
      assert.match(await page.textContent("#reading"), /00:05:00.*00:10:00/);
      assert.match(await page.textContent("#reading"), lang === "en" ? /Deep/ : /Profond/);
      await position.press("End");
      assert.match(await page.textContent("#reading"), /00:40:00.*00:45:00/);
      await page.selectOption("#column", "30");
      assert.equal(await page.textContent("#total-slots"), "00:04:30");
      assert.match(await page.textContent("#reading"), /00:00:00.*00:00:30/);
      await input.fill("3".repeat(2880));
      assert.equal(await page.textContent("#total-slots"), "24:00:00");
      for (const bad of ["123\n123", "123,123", "1230", "1 1", "1".repeat(2881)]) {
        await input.fill(bad);
        assert.equal(await input.getAttribute("aria-invalid"), "true");
        assert.ok(await output.isHidden());
        assert.equal(await page.textContent("#reading"), "");
      }
      await input.fill("11");
      await page.click("#reset-codes");
      assert.equal(await input.inputValue(), "");
      assert.equal(await page.locator("#column").inputValue(), "");
      assert.equal(await input.getAttribute("aria-invalid"), null);
      assert.ok(await output.isHidden());
      assert.deepEqual(await page.evaluate(() => [localStorage.length, sessionStorage.length]), [0, 0]);
      assert.equal(page.url(), guide.href);
      await page.locator("#stage-share summary").press("Enter");
      const share = page.locator("#stage-share");
      assert.equal(await share.locator("code").count(), 2);
      assert.equal(await share.locator("code").last().innerText(), lang === "en"
        ? '=SUMIFS(C2:C8,C2:C8,"<>",D2:D8,"<>")/SUMIFS(B2:B8,C2:C8,"<>",D2:D8,"<>")'
        : '=SOMME.SI.ENS(C2:C8;C2:C8;"<>";D2:D8;"<>")/SOMME.SI.ENS(B2:B8;C2:C8;"<>";D2:D8;"<>")');
      assert.match(await share.innerText(), lang === "en" ? /Use the same nights for both charts/ : /Utiliser les mêmes nuits pour les deux courbes/);
      assert.equal(await share.locator("code").first().innerText(),
        lang === "en" ? '=SUM(C2:C8)/SUMIF(C2:C8,"<>",B2:B8)' : '=SOMME(C2:C8)/SOMME.SI(C2:C8;"<>";B2:B8)');
      assert.deepEqual(await share.locator("a").evaluateAll(links => links.map(a => a.hash)), ["#sleep-trends", "#spreadsheet"]);
      await page.locator("#movement summary").press("Enter");
      assert.match(await page.innerText("#movement"), lang === "en" ? /times are estimates/ : /heures de mouvement sont estimées/);
      assert.equal(await page.locator("#movement a").evaluate(a => a.hash), "#overnight");
      await page.locator("#one-time summary").press("Enter");
      const label = await page.locator("#one-time b").first().textContent();
      const time = await page.locator("#one-time b").last().textContent();
      await page.locator("#convert").press("Enter");
      await page.waitForSelector("#start-trace");
      assert.equal(page.url(), new URL("index.html?lang=" + lang + "#overnight", dir).href);
      assert.equal(await page.getAttribute("#timeline-guide", "href"), site + path);
      assert.ok(await page.isHidden("#results"));
      await page.setInputFiles("#picker", {
        name: "sleepmodel.csv", mimeType: "text/csv", buffer: overnightExample("2026-12-31"),
      });
      const lookup = page.locator("#trace-near summary");
      await lookup.waitFor();
      assert.equal(await lookup.textContent(), label);
      await lookup.press("Enter");
      await page.fill("#near-time", time);
      await page.press("#near-time", "Enter");
      const point = page.locator("#near-point");
      assert.equal(await point.evaluate(p => p.firstChild.textContent), "02:25:00 · " + (lang === "en" ? "Awake" : "Éveil"));
      assert.match(await point.locator("small").textContent(), lang === "en" ? /Stage times are estimates/ : /phases sont estimés/);
      assert.deepEqual(await page.locator(".near-exact b").allTextContents(), ["82 bpm", "52 ms"]);
      assert.equal(page.url(), new URL("index.html?lang=" + lang + "#overnight", dir).href);
      await page.goBack();
      assert.equal(await input.inputValue(), "");
      assert.ok(await output.isHidden());
    }
    assert.deepEqual(errors, []);
  });

  test(engine + " finds a tag date or marks the following night from the guide", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 560 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (!/^(?:data|file|blob):/.test(r.url())) errors.push(r.url()); });
    const tags = "start_day;tag_type_code\n2026-12-31;tag_generic_walk";
    const archive = ouraZip({
      "sleepmodel.csv": "day;type;total_sleep_duration\n2027-01-01;long_sleep;25200",
      "enhancedtag.csv": tags,
    });
    for (const [lang, path] of [["en", paths[22]], ["fr", paths[23]]]) {
      const address = new URL(path + "index.html", dir).href;
      await page.goto(address);
      assert.equal(await page.locator("input").count(), 0);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.equal(await page.locator("#night li").count(), 3);
      await page.locator("#convert").press("Enter");
      await page.waitForSelector("#tag-standalone");
      assert.equal(page.url(), new URL("index.html?lang=" + lang + "#tag-dates", dir).href);
      await page.setInputFiles("#tag-picker", ouraZip({ "enhancedtag.csv": tags }));
      await page.selectOption("#tag-name", { index: 1 });
      assert.equal(await page.innerText("#tag-months dd"), "31");
      assert.equal(await page.inputValue("#tag-year"), "2026");
      await page.goto(address);
      await page.locator("#compare-tags").press("Enter");
      await page.waitForSelector("#include-tags");
      assert.equal(page.url(), new URL("index.html?lang=" + lang + "#mark-nights", dir).href);
      assert.equal(await page.isChecked("#include-tags"), false);
      assert.equal(await page.getAttribute("#tag-guide", "href"), site + path);
      await page.check("#include-tags");
      await page.setInputFiles("#picker", archive);
      await page.selectOption("#tag-name", { index: 1 });
      assert.equal(await page.inputValue("#tag-when"), "");
      await page.selectOption("#tag-when", "0");
      assert.equal(await page.isDisabled("#tag-apply"), true);
      await page.selectOption("#tag-when", "1");
      await page.locator("#tag-apply").press("Enter");
      assert.equal(await page.locator('#mark-days [aria-pressed="true"]').getAttribute("data-day"), "2027-01-01");
      await page.keyboard.press("Escape");
      await page.locator("#clear").press("Enter");
    }
    assert.deepEqual(errors, []);
  });

  test(engine + " opens weekday sleep, marked nights, top scores and monthly totals from the yearly report guide", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 560 } });
    page.setDefaultTimeout(7000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => { if (!/^(?:data|file|blob):/.test(r.url())) errors.push(r.url()); });
    for (const [lang, path] of [["en", paths[8]], ["fr", paths[9]]]) {
      const openAnswer = async id => {
        await page.goto(new URL(path + "index.html", dir).href);
        await page.locator(id + " summary").press("Enter");
        await page.locator(id + " a").press("Enter");
      };
      const nights = "day,type,total_sleep_duration\n2026-01-05,long_sleep,25200\n2026-01-12,long_sleep,7200\n";
      const openNights = text => page.setInputFiles("#picker", {
        name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(text),
      });
      await openAnswer("#weekdays");
      await page.waitForSelector("#start-weekday");
      await openNights(nights);
      await page.waitForSelector("#week-profile[open] #week-days i");
      const monday = page.locator("#week-days li").first();
      assert.equal(await monday.locator("span").first().innerText(), lang === "fr" ? "Lundi" : "Monday");
      assert.equal(await monday.locator("i").count(), 2);
      assert.equal(await monday.locator("small").innerText(), "2 / 52");
      await openAnswer("#missed-night");
      await page.waitForSelector("#start-marks");
      await openNights(nights + "2027-01-02,long_sleep,32400\n");
      // The picker returns before the report has finished reading the CSV.
      const scope = page.locator("#mark-scope summary");
      await scope.waitFor({ state: "visible" });
      await scope.press("Enter");
      await page.selectOption("#mark-year", "2026");
      await page.locator('#mark-days [data-day="2026-01-12"]').press("Enter");
      assert.match(await page.innerText("#mark-mean"), /4\s*h 30\s*min.*7\s*h/s);
      assert.equal(await page.inputValue("#year"), "2027");
      await page.keyboard.press("Escape");
      await page.goto(new URL(path + "index.html", dir).href);
      assert.equal(await page.locator('input[type="file"]').count(), 0);
      await page.locator("#best-scores summary").press("Enter");
      await page.locator("#best-scores a").press("Enter");
      await page.waitForSelector("#crowns-choose");
      assert.equal(page.url(), new URL("index.html?lang=" + lang + "#crowns", dir).href);
      await page.setInputFiles("#crowns-picker", {
        name: "dailysleep.csv", mimeType: "text/csv",
        buffer: Buffer.from("day,score\n2026-01-01,74\n2026-01-03,81\n2026-01-05,81"),
      });
      await page.waitForSelector("#crowns-highs summary");
      await page.locator("#crowns-highs summary").press("Enter");
      await page.waitForSelector("#crowns-peaks select");
      assert.equal(await page.innerText("#crowns-peaks strong"), lang === "fr" ? "Sommeil · 81" : "Sleep · 81");
      assert.equal(await page.inputValue("#crowns-peaks select"), "2026-01-05");
      await page.selectOption("#crowns-peaks select", "2026-01-03");
      assert.equal(await page.inputValue("#crowns-peaks select"), "2026-01-03");
      await page.goto(new URL(path + "index.html", dir).href);
      await page.locator('a[href="#missing"]').press("Enter");
      assert.ok(page.url().endsWith("#missing"));
      assert.equal(await page.locator("#missing li").count(), 3);
      await page.locator("#convert").press("Enter");
      await page.waitForSelector("#start-totals");
      assert.equal(page.url(), new URL("index.html?lang=" + lang + "#sleep-totals", dir).href);
      assert.equal(await page.getAttribute("html", "lang"), lang);
      assert.equal(await page.getAttribute("#annual-guide", "href"), site + path);
      await page.setInputFiles("#picker", {
        name: "sleepmodel.csv",
        mimeType: "text/csv",
        buffer: Buffer.from("day,type,total_sleep_duration\n2026-12-31,long_sleep,25201"),
      });
      await page.waitForSelector("#totals[open]");
      assert.equal(await page.inputValue("#totals-year"), "2026");
      assert.equal(await page.innerText("#totals-sum"), "7 h 1 s");
      assert.equal(await page.innerText("#totals-mean"), await page.innerText("#totals-sum"));
    }
    assert.deepEqual(errors, []);
  });

  test(engine + " copies the empty tool for each card without attaching its image", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 360, height: 640 } });
    page.setDefaultTimeout(6000);
    const problems = [];
    page.on("pageerror", e => problems.push(e.message));
    page.on("request", r => { if (!/^(?:file|data|blob):/.test(r.url())) problems.push(r.url()); });
    await page.addInitScript(mockShareMenu);
    await page.addInitScript(() => {
      window.copied = [];
      // Capture the actual letter bounds, including rotated month labels and scaling.
      window.ink = [];
      const proto = CanvasRenderingContext2D.prototype;
      const draw = proto.fillText;
      proto.fillText = function (s, x, y, ...rest) {
        if (this.canvas.id === "print") {
          const m = this.measureText(s);
          const tr = this.getTransform();
          const points = [];
          for (const dx of [-m.actualBoundingBoxLeft, m.actualBoundingBoxRight]) {
            for (const dy of [-m.actualBoundingBoxAscent, m.actualBoundingBoxDescent]) {
              const p = tr.transformPoint({ x: x + dx, y: y + dy });
              points.push([p.x, p.y]);
            }
          }
          window.ink.push({ text: s, size: parseFloat(this.font.match(/([.\d]+)px/)[1]), points });
        }
        return draw.call(this, s, x, y, ...rest);
      };
      Object.defineProperty(navigator, "clipboard", { value: {
        async writeText(url) {
          if (window.copied.length) throw new Error("Clipboard unavailable");
          window.copied.push(url);
        },
      } });
    });
    const csv = [
      "id,day,type,total_sleep_duration,bedtime_start,bedtime_end",
      "private,2026-12-31,long_sleep,25201,2026-12-30T22:30:00-05:00,2026-12-31T06:30:00-05:00",
      "second,2026-12-31,late_nap,900,2026-12-31T15:00:00-05:00,2026-12-31T15:18:00-05:00",
    ].join("\n");
    async function checkSquare(name, hash = "", code = false) {
      const ink = await page.evaluate(() => window.ink.splice(0));
      if (!["source", "days"].includes(name)) assert.ok(ink.some(g => g.text === "OURA DASHBOARD"));
      const url = site.slice("https://".length) + hash;
      if (code) {
        const lines = ink.slice(-2);
        assert.equal(lines.map(line => line.text).join(""), url);
        assert.equal(lines[0].text, new URL(site).host + "/");
        assert.ok(lines.every(line => line.size >= 22 && line.points.every(([x]) => x < 984)));
        assert.ok(Math.max(...lines[0].points.map(p => p[1])) < Math.min(...lines[1].points.map(p => p[1])));
      } else {
        const credit = ink.find(g => g.text === url.replace(/\/$/, ""));
        const minSize = name === "source" ? 23 : 24;
        assert.ok(credit && credit.size >= minSize, name + " has a readable viewer address");
      }
      for (const { text, points } of ink) {
        assert.doesNotMatch(String(text), /private|sleepmodel|dailyactivity/i);
        assert.ok(points.every(([x, y]) => x >= 0 && x <= 1600 && y >= 200 && y <= 1800),
          name + " square crop clipped " + text);
      }
    }
    const viewer = new URL("index.html?lang=fr&source=private", dir);
    for (const [tool, hash] of [
      ["totals", "#sleep-totals"], ["calendar", "#sleep-calendar"], ["timing", "#sleep-clock"],
      ["naps", "#naps"], ["steps", "#step-totals"], ["crowns", "#crowns"],
    ]) {
      // A distinct query starts each card with a fresh document and clipboard.
      // A hash change alone would leave the previous file and its dialogs open.
      viewer.searchParams.set("source", "private-" + tool);
      await page.goto(viewer.href + hash);
      const other = ["naps", "steps", "crowns"].includes(tool);
      const [name, data] = tool === "steps" ? ["dailyactivity.csv", "day,steps\n2026-12-31,6789"]
        : tool === "crowns" ? ["dailysleep.csv", "day,score\n2026-12-31,90"]
        : ["sleepmodel.csv", csv];
      await page.setInputFiles(other ? "#" + tool + "-picker" : "#picker", {
        name, mimeType: "text/csv", buffer: Buffer.from(data),
      });
      const panel = other ? "#" + tool + "-dialog[open]" : "#" + tool + "[open]";
      const open = page.locator(panel + " #" + tool + "-poster");
      await open.waitFor();
      await open.focus();
      assert.ok(await open.evaluate(el => el === document.activeElement), tool + " preview button has focus");
      await page.keyboard.press("Enter");
      await page.locator("#poster-dialog[open]").describe(tool + " card preview").waitFor();
      const copy = page.locator("#poster-copy");
      const status = page.locator("#poster-link-status");
      await copy.waitFor();
      await checkSquare(tool, hash);
      await copy.press("Enter");
      assert.deepEqual(await page.evaluate(() => window.copied), [site + hash]);
      assert.match(await status.innerText(), /Lien de l’outil vide copié/);
      await copy.click();
      await page.waitForFunction(url => document.querySelector("#poster-link-status").textContent.endsWith(url), site + hash);
      assert.equal(await status.innerText(), "Lien non copié. Sélectionnez et copiez cette adresse · " + site + hash);
      assert.deepEqual(await page.evaluate(() => window.shares), []);
      assert.ok(await page.evaluate(() => {
        const preview = document.querySelector("#poster-dialog");
        return document.documentElement.scrollWidth <= innerWidth && preview.scrollWidth <= preview.clientWidth + 1;
      }));
      await page.keyboard.press("Escape");
      await page.waitForSelector("#poster-dialog", { state: "hidden" });
      if (tool === "calendar") {
        await page.keyboard.press("Escape");
        await page.click("#poster");
        await copy.waitFor();
        assert.equal(await status.innerText(), "");
        await copy.press("Enter");
        assert.equal(await status.innerText(), "Lien non copié. Sélectionnez et copiez cette adresse · " + site);
        await checkSquare("art");
        await page.check("#detailed");
        await checkSquare("details");
      }
    }
    const file = (name, rows) => ({ name, mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
    const days = Array.from({ length: 5 }, (_, i) => "2026-12-" + (27 + i));
    for (const [name, hash] of [["days", "#daily-csv"], ["source", "#compare-devices"]]) {
      viewer.searchParams.set("source", "private-" + name);
      await page.goto(viewer.href + hash);
      if (name === "days") {
        await page.check("#days-burn");
        await page.setInputFiles("#days-picker", file("dailyactivity.csv", [
          "day,steps,active_calories", ...days.map(d => d + ",6789,300"),
        ]));
        await page.click("#days-poster");
      } else {
        await page.setInputFiles("#picker", file("sleepmodel.csv", [
          "day,type,total_sleep_duration", ...days.map(d => d + ",long_sleep,25200"),
        ]));
        await page.waitForSelector("#device-open");
        await page.setInputFiles("#device-file", file("private.csv", [
          "day,sleep_minutes", ...days.map(d => d + ",430"),
        ]));
        await page.click("#source-card");
      }
      await page.waitForSelector("#poster-dialog[open]");
      await checkSquare(name, hash);
      await page.check("#gap-code");
      await checkSquare(name, hash, true);
      await page.click("#poster-copy");
      assert.deepEqual(await page.evaluate(() => window.copied), [site + hash]);
      await page.uncheck("#gap-code");
      await checkSquare(name, hash);
      await page.keyboard.press("Escape");
    }
    assert.deepEqual(problems, []);
  });

  test(engine + " copies only the chosen starting point, never a file path, reading or saved view", async (t) => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 580 } });
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("request", (r) => { if (!/^(?:data|file|blob):/.test(r.url())) errors.push(r.url()); });
    await page.addInitScript(() => {
      window.copied = [];
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async (s) => {
          if (window.deny) throw new Error("Clipboard unavailable");
          window.copied.push(s);
        } },
      });
    });
    await page.addInitScript(mockShareMenu);
    await page.goto(new URL("index.html?name=private&lang=en#overnight", dir).href);
    const field = page.locator("#link-to");
    const copy = page.locator("#copy-public");
    const status = page.locator("#copy-status");
    async function checkCode(url) {
      await page.locator("#show-code").press("Enter");
      await page.waitForSelector("#phone-dialog[open]");
      assert.equal(await page.textContent("#phone-address"), url);
      assert.equal(await page.textContent("#phone-title"), await field.locator("option:checked").textContent());
      assert.ok(await page.isHidden("#results"));
      assert.ok(await page.isHidden("#recommend"));
      const pixels = await page.locator("#phone-code").evaluate(canvas => {
        const image = canvas.getContext("2d").getImageData(0, 0, 270, 270).data;
        const grid = [];
        for (let y = 3; y < 270; y += 6)
          for (let x = 3; x < 270; x += 6) grid.push(image[(y * 270 + x) * 4]);
        return grid;
      });
      const bits = Buffer.from(publicCodes.get(url), "base64");
      for (const [i, pixel] of pixels.entries()) {
        const x = i % 45 - 4, y = Math.floor(i / 45) - 4;
        const k = y * 37 + x;
        const dark = x >= 0 && x < 37 && y >= 0 && y < 37 && (bits[k >> 3] & (1 << (k % 8)));
        assert.equal(pixel, dark ? 0 : 255);
      }
      await page.keyboard.press("Escape");
      await page.waitForSelector("#phone-dialog", { state: "hidden" });
      assert.equal(await page.evaluate(() => document.activeElement.id), "show-code");
    }
    assert.equal(await field.inputValue(), "night");
    await checkCode(site + "#overnight");
    await copy.click();
    assert.deepEqual(await page.evaluate(() => window.copied), [site + "#overnight"]);

    await page.setInputFiles("#picker", {
      name: "private-health-file.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("day,type,total_sleep_duration\n2026-12-25,long_sleep,28739"),
    });
    await page.locator("#results").waitFor();
    assert.equal(await status.textContent(), "");
    assert.equal(await field.inputValue(), "night");
    await checkCode(site + "#overnight");
    assert.equal(await page.isVisible("#totals-jump"), true);
    await page.click("#totals-jump");
    assert.equal(await page.locator("#totals").evaluate((panel) => panel.open), true);
    const links = {
      viewer: "", finder: "#find-tool", reopen: "#reopen", totals: "#sleep-totals", naps: "#naps", tags: "#tag-dates", calendar: "#sleep-calendar", timing: "#sleep-clock", dates: "#compare-dates", years: "#compare-years", source: "#compare-devices", marks: "#mark-nights", trends: "#sleep-trends", weekday: "#sleep-by-weekday", measures: "#correlations",
      latest: "#last-night", night: "#overnight", stages: "#sleep-stages", sheet: "#spreadsheet", healthsheet: "#apple-spreadsheet", days: "#daily-csv", pulse: "#heart-rate-csv", workouts: "#workouts", steps: "#step-totals", crowns: "#crowns", coverage: "#check-export", log: "#sleep-log", enter: "#enter-nights",
      export: "#oura-export", apple: "#apple-health", watch: paths[2], garmin: paths[14], healthguide: paths[16], goal: paths[18], stamp: paths[20], tagguide: paths[22], sync: paths[24], files: paths[26], seconds: paths[0], desktop: paths[4], membership: paths[6], annual: paths[8], timeline: paths[10], week: paths[12],
    };
    const expected = [site + "#overnight"];
    assert.equal(await field.locator("option").count(), Object.keys(links).length);
    for (const [key, suffix] of Object.entries(links)) {
      await field.selectOption(key);
      assert.equal(await status.textContent(), "");
      assert.equal(await page.textContent("#public-address"), site + suffix);
      await copy.click();
      expected.push(site + suffix);
      assert.deepEqual(await page.evaluate(() => window.copied), expected);
    }
    await field.selectOption("desktop");
    await page.click("#language");
    assert.equal(await status.textContent(), "");
    assert.equal(await page.textContent("#public-address"), site + paths[5]);
    await copy.click();
    expected.push(site + paths[5]);
    await field.selectOption("membership");
    assert.equal(await page.textContent("#public-address"), site + paths[7]);
    await copy.click();
    expected.push(site + paths[7]);
    await field.selectOption("annual");
    assert.equal(await page.textContent("#public-address"), site + paths[9]);
    await copy.click();
    expected.push(site + paths[9]);
    await field.selectOption("watch");
    await checkCode(site + paths[3]);
    await page.evaluate(() => { window.deny = true; });
    await copy.click();
    assert.equal(await status.textContent(), "Lien non copié. Sélectionnez et copiez cette adresse · " + site + paths[3]);
    assert.deepEqual(await page.evaluate(() => window.copied), expected);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const share = page.locator("#share-public");
    assert.deepEqual(await page.evaluate(() => window.shares), []);
    assert.equal(await field.locator("optgroup").first().getAttribute("label"), "Sommeil");
    await share.press("Enter");
    assert.deepEqual(await page.evaluate(() => window.shares), [{ url: site + paths[3] }]);
    assert.equal(await status.textContent(), "");
    await page.evaluate(() => { window.shareMode = "AbortError"; });
    await share.click();
    assert.equal(await status.textContent(), "");
    await page.evaluate(() => { window.shareMode = "NotAllowedError"; });
    await field.selectOption("dates");
    await share.click();
    assert.equal(await status.textContent(), "Partage indisponible. Copiez ce lien · " + site + "#compare-dates");
    assert.deepEqual(await page.evaluate(() => window.copied), expected);
    await page.evaluate(() => { window.shareMode = "wait"; });
    await field.selectOption("enter");
    await share.click();
    assert.equal(await share.isDisabled(), true);
    await field.selectOption("calendar");
    await page.evaluate(() => window.resume());
    await page.waitForSelector("#share-public:enabled");
    assert.equal(await status.textContent(), "");
    assert.equal(await page.textContent("#public-address"), site + "#sleep-calendar");
    for (const mode of ["bad", "unsupported"]) {
      await page.evaluate((value) => { window.shareMode = value; }, mode);
      await field.selectOption("totals");
      assert.ok(await share.isHidden());
      assert.ok(await copy.isVisible());
    }
    await page.evaluate(() => { window.shareMode = ""; });
    await field.selectOption("calendar");
    await share.click();
    assert.deepEqual(await page.evaluate(() => window.shares), [
      { url: site + paths[3] }, { url: site + paths[3] }, { url: site + "#compare-dates" },
      { url: site + "#enter-nights" }, { url: site + "#sleep-calendar" },
    ]);
    assert.deepEqual(await page.evaluate(() => window.copied), expected);
    await page.click("#clear");
    assert.equal(await field.inputValue(), "viewer");
    assert.equal(await page.textContent("#public-address"), site);
    assert.equal(await status.textContent(), "");
    // Only exact public destinations can set a default. Keep private fragments out.
    for (const [suffix, key] of [
      ["#sleep-totals", "totals"], ["#sleep-trends", "trends"], ["#sleep-by-weekday", "weekday"], ["#compare-dates", "dates"], ["#compare-years", "years"],
      ["#last-night", "latest"], ["#sleep-calendar", "calendar"], ["#sleep-clock", "timing"], ["#sleep-stages", "stages"], ["#private", "viewer"],
      ["#sleep-totals?2026-12-25", "viewer"], ["#overnight/secret", "viewer"],
    ]) {
      await page.goto(new URL("index.html?lang=fr&name=private" + suffix, dir).href);
      await page.waitForFunction((value) => document.getElementById("link-to").value === value, key);
      assert.equal(await page.textContent("#public-address"), site + links[key]);
    }
    assert.deepEqual(errors, []);
  });
}
