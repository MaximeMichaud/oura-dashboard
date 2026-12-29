import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";

const dir = new URL("../streamlit/year/", import.meta.url);
const site = "https://maximemichaud.github.io/oura-dashboard/";
const paths = ["oura-export/", "fr/export-oura/", "oura-vs-apple-watch/", "fr/oura-et-apple-watch/", "oura-on-the-web/", "fr/oura-sur-ordinateur/"];

test("each canonical page has its own public preview and appears once in the sitemap", async () => {
  const xml = await readFile(new URL("sitemap.xml", dir), "utf8");
  const pages = ["", ...paths];
  assert.deepEqual([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort(), pages.map((p) => site + p).sort());
  const seen = new Set();
  for (const path of pages) {
    const html = await readFile(new URL(path + "index.html", dir), "utf8");
    assert.ok(html.includes('<link rel="canonical" href="' + site + path + '">'));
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

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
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
    for (const path of paths) {
      const guide = new URL(path + "index.html?name=private#07h02", dir);
      await page.goto(guide.href);
      const route = await page.locator("#route").count() > 0;
      const input = page.locator(route ? 'input[value="health"]' : "input").first();
      const original = path.includes("watch") ? "07:12" : "24567";
      if (route) await input.check();
      else await input.fill(original);
      const status = page.locator("#guide-status");
      const copy = page.locator("#copy-guide");
      assert.deepEqual(await page.evaluate(() => window.copied), []);
      await copy.press("Enter");
      assert.deepEqual(await page.evaluate(() => window.copied), [site + path]);
      assert.match(await status.innerText(), path.startsWith("fr/") ? /Lien copié/ : /Link copied/);
      await copy.click();
      assert.equal(await status.innerText(), site + path);
      if (route) assert.equal(await input.isChecked(), true);
      else assert.equal(await input.inputValue(), original);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    assert.deepEqual(errors, []);
  });
}
