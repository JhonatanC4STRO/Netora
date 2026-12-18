// Cities API and per-user access, over HTTP only. Needs a stack started with NETORA_AUTH=1
// (see README). Creates users ending in @netora.test and cities whose id starts with
// "neiva-prueba", and removes them, with their access and revisions, at the start and end.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
// Against another stack, also set COMPOSE_PROJECT_NAME: users are created with docker compose exec.
// Never run against the live stack: both variables must be explicit, and not the user's own project.
if (!process.env.NETORA_URL || !process.env.COMPOSE_PROJECT_NAME || process.env.COMPOSE_PROJECT_NAME === "netora-codex") {
  console.error(
    "Esta prueba borra y crea datos. Define NETORA_URL y COMPOSE_PROJECT_NAME de una pila de prueba (nunca netora-codex). Mira «Pruebas de ciudades» en el README.",
  );
  process.exit(1);
}
const base = process.env.NETORA_URL;
const sh = (...args) => execFileSync("docker", ["compose", ...args], { encoding: "utf8" });
const sql = (q) => sh("exec", "-T", "db", "psql", "-U", "postgres", "-d", "netora", "-Atc", q).trim();
const testUsers = "SELECT id FROM users WHERE email LIKE '%@netora.test'";
const cleanup = () =>
  sql(
    `DELETE FROM project_access WHERE project LIKE 'neiva-prueba%' OR user_id IN (${testUsers});
     DELETE FROM revisions WHERE project LIKE 'neiva-prueba%' OR author IN (${testUsers});
     DELETE FROM projects WHERE id LIKE 'neiva-prueba%';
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
function expect(res, status, message) {
  assert.equal(res.status, status, JSON.stringify(res.body));
  if (message !== undefined) assert.deepEqual(res.body, message);
  return res.body;
}
const ids = (list) => list.map((p) => p.id);
const access = (email) =>
  sql(`SELECT string_agg(project, ',' ORDER BY project) FROM project_access a JOIN users u ON u.id = a.user_id WHERE u.email = '${email}'`);

cleanup();
try {
  const asAdmin = client(),
    asEditor = client(),
    asLector = client(),
    asJefe = client();
  const temp = sh("exec", "-T", "app", "node", "admin.mjs", "admin@netora.test", "Admin Prueba").match(/temporal: (\S+)/)[1];
  await asAdmin.enter("admin@netora.test", temp, "clave-admin-segura");
  // Fails until the cities API exists.
  const before = expect(await asAdmin.get("/api/projects"), 200);
  assert.ok(ids(before).includes("demo"), "el administrador ve las ciudades de ejemplo");

  // Users start without cities unless the admin assigns them.
  const newUser = async (email, name, role, projects) => {
    const made = expect(await asAdmin.post("/api/users", { email, name, role, projects }), 200);
    return made;
  };
  const editor = await newUser("editor@netora.test", "Editor Prueba", "editor", []);
  const lector = await newUser("lector@netora.test", "Lector Prueba", "lector");
  assert.deepEqual(editor.user.projects, []);
  await asEditor.enter("editor@netora.test", editor.password, "clave-editor-segura");
  await asLector.enter("lector@netora.test", lector.password, "clave-lector-segura");
  assert.deepEqual(expect(await asEditor.get("/api/projects"), 200), []);

  // Create and names.
  const neiva = expect(await asAdmin.post("/api/projects", { name: "Neiva Prueba", center: [2.93, -75.28] }), 200);
  assert.deepEqual(neiva, { id: "neiva-prueba", name: "Neiva Prueba", center: [2.93, -75.28] });
  const first = expect(await asAdmin.get("/api/neiva-prueba"), 200);
  assert.equal(first.version, 1);
  assert.equal(first.author, "Admin Prueba");
  assert.deepEqual(first.network, { nodes: [], cables: [], splices: [] });
  expect(await asAdmin.post("/api/projects", { name: "neiva prueba" }), 409, "Ya hay una ciudad activa con ese nombre");
  expect(await asAdmin.post("/api/projects", { name: "  " }), 400);
  expect(await asAdmin.post("/api/projects", { name: "x".repeat(61) }), 400);
  expect(await asAdmin.post("/api/projects", { name: "X", center: [200, 0] }), 400);
  expect(await asAdmin.post("/api/projects", { name: "X", center: [0, 181] }), 400);
  expect(await asAdmin.post("/api/projects", { name: "X", center: [1, "2"] }), 400);
  expect(await asAdmin.post("/api/projects", { name: "X", center: "Neiva" }), 400);
  expect(await asEditor.post("/api/projects", { name: "Otra" }), 403);
  expect(await asEditor.put("/api/projects/neiva-prueba", { archived: true }), 403);
  assert.equal(sql("SELECT count(*) FROM projects WHERE name IN ('X', 'Otra')"), "0");
  // Same name from two admin tabs at once: one wins, the other gets 409, never 500.
  const twice = await Promise.all([0, 1].map(() => asAdmin.post("/api/projects", { name: "Neiva Prueba Doble" })));
  assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409]);
  const listed = expect(await asAdmin.get("/api/projects"), 200);
  const names = listed.map((p) => p.name.toLowerCase());
  assert.deepEqual(names, [...names].sort(), "ordenadas por nombre");
  assert.deepEqual(Object.keys(listed[0]).sort(), ["center", "id", "name"]);

  // Access.
  expect(
    await asAdmin.put("/api/users/" + editor.user.id, { name: "Editor Prueba", role: "editor", disabled: false, projects: ["neiva-prueba"] }),
    200,
    { ok: true },
  );
  assert.deepEqual(ids(expect(await asEditor.get("/api/projects"), 200)), ["neiva-prueba"]);
  for (const r of ["/api/demo", "/api/demo/versions", "/api/demo/versions/1", "/api/demo/fiber?cable=t&n=1", "/api/demo/stats", "/api/no-existe", "/api/DEMO", "/api/demo/fiber/1"])
    expect(await asEditor.get(r), 404, "Ruta inexistente");
  const { network, version } = expect(await asEditor.get("/api/neiva-prueba"), 200);
  const net = { network, version };
  expect(await asEditor.put("/api/demo", { network, version: 1 }), 404, "Ruta inexistente");
  const saved = expect(await asEditor.put("/api/neiva-prueba", net), 200);
  assert.equal(saved.version, 2);
  for (const r of ["/api/neiva-prueba/versions", "/api/neiva-prueba/versions/2", "/api/neiva-prueba/fiber?cable=t&n=1", "/api/neiva-prueba/stats"])
    expect(await asEditor.get(r), 200);
  const net2 = { network, version: 2 };
  expect(await asLector.get("/api/neiva-prueba"), 404);
  expect(await asLector.put("/api/neiva-prueba", net2), 404); // sin acceso aún
  expect(await asAdmin.put("/api/users/" + lector.user.id, { name: "Lector Prueba", role: "lector", disabled: false, projects: ["neiva-prueba"] }), 200);
  expect(await asLector.get("/api/neiva-prueba"), 200);
  expect(await asLector.get("/api/neiva-prueba/versions"), 200);
  expect(await asLector.put("/api/neiva-prueba", net2), 403, "Tu usuario es de solo lectura");
  const people = expect(await asAdmin.get("/api/users"), 200);
  assert.deepEqual(people.find((u) => u.email === "editor@netora.test").projects, ["neiva-prueba"]);
  assert.deepEqual(people.find((u) => u.email === "lector@netora.test").projects, ["neiva-prueba"]);

  // Archive and restore.
  expect(await asAdmin.put("/api/projects/neiva-prueba", { archived: true }), 200);
  expect(await asEditor.put("/api/neiva-prueba", net2), 404, "Ruta inexistente");
  expect(await asEditor.get("/api/neiva-prueba/versions"), 404);
  expect(await asAdmin.get("/api/neiva-prueba"), 404, "Ruta inexistente");
  expect(await asAdmin.get("/api/neiva-prueba/stats"), 404);
  assert.deepEqual(expect(await asEditor.get("/api/projects"), 200), []);
  assert.deepEqual(expect(await asEditor.get("/api/projects?all=1"), 200), []);
  assert.ok(!ids(expect(await asAdmin.get("/api/projects"), 200)).includes("neiva-prueba"));
  const all = expect(await asAdmin.get("/api/projects?all=1"), 200);
  const archived = all.find((p) => p.id === "neiva-prueba");
  assert.ok(archived.archivedAt, "con fecha de archivo");
  assert.equal(all.find((p) => p.id === "demo").archivedAt, null);
  const second = expect(await asAdmin.post("/api/projects", { name: "Neiva Prueba" }), 200);
  assert.equal(second.id, "neiva-prueba-2");
  assert.equal(second.center, null);
  expect(
    await asAdmin.put("/api/projects/neiva-prueba", { archived: false }),
    409,
    "Ya hay una ciudad activa con ese nombre. Renombra una de las dos.",
  );
  assert.equal(sql("SELECT archived_at IS NOT NULL FROM projects WHERE id = 'neiva-prueba'"), "t");
  expect(await asAdmin.put("/api/projects/neiva-prueba-2", { name: "bogotá · ejemplo" }), 409, "Ya hay una ciudad activa con ese nombre");
  expect(await asAdmin.put("/api/projects/neiva-prueba-2", { name: " " }), 400);
  expect(await asAdmin.put("/api/projects/neiva-prueba-2", { archived: "no" }), 400);
  expect(await asAdmin.put("/api/projects/neiva-prueba-9", { archived: true }), 404);
  expect(await asAdmin.put("/api/projects/neiva-prueba-2", { name: " Neiva Prueba Dos " }), 200, { ok: true });
  assert.equal(sql("SELECT name FROM projects WHERE id = 'neiva-prueba-2'"), "Neiva Prueba Dos");
  expect(await asAdmin.put("/api/projects/neiva-prueba", { archived: false }), 200);
  assert.deepEqual(ids(expect(await asEditor.get("/api/projects"), 200)), ["neiva-prueba"]);
  expect(await asEditor.get("/api/neiva-prueba"), 200);

  // Users.
  const save = (who, role, projects) =>
    asAdmin.put("/api/users/" + who.user.id, { name: who.user.name, role, disabled: false, projects });
  expect(await save(editor, "editor", ["no-existe"]), 400, "Revisa las ciudades");
  expect(await save(editor, "editor", ["../users"]), 400, "Revisa las ciudades");
  expect(await save(editor, "editor", "neiva-prueba"), 400, "Revisa las ciudades");
  expect(await save(editor, "editor", ["neiva-prueba", "neiva-prueba-2"]), 200);
  expect(await asAdmin.put("/api/projects/neiva-prueba-2", { archived: true }), 200);
  expect(await save(editor, "editor", ["neiva-prueba-2"]), 400, "Revisa las ciudades");
  assert.equal(access("editor@netora.test"), "neiva-prueba,neiva-prueba-2", "un 400 no cambia nada");
  // Access to an archived city survives a save of the user and comes back on restore.
  expect(await save(editor, "editor", ["neiva-prueba"]), 200);
  assert.equal(access("editor@netora.test"), "neiva-prueba,neiva-prueba-2");
  const editorRow = expect(await asAdmin.get("/api/users"), 200).find((u) => u.email === "editor@netora.test");
  assert.deepEqual(editorRow.projects, ["neiva-prueba"], "solo ciudades activas");
  expect(await asAdmin.put("/api/projects/neiva-prueba-2", { archived: false }), 200);
  assert.deepEqual(ids(expect(await asEditor.get("/api/projects"), 200)).sort(), ["neiva-prueba", "neiva-prueba-2"]);
  expect(await save(editor, "editor", []), 200);
  assert.equal(access("editor@netora.test"), "");
  expect(await asEditor.get("/api/neiva-prueba"), 404);
  expect(await asAdmin.post("/api/users", { email: "otro@netora.test", name: "Otro", role: "editor", projects: ["no-existe"] }), 400, "Revisa las ciudades");
  assert.equal(sql("SELECT count(*) FROM users WHERE email = 'otro@netora.test'"), "0");

  // An admin's list is ignored and their rows untouched; demoting keeps exactly what was sent.
  const jefe = await newUser("jefe@netora.test", "Jefe Prueba", "editor", ["neiva-prueba"]);
  assert.deepEqual(jefe.user.projects, ["neiva-prueba"]);
  await asJefe.enter("jefe@netora.test", jefe.password, "clave-jefe-segura");
  assert.deepEqual(ids(expect(await asJefe.get("/api/projects"), 200)), ["neiva-prueba"]);
  expect(await save(jefe, "admin", ["no-existe"]), 200);
  assert.equal(access("jefe@netora.test"), "neiva-prueba");
  assert.ok(ids(expect(await asJefe.get("/api/projects"), 200)).includes("demo"));
  expect(await asJefe.get("/api/demo"), 200);
  expect(await save(jefe, "editor", []), 200);
  assert.deepEqual(expect(await asJefe.get("/api/projects"), 200), []);
  expect(await asJefe.get("/api/demo"), 404);
  const boss = await newUser("jefa@netora.test", "Jefa Prueba", "admin", ["neiva-prueba"]);
  assert.equal(access("jefa@netora.test"), "");
  assert.ok(Array.isArray(boss.user.projects));

  // Fixed routes are never taken for cities.
  expect(await asEditor.get("/api/users"), 403, "Solo para administradores");
  expect(await asEditor.get("/api/me"), 200);
  expect(await asEditor.get("/api/login"), 404);
  console.log("API de ciudades verificada");
} finally {
  cleanup();
}
