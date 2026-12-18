// Browser check of subscribers, port reservation, NAP occupancy, feasibility and version history.
// Writes to the "pon" project: run it against a test stack, for example
//   PORT=8097 docker compose -p netora-test up -d --build --wait db migrate app
//   NETORA_URL=http://127.0.0.1:8097 node clients-smoke.mjs
import { chromium } from "playwright-core";
const base = process.env.NETORA_URL || "http://127.0.0.1:8097";
const api = async (path) => (await fetch(base + path)).json();
const ok = (v, msg) => {
  if (!v) throw Error(msg);
};
const browser = await chromium.launch({ channel: "msedge" });
try {
  const page = await browser.newPage({ viewport: { width: 1330, height: 790 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("dialog", (d) => d.accept());
  page.setDefaultTimeout(20000);
  const saved = async (v) =>
    page.waitForFunction((v) => document.querySelector("#status").textContent.startsWith("Guardado · v" + v), v);
  await page.goto(base + "/app#pon");
  await page.waitForSelector(".pin .load");
  const start = (await api("/api/pon")).version;
  ok((await page.textContent(".pin .load")) === "6", "La caja debía mostrar 6 salidas libres");

  // Reserve output 4 with a note.
  await page.click('[data-id="n"]');
  await page.click('[data-port="4"]');
  await page.fill("#reserveNote", "Cliente en trámite");
  await page.click("#reservePort");
  await saved(start + 1);
  ok((await page.textContent(".pin .load")) === "5", "Tras reservar debían quedar 5 libres");
  ok(await page.$('[data-port="4"].reserved'), "P4 debía verse reservado");

  // New subscriber from the box, placed on the map.
  await page.click("#newClient");
  await page.fill("#client_name", "Ana Ruiz");
  await page.fill("#client_address", "Calle 72 # 5-20, Bogotá");
  await page.fill("#client_phone", "3001234567");
  const ports = await page.$$eval("#clientPort option", (o) => o.map((x) => x.value));
  ok(!ports.includes("4") && ports[0] === "3", "El selector no debía ofrecer el puerto reservado");
  await page.click("#clientForm .primary");
  ok((await page.textContent("#hint")).includes("donde está el cliente"), "Faltaba la indicación de ubicar al cliente");
  await page.mouse.click(420, 640);
  await saved(start + 2);
  let net = (await api("/api/pon")).network;
  const onu = net.nodes.find((n) => n.client?.name === "Ana Ruiz");
  ok(onu && onu.kind === "ONU", "No se creó la ONU con datos del cliente");
  const drop = net.cables.find((c) => c.b === onu.id);
  ok(drop.count === 1 && drop.a === "n", "La acometida debía salir de la caja con 1 hilo");
  ok(net.nodes.find((n) => n.id === "n").ports[3] === drop.id + ":1:a", "P3 debía quedar conectado a la acometida");
  ok(await page.textContent(".clientCard").then((t) => t.includes("Caja NAP 01 · P3")), "La ficha no mostraba el puerto");

  // Search by client data from the inventory.
  await page.click("#back");
  await page.fill("#search", "calle 72");
  const shown = await page.$$eval("#items .item:not([hidden])", (b) => b.map((x) => x.textContent));
  ok(shown.length === 1 && shown[0].includes("Ana Ruiz"), "La búsqueda por dirección no encontró al cliente");

  // Feasibility near the box, from coordinates.
  const box = net.nodes.find((n) => n.id === "n").pos;
  await page.fill("#location", box[0] + 0.0008 + ", " + box[1]);
  await page.press("#location", "Enter");
  await page.click(".foundPlace button");
  await page.waitForSelector(".nearBox");
  const near = await page.textContent(".nearBox");
  ok(near.includes("4 de 8 libres") && near.includes("1 reservados"), "Factibilidad con datos incorrectos: " + near);
  ok((await page.textContent(".verdict")).includes("Factible"), "Debía ser factible");
  await page.selectOption("#radius", "100");
  ok((await page.$$(".nearBox")).length === 1, "La caja está a ~90 m: debía seguir dentro de 100 m");
  await page.click(".feasibility .dismiss");

  // Address search through the public geocoder. Reported, not required.
  await page.fill("#location", "Parque de la 93, Bogotá");
  await page.press("#location", "Enter");
  const geo = await page
    .waitForFunction(() => /Bogotá/.test(document.querySelector(".foundPlace p")?.textContent), null, {
      timeout: 15000,
    })
    .then(() => page.textContent(".foundPlace p"))
    .catch(() => null);
  console.log("Dirección:", geo ? geo.slice(0, 70) : "el buscador no respondió");
  if (geo) await page.keyboard.press("Escape");

  // History: the client version lists its change, then restore the version before it.
  await page.click("#history");
  await page.click('[data-version="' + (start + 2) + '"]');
  await page.waitForSelector("#versionDetail li");
  const diff = await page.$$eval("#versionDetail li", (l) => l.map((x) => x.textContent));
  ok(diff.some((t) => t.includes("Nodo agregado: Ana Ruiz")), "El historial no mostraba el cliente nuevo: " + diff);
  ok(diff.some((t) => t.includes("Caja NAP 01: puertos del splitter")), "Faltaba el cambio de puertos");
  await page.click('[data-version="' + start + '"]');
  await page.click("#restoreVersion");
  await saved(start + 3);
  net = (await api("/api/pon")).network;
  ok(!net.nodes.some((n) => n.client) && !net.nodes.find((n) => n.id === "n").reserved, "La restauración no volvió al estado inicial");
  ok((await page.textContent(".pin .load")) === "6", "Tras restaurar la caja debía volver a 6 libres");
  ok(!errors.length, "Errores de página: " + errors.join(" | "));
  console.log("OK · clientes, reservas, ocupación, factibilidad e historial");
} finally {
  await browser.close();
}
