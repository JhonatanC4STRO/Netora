import assert from "node:assert/strict";
import { chromium } from "playwright-core";

const base = process.env.NETORA_URL || "http://127.0.0.1:8080";
const browser = await chromium.launch({ channel: "msedge" });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  async function checkMap(project) {
    await page.locator("main #map.leaflet-container").waitFor({ state: "visible" });
    await page.getByRole("heading", { name: "Inventario de red" }).waitFor();
    assert.equal(await page.locator("#project").inputValue(), project);
    assert.equal(await page.getByRole("button", { name: "Inicio", exact: true }).count(), 0);
  }

  await page.goto(base, { waitUntil: "domcontentloaded" });
  await checkMap("demo");
  await page.locator("#project").selectOption("pon");
  await page.waitForURL("**/#pon", { waitUntil: "domcontentloaded" });
  await checkMap("pon");

  const bookmarkedPage = await browser.newPage();
  await bookmarkedPage.goto(base + "/#pon/inicio", { waitUntil: "domcontentloaded" });
  await bookmarkedPage.locator("main #map.leaflet-container").waitFor({ state: "visible" });
  await bookmarkedPage.getByRole("heading", { name: "Inventario de red" }).waitFor();
  assert.equal(new URL(bookmarkedPage.url()).hash, "#pon");
  assert.deepEqual(errors, []);
  console.log("Mapa directo, cambio de proyecto y marcador anterior verificados.");
} finally {
  await browser.close();
}
