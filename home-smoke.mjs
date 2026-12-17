// Inicio: dashboard with real counts, links into the map and back.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const base = process.env.NETORA_URL || "http://127.0.0.1:8080";
const browser = await chromium.launch({ channel: "msedge" });
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(String(e)));
  p.setDefaultTimeout(20000);
  // No address opens Inicio with the counts of the network.
  await p.goto(base + "/");
  await p.waitForSelector("#homeMap .leaflet-interactive");
  const net = await (await fetch(base + "/api/demo")).json();
  assert.match(await p.innerText(".kpis"), new RegExp("Nodos\\s*" + net.network.nodes.length));
  assert.ok(await p.locator("main").isHidden());
  await p.waitForFunction(() => !document.querySelector("#feed .empty")?.textContent.includes("Cargando"));
  await p.waitForFunction(() => !document.querySelector("#fiberChart .empty")?.textContent.includes("Cargando"));
  // Editar red opens the map; Inicio comes back.
  await p.click("#editNet");
  await p.waitForSelector("#map[data-ready]");
  assert.ok(await p.locator("#home").isHidden());
  assert.equal(new URL(p.url()).hash, "#demo");
  await p.click("#homeButton");
  await p.waitForSelector("#homeMap .leaflet-interactive");
  // An alert opens its element in the map; a tool in the header also leaves Inicio.
  await p.click("[data-alert]");
  await p.waitForSelector("#panel h2");
  await p.click("#homeButton");
  await p.waitForSelector(".kpis");
  await p.click("#place");
  assert.ok(await p.locator("main").isVisible());
  // #pon keeps opening the map, as in 0.11.
  await p.goto(base + "/#pon");
  await p.reload();
  await p.waitForSelector("#map[data-ready]");
  assert.ok(await p.locator("#home").isHidden());
  // Phone.
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto(base + "/#pon/inicio");
  await p.reload();
  await p.waitForSelector(".kpis");
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 390));
  assert.deepEqual(errors, []);
  console.log("home-smoke: ok");
} finally {
  await browser.close();
}
