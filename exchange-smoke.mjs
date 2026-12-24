import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { unzipSync, strFromU8 } from "fflate";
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
  await p.goto((process.env.NETORA_URL || 'http://127.0.0.1:8080') + "/app#demo", { waitUntil: "domcontentloaded" });
  const saved = (n) =>
    p.waitForFunction(
      (n) => document.querySelector("#status").textContent.endsWith("v" + n),
      n,
    );
  const download = async (selector) => {
    const [file] = await Promise.all([
      p.waitForEvent("download"),
      p.click(selector),
    ]);
    return readFile(await file.path());
  };
  // Export the example and import it again into a new folder.
  await p.click("#earth");
  const kmz = await download("#exportKMZ");
  const doc = strFromU8(unzipSync(new Uint8Array(kmz))["doc.kml"]);
  assert.match(doc, /Mufa 01/);
  await p.setInputFiles("#upload", {
    name: "red.kml",
    mimeType: "application/vnd.google-earth.kml+xml",
    buffer: Buffer.from(doc),
  });
  await p.waitForSelector("#confirmImport");
  console.log(await p.innerText("#preview h3"));
  assert.match(await p.innerText("#preview"), /5 nodos · 4 cables · 0 regiones/);
  assert.match(await p.innerText("#preview"), /0 postes provisionales/);
  await p.fill("#importName", "Copia");
  await p.click("#confirmImport");
  await saved(2);
  assert.equal(network.nodes.length, 10);
  assert.equal(network.cables.length, 8);
  const folder = network.folders[0].id;
  const copies = network.cables.filter((c) => c.folder === folder);
  const local = new Set(
    network.nodes.filter((n) => n.folder === folder).map((n) => n.id),
  );
  assert.ok(copies.every((c) => local.has(c.a) && local.has(c.b)));
  assert.equal(await p.locator("#items .item").count(), 9);
  // Invalid numbers are dropped and the line gets provisional ends.
  await p.click("#earth");
  await p.setInputFiles("#upload", {
    name: "acometida.kml",
    mimeType: "application/vnd.google-earth.kml+xml",
    buffer: Buffer.from(
      '<kml xmlns="http://www.opengis.net/kml/2.2"><Placemark><name>Acometida 1 hilos</name><ExtendedData><Data name="price"><value>abc</value></Data><Data name="slackA"><value>1.5</value></Data><Data name="slackB"><value>7</value></Data></ExtendedData><LineString><coordinates>-74.06,4.65,0 -74.059,4.651,0</coordinates></LineString></Placemark></kml>',
    ),
  });
  await p.waitForSelector("#confirmImport");
  assert.match(await p.innerText("#preview"), /2 postes provisionales/);
  assert.match(await p.innerText("#preview"), /2 valores de reserva o precio/);
  await p.click("#confirmImport");
  await saved(3);
  const drop = network.cables.at(-1);
  assert.deepEqual(
    [drop.count, drop.price, drop.slackA, drop.slackB],
    [1, undefined, undefined, 7],
  );
  // Inventory CSV of the selected folder.
  const table = (await download("#inventoryCSV")).toString("utf8");
  assert.ok(table.startsWith("\ufeff\"Nombre\";\"Tipo\""));
  assert.match(table, /"Acometida 1 hilos";"Cable"/);
  // Ruler.
  await p.click("#ruler");
  for (const x of [300, 600])
    await p.locator("#map").click({ position: { x, y: 300 } });
  console.log(await p.innerText("#panel .planning"));
  assert.match(await p.innerText("#panel"), /2 puntos/);
  assert.match(await p.innerText("#panel"), /Tramo 1/);
  await p.click("#stopMeasure");
  await p.waitForSelector("#search");
  await p.setViewportSize({ width: 375, height: 740 });
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= 375),
  );
  assert.equal(errors.length, 0);
  console.log("OK");
} finally {
  await browser.close();
}
