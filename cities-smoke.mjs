// City selector and app startup in the browser (Edge). Needs a stack started with
// NETORA_AUTH=1 (see README). Creates users ending in @netora.test and cities whose id starts
// with "neiva-prueba" or "pitalito", and removes them, with their access and revisions, at the start and end.
// Cases are numbered sections inside the try block: append new ones before the final log.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright-core";
// Against another stack, also set COMPOSE_PROJECT_NAME: users are created with docker compose exec.
const base = process.env.NETORA_URL || "http://127.0.0.1:8080";
const sh = (...args) => execFileSync("docker", ["compose", ...args], { encoding: "utf8" });
const sql = (q) => sh("exec", "-T", "db", "psql", "-U", "postgres", "-d", "netora", "-Atc", q).trim();
const testUsers = "SELECT id FROM users WHERE email LIKE '%@netora.test'";
const cleanup = () =>
  sql(
    `DELETE FROM project_access WHERE project LIKE 'neiva-prueba%' OR project LIKE 'pitalito%' OR user_id IN (${testUsers});
     DELETE FROM revisions WHERE project LIKE 'neiva-prueba%' OR project LIKE 'pitalito%' OR author IN (${testUsers});
     DELETE FROM projects WHERE id LIKE 'neiva-prueba%' OR id LIKE 'pitalito%';
     DELETE FROM users WHERE email LIKE '%@netora.test'`,
  );

// A tiny HTTP client that keeps its own session cookie, like one browser.
function client() {
  let cookie = "";
  const call = async (method, path, data) => {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (method !== "GET") Object.assign(headers, { "Content-Type": "application/json", Origin: base });
    const res = await fetch(base + path, {
      method,
      headers,
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    for (const c of res.headers.getSetCookie()) {
      const m = /^netora_session=([^;]*)/.exec(c);
      if (m) cookie = m[1] ? "netora_session=" + m[1] : "";
    }
    const text = await res.text();
    let body = text;
    try {
      body = JSON.parse(text);
    } catch {}
    return { status: res.status, body };
  };
  return {
    get: (path) => call("GET", path),
    post: (path, data) => call("POST", path, data),
    put: (path, data) => call("PUT", path, data),
    async enter(email, temp, password) {
      expect(await this.post("/api/login", { email, password: temp }), 200);
      expect(await this.post("/api/password", { current: temp, next: password }), 200);
    },
  };
}
function expect(res, status) {
  assert.equal(res.status, status, JSON.stringify(res.body));
  return res.body;
}

cleanup();
const browser = await chromium.launch({ channel: "msedge" });
try {
  const asAdmin = client();
  const temp = sh("exec", "-T", "app", "node", "admin.mjs", "admin@netora.test", "Admin Prueba").match(/temporal: (\S+)/)[1];
  await asAdmin.enter("admin@netora.test", temp, "clave-admin-segura");
  const neiva = expect(await asAdmin.post("/api/projects", { name: "Neiva Prueba", center: [2.93, -75.28] }), 200);
  assert.equal(neiva.id, "neiva-prueba");
  const newUser = async (email, name, role, projects) =>
    expect(await asAdmin.post("/api/users", { email, name, role, projects }), 200);
  const editor = await newUser("editor@netora.test", "Editor Prueba", "editor", ["neiva-prueba"]);
  const sinCiudades = await newUser("sin@netora.test", "Sin Ciudades", "lector", []);
  const asEditor = client(),
    asSin = client();
  await asEditor.enter("editor@netora.test", editor.password, "clave-editor-segura");
  await asSin.enter("sin@netora.test", sinCiudades.password, "clave-sin-segura");

  // Signs in a fresh browser context as the user and returns its page.
  const open = async (email, password, hash) => {
    const context = await browser.newContext({ viewport: { width: 1330, height: 790 } });
    const p = await context.newPage();
    p.setDefaultTimeout(8000);
    p.errors = [];
    p.on("pageerror", (e) => p.errors.push(e.message));
    p.on("dialog", (d) => d.accept());
    await p.goto(base + "/" + hash, { waitUntil: "domcontentloaded" });
    await p.fill("#loginEmail", email);
    await p.fill("#loginPassword", password);
    await p.click("#loginForm .primary");
    return p;
  };
  const options = (p) => p.$$eval("#project option", (os) => os.map((o) => o.textContent));

  // 1. An editor with one city sees only it; a hash for another city falls back with a notice.
  const e = await open("editor@netora.test", "clave-editor-segura", "#demo");
  await e.waitForFunction(() => /^Guardado · v\d+/.test(document.querySelector("#status").textContent));
  assert.deepEqual(await options(e), ["Neiva Prueba"]);
  assert.equal(await e.inputValue("#project"), "neiva-prueba");
  assert.ok((await e.innerText("#hint")).includes("No tienes acceso a esa ciudad"));
  assert.equal(await e.evaluate(() => localStorage.getItem("netora.project")), "neiva-prueba");
  await e.waitForFunction(() => document.querySelector("#hint").textContent === "", null, { timeout: 6000 });
  assert.equal(new URL(e.url()).hash, "#neiva-prueba");

  // 2. A user without cities gets no network and a disabled selector.
  const s = await open("sin@netora.test", "clave-sin-segura", "#demo");
  await s.waitForFunction(() => document.querySelector("#panel").textContent.includes("Aún no tienes ciudades asignadas"));
  assert.ok(await s.isDisabled("#project"));
  assert.deepEqual(await options(s), []);
  assert.equal(s.errors.length, 0, String(s.errors));
  await s.context().close();

  // 3. The admin sees every city and "Gestionar ciudades…" as the last option.
  const a = await open("admin@netora.test", "clave-admin-segura", "#neiva-prueba");
  await a.waitForFunction(() => /^Guardado · v\d+/.test(document.querySelector("#status").textContent));
  const list = await options(a);
  assert.equal(list.at(-1), "Gestionar ciudades…");
  assert.ok(list.includes("Neiva Prueba") && list.includes("Bogotá · Ejemplo"));
  assert.equal(await a.inputValue("#project"), "neiva-prueba");
  assert.equal(a.errors.length, 0, String(a.errors));
  await a.context().close();

  // 4. The city is archived while the editor has it open: the next save says so.
  expect(await asAdmin.put("/api/projects/neiva-prueba", { archived: true }), 200);
  await e.click("#place");
  await e.locator("#map").click({ position: { x: 300, y: 300 } });
  await e.fill("#name", "Nodo Prueba");
  await e.locator("#edit").evaluate((f) => f.requestSubmit());
  await e.waitForFunction(() => document.querySelector("#status").textContent.includes("Ya no tienes acceso"));
  assert.equal(e.errors.length, 0, String(e.errors));
  await e.context().close();

  // 5. The admin manages cities from the dialog: create, rename, archive, restore.
  const m = await open("admin@netora.test", "clave-admin-segura", "#demo");
  await m.waitForFunction(() => /^Guardado · v\d+/.test(document.querySelector("#status").textContent));
  await m.route("https://nominatim.openstreetmap.org/**", (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: '[{"lat":"1.85","lon":"-76.05","display_name":"Pitalito"}]',
    }),
  );
  const dlg = m.locator("dialog[open]");
  const manage = async () => {
    await m.selectOption("#project", "__manage");
    await dlg.waitFor();
    await dlg.locator("li").first().waitFor();
  };
  await manage();
  await dlg.locator("li", { hasText: "Bogotá · Ejemplo" }).waitFor();
  await dlg.locator("input[name=cityName]").fill("Pitalito Prueba");
  await dlg.locator("button", { hasText: "Crear" }).click();
  await m.waitForFunction(() => location.hash === "#pitalito-prueba");
  await m.waitForFunction(() => /^Guardado · v\d+/.test(document.querySelector("#status").textContent));
  assert.equal(await m.inputValue("#project"), "pitalito-prueba");
  assert.ok((await options(m)).includes("Pitalito Prueba"));
  const made = (await asAdmin.get("/api/projects?all=1")).body.find((c) => c.id === "pitalito-prueba");
  assert.ok(Math.abs(made.center[0] - 1.85) < 0.01 && Math.abs(made.center[1] + 76.05) < 0.01, JSON.stringify(made));
  // Each action reloads the page so the selector follows; the dialog is reopened to act again.
  const act = async (city, button, answer) => {
    m.removeAllListeners("dialog");
    m.on("dialog", (d) => d.accept(d.type() === "prompt" ? answer : undefined));
    await manage();
    const reload = m.waitForEvent("load");
    await dlg.locator("li", { hasText: city }).locator("button", { hasText: button }).click();
    await reload;
    await m.waitForFunction(() => document.querySelector("#project").options.length > 1);
  };
  await act("Pitalito Prueba", "Renombrar", "Pitalito Sur Prueba");
  assert.ok((await options(m)).includes("Pitalito Sur Prueba"));
  assert.ok(!(await options(m)).includes("Pitalito Prueba"));
  await act("Pitalito Sur Prueba", "Archivar");
  assert.ok(!(await options(m)).includes("Pitalito Sur Prueba"));
  await manage();
  assert.ok((await dlg.locator("li", { hasText: "Pitalito Sur Prueba" }).innerText()).includes("archivada el"));
  await m.keyboard.press("Escape");
  await act("Pitalito Sur Prueba", "Restaurar");
  assert.ok((await options(m)).includes("Pitalito Sur Prueba"));
  assert.equal(m.errors.length, 0, String(m.errors));
  await m.context().close();

  console.log("Selector de ciudad verificado");
} finally {
  await browser.close();
  cleanup();
}
