// Needs the pilot started with NETORA_AUTH=1 (see README). Creates users ending in
// @netora.test and removes them, and their revisions, at the end.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
// Against another stack, also set COMPOSE_PROJECT_NAME: users are created with docker compose exec.
const base = (process.env.NETORA_URL || 'http://127.0.0.1:8080');
const sh = (...args) => execFileSync("docker", ["compose", ...args], { encoding: "utf8" });
const sql = (q) => sh("exec", "-T", "db", "psql", "-U", "postgres", "-d", "netora", "-Atc", q);
const cleanup = () =>
  sql(
    "DELETE FROM revisions WHERE author IN (SELECT id FROM users WHERE email LIKE '%@netora.test'); DELETE FROM users WHERE email LIKE '%@netora.test'",
  );
cleanup();
const temp = sh("exec", "-T", "app", "node", "admin.mjs", "admin@netora.test", "Admin Prueba").match(
  /temporal: (\S+)/,
)[1];
const post = (path, data, origin = base) =>
  fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify(data),
  });
assert.equal((await fetch(base + "/api/demo")).status, 401);
assert.equal((await fetch(base + "/api/demo/fiber?cable=t&n=1")).status, 401);
assert.equal((await post("/api/login", { email: "admin@netora.test", password: temp }, "https://otro.sitio")).status, 403);
const browser = await chromium.launch({ channel: "msedge" });
try {
  const p = await browser.newPage({ viewport: { width: 1330, height: 790 } });
  p.setDefaultTimeout(8000);
  const errors = [];
  p.on("pageerror", (e) => errors.push(e));
  p.on("dialog", (d) => d.accept());
  const login = async (email, password) => {
    await p.fill("#loginEmail", email);
    await p.fill("#loginPassword", password);
    await p.click("#loginSubmit");
  };
  const replace = async (current, next) => {
    await p.fill("#pwCurrent", current);
    await p.fill("#pwNext", next);
    await p.fill("#pwRepeat", next);
    await p.click("#passwordForm .primary");
  };
  // Without a session the app sends you to its own login page and keeps the project.
  await p.goto(base + "/app#demo", { waitUntil: "domcontentloaded" });
  await p.waitForURL("**/login#demo");
  await login("admin@netora.test", "incorrecta-123");
  await p.waitForFunction(() => document.querySelector("#loginError").textContent.includes("incorrectos"));
  await login("ADMIN@netora.test", temp);
  await p.waitForURL("**/app#demo");
  // Temporary password must be replaced before reaching the network.
  await p.waitForSelector("#passwordForm");
  assert.equal(await p.evaluate(async () => (await fetch("/api/demo")).status), 403);
  await replace(temp, "corta");
  assert.ok(await p.evaluate(() => !document.querySelector("#pwNext").checkValidity()));
  await replace(temp, "clave-admin-segura");
  await p.waitForFunction(() => /^Guardado · v\d+/.test(document.querySelector("#status").textContent));
  assert.equal(await p.innerText("#accountName"), "Admin Prueba");
  // A real save records the author.
  const saved = await p.evaluate(async () => {
    const { network, version } = await (await fetch("/api/demo")).json();
    const res = await fetch("/api/demo", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ network, version }),
    });
    return [res.status, (await res.json()).version];
  });
  assert.equal(saved[0], 200);
  assert.equal(sql("SELECT u.name FROM revisions r JOIN users u ON u.id = r.author WHERE project = 'demo' AND version = " + saved[1]).trim(), "Admin Prueba");
  // Create a reader from the users panel.
  await p.click("#account");
  await p.click("#manageUsers");
  await p.waitForSelector(".userRow");
  await p.fill("#nuName", "Lector Prueba");
  await p.fill("#nuEmail", "lector@netora.test");
  await p.selectOption("#nuRole", "lector");
  await p.click("#newUser .primary");
  const readerTemp = (await p.innerText(".secret", { timeout: 8000 })).trim();
  assert.equal(await p.locator(".userRow").count() >= 2, true);
  assert.ok(await p.isDisabled('.userRow:has-text("admin@netora.test") select'));
  // Cities are per user: without access to "demo" the reader would only get 404 there.
  const granted = await p.evaluate(async () => {
    const reader = (await (await fetch("/api/users")).json()).find((u) => u.email === "lector@netora.test");
    const res = await fetch("/api/users/" + reader.id, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: reader.name, role: reader.role, disabled: false, projects: ["demo"] }),
    });
    return res.status;
  });
  assert.equal(granted, 200);
  await p.click(".account .dismiss");
  await p.click("#account");
  await p.click("#logout");
  await p.waitForSelector("#loginForm");
  // The reader can look but not write.
  await login("lector@netora.test", readerTemp);
  await replace(readerTemp, "clave-lector-segura");
  await p.waitForFunction(() => document.querySelector("#status").textContent.includes("Solo lectura"));
  assert.ok(await p.isHidden("#wire"));
  const writes = await p.evaluate(async () => {
    const { network, version } = await (await fetch("/api/demo")).json();
    const put = await fetch("/api/demo", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ network, version }),
    });
    return [put.status, (await fetch("/api/users")).status];
  });
  assert.deepEqual(writes, [403, 403]);
  await p.setViewportSize({ width: 375, height: 740 });
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 375));
  assert.equal(errors.length, 0, String(errors));
} finally {
  await browser.close();
}
// Brute force: the 11th wrong attempt from the same address is refused.
const codes = [];
for (let i = 0; i < 11; i++)
  codes.push((await post("/api/login", { email: "nadie@netora.test", password: "x".repeat(12) })).status);
assert.deepEqual([codes[0], codes.at(-1)], [401, 429]);
cleanup();
sh("restart", "app");
console.log("OK");
