import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "msedge" });
try {
  const p = await browser.newPage({ viewport: { width: 1330, height: 760 } });
  p.setDefaultTimeout(10000);
  p.on("pageerror", console.error);
  p.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 250));
  });
  await p.goto((process.env.NETORA_URL || 'http://127.0.0.1:8080') + "/app#pon", { waitUntil: "domcontentloaded" });
  const shot = async (key) => {
    await p.waitForSelector("#map[data-ready]",{timeout:24000});
    if (process.env.MAP_PREVIEW)
      await p.screenshot({ path: process.env.MAP_PREVIEW + key + ".png" });
  };
  await shot("start");
  await p.click("#quickTree");
  await p.click('[data-step="2"]');
  await shot("route");
  for (const id of ["sat", "osm", "streets"]) {
    await p.click("#" + id);
    assert.equal(await p.locator(".route-line").count(), 3);
  }
  await p.click("#browse");
  await p.fill("#location", "1.6168955, -75.608764");
  await p.press("#location", "Enter");
  await p.waitForSelector('#map[data-ready="17"]', { timeout: 20000 });
  await p.locator(".leaflet-popup-close-button").click();
  await shot("town");
  await p.click("#expand");
  await p.click("#quickLayers");
  assert.ok(await p.locator("#layers").isVisible());
  await p.setViewportSize({ width: 375, height: 740 });
  await shot("mobile");
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= 375),
  );
} finally {
  await browser.close();
}
