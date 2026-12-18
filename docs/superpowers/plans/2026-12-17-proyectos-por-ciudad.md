# Proyectos por ciudad — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reemplazar los tres proyectos fijos por ciudades que el administrador crea, renombra, archiva y asigna a cada usuario, con el acceso comprobado en el servidor.

**Architecture:** Dos tablas nuevas (`projects`, `project_access`) junto a `revisions`, que no cambia. Las reglas puras (nombre interno, nombre visible, ciudad inicial) viven en `projects.mjs` con pruebas unitarias; `server.mjs` aplica una sola comprobación de acceso a todas las rutas por ciudad; el cliente arma el selector con `GET /api/projects` y suma un diálogo de gestión (`public/cities.mjs`) y casillas en Usuarios.

**Tech Stack:** Node 24 (`node:http`, `node:test`), PostgreSQL 16 + PostGIS (`pg`), JS de navegador sin build, Bootstrap 5, Playwright-core con Edge para pruebas de navegador, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-12-17-proyectos-por-ciudad-design.md`

## Global Constraints

- Nombre interno: `^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$`, máximo 40 caracteres, nunca cambia.
- Reservados (se les agrega `-2`): `users`, `me`, `login`, `logout`, `password`, `health`, `projects`, `config`.
- Nombre visible: 1 a 60 caracteres tras recortar espacios; único entre ciudades activas sin distinguir mayúsculas.
- Sin acceso, ciudad inexistente o archivada → **404 «Ruta inexistente»** en todas las rutas por ciudad, también para el administrador si está archivada.
- `netora_app`: `SELECT, INSERT, UPDATE` en `projects`; `SELECT, INSERT, DELETE` en `project_access`; `revisions` sigue con `SELECT, INSERT` (sin `DELETE`).
- Con `NETORA_DOMAIN`: no se siembran ejemplos y se borran una sola vez las versiones de `demo`, `pon`, `local` (solo en la migración que crea `projects`). Sin dominio: se siembran como hoy.
- Textos de interfaz en español, con el tono actual. No cambiar el aspecto de la 0.11 más allá del selector, el diálogo de ciudades y las casillas de Usuarios.
- Todo archivo nuevo que use el servidor debe agregarse al `COPY` del `Dockerfile`.

## Review Focus

1. Un nombre sin letras ni números («!!!», «🙂») debe producir un nombre interno válido (`ciudad`, `ciudad-2`…), no una cadena vacía. → prueba en Task 1.
2. Crear dos veces el mismo nombre (dos pestañas del administrador) debe dar 409 con mensaje, no 500 por el índice único. → prueba en Task 3.
3. Un enlace manipulado (`#../users`, `#DEMO`, `#neiva%20`) debe abrir la ciudad por defecto con el aviso, sin pedir a la API una ruta rara. → prueba en Task 1.
4. Si el administrador archiva la ciudad o le quita el acceso a alguien que la tiene abierta, el siguiente guardado de esa persona debe recibir 404 y la app mostrar «Ya no tienes acceso a esta ciudad. Recarga la página.», no perder el cambio en silencio. → pruebas en Task 3 y Task 4.
5. Restaurar una ciudad cuyo nombre ya usa otra activa debe dar 409 «Ya hay una ciudad activa con ese nombre. Renombra una de las dos.» y dejarla archivada. → prueba en Task 3.

---

### Task 1: Reglas puras de ciudades (`projects.mjs`)

**Files:**
- Create: `projects.mjs`
- Create: `projects.test.mjs`
- Modify: `Dockerfile` (agregar `projects.mjs` al `COPY` de la línea 5)

**Interfaces:**
- Produces:
  - `reserved: Set<string>` con los 8 reservados.
  - `validId(id: unknown) -> boolean` (formato de Global Constraints).
  - `cleanName(name: unknown) -> string | null` (recortado; `null` si vacío o > 60).
  - `slugify(name: string, taken: Set<string>) -> string`: minúsculas, sin tildes (`normalize("NFD")` y quitar marcas), todo lo demás a `-`, sin guiones repetidos ni en extremos, cortar a 40 sin dejar guion final; vacío → `ciudad`; si está en `taken` o en `reserved`, probar `-2`, `-3`… recortando la base para no pasar de 40.
  - `pickProject(hashId: string, storedId: string | null, list: {id:string}[]) -> { id: string | null, denied: boolean }`: devuelve `hashId` si está en `list`; si no, `storedId` si está; si no, `list[0]?.id ?? null`. `denied` es `true` solo si `hashId` no estaba vacío y no estaba en `list`.
  - Debe poder importarse desde el navegador: sin dependencias de Node. El servidor lo sirve en `/projects.mjs` (Task 4).

- [ ] **Step 1: Write the failing tests** en `projects.test.mjs`

```js
test("Nombre interno desde el nombre visible", () => {
  assert.equal(slugify("Neiva", new Set()), "neiva");
  assert.equal(slugify("San José del Guaviare", new Set()), "san-jose-del-guaviare");
  assert.equal(slugify("  Ñandú // Sur  ", new Set()), "nandu-sur");
  assert.equal(slugify("!!!", new Set()), "ciudad");
  assert.equal(slugify("🙂", new Set(["ciudad"])), "ciudad-2");
  assert.equal(slugify("Neiva", new Set(["neiva", "neiva-2"])), "neiva-3");
  assert.equal(slugify("Users", new Set()), "users-2");
  const long = slugify("a".repeat(80), new Set(["a".repeat(40)]));
  assert.ok(validId(long) && long.length <= 40 && long.endsWith("-2"));
});
test("Formato del nombre interno", () => {
  for (const ok of ["neiva", "a", "pon", "san-jose-2"]) assert.equal(validId(ok), true);
  for (const bad of ["", "-a", "a-", "Neiva", "../users", "a".repeat(41), 5, null]) assert.equal(validId(bad), false);
});
test("Nombre visible", () => {
  assert.equal(cleanName("  Neiva "), "Neiva");
  assert.equal(cleanName("   "), null);
  assert.equal(cleanName("x".repeat(61)), null);
  assert.equal(cleanName(7), null);
});
test("Ciudad al abrir la app", () => {
  const list = [{ id: "florencia" }, { id: "neiva" }];
  assert.deepEqual(pickProject("neiva", "florencia", list), { id: "neiva", denied: false });
  assert.deepEqual(pickProject("", "neiva", list), { id: "neiva", denied: false });
  assert.deepEqual(pickProject("demo", "neiva", list), { id: "neiva", denied: true });
  assert.deepEqual(pickProject("../users", null, list), { id: "florencia", denied: true });
  assert.deepEqual(pickProject("", "borrada", list), { id: "florencia", denied: false });
  assert.deepEqual(pickProject("neiva", null, []), { id: null, denied: true });
});
```

- [ ] **Step 2: Run** `node --test projects.test.mjs` — Expected: FAIL (`Cannot find module './projects.mjs'`).
- [ ] **Step 3: Implement** `projects.mjs` con las firmas de Interfaces.
- [ ] **Step 4: Run** `npm test` — Expected: todas pasan (24 previas + 4 nuevas).
- [ ] **Step 5: Commit** `git add projects.mjs projects.test.mjs Dockerfile && git commit -m "Ciudades: reglas de nombre interno y ciudad inicial"`

---

### Task 2: Esquema y migración

**Files:**
- Modify: `schema.sql` (agregar tablas tras `revisions`)
- Modify: `migrate.mjs:12-42`
- Modify: `compose.yaml` (servicio `migrate`, `environment`: `NETORA_DOMAIN: ${NETORA_DOMAIN:-}`)

**Interfaces:**
- Produces (tablas que usan Task 3 y 6):
  - `projects(id text PK, name text NOT NULL, archived_at timestamptz, center jsonb, created_at timestamptz DEFAULT now())`
  - índice único `projects_name_active ON projects (lower(name)) WHERE archived_at IS NULL`
  - `project_access(user_id integer REFERENCES users ON DELETE CASCADE, project text REFERENCES projects ON DELETE CASCADE, PRIMARY KEY(user_id, project))`
  - FK `revisions_project_fk`: `revisions(project) REFERENCES projects(id)`.

Orden dentro de la transacción de `migrate.mjs`:
1. `const fresh = !(await db.query("SELECT to_regclass('public.projects') AS t")).rows[0].t;` **antes** de ejecutar `schema.sql`.
2. Ejecutar `schema.sql` (tablas con `IF NOT EXISTS`; la FK **no** va en `schema.sql`).
3. Si `fresh && domain`: `DELETE FROM revisions WHERE project IN ('demo','pon','local')`.
4. Si `!domain`: insertar en `projects` `('demo','Bogotá · Ejemplo')`, `('pon','Bogotá · Red PON')`, `('local','Mi red')` con `ON CONFLICT DO NOTHING`, y sus versiones 1 como hoy.
5. Agregar la FK si no existe (`pg_constraint` por nombre `revisions_project_fk`).
6. Permisos de Global Constraints.

- [ ] **Step 1: Write the migration check** como `migrate-check.mjs` (script, no `node --test`, porque necesita Docker): levanta la pila aparte y comprueba con `psql`.

```js
// Uso: node migrate-check.mjs   (crea y destruye la pila netora-mig)
// Caso A, sin dominio: projects = demo,pon,local; revisions de demo >= 1; FK presente;
//   has_table_privilege('netora_app','revisions','DELETE') = false;
//   has_table_privilege('netora_app','project_access','DELETE') = true.
// Caso B, simular una base de la versión anterior sobre la misma pila:
//   DROP TABLE project_access, projects CASCADE; (también quita la FK)
//   INSERT INTO revisions(project,version,network) VALUES ('demo', 99, '{"nodes":[],"cables":[],"splices":[]}');
//   volver a correr migrate con NETORA_DOMAIN=netora.test:
//   count(revisions) = 0; count(projects) = 0.
// Caso C, después de B: insertar projects ('pon','Pon') con su versión 1, reiniciar migrate:
//   la ciudad 'pon' y su versión siguen ahí.
```

- [ ] **Step 2: Run** `node migrate-check.mjs` — Expected: FAIL en el caso A (no existe `projects`).
- [ ] **Step 3: Implement** los cambios de `schema.sql`, `migrate.mjs` y `compose.yaml`.
- [ ] **Step 4: Run** `node migrate-check.mjs` — Expected: «Migración verificada: local, servidor y segundo arranque». Luego `docker compose up -d --build --wait` en la pila normal y `npm test` pasa.
- [ ] **Step 5: Commit** `git add schema.sql migrate.mjs compose.yaml migrate-check.mjs && git commit -m "Ciudades: tablas, permisos y limpieza única de ejemplos en el servidor"`

---

### Task 3: API de ciudades y acceso en el servidor

**Files:**
- Modify: `server.mjs` (líneas 26, 245-375: rutas de usuarios y por proyecto)
- Create: `projects-api-smoke.mjs` (pruebas HTTP sin navegador)
- Modify: `auth-smoke.mjs` (los usuarios que crea deben recibir `projects: ["demo"]`; si no, sus pruebas de editor y lector sobre `/api/demo` reciben 404)

**Interfaces:**
- Consumes: `validId`, `cleanName`, `slugify` de `projects.mjs`; tablas de Task 2.
- Produces (lo usan Task 4, 5 y 6):
  - `GET /api/projects` → `[{ id, name, center }]` activas con acceso, por `name` (`ORDER BY lower(name)`). Con `?all=1` y administrador: todas, con `archivedAt`.
  - `POST /api/projects` `{ name, center? }` (admin) → `200 { id, name, center }`. `center` opcional: `[lat, lng]` numéricos, lat −90..90, lng −180..180; otro valor → 400. Crea la versión 1 con `empty()` y `author = user.id` (en modo local `null`) en la misma transacción. Nombre repetido entre activas → 409 «Ya hay una ciudad activa con ese nombre».
  - `PUT /api/projects/{id}` `{ name?, archived? }` (admin) → `200 { ok: true }`; restaurar con nombre ocupado → 409 «Ya hay una ciudad activa con ese nombre. Renombra una de las dos.».
  - `GET /api/users` → cada usuario con `projects: string[]` (solo activas).
  - `POST /api/users` y `PUT /api/users/{id}` aceptan `projects: string[]`; reemplazan solo filas de ciudades activas; id inexistente o archivado → 400 «Revisa las ciudades». Para rol `admin` la lista se ignora y no se tocan sus filas.
  - Función interna `async function access(user, id) -> boolean`: `validId(id)`, ciudad activa, y `user.role === 'admin'` o fila en `project_access`. Todas las rutas `^/api/([a-z0-9-]+)(/fiber|/stats|/versions(/\d{1,9})?)?$` pasan por ella **después** de las rutas fijas; `false` → 404 «Ruta inexistente».
  - Quitar `const projects = [...]` y los `(local|demo|pon)`.

- [ ] **Step 1: Write the failing tests** en `projects-api-smoke.mjs`. Corre contra una pila con `NETORA_AUTH=1` (como `auth-smoke.mjs`: crea `admin@netora.test` con `admin.mjs`, inicia sesión con `fetch` guardando la cookie, cambia la contraseña temporal; crea `editor@netora.test` y `lector@netora.test` por la API; limpia al final usuarios `@netora.test`, sus versiones, y las ciudades que creó). Aserciones:

```js
// Crear y nombres
const neiva = await asAdmin.post("/api/projects", { name: "Neiva Prueba", center: [2.93, -75.28] }); // 200, id "neiva-prueba"
await asAdmin.post("/api/projects", { name: "neiva prueba" });           // 409
await asAdmin.post("/api/projects", { name: "  " });                     // 400
await asAdmin.post("/api/projects", { name: "X", center: [200, 0] });    // 400
await asEditor.post("/api/projects", { name: "Otra" });                  // 403
// Acceso
await asAdmin.put("/api/users/" + editorId, { name, role: "editor", disabled: false, projects: ["neiva-prueba"] }); // 200
(await asEditor.get("/api/projects")).map((p) => p.id);                  // ["neiva-prueba"]
for (const r of ["/api/demo", "/api/demo/versions", "/api/demo/versions/1", "/api/demo/fiber?cable=t&n=1", "/api/demo/stats", "/api/no-existe"])
  assert.equal((await asEditor.get(r)).status, 404);
assert.equal((await asEditor.put("/api/demo", net)).status, 404);
assert.equal((await asEditor.put("/api/neiva-prueba", net)).status, 200);
assert.equal((await asLector.put("/api/neiva-prueba", net)).status, 404); // sin acceso aún
// tras asignar neiva-prueba al lector: GET 200, PUT 403
// Archivar y restaurar
await asAdmin.put("/api/projects/neiva-prueba", { archived: true });     // 200
assert.equal((await asEditor.put("/api/neiva-prueba", net)).status, 404);
assert.equal((await asAdmin.get("/api/neiva-prueba")).status, 404);
await asAdmin.post("/api/projects", { name: "Neiva Prueba" });           // 200, id "neiva-prueba-2"
await asAdmin.put("/api/projects/neiva-prueba", { archived: false });    // 409
// tras renombrar/archivar la -2, restaurar la original da 200 y el editor la vuelve a ver
// Usuarios
// PUT del editor con projects: ["archivada-o-inexistente"] → 400
// Un acceso a ciudad archivada sobrevive a un PUT del usuario y reaparece al restaurar.
// Bajar a un admin a editor con projects: [] → GET /api/projects como él devuelve [].
```

- [ ] **Step 2: Run** con la pila de prueba: `PORT=8097 NETORA_AUTH=1 docker compose -p netora-test up -d --build --wait db migrate app` y `NETORA_URL=http://127.0.0.1:8097 COMPOSE_PROJECT_NAME=netora-test node projects-api-smoke.mjs` — Expected: FAIL (`GET /api/projects` 404).
- [ ] **Step 3: Implement** las rutas y `access()` en `server.mjs`. Errores de clave única de PostgreSQL (`err.code === "23505"`) en crear/renombrar/restaurar → 409.
- [ ] **Step 4: Run** de nuevo — Expected: «API de ciudades verificada». También `npm test` y `NETORA_URL=http://127.0.0.1:8097 COMPOSE_PROJECT_NAME=netora-test node auth-smoke.mjs` pasan.
- [ ] **Step 5: Commit** `git add server.mjs projects-api-smoke.mjs auth-smoke.mjs && git commit -m "Ciudades: API con acceso por usuario en todas las rutas"`

---

### Task 4: Selector de ciudad y arranque de la app

**Files:**
- Modify: `public/index.html:16-20` (el `<select id="project">` queda sin `<option>` fijas)
- Modify: `public/app.mjs:258-266` (elegir ciudad) y `:860-880` (carga), `:348` (guardado)
- Modify: `server.mjs` tabla `files`: `"/projects.mjs": "projects.mjs"`
- Modify: `map-entry-smoke.mjs` si su selector espera opciones fijas

**Interfaces:**
- Consumes: `GET /api/projects` (Task 3); `pickProject` de `/projects.mjs` (Task 1); `api`, `session` de `account.mjs`.
- Produces: en `app.mjs`, `let cities` (lista de `GET /api/projects`) y `const project` (id o `null`); `openCities()` se importa de `./cities.mjs` en Task 5 — en esta tarea la opción «Gestionar ciudades…» llama a una función vacía que Task 5 reemplaza.

Comportamiento:
- `session()` se llama **antes** de elegir la ciudad (subir las líneas 860-862 al punto 258).
- `localStorage` clave `netora.project`: se guarda al abrir una ciudad.
- `denied` → aviso en `#hint` durante 4 s: «No tienes acceso a esa ciudad».
- Opciones del select: las ciudades; si `me.role === "admin"`, además `<option disabled>──────</option>` y `<option value="__manage">Gestionar ciudades…</option>`; elegir `__manage` abre el diálogo y vuelve a seleccionar la ciudad actual.
- `project === null`: no se pide ninguna red, el select queda `disabled` (salvo para admin, que conserva «Gestionar ciudades…»), y el panel muestra:
  - no admin: «Aún no tienes ciudades asignadas. Pídele acceso al administrador.»
  - admin: «Aún no hay ciudades» y botón «Crear ciudad» que abre el diálogo.
- Red sin nodos ni cables y la ciudad tiene `center` → `map.setView(center, 14)` en lugar de `fit()`.
- Guardado (`save`) que recibe 404 → `#status` «Ya no tienes acceso a esta ciudad. Recarga la página.» y no reintenta.
- `#proyecto/inicio` sigue redirigiendo a `#proyecto`.

- [ ] **Step 1: Write the failing test** `cities-smoke.mjs` (Edge, contra la pila de prueba con `NETORA_AUTH=1`; reutiliza el inicio de sesión de `auth-smoke.mjs`):
  - editor con solo «Neiva Prueba» → las opciones del select son exactamente `["Neiva Prueba"]`; abrir `#demo` deja seleccionada `neiva-prueba` y muestra «No tienes acceso a esa ciudad».
  - usuario sin ciudades → texto «Aún no tienes ciudades asignadas» y select deshabilitado.
  - admin ve «Gestionar ciudades…» como última opción.
  - con la ciudad abierta, el admin la archiva por API; el editor mueve un nodo → `#status` contiene «Ya no tienes acceso».
- [ ] **Step 2: Run** `NETORA_URL=http://127.0.0.1:8097 COMPOSE_PROJECT_NAME=netora-test node cities-smoke.mjs` — Expected: FAIL (opciones fijas).
- [ ] **Step 3: Implement** los cambios de `index.html`, `app.mjs` y `server.mjs`.
- [ ] **Step 4: Run** `cities-smoke.mjs`, `node map-entry-smoke.mjs` (pila local sin auth) y `npm test` — Expected: pasan.
- [ ] **Step 5: Commit** `git add public/index.html public/app.mjs server.mjs cities-smoke.mjs map-entry-smoke.mjs && git commit -m "Ciudades: selector desde la API y arranque sin ciudades"`

---

### Task 5: Diálogo «Gestionar ciudades»

**Files:**
- Create: `public/cities.mjs`
- Modify: `server.mjs` tabla `files`: `"/cities.mjs": "public/cities.mjs"`
- Modify: `public/app.mjs` (cablear `openCities` y la búsqueda de centro)
- Modify: `cities-smoke.mjs` (casos del diálogo)

**Interfaces:**
- Consumes: `api` de `account.mjs`; `GET/POST/PUT /api/projects` (Task 3).
- Produces: `export function openCities({ current, geocode }) -> void` donde `current` es el id abierto (o `null`) y `geocode(q: string) -> Promise<[lat, lng] | null>`. En `app.mjs`, la búsqueda de centro reutiliza Nominatim como `geocode` (línea ~2625) pero sin `viewbox` y con `countrycodes: "co"`; si falla, `null`.

Comportamiento (estructura del boceto del spec, mismo `modal` y clases que `account.mjs`):
- Crear: campo y botón «Crear» → `geocode(name)` → `POST` con `center` si lo hay → `location.hash = id; location.reload()`.
- Renombrar: `prompt("Nombre", actual)` → `PUT { name }`.
- Archivar: `confirm(«<Nombre> dejará de aparecer para todos. Sus versiones se conservan y puedes restaurarla.»)` → `PUT { archived: true }`; si es `current`, recargar sin hash.
- Restaurar: `PUT { archived: false }`; 409 → mostrar el mensaje del servidor en el diálogo.
- Archivadas muestran «(archivada el 3 dic)» con `toLocaleDateString("es-CO", { day: "numeric", month: "short" })`.

- [ ] **Step 1: Write the failing test** en `cities-smoke.mjs`: el admin abre «Gestionar ciudades…», crea «Pitalito Prueba» y queda en `#pitalito-prueba` con el selector mostrándola; la renombra a «Pitalito Sur Prueba» y el selector cambia; la archiva y desaparece del selector y aparece en «Archivadas»; la restaura y vuelve.
- [ ] **Step 2: Run** `cities-smoke.mjs` — Expected: FAIL (no existe el diálogo).
- [ ] **Step 3: Implement** `public/cities.mjs` y el cableado.
- [ ] **Step 4: Run** `cities-smoke.mjs` — Expected: pasa.
- [ ] **Step 5: Commit** `git add public/cities.mjs public/app.mjs server.mjs cities-smoke.mjs && git commit -m "Ciudades: diálogo para crear, renombrar, archivar y restaurar"`

---

### Task 6: Ciudades en la pantalla de Usuarios

**Files:**
- Modify: `public/account.mjs:136-230` (`usersDialog`)
- Modify: `cities-smoke.mjs`

**Interfaces:**
- Consumes: `GET /api/projects` (lista de activas, como admin), `GET/POST/PUT /api/users` con `projects` (Task 3).

Comportamiento:
- Cada fila de usuario y el formulario «Nuevo usuario» suman un grupo de casillas `name="projects" value="<id>"` con las ciudades activas.
- Rol administrador: casillas marcadas y deshabilitadas, con la nota «El administrador ve todas las ciudades».
- Al cambiar el rol de «Administrador» a otro en el desplegable: las casillas se habilitan y muestran `u.projects` guardado (nunca todas marcadas).
- Guardar envía `projects` con las marcadas.

- [ ] **Step 1: Write the failing test** en `cities-smoke.mjs`: el admin marca «Neiva Prueba» para el lector y guarda → el lector, al recargar, ve solo esa ciudad y su estado dice «Solo lectura»; en la fila del admin las casillas están deshabilitadas; al cambiar en pantalla un usuario admin a editor las casillas quedan sin marcar.
- [ ] **Step 2: Run** `cities-smoke.mjs` — Expected: FAIL (no hay casillas).
- [ ] **Step 3: Implement** en `account.mjs`.
- [ ] **Step 4: Run** `cities-smoke.mjs`, `auth-smoke.mjs` y `npm test` — Expected: pasan.
- [ ] **Step 5: Commit** `git add public/account.mjs cities-smoke.mjs && git commit -m "Ciudades: asignación por usuario en la pantalla de Usuarios"`

---

### Task 7: README y verificación final

**Files:**
- Modify: `README.md` (sección «Ciudades y accesos» y aviso en «Actualizar»; en «Pruebas», cómo correr `migrate-check.mjs`, `projects-api-smoke.mjs` y `cities-smoke.mjs`; quitar referencias a los tres proyectos fijos)

- [ ] **Step 1:** Escribir la sección: crear (solo administrador), renombrar sin cambiar el enlace, archivar y restaurar, asignar ciudades en Usuarios, usuarios nuevos sin ciudades. Aviso en «Actualizar»: «Esta versión borra una sola vez las redes de ejemplo del servidor publicado. Los usuarios que no son administradores quedan sin ciudades hasta que se las asignes.»
- [ ] **Step 2: Run** todo: `npm test`; `node migrate-check.mjs`; en la pila de prueba `projects-api-smoke.mjs`, `cities-smoke.mjs`, `auth-smoke.mjs`; en la pila local `map-entry-smoke.mjs` y `smoke.mjs`. Expected: todo pasa. Bajar la pila de prueba con `docker compose -p netora-test down -v`.
- [ ] **Step 3:** Reconstruir la pila local (`docker compose up -d --build --wait`) y revisar a mano en el navegador el selector, el diálogo y Usuarios en escritorio y celular.
- [ ] **Step 4: Commit** `git add README.md && git commit -m "Ciudades: documentación"`
