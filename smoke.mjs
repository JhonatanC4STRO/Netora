import { chromium } from "playwright-core";
import assert from "node:assert/strict";
const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const p = await browser.newPage();
  p.setDefaultTimeout(5000);
  p.on("pageerror", console.error);
  await p.goto((process.env.NETORA_URL || 'http://127.0.0.1:8080') + "/app", { waitUntil: "domcontentloaded" });
  await p.click('[data-id="u"]');
  await p.click("#trace");
  assert.match(await p.innerText(".path"), /Central Norte/);
  const before = await p.evaluate(
    async () => await (await fetch("/api/demo")).json(),
  );
  assert.equal(before.network.splices.length, 3);
  await p.click("#back");
  await p.click('[data-id="m"]');
  const ix = before.network.splices.findIndex(
    (pair) => pair.includes("t:1:b") && pair.includes("d:3:a"),
  );
  assert.ok(ix >= 0);
  await p.click('[data-remove="' + ix + '"]');
  await p.waitForFunction(
    (v) => document.querySelector("#status").innerText.endsWith("v" + (v + 1)),
    before.version,
  );
  await p.reload({ waitUntil: "domcontentloaded" });
  await p.click('[data-id="m"]');
  await p.selectOption("#one", "t:1:b");
  await p.selectOption("#two", "d:3:a");
  await p.click("#join");
  await p.waitForFunction(
    (v) => document.querySelector("#status").innerText.endsWith("v" + (v + 2)),
    before.version,
  );
  await p.reload({ waitUntil: "domcontentloaded" });
  await p.click('[data-id="u"]');
  await p.click("#trace");
  console.log(await p.innerText(".path"));
  assert.match(await p.innerText(".path"), /Central Norte/);
  await p.click("#place");
  await p.locator("#map").click({ position: { x: 160, y: 210 } });
  await p.fill("#name", "Nodo temporal");
  await p.selectOption("#kind", "Poste");
  await p.click("#edit .primary");
  await p.waitForSelector('[title="Nodo temporal"]');
  await p.click("#wire");
  await p.click('[title="Nodo temporal"]');
  await p.click('[title="Mufa 01"]');
  await p.fill("#name", "Cable temporal");
  await p.selectOption("#kind", "48");
  await p.click("#edit .primary");
  await p.waitForSelector("text=48 hilos", { state: "attached" });
  for (const n of [5, 6]) {
    await p.click("#undo");
    await p.waitForFunction(
      (v) => document.querySelector("#status").innerText.endsWith("v" + v),
      before.version + n,
    );
  }
  await p.click('[data-id="m"]')
  await p.click('#tray')
  assert.equal(await p.locator('#rows path').count(),1)
  await p.click('[data-key="t:4:b"]')
  await p.click('[data-key="d:2:a"]')
  await p.click('#batch')
  assert.equal(await p.locator('#rows path').count(),4)
  await p.click('#commit')
  await p.waitForSelector('[data-remove="5"]')
  await p.click('#undo')
  await p.waitForSelector('[data-id="m"]')
  await p.setViewportSize({ width: 375, height: 740 });
  assert.ok(
    await p.evaluate(() => document.documentElement.scrollWidth <= 375),
  );
} finally {
  await browser.close();
}
