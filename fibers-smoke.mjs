import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { demo, validate } from "./public/model.mjs";
const browser = await chromium.launch({ channel: "msedge" });
try {
  const p = await browser.newPage({ viewport: { width: 1330, height: 790 } });
  const errors = [];
  p.setDefaultTimeout(8000);
  p.on("pageerror", (e) => {
    console.error(e);
    errors.push(e);
  });
  p.on("dialog", (d) => d.accept());
  let network = demo(),
    version = 1;
  await p.route("**/api/demo", async (r) => {
    if (r.request().method() === "PUT") {
      const data = r.request().postDataJSON();
      validate(data.network);
      network = data.network;
      version++;
    }
    await r.fulfill({ json: { network, version } });
  });
  const row = (version, splices) => ({
    version,
    created_at: "2026-12-16T20:0" + version + ":00Z",
    present: true,
    mark: null,
    splices,
    ports: [],
    adapters: [],
  });
  await p.route("**/api/demo/fiber?**", (r) =>
    r.fulfill({
      json: [row(3, [["t:1:b", "d:3:a"]]), row(2, [["t:1:b", "d:3:a"]]), row(1, [])],
    }),
  );
  await p.goto((process.env.NETORA_URL || 'http://127.0.0.1:8080') + "/app#demo", { waitUntil: "domcontentloaded" });
  const saved = (n) =>
    p.waitForFunction(
      (n) => document.querySelector("#status").textContent.endsWith("v" + n),
      n,
    );
  // Custom color code.
  await p.click("#palettes");
  await p.click("#newPalette");
  await p.fill("#paletteName", "Fabricante X");
  await p.fill('[data-name="0"]', "Rojo");
  await p.fill('[data-color="0"]', "#ff0000");
  await p.click("#paletteEdit .primary");
  await saved(2);
  assert.equal(network.palettes[0].colors[0][0], "Rojo");
  // Tube layout and color code in the cable sheet.
  await p.click('[data-id="t"]');
  assert.equal(await p.locator(".tube").count(), 1);
  await p.click("#spec");
  await p.selectOption("#tube", "6");
  await p.selectOption("#palette", network.palettes[0].id);
  await p.click("#assetEdit .primary");
  await saved(3);
  assert.equal(network.cables[0].tube, 6);
  assert.equal(await p.locator(".tube").count(), 2);
  assert.match(await p.innerText('[data-fiber="1"]'), /H1 Rojo/);
  assert.match(await p.innerText(".tube summary >> nth=1"), /Tubo 2 · Naranja/);
  // Reserve a free fiber.
  await p.click('[data-fiber="5"]');
  assert.match(await p.innerText("#fiberNow"), /Libre en ambos extremos/);
  await p.selectOption("#fiberMark", "reserved");
  await p.fill("#fiberNote", "Cliente futuro");
  await p.click("#saveFiber");
  await saved(4);
  assert.deepEqual(network.cables[0].marks, {
    5: { state: "reserved", note: "Cliente futuro" },
  });
  assert.match(await p.innerText('[data-fiber="5"]'), /Reservado/);
  // Connected fiber: state locked, current link and history.
  await p.click('[data-fiber="1"]');
  assert.ok(await p.isDisabled("#fiberMark"));
  assert.match(await p.innerText("#fiberNow"), /Extremo B: fusión con Distribución 01 H3/);
  await p.waitForSelector("#fiberLog .event");
  assert.equal(await p.locator("#fiberLog .event").count(), 2);
  assert.match(await p.innerText("#fiberLog"), /v1[\s\S]*Libre en ambos extremos/);
  await p.click("#traceFiber");
  assert.equal(await p.locator(".route-line").count(), 3);
  // A reserved fiber is not offered for new connections.
  await p.click("#back");
  await p.click('[data-id="m"]');
  const offered = await p.$$eval("#one option", (o) => o.map((x) => x.value));
  assert.ok(offered.includes("t:6:b") && !offered.includes("t:5:b"));
  await p.click("#tray");
  assert.ok(await p.isDisabled('[data-key="t:5:b"]'));
  await p.click("#closeTray");
  // New 48 fiber cable with 2 tubes of 24.
  await p.click("#fit");
  await p.click("#wire");
  await p.click('[title="Central Norte"]');
  await p.click('[title="Mufa 01"]');
  await p.fill("#name", "Troncal 48");
  await p.selectOption("#kind", "48");
  assert.equal(await p.inputValue("#tube"), "12");
  assert.match(await p.innerText("#tube"), /4 tubos de 12/);
  await p.selectOption("#tube", "24");
  await p.click("#edit .primary");
  await saved(5);
  assert.deepEqual(
    [network.cables.at(-1).count, network.cables.at(-1).tube],
    [48, 24],
  );
  await p.setViewportSize({ width: 375, height: 740 });
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 375));
  assert.equal(errors.length, 0);
  console.log("OK");
} finally {
  await browser.close();
}
