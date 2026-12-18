import { chromium } from "playwright-core";
import assert from "node:assert/strict";
// Needs ARCGIS_KEY in .env and the pilot on port 8080. Only reads.
const browser = await chromium.launch({ channel: "msedge" });
try {
  const p = await browser.newPage({ viewport: { width: 1330, height: 760 } });
  p.setDefaultTimeout(20000);
  const problems = [];
  p.on("pageerror", (e) => problems.push(String(e)));
  p.on("console", (m) => {
    if (m.type() === "error") problems.push(m.text().replace(/token=[^&\s"]+/g, "token=…").slice(0, 200));
  });
  let imagery = 0;
  p.on("response", (r) => {
    if (r.url().includes("ibasemaps-api.arcgis.com") && r.ok()) imagery++;
  });
  await p.goto((process.env.NETORA_URL || 'http://127.0.0.1:8080') + "/app#pon", { waitUntil: "domcontentloaded" });
  assert.equal(await p.isHidden("#esri"), false, "Falta ARCGIS_KEY en el servidor");
  await p.click("#esri");
  await p.waitForSelector("#map[data-ready]", { timeout: 30000 });
  await p.click("#quickTree");
  await p.click('[data-step="2"]');
  assert.equal(await p.locator(".route-line").count(), 3);
  await p.waitForSelector("#map[data-ready]", { timeout: 30000 });
  assert.ok(imagery > 0, "No llegaron baldosas de Esri");
  assert.match(await p.innerText(".leaflet-control-attribution, .maplibregl-ctrl-attrib"), /Esri/);
  assert.equal(await p.innerText("#tileError"), "");
  if (process.env.MAP_PREVIEW) await p.screenshot({ path: process.env.MAP_PREVIEW });
  await p.reload({ waitUntil: "domcontentloaded" });
  await p.waitForSelector("#esri[aria-pressed=true]");
  assert.deepEqual(problems, []);
  console.log("OK · " + imagery + " baldosas de Esri");
} finally {
  await browser.close();
}
