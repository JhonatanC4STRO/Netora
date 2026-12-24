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

  await page.goto(base + "/app", { waitUntil: "domcontentloaded" });
  await checkMap("demo");
  await page.locator("#project").selectOption("pon");
  await page.waitForURL("**/app#pon", { waitUntil: "domcontentloaded" });
  await checkMap("pon");

  const bookmarkedPage = await browser.newPage();
  await bookmarkedPage.goto(base + "/app#pon/inicio", { waitUntil: "domcontentloaded" });
  await bookmarkedPage.locator("main #map.leaflet-container").waitFor({ state: "visible" });
  await bookmarkedPage.getByRole("heading", { name: "Inventario de red" }).waitFor();
  assert.equal(new URL(bookmarkedPage.url()).hash, "#pon");

  // A slow network shows the loading skeleton, which goes away once the map is drawn.
  const slowPage = await browser.newPage();
  await slowPage.route("**/api/demo", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await slowPage.goto(base + "/app#demo", { waitUntil: "domcontentloaded" });
  await slowPage.waitForFunction(() => getComputedStyle(document.querySelector("#skeleton")).opacity === "1");
  await slowPage.getByRole("heading", { name: "Inventario de red" }).waitFor();
  await slowPage.locator("#skeleton").waitFor({ state: "detached" });

  // The root address is the public home; the old /inicio address points there.
  const home = await browser.newPage();
  await home.goto(base + "/inicio");
  assert.equal(new URL(home.url()).pathname, "/");
  assert.equal(await home.locator("a.logo").first().getAttribute("href"), "/");
  // Old bookmarks such as /#pon still reach the map.
  const oldBookmark = await browser.newPage();
  await oldBookmark.goto(base + "/#pon");
  await oldBookmark.waitForURL("**/app#pon");
  await oldBookmark.getByRole("heading", { name: "Inventario de red" }).waitFor();
  assert.deepEqual(errors, []);
  console.log("Mapa en /app, cambio de proyecto, marcador anterior, esqueleto de carga y home en / verificados.");
} finally {
  await browser.close();
}
