import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { demo, validate } from "./public/model.mjs";
const browser = await chromium.launch({ channel: "msedge" });
try {
  const p = await browser.newPage({ viewport: { width: 1330, height: 790 } });
  const errors = [];
  p.setDefaultTimeout(5000);
  p.on("pageerror", (e) => {
    console.error(e);
    errors.push(e);
  });
  p.on("dialog", async (d) => {
    console.log(d.message());
    await d.accept();
  });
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
  await p.goto((process.env.NETORA_URL || 'http://127.0.0.1:8080') + "/app#demo", { waitUntil: "domcontentloaded" });
  const saved = async (n) =>
    p.waitForFunction(
      (n) => document.querySelector("#status").textContent.endsWith("v" + n),
      n,
    );
  await p.click("#addFolder");
  await p.fill("#folderName", "Florencia");
  await p.click("#folderForm .primary");
  await saved(2);
  await p.click("#addFolder");
  await p.selectOption("#parentFolder", network.folders[0].id);
  await p.fill("#folderName", "Centro");
  await p.click("#folderForm .primary");
  await saved(3);
  await p.click('[data-id="t"]');
  await p.click("#spec");
  await p.selectOption("#assetFolder", network.folders[1].id);
  await p.fill("#owner", "Prueba");
  await p.fill("#price", "2000");
  await p.selectOption("#product", "ADSS");
  await p.fill("#cableColor", "#a620fc");
  console.log(await p.innerText("#subtotal"));
  await p.click("#assetEdit .primary");
  await saved(4);
  await p.click("#back");
  await p.selectOption("#scope", network.folders[0].id);
  assert.equal(await p.locator("#items .item").count(), 1);
  await p.selectOption("#scope", "");
  await p.click("#fit");
  await p.click("#region");
  await p.fill("#regionName", "Piloto");
  for (const [x, y] of [
    [65, 115],
    [890, 115],
    [890, 610],
    [65, 610],
  ]) {
    await p.locator("#map").click({ position: { x, y } });
  }
  console.log(await p.innerText("#report"));
  assert.match(await p.innerText("#report"), /Troncal 01/);
  await p.click("#saveRegion");
  await saved(5);
  await p.reload({ waitUntil: "domcontentloaded" });
  await p.click("[data-region]");
  assert.equal(await p.inputValue("#regionName"), "Piloto");
  await p.click("#last");
  await p.click("#saveRegion");
  await saved(6);
  assert.equal(network.regions[0].points.length, 3);
  assert.equal(network.cables[0].price, 2000);
  await p.click("#undo");
  await saved(7);
  assert.equal(network.regions[0].points.length, 4);
  await p.click("#wire");
  await p.click('[title="Central Norte"]');
  await p.locator("#map").click({ position: { x: 210, y: 200 } });
  await p.click("#popVertex");
  await p.click('[title="Mufa 01"]');
  await p.fill("#name", "Segundo cable");
  await p.fill("#maker", "Ejemplo");
  await p.click("#edit .primary");
  await saved(8);
  assert.equal(network.cables.at(-1).points.length, 2);
  assert.equal(network.cables.at(-1).maker, "Ejemplo");
  await p.click("#spec");
  assert.equal(await p.inputValue("#maker"), "Ejemplo");
  await p.click(".dismiss");
  await p.setViewportSize({ width: 375, height: 740 });
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= 375),
  );
  assert.equal(errors.length, 0);
  console.log("OK");
} finally {
  await browser.close();
}
