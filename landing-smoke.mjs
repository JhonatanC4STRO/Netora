import { chromium } from "playwright-core";
import assert from "node:assert/strict";
// Checks the public landing page: assets, icons, menu, no horizontal overflow, reduced motion.
// LANDING_PREVIEW=<folder/prefix> also saves full-page screenshots.
const base = process.env.NETORA_URL || "http://127.0.0.1:8080";
const browser = await chromium.launch({ channel: "msedge" });
const errors = [];
try {
  for (const [name, width, height] of [
    ["desktop", 1440, 900],
    ["tablet", 820, 1180],
    ["mobile", 375, 740],
  ]) {
    const p = await browser.newPage({ viewport: { width, height } });
    p.setDefaultTimeout(10000);
    p.on("pageerror", (e) => errors.push(name + ": " + e.message));
    p.on(
      "console",
      (m) =>
        m.type() === "error" &&
        errors.push(name + ": " + m.text().slice(0, 250)),
    );
    const res = await p.goto(base + "/", { waitUntil: "load" });
    assert.equal(res.status(), 200);
    assert.equal(await p.locator("h1").count(), 1);
    assert.equal(
      await p.locator("i[data-lucide]").count(),
      0,
      "every icon is rendered",
    );
    assert.ok(
      await p.evaluate(() => document.fonts.check("700 16px Inter")),
      "Inter loaded",
    );
    // Scroll through so lazy images load and every section reveals.
    await p.evaluate(async () => {
      for (let y = 0; y < document.body.scrollHeight; y += innerHeight / 2) {
        scrollTo({ top: y, behavior: "instant" });
        await new Promise((r) =>
          requestAnimationFrame(() =>
            requestAnimationFrame(() => setTimeout(r, 120)),
          ),
        );
      }
    });
    await p.waitForFunction(() =>
      [...document.images].every((i) => i.complete && i.naturalWidth > 0),
    );
    await p.waitForTimeout(900);
    assert.equal(
      await p.locator("[data-reveal]:not([data-shown])").count(),
      0,
      "all sections revealed",
    );
    assert.ok(
      await p.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
      name + ": no horizontal overflow",
    );
    for (const img of await p.locator("img").all())
      assert.ok((await img.getAttribute("alt")).length > 20);
    if (process.env.LANDING_PREVIEW)
      await p.screenshot({
        path: process.env.LANDING_PREVIEW + name + ".png",
        fullPage: true,
      });
    if (name === "mobile") {
      await p.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
      const toggle = p.locator("[data-toggle]");
      assert.ok(await toggle.isVisible());
      assert.ok(!(await p.locator("#menu").isVisible()));
      await toggle.focus();
      await p.keyboard.press("Enter");
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");
      assert.ok(await p.locator("#menu").isVisible());
      await p.waitForTimeout(400);
      if (process.env.LANDING_PREVIEW)
        await p.screenshot({ path: process.env.LANDING_PREVIEW + "menu.png" });
      await p.keyboard.press("Escape");
      assert.equal(await toggle.getAttribute("aria-expanded"), "false");
      assert.ok(!(await p.locator("#menu").isVisible()));
      await toggle.click();
      await p.locator('#menu a[href="#beneficios"]').click();
      assert.ok(
        !(await p.locator("#menu").isVisible()),
        "menu closes after following a link",
      );
    } else if (width >= 960) {
      // From 60rem up the links sit in the bar and the hamburger is gone.
      assert.ok(!(await p.locator("[data-toggle]").isVisible()));
      assert.ok(
        await p.locator('#menu a[href="#funcionalidades"]').isVisible(),
      );
    }
    await p.close();
  }
  // Every link goes to an anchor on the page or to a route the server answers.
  const p = await browser.newPage({ reducedMotion: "reduce" });
  await p.goto(base + "/");
  const hrefs = [
    ...new Set(
      await p
        .locator("a")
        .evaluateAll((as) => as.map((a) => a.getAttribute("href"))),
    ),
  ];
  // The published server has no example networks, so the landing must not link to one.
  assert.deepEqual(hrefs.filter((h) => h.startsWith("/app#")), []);
  for (const h of hrefs) {
    if (h.startsWith("#"))
      assert.equal(await p.locator(h).count(), 1, "anchor " + h);
    else
      assert.equal(
        (await p.request.get(base + h.split("#")[0])).status(),
        200,
        "route " + h,
      );
  }
  // With reduced motion the content is visible straight away and nothing floats.
  assert.equal(
    await p
      .locator(".hero__img")
      .evaluate((e) => getComputedStyle(e).animationName),
    "none",
  );
  assert.equal(
    await p.locator(".about__art").evaluate((e) => getComputedStyle(e).opacity),
    "1",
  );
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
