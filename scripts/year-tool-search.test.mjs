import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import playwright from "playwright";
import { publicSite, destinations } from "../web/year/public-targets.mjs";

const viewer = new URL("../streamlit/year/index.html", import.meta.url);
const results = page => page.locator("#tools-list [data-tool]:visible").evaluateAll(list => list.map(el => el.dataset.tool));

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " compares the latest recorded night to the preceding 28 dates without moving to an older HRV", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 600 } });
    page.setDefaultTimeout(5000);
    const requests = [];
    page.on("request", r => { if (/^https?:/.test(r.url())) requests.push(r.url()); });
    await page.addInitScript(() => {
      window.sent = [];
      Object.defineProperties(navigator, {
        clipboard: { value: { writeText: async url => {
          if (window.deny) throw new Error();
          window.sent.push(url);
        } } },
        canShare: { value: () => true },
        share: { value: async payload => { window.sent.push(payload); } },
      });
    });
    const open = async (extra = "") => {
      await page.setInputFiles("#picker", {
        name: "sleepmodel.csv", mimeType: "text/csv",
        buffer: Buffer.from("day,type,total_sleep_duration,deep_sleep_duration,average_hrv\n" +
          "2027-01-03,long_sleep,20460,0,\n2027-01-03,sleep,1200,60,70\n" +
          "2026-12-05,long_sleep,3600,900,150\n2026-12-06,long_sleep,24000,0,50\n" +
          "2026-12-31,long_sleep,25200,1800,39\n2026-12-30,long_sleep,24600,900,43\n" +
          "2027-01-01,long_sleep,28800,1200,46\n2027-01-02,long_sleep,26500,,40" + extra),
      });
      await page.waitForSelector("#results");
    };
    const view = () => page.locator("#prior summary").evaluate(el => el === document.activeElement);
    const rows = async () => (await page.locator("#prior-days > div").allInnerTexts()).map(s => s.replace(/\s+/g, " "));
    await page.goto(viewer.href + "?lang=en#last-night");
    assert.ok(await page.isVisible("#start-latest"));
    await open();
    assert.ok(await view());
    assert.equal(await page.inputValue("#date"), "2027-01-03");
    assert.match(await page.textContent("#prior-window"), /Dec 6, 2026.*Jan 2, 2027/);
    const [sleep, deep, hrv] = await rows();
    assert.match(sleep, /Time asleep.*5 h 41.*1 h 19 less.*7 h 00.*5 \/ 28/);
    assert.match(deep, /Deep sleep.*0 min.*4 \/ 28/);
    assert.doesNotMatch(deep, /[0-9] min (less|longer)/);
    assert.match(hrv, /HRV.*No reading.*43 ms.*5 \/ 28/);
    await page.click("#back");
    assert.equal(await page.inputValue("#date"), "2027-01-02");
    assert.match((await rows())[2], /40 ms.*5 \/ 28/);
    await page.click("#language");
    assert.match((await rows())[0], /Sommeil.*7 h 22.*5 \/ 28/);
    await page.fill("#date", "2026-12-30");
    assert.equal(await page.inputValue("#year"), "2026");
    assert.match((await rows())[0], /6 h 50.*2 \/ 28/);
    const reply = await rows();
    await page.selectOption("#link-to", "naps");
    await page.locator("#prior summary").focus();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.id), "prior-copy");
    await page.keyboard.press("Enter");
    await page.locator("#prior-share").press("Enter");
    const address = publicSite + "#last-night";
    assert.deepEqual(await page.evaluate(() => window.sent), [address, { url: address }]);
    assert.equal(await page.inputValue("#link-to"), "naps");
    assert.equal(await page.inputValue("#date"), "2026-12-30");
    assert.deepEqual(await rows(), reply);
    await page.evaluate(() => { window.deny = true; });
    await page.click("#prior-copy");
    assert.equal(await page.innerText("#prior-status .manual-address"), address);
    await page.fill("#date", "2026-12-20");
    assert.equal((await rows()).length, 0);
    assert.match(await page.textContent("#prior-window"), /Aucune nuit/);
    await page.fill("#date", "2025-12-30");
    assert.ok(await page.isHidden("#prior"));
    await page.click("#tools");
    await page.fill("#tool-filter", "Comment ai-je dormi cette nuit ?");
    assert.equal((await results(page))[0], "latest");
    await page.locator("#tools-list [data-tool=latest]").press("Enter");
    assert.ok(await view());
    assert.equal(await page.inputValue("#date"), "2027-01-03");
    assert.equal(await page.textContent("#public-address"), publicSite + "#last-night");
    assert.match((await rows())[0], /1 h 19 de moins/);
    await page.evaluate(() => document.documentElement.style.fontSize = "200%");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.click("#clear");
    assert.equal(await page.textContent("#prior-days"), "");
    assert.equal(await page.textContent("#prior-window"), "");
    assert.equal(await page.textContent("#prior-status"), "");
    await open("\n2027-01-04,long_sleep,0,0,0");
    assert.equal(await page.locator("#prior").evaluate(el => el.open), false);
    await page.locator("#latest-jump").press("Enter");
    assert.ok(await view());
    assert.equal(await page.inputValue("#date"), "2027-01-03");
    assert.deepEqual(requests, []);
  });

  test(engine + " points missing yearly reviews to the guide without closing an open report", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 650 } });
    const requests = [];
    page.on("request", r => { if (/^https?:/.test(r.url())) requests.push(r.url()); });
    page.setDefaultTimeout(6000);
    await page.goto(viewer.href + "?lang=en#find-tool");
    const search = page.locator("#tool-filter");
    for (const opened of [false, true]) {
      const guide = page.locator(opened ? "#tool-home" : "#tools-list [data-tool=annual]");
      for (const query of [
        "No wrapped", "Where’s my Oura Wrapped?", "Missing yearly review", "I didn’t get my annual report",
        "Oura year in review 2026", "Où est mon bilan Oura ?", "Je n’ai pas reçu mon bilan annuel",
        "pas de récap cette année", "Ma rétrospective Oura", "rapport annuel manquant",
        "make my own year in review", "no year in review in my app", "Oura's yearly recap alternative",
        "why didn't I get my annual report", "pas de récap annuel dans l'appli",
        "remplacer le récap de fin d’année", "faire mon propre bilan annuel",
        "mon année Oura n'apparaît pas", "pourquoi Oura ne m'a pas envoyé mon bilan de l'année",
      ]) {
        await search.fill(query);
        await search.press("Enter");
        assert.ok(await search.evaluate(el => document.activeElement === el), query);
        assert.deepEqual(await results(page), opened ? [] : ["annual"], query);
        assert.ok(await guide.isVisible(), query);
        assert.match(await page.innerText("#tool-count"), opened ? /première nuit/ : /first recorded night/, query);
        assert.equal(await guide.getAttribute("href"), publicSite + destinations.get("annual")[Number(opened)]);
        assert.equal(await guide.getAttribute("target"), "_blank");
      }
      for (const query of [
        "reopen annual report", "monthly sleep recap", "missing data in my ZIP", "annual step count",
        "bilan comptable annuel", "bilan de mes pas en 2026", "year in review for my cat", "Spotify Wrapped", "mon bilan HTML 2026",
        "my annual report.csv", "missing night in my report", "nombre de pas cette année",
        "pas de bilan annuel de mes pas", "bilan des pas de mon année", "mon bilan de pas de cette année",
        "mon bilan annuel de pas dans l’appli", "rapport de pas Oura", "mon rapport de fin d'année sur mes pas",
        "review my app", "oura app not working", "annual report for work", "monthly report from Oura",
      ]) {
        await search.fill(query);
        if (opened) assert.notEqual(await guide.getAttribute("href"), publicSite + destinations.get("annual")[1], query);
        else assert.ok(await guide.isHidden(), query);
      }
      await page.click("#tools-dialog .close");
      if (!opened) {
        await page.click("#language");
        await page.setInputFiles("#picker", {
          name: "sleepmodel.csv", mimeType: "text/csv",
          buffer: Buffer.from("day,type,total_sleep_duration\n2026-12-27,long_sleep,25800"),
        });
        await page.waitForSelector("#results:not([hidden])");
        await page.locator("#tools").press("Enter");
      }
    }
    assert.equal(await page.inputValue("#date"), "2026-12-27");
    assert.deepEqual(requests, []);
  });

  test(engine + " finds recorded nights without assuming the export includes last night", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 655 } });
    page.setDefaultTimeout(7000);
    await page.goto(viewer.href + "?lang=en#find-tool");
    const search = page.locator("#tool-filter");
    const choose = page.locator("#tools-list [data-tool=totals]");
    const questions = [
      "the shortest night", "When did I sleep the most?",
      "La nuit où j’ai le moins dormi", "Quelle est ma nuit la plus longue ?",
    ];
    for (const opened of [false, true]) {
      for (const q of ["How did I sleep last night?", "Montre-moi ma dernière nuit mesurée",
        "HRV last night vs my usual", "Ma dernière nuit par rapport aux 28 jours précédents",
        "last night vs the previous 28 days", "Sommeil profond cette nuit"]) {
        await search.fill(q);
        await search.press("Enter");
        assert.ok(await search.evaluate(el => document.activeElement === el));
        assert.deepEqual(await results(page), ["latest"], q);
        assert.match(await page.innerText("#tool-count"), opened ? /vérifiez la date/i : /check the date/i);
      }
      for (const q of questions) {
        await search.fill(q);
        await search.press("Enter");
        assert.ok(await search.evaluate(el => document.activeElement === el));
        assert.deepEqual(await results(page), ["totals"]);
        assert.match(await page.innerText("#tool-count"), opened ? /vérifiez la date/i : /check the date/i);
      }
      for (const q of ["Longest nap", "last night’s heart rate", "Nuit la plus longue de mon chat",
        "ma dernière nuit avec ma montre", "ma dernière nuit de sommeil profond", "shortest workout", "my last 7 nights"]) {
        await search.fill(q);
        assert.notEqual((await results(page))[0], "totals");
      }
      for (const q of ["last night's heart rate", "ma dernière nuit avec ma montre", "my last 7 nights",
        "ma dernière nuit de l’année dernière", "was my HRV normal last night", "la dernière nuit de mon chat"]) {
        await search.fill(q);
        assert.ok(!(await results(page)).includes("latest"), q);
      }
      await search.fill(questions[0]);
      await choose.press("Enter");
      if (opened) break;
      await page.waitForSelector("#start-totals");
      assert.equal(new URL(page.url()).hash, "#sleep-totals");
      await page.click("#language");
      await page.setInputFiles("#picker", {
        name: "sleepmodel.csv", mimeType: "text/csv",
        buffer: Buffer.from("day,type,total_sleep_duration\n2024-02-29,long_sleep,21600\n2024-02-26,long_sleep,30600"),
      });
      await page.waitForSelector("#totals[open]");
      await page.click("#totals summary");
      await page.locator("#tools").press("Enter");
    }
    const hit = page.locator("#night-picks button").first();
    await hit.waitFor();
    assert.ok(await hit.evaluate(el => el === document.activeElement));
    assert.match(await hit.innerText(), /2024/);
    await hit.press("Enter");
    assert.equal(await page.inputValue("#date"), "2024-02-29");
    // A subsequent visit without this search opens the usual panel.
    await page.locator("#tools").press("Enter");
    await choose.press("Enter");
    assert.ok(await page.locator("#totals summary").evaluate(el => el === document.activeElement));
  });

  test(engine + " compares weekdays on the annual report, including after an import notice", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 640 } });
    page.setDefaultTimeout(6000);
    const open = async (bad = "") => {
      await page.setInputFiles("#picker", {
        name: "sleepmodel.csv", mimeType: "text/csv",
        buffer: Buffer.from("day,type,total_sleep_duration,average_hrv\n" +
          "2026-01-01,long_sleep,25200,51\n2026-01-08,long_sleep,28800,53" + bad),
      });
      await page.waitForSelector("#results");
    };
    const focus = () => page.locator("#week-profile summary").evaluate(el => document.activeElement === el);
    await page.goto(viewer.href + "?lang=en#sleep-by-weekday");
    assert.ok(await page.isVisible("#start-weekday"));
    await open();
    await page.waitForSelector("#week-days li");
    assert.ok(await focus());
    assert.match(await page.innerText("#week-days li:nth-child(4)"), /Thursday.*7 h 30.*2\s*\/\s*53/s);
    assert.match(await page.textContent("#week-note"), /Sunday night into Monday/);
    assert.equal(await page.isHidden("#week-other-year"), true);
    await page.click("#clear");

    await open("\n2027-01-01,long_sleep,21600,54");
    await page.waitForSelector("#week-days li");
    assert.match(await page.textContent("#week-title"), /2027/);
    await page.keyboard.press("Tab");
    const shortcut = page.locator("#week-other-year");
    assert.ok(await shortcut.evaluate(button => button === document.activeElement));
    assert.equal(await shortcut.textContent(), "View 2026 · 2 nights");
    await page.keyboard.press("Enter");
    assert.equal(await page.inputValue("#year"), "2026");
    assert.equal(await shortcut.textContent(), "View 2027 · 1 night");
    assert.match(await page.innerText("#week-days li:nth-child(4)"), /Thursday.*7 h 30/s);
    assert.equal(await page.locator("#week-days i").count(), 2);
    await page.click("#clear");
    assert.equal(await shortcut.textContent(), "");
    await page.goto(viewer.href + "?lang=fr#sleep-by-weekday");
    await open("\n2026-01-09,long_sleep,invalid,40");
    assert.ok(!await focus());
    assert.equal(await page.locator("#week-profile").evaluate(panel => panel.open), false);
    await page.locator("#weekday-jump").press("Enter");
    await page.waitForSelector("#week-days li");
    assert.ok(await focus());
    await page.click("#week-profile summary");
    await page.click("#metrics button:has-text('VFC')");
    await page.click("#tools");
    await page.fill("#tool-filter", "VFC par jour de la semaine");
    assert.equal((await results(page))[0], "weekday");
    await page.locator("#tools-list [data-tool=weekday]").press("Enter");
    await page.waitForSelector("#week-days li");
    assert.match(await page.innerText("#week-days li:nth-child(4)"), /Jeudi.*52 ms/s);
    assert.match(await page.textContent("#week-note"), /dimanche à lundi/);
    await page.emulateMedia({ forcedColors: "active" });
    if (await page.evaluate(() => matchMedia("(forced-colors: active)").matches)) {
      const visible = await page.locator(".week-line").evaluateAll(lines => {
        const palette = document.createElement("span");
        palette.style.background = "Canvas";
        document.body.append(palette);
        const canvas = getComputedStyle(palette).backgroundColor;
        palette.remove();
        return lines.every(line => getComputedStyle(line).backgroundImage !== "none" &&
          [...line.children].every(mark => getComputedStyle(mark).backgroundColor !== canvas));
      });
      assert.ok(visible);
    }
    assert.equal(await page.textContent("#public-address"), publicSite + "#sleep-by-weekday");
    await page.click("#clear");
    assert.equal(await page.locator("#week-days li").count(), 0);
  });

  test(engine + " tools accept typing after a click and leave the on-screen keyboard closed after a tap", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, hasTouch: true, viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(6000);
    await page.goto(viewer.href + "?lang=fr");
    await page.tap("#tools");
    assert.ok(await page.locator("#tools-dialog .close").evaluate(button => document.activeElement === button));
    await page.keyboard.press("Escape");
    await page.click("#tools");
    await page.keyboard.type("mes couronnes");
    assert.equal(await page.inputValue("#tool-filter"), "mes couronnes");
    assert.deepEqual(await results(page), ["crowns"]);
  });

  test(engine + " questions keep the current report and only open a fresh tool on request", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    // Intercept the new tab before it loads. Firefox's offline mode would
    // show its own error document before the test can supply the response.
    const page = await browser.newPage({ viewport: { width: 320, height: 568 } });
    page.context().setDefaultTimeout(6000);
    page.context().setDefaultNavigationTimeout(7000);
    const input = page.locator("#tool-filter");
    const link = page.locator("#tool-home");
    const reset = page.locator("#tool-reset");
    const notice = page.locator("#tool-count");
    const requestURLs = [];
    await page.context().route(/^https?:/, route => {
      requestURLs.push(route.request().url());
      return route.fulfill({ contentType: "text/html", body: "<title>Public page</title>" });
    });
    const query = async (q, key) => {
      await input.fill(q);
      assert.equal((await results(page))[0], key, q);
      assert.match(await notice.innerText(), /suggestion/i);
      await input.press("Enter");
      assert.ok(await input.evaluate(f => f === document.activeElement));
      assert.ok(await link.isHidden());
      assert.ok(await reset.isHidden());
    };
    for (const lang of ["en", "fr"]) {
      const url = viewer.href + "?lang=" + lang + "#find-tool";
      await page.goto(url);
      await page.reload();
      await input.waitFor();
      for (const q of ["What time should my son fall asleep?", "Combien d’heures doit dormir un enfant ?",
        "Que veut dire la variabilité cardiaque ?", "Le café empêche-t-il de dormir ?", "What is heart rate variability?",
        "send flowers to my sister", "effacer une tache de vin", "Best brunch on Sundays?",
        "average monthly expenses", "What is a good monthly sleep average?", "moyenne de sommeil conseillée pour un bébé",
        "Il manque du lait dans le frigo", "missing cat poster", "Pixel Watch battery", "charger ma Galaxy Watch"]) {
        await input.fill(q);
        assert.deepEqual(await results(page), [], q);
        assert.ok(await link.isHidden());
        assert.ok(await reset.isVisible());
      }
      for (const q of ["courbe de la durée de sommeil", "sleep duration graph", "tracer mon sommeil nuit après nuit",
        "my sleep over 90 days", "mon sommeil sur 90 jours", "heures de sommeil sur 6 mois",
        "graph of hours slept each night", "sleep time line graph", "my nightly sleep over 6 months"]) {
        await query(q, "trends");
        assert.match(await notice.innerText(), /Each night|Chaque nuit/, q);
      }
      for (const q of ["sleep graph one night", "courbe du sommeil de cette nuit", "sleep score graph",
        "sleep stages graph", "ma VFC pendant la nuit", "graph of hours slept last night", "mes pas sur 7 jours",
        "mon sommeil sur 30 jours vs 60 jours", "duration 90 days", "sleep hours to Excel"]) {
        await input.fill(q);
        assert.doesNotMatch(await notice.innerText(), /Each night and|Chaque nuit et/, q);
      }
      await query("Export Oura custom tags to Excel", "tags");
      for (const q of ["All tags xlsx", "export all my tags with dates to Excel", "tous mes tags dans un tableur",
        "exporter l’historique des étiquettes", "Excel · Tous les tags de cet historique"]) {
        await query(q, "tags");
      }
      await query("Tags to CSV", "tags");
      await query("Télécharger les dates d’un tag", "tags");
      await query("Combien d’heures de sommeil profond ai-je eues mardi dernier ?", "trends");
      assert.ok((await results(page)).includes("stages"));
      for (const q of ["monthly average", "durée moyenne de sommeil chaque mois", "average hours slept each month"]) {
        await query(q, "totals");
        assert.match(await notice.innerText(), /Monthly averages|Moyennes mensuelles/);
      }
      for (const q of ["Galaxy Watch", "compare Fitbit with Oura", "sommeil Pixel Watch 3", "Samsung Health"]) {
        await query(q, "source");
        assert.match(await notice.innerText(), /by hand|à la main/);
      }
      await query("average sleep each year", "totals");
      assert.match(await notice.innerText(), /Report year|Année du bilan/);
      for (const q of ["monthly average HRV", "monthly deep sleep average", "moyenne mensuelle de mes pas"]) {
        await input.fill(q);
        assert.ok(!(await results(page)).includes("totals"));
      }
      for (const q of ["Deep sleep %", "How much of my sleep was deep sleep this year?", "What % of my sleep was deep?",
        "Light sleep percentage", "REM sleep share", "Share of core sleep", "Monthly deep sleep average",
        "Pourcentage de sommeil profond", "Quelle part de mon sommeil est du sommeil paradoxal ?",
        "Sommeil léger en %", "Pourcentage de sommeil lent", "Part de sommeil profond en mars 2025"]) {
        await query(q, "trends");
        assert.match(await notice.innerText(), /share of time asleep|sa part du sommeil/, q);
      }
      for (const q of ["Fat percentage", "Share my REM sleep chart", "What percentage of REM is normal?",
        "Quelle part de sommeil profond devrais-je avoir ?", "Partager mon sommeil paradoxal", "REM sleep to Google Sheets"]) {
        await input.fill(q);
        assert.doesNotMatch(await notice.innerText(), /share of time asleep|sa part du sommeil/, q);
      }
      await query("what can I print for my sleep appointment?", "log");
      await query("Si je ferme cet onglet, mes données restent-elles ?", "privacy");
      await query("Can I do this from my iPhone?", "apple");
      await query("Je dors-tu mieux la fin de semaine ?", "trends");
      await query("Which day do I sleep the most?", "weekday");
      await query("Mon sommeil du lundi au dimanche", "weekday");
      for (const question of ["Sleep on Friday vs Monday", "Heure du coucher les mardis"]) await query(question, "weekday");
      for (const question of ["Sleep last Friday", "Sunday night song", "Journal de sommeil pour lundi", "Tuesday sleep score"]) {
        await input.fill(question);
        assert.ok(!(await results(page)).includes("weekday"), question);
      }
      for (const q of ["Exclure une nuit", "My average without that night", "Excel sans les nuits marquées",
        "Leave one night out", "Don't count this night", "Export unmarked nights"]) {
        await query(q, "marks");
        assert.match(await notice.innerText(), /moyenne|average/);
      }
      for (const q of ["Nuits sans bague", "Exclure les pas de la nuit", "Ignore my night shift",
        "I sleep without a ring at night", "delete one night in the Oura app", "Moyenne sans les siestes"]) {
        await input.fill(q);
        assert.ok(!(await results(page)).includes("marks"), q);
      }
      await query("Nuits manquantes", "coverage");
      for (const q of ["Resting heart rate trend", "Évolution du pouls au repos",
        "Graph of my lowest heart rate", "Ma fréquence cardiaque au repos sur la durée"]) {
        await query(q, "trends");
        assert.match(await notice.innerText(), /Lowest heart rate|Pouls minimum/);
      }
      for (const q of ["Did I sleep longer after hiking?", "VFC après le vélo",
        "Est-ce que je dors mieux après le yoga ?", "Compare my sleep on workout days",
        "Did running affect my sleep?", "VFC les jours où je cours", "Le vélo influence-t-il ma VFC ?"]) {
        await query(q, "marks");
        assert.match(await notice.innerText(), /Use Oura workouts|Utiliser mes séances Oura/);
      }
      for (const q of ["Can I get a workout plan for better sleep?", "Le sommeil du chat après le yoga",
        "Do I need to sleep after exercise?", "Can I run after a bad night?", "HRV during my workout",
        "Does sleep affect training?", "Does my HRV affect my running?", "Mon sommeil après les cours"]) {
        await input.fill(q);
        assert.ok(!(await results(page)).includes("marks"), q);
      }
      for (const question of ["Awake times", "When did Oura mark me awake?", "Mes réveils nocturnes",
        "À quel moment ai-je été éveillée cette nuit ?", "Horaires des phases de sommeil",
        "See the exact times of my sleep stages", "À quelle heure étais-je en sommeil profond ?"]) {
        await query(question, "night");
        assert.match(await notice.innerText(), /Awake times|Plages d’éveil/);
      }
      for (const question of ["Steps and sleep", "Do I sleep longer after walking more?", "Does my step count matter for deep sleep?",
        "Activity burn vs REM sleep", "Je dors plus si je marche plus ?", "Plus de pas, plus de sommeil",
        "Quel lien entre mes calories actives et ma VFC ?", "Les pas et le sommeil"]) {
        await query(question, "measures");
        assert.match(await notice.innerText(), /scores/i);
        assert.deepEqual(await results(page), ["measures", "trends"]);
      }
      for (const control of ["Awake time in my spreadsheet", "What time do I usually wake up?", "Pourquoi je me réveille la nuit ?"]) {
        await input.fill(control);
        assert.notEqual((await results(page))[0], "night", control);
      }
      for (const q of ["daytime heart rate trend", "mean heart rate while awake", "awake HR by week",
        "awake pulse", "daytime heart rate by day week month year", "year of awake pulse readings",
        "moyenne de mon pouls en journée", "pouls moyen de jour", "moyenne des relevés awake",
        "pouls en journée sur plusieurs années", "pouls de jour par semaine mois et année",
        "tendance de ma fréquence cardiaque diurne", "évolution du pouls quand je suis éveillé"]) {
        await query(q, "pulse");
        assert.match(await notice.innerText(), /Daily mean · awake|Moyenne par jour · awake/, q);
      }
      for (const q of ["awake", "daytime stress", "time awake", "éveillé pendant la nuit", "heart rate in bed",
        "daily heart rate", "pouls moyen", "pouls au repos", "resting heart rate trend", "pouls au réveil",
        "daytime HRV", "VFC en journée", "compare yearly resting pulse", "pouls au repos par année", "awake hr 120 bpm", "is my awake heart rate dangerous?"]) {
        await input.fill(q);
        assert.doesNotMatch(await notice.innerText(), /Daily mean · awake|Moyenne par jour · awake/, q);
      }
      for (const q of ["sleep regularity", "irregular schedule", "how consistent is my wake-up time",
        "do I go to bed at the same time?", "régularité", "horaires irréguliers", "je me couche plus régulièrement",
        "est-ce que je me lève à la même heure ?", "mes heures de coucher sont-elles régulières ?"]) {
        await query(q, "trends");
        assert.match(await notice.innerText(), /Bedtime or Wake-up|Coucher ou Lever/);
        assert.match(await notice.innerText(), /Last 90 days|90 derniers jours/);
      }
      for (const q of ["regular steps", "pas réguliers", "regular medication", "score de régularité",
        "irregular heart rate", "rythme irrégulier", "cycles irréguliers", "how to fix irregular sleep",
        "why is my sleep irregular?", "my usual bedtime", "quand je me couche le vendredi"]) {
        await input.fill(q);
        assert.doesNotMatch(await notice.innerText(), /Bedtime or Wake-up|Coucher ou Lever/, q);
      }
      for (const q of ["missing steps", "days with no steps", "non_wear_time", "days without my ring",
        "non-wear days", "0 steps", "which days did I not wear my ring?", "jours de non-port",
        "jours sans ma bague", "pas manquants", "zéro pas", "pas en conflit", "jours sans pas"]) {
        await query(q, "steps");
        assert.match(await notice.innerText(), /Why are some step counts missing|Pourquoi manque-t-il des pas/);
      }
      for (const q of ["pas de bague", "not wearing my watch", "non-wear while asleep", "regular sleep with Oura",
        "pourquoi je ne dors pas", "pas de données de sommeil", "missing steps on my Apple Watch"]) {
        await input.fill(q);
        assert.doesNotMatch(await notice.innerText(), /Why are some step counts missing|Pourquoi manque-t-il des pas/);
      }
      for (const q of ["pas par semaine", "mes pas de la semaine dernière", "nombre de pas hebdomadaire",
        "total steps per week", "weekly steps CSV", "step count last week", "how many steps did I take this week?",
        "combien de pas ai-je faits la semaine dernière ?", "weekly steps all", "weekly steps across several years",
        "total weekly steps since 2022", "weekly steps csv for the whole history", "pas par semaine toutes les années",
        "pas hebdomadaires sur tout l’historique", "total de pas par semaine en 2026", "mes pas par semaine de 2024 à 2026"]) {
        await query(q, "steps");
        assert.match(await notice.innerText(), /all years in the file|toutes les années du fichier/i);
      }
      for (const q of ["Pourquoi je ne dors pas cette semaine ?", "Pas de ZIP cette semaine",
        "steps and sleep per week", "les pas de la veille et la VFC par semaine", "weekly steps 12345",
        "weekly steps 2025-03-14", "les pas par semaine sur Strava", "toutes les semaines sans sommeil",
        "compare my last week with this week"]) {
        await input.fill(q);
        assert.notEqual((await results(page))[0], "steps", q);
      }
      for (const question of ["Export my sleep in March", "CSV for one specific month", "Excel pour novembre",
        "Oura selected month sleep data export", "REM sleep to Google Sheets for March",
        "csv sommeil 2025-03", "CSV 03/2025", "Download sleep 2024-02",
        "Exporter mon sommeil de mars", "Télécharger mes nuits de février 2026"]) {
        await query(question, "sheet");
        assert.match(await notice.innerText(), /month and year|mois et l’année/i);
      }
      for (const question of ["Print a sleep report for March", "PDF for a single month", "Journal du sommeil pour un mois",
        "PDF du 12/2025", "Sleep log for 2026-11"]) {
        await query(question, "log");
        assert.match(await notice.innerText(), /month and year|mois et l’année/i);
      }
      for (const question of ["Excel with steps and sleep in December", "Exporter mes pas de mars en CSV",
        "Exporter mes pas du mois de mars en CSV", "Export steps 2025-12", "Scores 03/2025 CSV"]) {
        await query(question, "days");
        assert.match(await notice.innerText(), /Add nights|Ajouter les nuits/);
      }
      for (const question of ["CSV de glucose en mars", "GPS export for July", "mon stress en PDF en mars",
        "February steps by week", "a monthly average of my sleep", "pas de fichier en mars", "steps by month CSV",
        "export tags to Excel", "naps every month", "CSV sommeil 2025-13", "Excel 00/2025",
        "Excel 2025-03-01", "CSV 05/03/2026", "CSV 03/2025/12", "PDF de 2025-03.5", "data_2025-03.csv",
        "2025-03 2025-04 CSV", "mars 2025-03 50 xlsx"]) {
        await input.fill(question);
        assert.doesNotMatch(await notice.innerText(), /month and year|mois et l’année/i);
      }
      for (const q of ["My all-time high for Readiness", "What is my career high sleep score?",
        "Highest Oura activity score", "Was my sleep score ever 100?", "My best score in 2025",
        "Highest score over all years", "Peak sleep score", "All-time highest Readiness",
        "Quand ai-je obtenu mon meilleur score de sommeil ?", "Mon record de préparation",
        "Quelle est ma meilleure note de sommeil ?", "Est-ce que j’ai déjà eu 100 au score de sommeil ?"]) {
        await query(q, "crowns");
        assert.match(await notice.innerText(), /My highest scores|Mes meilleurs scores/);
        assert.match(await notice.innerText(), /All years in these files|Toutes les années de ces fichiers/);
      }
      for (const q of ["My highest score in my whole history", "Mon meilleur score Oura depuis le début"]) {
        await input.fill(q);
        assert.equal((await results(page))[0], "crowns", q);
      }
      for (const q of ["World record for the best Oura score", "Highest possible score", "My HRV record",
        "How can I get a higher score?", "Record my sleep", "My biggest step count", "Record a workout",
        "Mon record de course", "What is a 100 Sleep Score?", "Quelle dose pour une meilleure note de sommeil ?",
        "Quel est le meilleur score possible ?", "Une note à mon réveil", "Record de température"]) {
        await input.fill(q);
        assert.doesNotMatch(await notice.innerText(), /My highest scores|Mes meilleurs scores/);
      }
      await query("My steps and sleep on one card", "days");
      await query("Une carte avec mon sommeil et mes pas", "days");
      for (const question of ["Excel with sleep and steps on the same date", "sommeil et pas dans Excel",
        "HRV and step count in Google Sheets", "une ligne par date avec mes pas et ma VFC en CSV",
        "download steps to CSV", "export yesterday’s steps to Excel", "score de sommeil préparation activité Excel"]) {
        await query(question, "days");
        assert.match(await notice.innerText(), /activity date|date de l’activité/);
        assert.match(await notice.innerText(), /Add nights|Ajouter les nuits/);
      }
      for (const question of ["sleep with previous day steps CSV", "Excel sommeil et pas de la veille", "Sommeil et pas de la veille en CSV en mars"]) {
        await query(question, "sheet");
        assert.match(await notice.innerText(), /previous.day steps|pas de la veille/);
      }
      for (const question of ["My sleep to Excel", "Sommeil et VFC dans mon tableur", "je n’ai pas de fichier Excel",
        "How to export tags to CSV", "total steps by month CSV", "My workout heart rate in CSV"]) {
        await input.fill(question);
        assert.doesNotMatch(await notice.innerText(), /activity date|date de l’activité/);
      }
      for (const q of ["export GPS for March", "export de ma glycémie en mars", "importation CSV de glucose en mars"]) {
        await input.fill(q);
        assert.deepEqual(await results(page), [], q);
      }
      await query("Share my Oura totals", "days");
      await query("Une image de mes totaux Oura", "days");
      await query("Why is my ZIP unreadable?", "coverage");
      await query("How can my sister try this?", "share");
      await query("This month vs last", "dates");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await page.setInputFiles("#picker", {
        name: "private40793.csv", mimeType: "text/csv",
        buffer: Buffer.from("day,type,total_sleep_duration,deep_sleep_duration\n" +
          "2026-12-30,long_sleep,22222,3500\n2026-12-31,long_sleep,24567,3600"),
      });
      await page.waitForSelector("#results");
      await page.fill("#date", "2026-12-31");
      await page.click("#tools");
      assert.equal(await page.inputValue("#date"), "2026-12-31");
      await query("What percentage of my sleep was deep sleep?", "trends");
      await query("Pourcentage de sommeil lent profond", "trends");
      await input.fill("Sommeil paradoxal en pourcentage");
      assert.deepEqual(await results(page), []);
      assert.match(await notice.innerText(), /No readings for this stage|Aucun relevé pour cette phase/);
      for (const [q, key] of [
        ["Faire une sauvegarde de mon bilan avant de fermer", "save"],
        ["If I close this tab will it all be gone?", "save"],
        ["Effacer tout", "privacy"], ["Wipe my info", "privacy"],
        ["Is this uploaded anywhere?", "privacy"],
        ["Tell a friend", "share"], ["Envoyer à une amie", "share"],
        ["Am I sleeping more on Saturdays?", "weekday"],
        ["I need to back up my sleep report before leaving", "save"],
        ["I want to download my heart rate data for a workout", "pulse"],
        ["Télécharger mes données de sommeil pour mon tableur", "sheet"],
        ["Total de sommeil entre deux dates", "sheet"],
        ["Total de sommeil sur 30 jours", "sheet"],
        ["Moyenne de sommeil par mois", "totals"],
        ["My average sleep over a date range", "sheet"],
        ["Can I download a file with my steps for each day?", "days"],
        ["Sleep and steps spreadsheet", "days"], ["VFC et pas en CSV", "days"],
        ["Imprimer mes nuits sans fichier à envoyer", "log"],
        ["Combien de temps ai-je dormi pendant mes siestes en vacances ?", "naps"],
        ["sommeil total siestes comprises", "naps"], ["Total sleep with naps", "naps"],
        ["nuits fractionnées", "naps"], ["sleep in two parts", "naps"],
        ["two long sleeps on the same date", "naps"], ["deuxième sommeil principal", "naps"],
        ["Who else can look at this file?", "privacy"],
        ["Est-ce que vous gardez mes informations ?", "privacy"],
        ["Combien d’heures de sommeil profond ai-je eues mardi dernier ?", "trends"],
      ]) await query(q, key);
      assert.deepEqual(await results(page), ["trends"]);
      for (const q of ["two sleep trackers", "all sleep data", "two sleep charts", "diary for two sleep periods"]) {
        await input.fill(q);
        assert.ok(!(await results(page)).includes("naps"), q);
      }
      for (const term of ["Time in bed", "temps au lit", "time_in_bed", "Time in bed vs last year"]) {
        await input.fill(term);
        assert.match(await notice.innerText(), /No confirmed time in bed|aucun temps au lit confirmé/);
        await input.press("Enter");
        assert.ok(await input.evaluate(f => f === document.activeElement));
      }
      for (const term of ["vfc basse", "HRV dropped", "VFC", "ma VFC par rapport à l’an passé",
        "compare HRV over two years", "VFC 9 mois", "HRV over 90 days"]) {
        await input.fill(term);
        assert.match(await notice.innerText(), /No HRV|aucun relevé de VFC/);
        await input.press("Enter");
        assert.ok(await input.evaluate(f => f === document.activeElement));
      }
      await input.fill("Resting HR over time");
      assert.deepEqual(await results(page), ["trends"]);
      assert.match(await notice.innerText(), /no nightly minimum|aucun pouls minimum/i);
      await input.press("Enter");
      assert.ok(await input.evaluate(f => f === document.activeElement));
      await query("Mes nuits après une randonnée", "marks");
      assert.match(await notice.innerText(), /Use Oura workouts|Utiliser mes séances Oura/);
      await input.fill("HRV after a run");
      assert.deepEqual(await results(page), ["marks"]);
      assert.match(await notice.innerText(), /No HRV|aucun relevé de VFC/);
      await input.fill("How many hours of REM did I get last month?");
      assert.deepEqual(await results(page), []);
      assert.match(await notice.innerText(), /No readings|Aucun relevé/);
      for (const [q, id] of [
        ["Je viens de recevoir mon ZIP, par où commencer ?", "coverage"],
        ["Je n’ai pas de fichier, j’ai tout sur papier", "enter"],
        ["Steps and sleep", "measures"], ["Calories actives et sommeil paradoxal", "measures"],
        ["I want to load a backup file", "reopen"],
        ["Mes nuits manquantes", "coverage"],
        ["Compare two Oura exports", "coverage"], ["Comparer deux ZIP", "coverage"],
        ["Est-ce qu’il me manque des nuits ? J’ai enlevé ma bague plusieurs fois.", "coverage"],
        ["My sleep graph has missing nights", "coverage"],
        ["Plages d’éveil", "night"], ["I woke up during the night", "night"],
        ["Détail d’une nuit", "night"], ["explorer une nuit", "night"], ["Inside one night", "night"],
        ["phases", "stages"], ["phases de plusieurs nuits", "stages"], ["Sleep stages across nights", "stages"],
        ["Where do I get my ZIP?", "export"],
      ]) {
        await input.fill(q);
        assert.deepEqual(await results(page), []);
        assert.ok(await link.isVisible(), q);
        if (id === "coverage" && /[Cc]ompar/.test(q))
          assert.match(await notice.innerText(), /newer ZIP first|ZIP le plus récent/, q);
        if (id === "night" || id === "stages") {
          assert.match(await notice.innerText(), /Oura ZIP|ZIP Oura/, q);
          assert.equal(await page.inputValue("#date"), "2026-12-31");
        }
        if (id === "measures") {
          assert.match(await notice.innerText(), q.includes("Calories") ? /calories/i : /steps|pas/i);
          assert.equal(await page.inputValue("#date"), "2026-12-31");
        }
        assert.equal(await link.getAttribute("href"), publicSite + destinations.get(id));
        assert.equal(await link.getAttribute("target"), "_blank");
        assert.match(await link.getAttribute("rel"), /\bnoreferrer\b/);
        await input.press("Enter");
        assert.ok(await input.evaluate(f => f === document.activeElement));
      }
      const before = requestURLs.length;
      await input.press("Tab");
      assert.ok(await link.evaluate(a => a === document.activeElement));
      const [popup] = await Promise.all([page.waitForEvent("popup"), link.press("Enter")]);
      await popup.waitForLoadState("domcontentloaded");
      assert.equal(popup.url(), publicSite + "#oura-export");
      assert.equal(await popup.title(), "Public page");
      assert.deepEqual(requestURLs.slice(before), [publicSite]);
      assert.equal(await popup.evaluate(() => window.opener), null);
      await popup.close();
      await input.fill("gliese");
      assert.ok(await link.isHidden());
      assert.equal(await link.getAttribute("href"), null);
      assert.doesNotMatch(await notice.innerText(), /home|accueil/i);
      await reset.click();
      assert.equal(await input.inputValue(), "");
      assert.ok(await input.evaluate(f => f === document.activeElement));
      assert.ok((await results(page)).includes("save"));
      await input.press("Escape");
      assert.ok(await page.isVisible("#results"));
      assert.equal(await page.inputValue("#date"), "2026-12-31");
      assert.equal(page.url(), url);
    }
    assert.deepEqual(requestURLs, [publicSite, publicSite]);
  });

  test(engine + " comparing years from Tools uses matching dates, never two independent periods", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 650 } });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.setDefaultTimeout(7500);
    const file = rows => ({
      name: "sleepmodel.csv", mimeType: "text/csv",
      buffer: Buffer.from(["day;type;total_sleep_duration", ...rows.toReversed()].join("\n")),
    });
    const nights = (y, d, n, sec) => Array.from({ length: n }, (_, i) =>
      y + "-01-" + String(i + d).padStart(2, "0") + ";long_sleep;" + sec);
    const base = [...nights(2025, 5, 5, 25200), ...nights(2025, 10, 10, 32400)];
    const current = [...nights(2026, 5, 5, 27000), ...nights(2026, 25, 1, 27000)];
    const open = async q => {
      await page.click("#tools");
      await page.fill("#tool-filter", q);
      assert.deepEqual(await results(page), ["years"]);
      await page.keyboard.press("Enter");
      assert.ok(await page.isVisible("#tools-dialog"));
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement.dataset.tool), "years");
      await page.keyboard.press("Enter");
    };
    for (const lang of ["fr", "en"]) {
      await page.goto(viewer.href + "?lang=" + lang + "#find-tool");
      await page.keyboard.press("Escape");
      await open("compare two years on matching dates");
      await page.waitForSelector("#start-years:visible");
      assert.equal(await page.textContent("#public-address"), publicSite + "#compare-years");
      await page.setInputFiles("#picker", file([...base, ...current]));
      await page.waitForSelector("#baseline:focus");
      assert.equal(await page.inputValue("#baseline"), "2025");
      assert.match(await page.textContent("#change"), /30 min (de plus|longer)/);
      await page.uncheck("#matched");
      assert.match(await page.textContent("#change"), /1 h 30 (de moins|less)/);
      assert.match(await page.textContent("#range-note"), /2025.*19.*2026.*25.*[Mm][ée]dian/s);
      await open("comparer deux années aux mêmes dates");
      await page.waitForSelector("#baseline:focus");
      assert.ok(await page.isChecked("#matched"));
      assert.match(await page.textContent("#change"), /30 min (de plus|longer)/);
      await page.click("#change-year");
      assert.equal(await page.evaluate(() => document.activeElement.id), "year");
      await page.click("#clear");
      await page.setInputFiles("#picker", file([...base, ...nights(2026, 25, 1, 27000)]));
      await page.waitForSelector("#baseline:focus");
      assert.match(await page.textContent("#change"), /Aucune date commune|No matching dates/);
      await page.selectOption("#year", "2025");
      assert.equal(await page.inputValue("#baseline"), "2026");
      assert.ok(await page.isChecked("#matched"));
      assert.match(await page.textContent("#change"), /Aucune date commune|No matching dates/);
      await page.selectOption("#baseline", "history");
      await page.click("#language");
      assert.equal(await page.inputValue("#baseline"), "history");
      await page.click("#language");
      await page.click("#clear");

      // A warning should keep the focus at the top without changing the comparison.
      const skipped = "2026-01-26;long_sleep;";
      await page.setInputFiles("#picker", file([...base, ...current, skipped]));
      await page.waitForSelector("#skipped:visible");
      assert.equal(await page.evaluate(() => document.activeElement.id), "report-title");
      assert.equal(await page.inputValue("#baseline"), "2025");
      assert.match(await page.textContent("#change"), /30 min (de plus|longer)/);
      await page.uncheck("#matched");
      await page.click("#export");
      const [saved] = await Promise.all([page.waitForEvent("download"), page.click("#save-report")]);
      const report = { name: "saved.html", mimeType: "text/html", buffer: await readFile(await saved.path()) };
      await saved.delete();
      const ordinary = await browser.newPage({ offline: true });
      ordinary.setDefaultTimeout(6000);
      await ordinary.goto(viewer.href + "?lang=" + lang + "#reopen");
      await ordinary.setInputFiles("#picker", report);
      await ordinary.waitForSelector("#skipped:visible");
      assert.equal(await ordinary.isChecked("#matched"), false);
      assert.match(await ordinary.textContent("#change"), /1 h 30 (de moins|less)/);
      await ordinary.close();
      await page.click("#clear");
      await page.setInputFiles("#picker", report);
      await page.waitForSelector("#skipped:visible");
      assert.ok(await page.isChecked("#matched"));
      assert.match(await page.textContent("#change"), /30 min (de plus|longer)/);
      await page.click("#clear");
      await page.setInputFiles("#picker", file([...base, ...current.slice(0, 3), skipped]));
      await page.waitForSelector("#skipped:visible");
      assert.equal(await page.inputValue("#baseline"), "2025");
      assert.match(await page.textContent("#change"), /five measured nights|cinq nuits mesurées/);
      await page.click("#clear");
      await page.setInputFiles("#picker", file([...current, skipped]));
      await page.waitForSelector("#skipped:visible");
      assert.ok(await page.isVisible("#years-unavailable"));
      await page.click("#clear");
      await page.setInputFiles("#picker", file(current));
      await page.waitForSelector("#years-unavailable:focus");
      assert.ok(await page.isHidden("#baseline"));
      assert.ok(await page.isHidden("#change-year"));
      await page.click("#clear");
    }
    assert.deepEqual(errors, []);
  });

  test(engine + " holding Enter in tools stops at the selected destination", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true });
    page.setDefaultTimeout(6500);
    const sideEffects = [];
    page.on("filechooser", () => sideEffects.push("file picker"));
    page.on("download", () => sideEffects.push("download"));
    const repeat = async () => {
      for (let i = 0; i < 4; i++) await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
    };
    await page.goto(viewer.href + "?lang=fr");
    await page.focus("#tools");
    await page.keyboard.down("Enter");
    await page.waitForSelector("#tools-dialog[open]");
    await repeat();
    assert.ok(await page.locator("#tool-filter").evaluate(field => document.activeElement === field));
    await page.fill("#tool-filter", "hors ligne");
    await page.keyboard.down("Enter");
    await page.waitForSelector("#privacy-dialog[open]");
    await repeat();
    assert.ok(await page.isVisible("#offline-copy"));
    assert.deepEqual(sideEffects, []);
    await page.keyboard.press("Escape");
    await page.locator("#tools").press("Enter");
    await page.fill("#tool-filter", "rouvrir mon bilan");
    await page.keyboard.down("Enter");
    await page.waitForSelector("#reopen-label");
    await repeat();
    assert.equal(await page.evaluate(() => document.activeElement.id), "choose");
    assert.deepEqual(sideEffects, []);
    const choice = page.waitForEvent("filechooser");
    await page.keyboard.press("Enter");
    await (await choice).setFiles([]);
    assert.deepEqual(sideEffects, ["file picker"]);
  });

  test(engine + " a shared tool finder opens ready to type and never carries the query", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 360, height: 640 } });
    page.setDefaultTimeout(6500);
    const input = page.locator("#tool-filter");
    const dialog = page.locator("#tools-dialog");
    for (const lang of ["fr", "en"]) {
      const url = viewer.href + "?lang=" + lang + "#find-tool";
      await page.goto(url);
      await dialog.waitFor();
      assert.ok(await input.evaluate(field => field === document.activeElement));
      assert.equal(await input.inputValue(), "");
      await page.keyboard.type("private40793");
      assert.equal(await input.inputValue(), "private40793");
      assert.equal(page.url(), url);
      assert.equal(await page.textContent("#public-address"), publicSite + "#find-tool");
      await page.keyboard.press("Escape");
      assert.equal(await input.inputValue(), "");
      await input.fill(lang === "fr" ? "combien de siestes" : "how many naps");
      await input.press("Enter");
      await page.waitForSelector("#naps-dialog[open]");
      assert.equal(await page.textContent("#public-address"), publicSite + "#naps");
      await page.keyboard.press("Escape");
      await page.goBack();
      await dialog.waitFor();
      assert.equal(await input.inputValue(), "");
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await page.evaluate(() => document.activeElement.id), "tools");
      await page.goto(viewer.href + "?lang=" + lang + "#find-tool?private40793");
      await page.waitForFunction(() => document.querySelector("#link-to").value === "viewer");
      assert.equal(await dialog.isVisible(), false);
      assert.equal(await page.textContent("#public-address"), publicSite);
    }
  });

  test(engine + " finds tools in both languages without searching private readings", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 568 } });
    page.setDefaultTimeout(6000);
    const problems = [];
    page.on("pageerror", error => problems.push(error.message));
    page.on("request", r => { if (!/^(file|data|blob):/.test(r.url())) problems.push(r.url()); });
    const input = page.locator("#tool-filter");
    async function open() {
      await page.locator("#tools").press("Enter");
      await page.waitForSelector("#tools-dialog[open]");
      assert.ok(await input.evaluate(el => el === document.activeElement));
      assert.equal(await input.inputValue(), "");
      await page.keyboard.type("export csv");
      assert.equal(await input.inputValue(), "export csv");
      await input.press("Escape");
      assert.equal(await input.inputValue(), "");
    }
    for (const lang of ["en", "fr"]) {
      const url = viewer.href + "?lang=" + lang;
      await page.goto(url);
      await open();
      const all = await results(page);
      // The finder has a public link but never offers itself as a result.
      const keys = [...destinations.keys()].filter(key => key !== "finder");
      assert.deepEqual(all.slice().sort(), [...keys, "share", "offline", "privacy"].sort());
      for (const [key, paths] of destinations) {
        if (!Array.isArray(paths)) continue;
        const guide = page.locator('#tools-list [data-tool="' + key + '"]');
        assert.equal(await guide.getAttribute("href"), publicSite + paths[lang === "fr" ? 1 : 0]);
        assert.equal(await guide.getAttribute("target"), "_blank");
        assert.equal(await guide.getAttribute("rel"), "noreferrer");
        assert.equal(await guide.locator("use").getAttribute("href"), "#external");
        assert.match(await guide.getAttribute("aria-description"), lang === "fr" ? /onglet/ : /new tab/);
      }
      for (const [query, key] of [
        ["FREQUENCE cardiaque CSV", "pulse"], ["Oura triple crown", "crowns"],
        ["How often did I run this year?", "workouts"], ["When was my last yoga workout?", "workouts"],
        ["workout.csv", "workouts"], ["App Data/WORKOUT_2026-01-01_2026-12-31.csv", "workouts"],
        ["Combien de sorties à vélo en 2026 ?", "workouts"], ["historique des entraînements", "workouts"],
        ["Pouls pendant un entraînement", "pulse"], ["Sommeil après le sport", "marks"],
        ["highest sleep score", "crowns"], ["my best readiness score", "crowns"],
        ["meilleur score de sommeil", "crowns"], ["mon score de préparation le plus élevé", "crowns"],
        ["weekly scores", "crowns"], ["scores par semaine", "crowns"],
        ["scores par mois", "crowns"], ["monthly scores", "crowns"],
        ["readiness calendar", "crowns"], ["calendrier des scores", "crowns"],
        ["habitudes", "tagguide"], ["étiquettes", "marks"], ["tag.csv", "marks"], ["customtagtype.csv", "tags"], ["corrélation", "measures"],
        ["Oura sans abonnement", "membership"], ["sleep_stage", "stages"],
        ["readiness", "days"], ["APPLE SANTE EXCEL", "healthsheet"],
      ]) {
        await input.fill(query);
        assert.ok((await results(page)).includes(key), query);
      }
      for (const [query, key] of [
        ["sommeil week-end", "trends"], ["weekend sleep", "trends"], ["weekdays", "trends"],
        ["pas par semaine", "steps"], ["weekly steps", "steps"], ["pas année", "steps"], ["combien de pas cette année ?", "steps"], ["steps", "steps"],
        ["combien de couronnes", "crowns"], ["how many naps", "naps"], ["naps in October", "naps"],
        ["siestes en août", "naps"], ["my sleep stages", "stages"],
        ["my nights in excel", "sheet"], ["mes nuits dans Excel", "sheet"],
        ["où trouver mon ZIP", "export"], ["when did I use a tag", "tags"],
        ["combien d’heures j’ai dormi", "totals"], ["my hrv graph", "trends"],
        ["time in bed", "trends"], ["temps passé au lit", "trends"],
        ["corrélation entre deux mesures", "measures"], ["sleep stage codes", "timeline"],
        ["télécharger mes données Oura", "export"], ["install with docker", "sync"],
        ["total_sleep_duration", "seconds"],
        ["annual step count", "steps"],
        ["heures dormies", "totals"],
        ["avant et après les vacances", "dates"],
        ["before vs after vacation", "dates"],
        ["HRV over time", "trends"], ["HRV by year", "trends"], ["VFC par année", "trends"],
        ["heart rate variability", "trends"], ["average_heart_rate", "trends"],
        ["pouls moyen", "trends"], ["fréquence cardiaque moyenne", "trends"], ["average HR", "trends"],
        ["variabilité de la fréquence cardiaque", "trends"],
        ["feuille de calcul", "sheet"],
        ["Google Sheets", "sheet"],
        ["request my data", "export"],
        ["pas encore de fichier", "enter"],
        ["I’m waiting for my ZIP", "enter"],
        ["How do I check my ZIP for missing days?", "coverage"],
        ["missing days", "coverage"],
        ["zip incomplet", "coverage"],
        ["Compare two Oura exports", "coverage"], ["Compare my two ZIPs", "coverage"],
        ["Comparer mes deux ZIP Oura", "coverage"], ["Comparer 2 exports", "coverage"],
        ["Compare 2 ZIP files", "coverage"], ["Différence entre deux exports Oura", "coverage"],
        ["Already unzipped my Oura export", "coverage"], ["App Data folder", "coverage"],
        ["Mon ZIP est déjà décompressé", "coverage"], ["dossier App Data", "coverage"],
        ["getting started", "coverage"],
        ["par où commencer", "coverage"],
        ["no membership", "membership"], ["saisie manuelle", "enter"], ["manual entry", "enter"],
        ["fichier de nuits LibreOffice", "sheet"], ["Oura wrapped", "annual"],
        ["score de préparation", "days"],
        ["readiness score", "days"],
        ["calories actives par jour", "days"],
        ["daily active calories", "days"],
        ["active_calories Excel", "days"], ["Intervals.icu", "days"], ["wellness csv", "days"],
      ]) {
        await input.fill(query);
        assert.equal((await results(page))[0], key, query);
      }
      for (const [query, key] of [
        ["exporter excel", "sheet"], ["export CSV", "sheet"], ["export pdf", "log"],
        ["compare trends", "trends"], ["comparer les tags", "marks"], ["comparer", "dates"],
        ["steps in 2026", "steps"], ["ai-je fait des siestes en 2026 ?", "naps"],
        ["how many naps did I take?", "naps"], ["show my naps", "naps"],
        ["trends.csv", "desktop"], ["C:\\Oura\\TRENDS.CSV", "desktop"],
        ["sleepmodel.csv", "viewer"], ["dailysleep.csv", "days"], ["dailyreadiness.csv", "days"],
        ["heartrate_0.csv", "pulse"], ["heartrate_12.csv", "pulse"],
        ["dailyreadiness_2026-01-01_2026-12-31.csv", "days"],
        ["DAILYACTIVITY_2024-02-29_2026-03-01.CSV", "steps"],
        ["sleep_2025-12-31_2026-12-31.csv", "viewer"],
      ]) {
        await input.fill(query);
        assert.equal((await results(page))[0], key, query);
      }
      for (const [query, target] of [
        ["Que faire du fichier dailyreadiness.csv ?", "days"],
        ["Where do I open heartrate_0.csv?", "pulse"],
        ["Ouvrir « sleepmodel_2026-01-01_2026-05-31.csv »", "viewer"],
        ["my enhancedtag.csv file", "tags"],
        ["Je viens de recevoir mon ZIP, par où commencer ?", "coverage"],
        ["I've got my Oura ZIP, now what?", "coverage"],
        ["Où télécharger mes données chez Oura ?", "export"],
        ["How do I get my data out of Oura?", "export"],
        ["I want to load a backup file", "reopen"],
        ["Je n’ai pas de fichier, j’ai tout sur papier", "enter"],
        ["Who can see my data?", "privacy"],
        ["Qui peut voir mes données ?", "privacy"],
        ["Combien d’heures je dors vraiment ?", "totals"],
        ["How long do I actually sleep?", "totals"],
        ["À quelle heure je m’endors d’habitude ?", "timing"],
        ["Around what time do I fall asleep?", "timing"],
        ["heure d’endormissement", "timing"],
        ["weekday vs weekend bedtimes", "trends"],
        ["calories brûlées", "trends"],
        ["Does late coffee affect my sleep?", "marks"],
        ["les nuits après avoir bu de l’alcool", "marks"],
        ["after a workout, do I sleep longer?", "marks"],
        ["nights after a drink", "marks"],
        ["Which days did I tag alcohol?", "tags"],
        ["Which evenings did I tag a workout?", "tags"],
        ["Quels jours ai-je noté une séance avec un tag ?", "tags"],
        ["Quels soirs ai-je noté de l’alcool dans Oura ?", "tags"],
        ["Imprimer pour mon médecin", "log"],
        ["Can I print something for my doctor?", "log"],
        ["my sleep last year vs this year", "years"],
        ["comparer deux années aux mêmes dates", "years"],
        ["compare two years on matching dates", "years"],
        ["mêmes dates", "years"], ["année précédente", "years"],
        ["comparaison annuelle", "years"], ["compare 2025 and 2026", "years"],
        ["am I sleeping better than last year", "years"], ["compare HRV over two years", "years"],
        ["Est-ce que je dors plus que l’année dernière ?", "years"], ["my bedtime vs last year", "years"],
        ["compare HRV over two weeks", "dates"], ["comparer ma VFC sur deux semaines", "dates"],
        ["coucher plus tard que l’an dernier", "years"], ["ma VFC par rapport à l’an passé", "years"],
        ["moyennes mensuelles plusieurs années", "totals"],
        ["compare January with March", "dates"], ["comparer janvier et mai", "dates"],
        ["cet été contre l’été dernier", "dates"],
        ["Temperature deviation", "days"], ["export my body temperature", "days"],
        ["température en CSV", "days"], ["écart de température", "days"],
        ["temperature_deviation", "days"], ["temperature_deviation_c", "days"],
        ["export de mon stress en mars", "days"], ["temps de stress et de récupération", "days"],
        ["Stress and recovery on weekends", "days"], ["Stress de semaine et de fin de semaine", "days"],
        ["Did I record more stress on weekends?", "days"], ["Was my stress time higher on weekends?", "days"],
        ["Le stress dure-t-il plus longtemps le week-end ?", "days"], ["stress recovery by day type", "days"],
        ["temps de récupération par jour type de jour", "days"], ["recovery on weekdays", "days"],
        ["Durée de récupération le samedi", "days"], ["Recovery time CSV", "days"],
        ["Do I have more stress on Saturdays and Sundays?", "days"], ["plus de stress le week-end", "days"],
        ["Daily stress CSV", "days"], ["Daytime stress", "days"], ["recovery_high", "days"],
        ["Average overnight SpO₂", "days"], ["SpO2 en Excel", "days"], ["spo2_percentage", "days"],
        ["dailyspo2.csv", "days"], ["dailystress_2026-01-01_2026-12-31.csv", "days"],
        ["Moyenne de sommeil sur une période", "sheet"],
        ["My total sleep between two dates", "sheet"],
        ["How many hours did I sleep in the last 7 days?", "sheet"],
        ["Combien de temps ai-je dormi sur les 30 derniers jours ?", "sheet"],
        ["les 30 derniers jours", "trends"],
        ["past 90 days", "trends"],
        ["show time in bed and total sleep time on the same graph", "trends"],
        ["Oura ne m’a toujours rien envoyé", "enter"],
        ["My ZIP hasn’t arrived, what can I do?", "enter"],
        ["Mes données partent sur internet ?", "privacy"],
        ["Send the tool to a friend without my data", "share"],
        ["Je veux montrer l’outil sans mes chiffres", "share"],
      ]) {
        await input.fill(query);
        assert.equal((await results(page))[0], target, query);
        assert.match(await page.innerText("#tool-count"), /suggestion/i);
        await input.press("Enter");
        assert.ok(await input.evaluate(el => el === document.activeElement));
      }
      for (const query of ["why is my oxygen low", "SpO₂ 91 pourcent", "stress du chat", "is my stress too high",
        "weekend stress test", "disk recovery on weekends", "recovery after workouts", "récupération de fichiers",
        "heart rate recovery", "weekend stress score", "pourquoi suis-je stressé les fins de semaine", "oxygen on weekends",
        "dailyspo2.csv.old", "oxygen drops at night", "stress test", "raw temperature", "current temperature outside", "why is my temperature high?",
        "temperature_trend_deviation", "température absolue", "température de ma chambre", "température minute par minute"]) {
        await input.fill(query);
        assert.ok(!(await results(page)).includes("days"), query);
      }
      for (const file of ["sleepmodel.csv", "sleep.csv"]) {
        await input.fill(file);
        const found = await results(page);
        assert.ok(found.includes("viewer") && found.includes("sheet"));
      }
      await input.fill("export CSV");
      assert.ok((await results(page)).includes("pulse"));
      await page.keyboard.down("Enter");
      assert.equal(await page.evaluate(() => document.activeElement.dataset.tool), "sheet");
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      assert.ok(await page.isVisible("#tools-dialog"));
      assert.equal(await page.evaluate(() => document.activeElement.dataset.tool), "sheet");
      await input.focus();
      for (const query of ["do I snore", "ça ne marche pas", "2026", "my hrv 54321", "naps-secret.csv",
        "cardiogramme", "blood pressure", "when should I exercise", "détecter une apnée", "dose de mélatonine",
        "temperature this week", "night shift pay", "broken charger", "calcul de mon IMC",
        "combien coûte l’abonnement ?", "price of a membership", "scores 85 40793", "8 hour goal 40793",
        "combien", "how many", "combien de", "horaire du bus", "private-sleep-40793.zip", "zip code lookup", "dose de caféine par jour", "coffee machine", "find a doctor",
        "where is the hospital", "should my doctor change my medication", "prenez un café",
        "what to do about sleep apnea", "calories I should eat", "calories in my coffee",
        "past 30 days 20938", "blood pressure past 90 days", "secret_30_days",
        "total sleep over 30 days 40793", "average_sleep_between_dates.zip", "how long should I sleep in 7 days?",
        "02:25", "pouls 24:61", "HRV 02:25 40793", "my_hrv_02:25.zip", "normal heart rate at 02:00?",
        "réglage des alarmes", "alcohol and driving", "find my lost ring", "envoyer mes données à Oura",
        "qui peut récupérer mon mot de passe", "where do I charge my ring?",
        "stagecoach", "hearrate.csv", "apple pie", "couronne dentaire", "code postal", "sleep medication", "my zip code",
        "dailyactivity_2026-02-29_2026-03-01.csv", "dailyreadiness_2027-10-01_2026-12-31.csv",
        "privé-dailyreadiness.csv", "heartrate_04.csv", "my.heartrate.csv", "sleepmodel.csv.old"]) {
        await input.fill(query);
        assert.deepEqual(await results(page), [], query);
        await input.press("Enter");
        assert.ok(await input.evaluate(el => el === document.activeElement));
      }
      for (const [query, key] of [
        ["Mon objectif est de 8 heures", "calendar"],
        ["8 hour goal", "calendar"],
        ["What was my heart rate at 2:25 am?", "night"],
        ["What time was my lowest resting heart rate?", "night"],
        ["When was my highest heart rate during sleep?", "night"],
        ["À quelle heure ma fréquence cardiaque était-elle la plus basse ?", "night"],
        ["Quand mon pouls était-il au plus haut cette nuit ?", "night"],
        ["Ma VFC à 2 h 25", "night"],
        ["Quelle phase de sommeil à 02:25:30 ?", "night"],
        ["Was I awake at 4:00?", "night"],
        ["Mon pouls à 16:45 pendant ma course", "pulse"],
        ["How often did I reach eight hours of sleep?", "calendar"],
        ["mes nuits dans un PDF pour mon médecin", "log"],
        ["When are my HRV numbers improving?", "trends"],
        ["Can I see all three scores by week?", "crowns"],
        ["Comment voir mes trois scores chaque mois ?", "crowns"],
        ["Which days did all three scores hit 85?", "crowns"],
        ["J'attends toujours mon fichier", "enter"],
        ["Quelle étiquette ai-je utilisée en vacances ?", "tags"],
        ["I sometimes nap in the afternoon. Can I see a list of all my naps?", "naps"],
        ["J’aimerais retrouver les nuits où j’ai gagné trois couronnes", "crowns"],
        ["Where can I check if I was sleeping longer when my HRV improved?", "trends"],
        ["À quoi ressemblaient mes phases pendant mes vacances de décembre ?", "stages"],
        ["mes courones", "crowns"], ["my crwons", "crowns"], ["aple health", "apple"],
      ]) {
        await input.fill(query);
        assert.ok((await results(page)).includes(key), query);
        assert.match(await page.innerText("#tool-count"), /suggestion/i);
        await input.press("Enter");
        await page.keyboard.press("Enter");
        assert.ok(await input.evaluate(el => el === document.activeElement));
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => document.activeElement.dataset.tool), key);
      }
      await input.fill("private40793");
      await page.evaluate(() => {
        window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
      });
      assert.equal(await input.inputValue(), "");
      assert.equal(await page.textContent("#tool-count"), "");
      assert.deepEqual(await results(page), all);
      await input.fill("HRV");
      const hrv = await results(page);
      assert.ok(hrv.includes("trends"));
      await input.fill("vfc");
      assert.deepEqual(await results(page), hrv);
      await input.fill("private40793");
      assert.deepEqual(await results(page), []);
      assert.match(await page.innerText("#tool-count"), lang === "fr" ? /Aucun résultat/ : /No match/);
      await input.press("Escape");
      assert.deepEqual(await results(page), all);
      await input.fill("sans abonnement");
      await input.press("Enter");
      assert.equal(await page.evaluate(() => document.activeElement.dataset.tool), "membership");
      assert.equal(page.context().pages().length, 1);
      await input.fill("confidentialité");
      await input.press("Enter");
      await page.waitForSelector("#privacy-dialog[open]");
      assert.ok(await page.locator("#privacy-dialog .close").evaluate(button => button === document.activeElement));
      assert.equal(await page.locator("#privacy-dialog").evaluate(dialog => dialog.scrollTop), 0);
      await page.keyboard.press("Escape");
      await open();
      await input.fill("without internet");
      await input.press("Enter");
      await page.waitForSelector("#privacy-dialog[open]");
      assert.equal(await page.evaluate(() => document.activeElement.id), "offline-copy");
      await page.keyboard.press("Escape");
      await page.waitForSelector("#privacy-dialog", { state: "hidden" });
      await open();
      await input.fill("synchroniser ma bague");
      await input.press("Enter");
      assert.equal(await page.evaluate(() => document.activeElement.dataset.tool), "sync");
      assert.equal(page.context().pages().length, 1);
      await page.keyboard.press("Escape");
      await page.waitForSelector("#tools-dialog", { state: "hidden" });
      assert.equal(page.url(), url);
      await open();
      await input.fill("apple excel");
      await input.press("Enter");
      await page.waitForSelector("#apple-dialog[open]");
      assert.ok(await page.isVisible("#apple-sheet-intro"));
      assert.equal(page.url(), url + "#apple-spreadsheet");
      assert.equal(await page.textContent("#public-address"), publicSite + "#apple-spreadsheet");
      await page.keyboard.press("Escape");
      await page.waitForSelector("#start-sheet");

      await page.goto(url);
      await page.reload();
      await page.setInputFiles("#picker", {
        name: "private40793.csv", mimeType: "text/csv",
        buffer: Buffer.from("id,day,type,total_sleep_duration\nprivate40793,2026-12-31,long_sleep,25000"),
      });
      await page.waitForSelector("#results");
      await open();
      const available = await results(page);
      assert.ok(available.includes("marks"));
      for (const key of ["days", "crowns", "steps", "naps", "pulse", "tags"]) {
        assert.ok(available.includes(key), key);
      }
      // The export checker can open a replacement report.
      assert.ok(!available.includes("coverage"));
      assert.deepEqual(await page.locator("#tools-list [target]").evaluateAll(links => links.map(el => el.dataset.tool)), ["sync"]);
      for (const term of ["25000", "private40793", "2026"]) {
        await input.fill(term);
        assert.deepEqual(await results(page), []);
      }
      for (const query of ["export excel", "exporter excel", "export csv"]) {
        await input.fill(query);
        assert.equal((await results(page))[0], "sheet");
      }
      await input.fill("how many crowns");
      assert.deepEqual(await results(page), ["crowns"]);
      await input.fill("mes siestes par mois");
      assert.deepEqual(await results(page), ["naps"]);
      await input.fill("qui peut voir mes données ?");
      assert.deepEqual(await results(page), ["privacy"]);
      await input.press("Enter");
      assert.ok(await input.evaluate(field => field === document.activeElement));
      await input.fill("Je n’ai pas de fichier, j’ai tout sur papier");
      assert.deepEqual(await results(page), []);
      await input.fill("where do I get my ZIP");
      assert.deepEqual(await results(page), []);
      assert.match(await page.innerText("#tool-count"), lang === "fr" ? /accueil/ : /home/);
      await input.fill("hors ligne");
      await input.press("Enter");
      await page.waitForSelector("#privacy-dialog[open]");
      assert.equal(await page.evaluate(() => document.activeElement.id), "offline-copy");
      await page.keyboard.press("Escape");
      await page.waitForSelector("#privacy-dialog", { state: "hidden" });
      await open();
      await input.fill("my ring sync");
      await input.press("Enter");
      assert.equal(await page.evaluate(() => document.activeElement.dataset.tool), "sync");
      assert.equal(page.context().pages().length, 1);
      await page.keyboard.press("Escape");
      await page.waitForSelector("#tools-dialog", { state: "hidden" });
      await open();
      await input.fill("heartrate.csv");
      assert.deepEqual(await results(page), ["pulse"]);
      await input.fill("tags");
      assert.deepEqual(await results(page), ["marks", "tags"]);
      await input.press("Enter");
      await page.keyboard.press("Enter");
      await page.waitForSelector("#mark-panel");
      assert.ok(await page.isVisible("#mark-tags"));
      assert.equal(await page.textContent("#public-address"), publicSite + "#mark-nights");
      await page.keyboard.press("Escape");
      await page.waitForSelector("#ranges-dialog", { state: "hidden" });
      await open();
      await input.fill("private40793");
      await page.locator("#tools-dialog .close").click();
      await page.waitForFunction(() => !document.querySelector("#tools-list").childElementCount);
      assert.equal(await input.inputValue(), "");
      assert.equal(await page.textContent("#tool-count"), "");
      assert.equal(page.url(), url);
      assert.ok(await page.isVisible("#results"));
      const report = async () => {
        await page.click("#export");
        const [saved] = await Promise.all([page.waitForEvent("download"), page.click("#save-report")]);
        return readFile(await saved.path());
      };
      const original = await report();
      const activity = "day,score,steps\n2025-02-28,90,18765";
      const selection = await page.innerText("#selected");
      for (const [key, name, csv, ready] of [
        ["days", "dailyactivity.csv", activity, "#days-table"],
        ["crowns", "dailyactivity.csv", activity, "#crowns-data"],
        ["steps", "dailyactivity.csv", activity, "#steps-data"],
        ["pulse", "heartrate.csv", "timestamp,bpm,source\n2025-02-28T09:15:00Z,79,awake", "#pulse-result"],
        ["naps", "sleepmodel.csv", "day,type,bedtime_start,bedtime_end,total_sleep_duration\n2025-02-28,sleep,2025-02-28T13:00:00-05:00,2025-02-28T13:30:00-05:00,1200", "#naps-data"],
        ["tags", "enhancedtag.csv", "id,start_day,tag_type_code,custom_name\nt1,2025-02-28,custom,PrivateTag", "#tag-name"],
      ]) {
        await open();
        await page.locator('#tools-list [data-tool="' + key + '"]').press("Enter");
        const prefix = key === "tags" ? "tag" : key;
        const dialog = page.locator("#" + prefix + "-dialog");
        await dialog.waitFor();
        assert.equal(await page.textContent("#public-address"), publicSite + destinations.get(key));
        assert.equal(page.url(), url);
        assert.ok(!await page.isVisible(ready), key);
        await page.setInputFiles("#" + prefix + "-picker", { name, mimeType: "text/csv", buffer: Buffer.from(csv) });
        await page.waitForSelector(ready);
        if (key === "tags") {
          await page.selectOption("#tag-name", { index: 1 });
          await page.waitForSelector("#tag-history");
          assert.ok(!await page.isVisible("#tag-align"));
        }
        await page.keyboard.press("Escape");
        await dialog.waitFor({ state: "hidden" });
        assert.equal(await page.evaluate(() => document.activeElement.id), "tools");
        assert.equal(await page.innerText("#selected"), selection);
      }
      assert.deepEqual(await report(), original);
      assert.doesNotMatch(await page.textContent("#tag-dialog"), /PrivateTag/);
      await page.click("#clear");
    }
    assert.deepEqual(problems, []);
  });
}

for (const engine of (process.env.YEAR_VIEWER_BROWSERS || "chromium").split(",")) {
  test(engine + " directs a highest HRV request to the original samples without guessing a health question", async t => {
    const browser = await playwright[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 690 } });
    page.setDefaultTimeout(7000);
    await page.goto(viewer.href + "?lang=en#find-tool");
    const search = page.locator("#tool-filter"), notice = page.locator("#tool-count");
    for (const kind of ["home", "average", "peaks"]) {
      if (kind !== "home") {
        await page.goto(viewer.href + "?lang=fr");
        const data = [
          "day;type;bedtime_start;bedtime_end;total_sleep_duration;average_hrv;hrv",
          "2026-12-30;long_sleep;2026-12-30T01:00:00+01:00;2026-12-30T08:00:00+01:00;21120;49;" +
            (kind === "average" ? "" : '{"interval":300,"items":[45,66]}'),
        ];
        await page.setInputFiles("#picker", { name: "sleepmodel.csv", mimeType: "text/csv", buffer: Buffer.from(data.join("\n")) });
        await page.waitForSelector("#results");
        await page.click("#tools");
      }
      for (const q of ["Explorer cette nuit", "Détail de la nuit", "Night details", "Explore this night"]) {
        await search.fill(q);
        if (kind === "average") {
          assert.match(await page.getAttribute("#tool-home", "href"), /#overnight$/);
        } else {
          assert.equal((await results(page))[0], "night", q);
          assert.ok(await page.isHidden("#tool-home"));
          assert.doesNotMatch(await notice.innerText(), /No overnight chart|Aucun graphique/);
        }
      }
      for (const q of ["movement_30_sec", "Mouvements nocturnes", "Mes mouvements pendant le sommeil",
        "When did I move in my sleep?", "Overnight movement", "Nighttime movement CSV", "Agitation la nuit"]) {
        await search.fill(q);
        await search.press("Enter");
        assert.equal(await page.evaluate(() => document.activeElement.id), "tool-filter");
        assert.deepEqual(await results(page), kind === "average" ? [] : ["night"], q);
        if (kind === "average") assert.match(await page.getAttribute("#tool-home", "href"), /#overnight$/);
        else assert.match(await notice.innerText(), kind === "home" ? /Movement.*30 s/ : /Aucun code.*30 s/);
      }
      for (const q of ["family movement history", "movement during a workout", "est-ce normal de bouger la nuit",
        "movement_30_sec.xlsx", "movement during the day", "move goals", "move", "agitation", "my dog's movement during sleep"]) {
        await search.fill(q);
        assert.ok(!(await results(page)).includes("night"), q);
        assert.doesNotMatch(await notice.innerText(), /30 s/);
      }
      for (const q of ["Average HRV over 9 months", "VFC 9 mois", "HRV beyond 90 days",
        "VFC moyenne depuis 6 mois", "My heart rate variability over 8 weeks", "VFC sur 2 ans"]) {
        await search.fill(q);
        await search.press("Enter");
        assert.deepEqual(await results(page), ["trends"], q);
        assert.equal(await page.evaluate(() => document.activeElement.id), "tool-filter");
        assert.match(await notice.innerText(), kind === "home" ? /From and To/ : /Du et Au/);
        if (kind !== "home") {
          assert.equal(await page.inputValue("#trend-first"), "2026-12-30");
          assert.equal(await page.inputValue("#trend-last"), "2026-12-30");
        }
      }
      for (const q of ["HRV 54321 days", "9 month old HRV", "HRV 9", "VFC 5 min", "VFC du chien sur 6 mois",
        "Is my HRV normal over 9 months?", "VFC d’une personne de 6 mois", "VFC sur 2.5 mois", "HRV_9_months.csv"]) {
        await search.fill(q);
        assert.doesNotMatch(await notice.innerText(), /From and To|Du et Au/);
      }
      for (const q of ["Max HRV", "highest HRV by night", "highest HRV last 9 months",
        "pic de VFC sur 9 mois", "VFC maximale des 2 dernières années", "Average HR and Highest HRV trend graphs",
        "Export my highest HRV point by night", "Peak HRV", "Ma VFC maximale", "Courbe des pics de VFC",
        "VFC moyenne et maximale", "Ma variabilité cardiaque la plus élevée par nuit"]) {
        await search.fill(q);
        await search.press("Enter");
        assert.deepEqual(await results(page), ["trends"], q);
        assert.equal(await page.evaluate(() => document.activeElement.id), "tool-filter");
        assert.match(await notice.innerText(), kind === "average" ? /aucun maximum/i : /Highest HRV|VFC maximale/i);
      }
      for (const q of ["Export overnight HRV samples", "Oura 5-minute HRV data CSV", "CSV de VFC de plusieurs nuits",
        "Export sleep stages in UTC", "Télécharger le pouls nocturne en CSV", "Exporter mes relevés de VFC",
        "Heart rate during sleep CSV", "Download HRV readings for all nights", "Mes phases de sommeil en CSV avec l’heure UTC"]) {
        await search.fill(q);
        await search.press("Enter");
        assert.deepEqual(await results(page), kind === "average" ? [] : ["night"], q);
        assert.equal(await page.evaluate(() => document.activeElement.id), "tool-filter");
        if (kind === "average") assert.match(await page.getAttribute("#tool-home", "href"), /#overnight$/);
        else assert.match(await notice.innerText(), /CSV.*UTC|UTC.*CSV/);
      }
      for (const q of ["CSV de mon pouls pendant la course", "HRV score CSV", "Export my pet’s HRV in UTC",
        "CSV for a workout", "HRV and glucose data", "Are my HRV readings normal?"]) {
        await search.fill(q);
        assert.doesNotMatch(await notice.innerText(), /CSV.*UTC|UTC.*CSV/, q);
      }
      for (const q of ["Is my max HRV normal?", "Quand ma VFC est-elle dangereuse ?",
        "Should I improve my max HRV?", "Max HRV during running", "Highest heart rate", "VFC maximale du chat",
        "highest HRV of a 9 month old", "peak HRV over 1.5 months", "pic de VFC sur 4 mois chez un chat",
        "highest HRV last 0 days", "peak_hrv_9_months.csv", "Is a peak HRV of 90 normal at 22 years?"]) {
        await search.fill(q);
        assert.doesNotMatch(await notice.innerText(), /Highest HRV|VFC maximale|aucun maximum/i);
      }
    }
  });
}
