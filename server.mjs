import http from "node:http";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { validate, empty } from "./public/model.mjs";
import { reserved, validId, cleanName, slugify } from "./projects.mjs";
import {
  roles,
  canEdit,
  hashPassword,
  verifyPassword,
  newToken,
  hashToken,
  temporaryPassword,
  passwordProblem,
  validEmail,
  limiter,
  cookies,
} from "./auth.mjs";
// The schema and the netora_app role are created by migrate.mjs before the app starts.
const db = new pg.Pool();
const domain = (process.env.NETORA_DOMAIN || "").toLowerCase();
// Login is required whenever the app answers on a public domain, or when forced for tests.
const authOn = !!domain || process.env.NETORA_AUTH === "1";
const secure = !!domain;
const sessionDays = 7;
const logins = limiter();
const fiberSql = `
SELECT r.version, r.created_at, u.name AS author, cc.c IS NOT NULL AS present, cc.c->'marks'->$3::text AS mark,
 (SELECT coalesce(jsonb_agg(s), '[]') FROM jsonb_array_elements(r.network->'splices') s
  WHERE s ? $4::text OR s ? $5::text) AS splices,
 (SELECT coalesce(jsonb_agg(jsonb_build_array(n->>'id', p.i - 1, p.k)), '[]')
  FROM jsonb_array_elements(r.network->'nodes') n
  CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(n->'ports') = 'array' THEN n->'ports' ELSE '[]' END) WITH ORDINALITY p(k, i)
  WHERE p.k IN ($4::text, $5::text)) AS ports,
 (SELECT coalesce(jsonb_agg(jsonb_build_array(n->>'id', p.i - 1, p.pair)), '[]')
  FROM jsonb_array_elements(r.network->'nodes') n
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(n->'adapters') = 'array' THEN n->'adapters' ELSE '[]' END) WITH ORDINALITY p(pair, i)
  WHERE p.pair ? $4::text OR p.pair ? $5::text) AS adapters
FROM (SELECT * FROM revisions WHERE project = $1 ORDER BY version DESC LIMIT 500) r
LEFT JOIN LATERAL (SELECT c FROM jsonb_array_elements(r.network->'cables') c WHERE c->>'id' = $2 LIMIT 1) cc ON true
LEFT JOIN users u ON u.id = r.author
ORDER BY r.version DESC`;
const files = {
  "/bootstrap.min.css": "node_modules/bootstrap/dist/css/bootstrap.min.css",
  "/exchange.mjs":"public/exchange.mjs",
  "/account.mjs": "public/account.mjs",
  "/projects.mjs": "projects.mjs",
  "/cities.mjs": "public/cities.mjs",
  "/history.mjs": "public/history.mjs",
  "/zip.js":"node_modules/fflate/esm/browser.js",
  "/planning.mjs": "public/planning.mjs",
  "/cartography.mjs": "public/cartography.mjs",
  "/gl.js": "node_modules/maplibre-gl/dist/maplibre-gl.js",
  "/gl.css": "node_modules/maplibre-gl/dist/maplibre-gl.css",
  "/bridge.js":
    "node_modules/@maplibre/maplibre-gl-leaflet/leaflet-maplibre-gl.js",
  "/app": "public/index.html",
  "/style.css": "public/style.css",
  "/app.mjs": "public/app.mjs",
  "/model.mjs": "public/model.mjs",
  "/icons.js": "node_modules/lucide/dist/umd/lucide.min.js",
  "/leaflet.js": "node_modules/leaflet/dist/leaflet.js",
  "/leaflet.css": "node_modules/leaflet/dist/leaflet.css",
  // Public landing page at the root; the app lives at "/app".
  "/": "public/landing.html",
  "/tokens.css": "public/tokens.css",
  "/landing.css": "public/landing.css",
  "/landing.mjs": "public/landing.mjs",
  "/login": "public/login.html",
  "/login.css": "public/login.css",
  "/login.mjs": "public/login.mjs",
  "/fonts/inter.woff2": "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  "/img/landing/netora-hero.webp": "public/img/landing/netora-hero.webp",
  "/img/landing/netora-infrastructure.webp": "public/img/landing/netora-infrastructure.webp",
  "/img/landing/netora-cta.webp": "public/img/landing/netora-cta.webp",
  "/img/landing/netora-og.jpg": "public/img/landing/netora-og.jpg",
};
// Binary assets never change in place, so browsers may keep them for a day.
const binary = { ".webp": "image/webp", ".jpg": "image/jpeg", ".woff2": "font/woff2" };
const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/;
const json = "application/json";
class Reply extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}
async function body(req, limit = 2000000) {
  if (req.headers["content-type"] !== json) throw new Reply(415, "Se esperaba JSON");
  let raw = "";
  req.setEncoding("utf8");
  for await (const part of req) {
    raw += part;
    if (raw.length > limit) throw new Reply(413, "Solicitud demasiado grande");
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw new Reply(400, "JSON inválido");
  }
}
async function currentUser(req) {
  if (!authOn) return { id: null, name: "Acceso local", role: "admin", local: true };
  const token = cookies(req.headers.cookie).netora_session;
  if (!token) return null;
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.name, u.role, u.must_change FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = $1 AND s.expires_at > now() AND NOT u.disabled`,
    [hashToken(token)],
  );
  return rows[0] ?? null;
}
const publicUser = ({ id, email, name, role, must_change, disabled, local }) => ({
  id,
  email,
  name,
  role,
  mustChange: !!must_change,
  disabled: !!disabled,
  local: !!local,
});
// The one access rule for every per-city route: the city exists, is not archived, and the
// user is an administrator (local access included) or has a row in project_access.
async function access(user, id) {
  if (!validId(id) || reserved.has(id)) return false;
  const { rows } = await db.query(
    `SELECT 1 FROM projects p WHERE p.id = $1 AND p.archived_at IS NULL
     AND ($2 OR EXISTS (SELECT 1 FROM project_access a WHERE a.project = p.id AND a.user_id = $3))`,
    [id, user.role === "admin", user.id],
  );
  return rows.length > 0;
}
async function transaction(work) {
  const client = await db.connect();
  let broken; // a failed ROLLBACK leaves the connection unusable: destroy it instead of pooling it
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch((rollbackErr) => (broken = rollbackErr));
    throw err;
  } finally {
    client.release(broken);
  }
}
const nameTaken = "Ya hay una ciudad activa con ese nombre";
const validCenter = (c) =>
  Array.isArray(c) && c.length === 2 && c.every(Number.isFinite) && Math.abs(c[0]) <= 90 && Math.abs(c[1]) <= 180;
// Cities a non-admin user may open: only active ones, and all of them must exist.
function cityList(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 1000 || !value.every(validId)) throw new Reply(400, "Revisa las ciudades");
  return [...new Set(value)];
}
// Replaces the user's access to active cities with exactly `list`; rows for archived cities stay.
async function setAccess(client, userId, list) {
  const { rowCount } = await client.query("SELECT 1 FROM projects WHERE id = ANY($1::text[]) AND archived_at IS NULL", [list]);
  if (rowCount !== list.length) throw new Reply(400, "Revisa las ciudades");
  await client.query(
    "DELETE FROM project_access a USING projects p WHERE a.user_id = $1 AND p.id = a.project AND p.archived_at IS NULL",
    [userId],
  );
  await client.query("INSERT INTO project_access(user_id, project) SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING", [
    userId,
    list,
  ]);
}
async function activeAccess(client, userId) {
  const { rows } = await client.query(
    `SELECT a.project FROM project_access a JOIN projects p ON p.id = a.project
     WHERE a.user_id = $1 AND p.archived_at IS NULL ORDER BY a.project`,
    [userId],
  );
  return rows.map((r) => r.project);
}
function sessionCookie(token, maxAge) {
  return (
    "netora_session=" +
    token +
    "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" +
    maxAge +
    (secure ? "; Secure" : "")
  );
}
http
  .createServer(async (req, res) => {
    const headers = {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      // Esri checks the key against the page origin, so cross-site requests send the origin only.
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Content-Security-Policy":
        "default-src 'self'; worker-src 'self' blob:; connect-src 'self' https://nominatim.openstreetmap.org https://tiles.openfreemap.org https://basemapstyles-api.arcgis.com https://basemaps-api.arcgis.com https://ibasemaps-api.arcgis.com https://cdn.arcgis.com; img-src 'self' data: blob: https://tile.openstreetmap.org https://server.arcgisonline.com https://ibasemaps-api.arcgis.com https://cdn.arcgis.com; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    };
    const send = (code, data, type = json) => {
      res.writeHead(code, { ...headers, "Content-Type": type + "; charset=utf-8" });
      res.end(type === json ? JSON.stringify(data) : data);
    };
    try {
      const host = String(req.headers.host || "").toLowerCase();
      if (!local.test(host) && host !== domain) return send(403, "Dirección no permitida");
      // Plain HTTP still arrives through the Cloudflare tunnel: send it to HTTPS, where login works.
      if (secure && host === domain && req.headers["x-forwarded-proto"] === "http" && /^(GET|HEAD)$/.test(req.method)) {
        res.writeHead(301, { ...headers, Location: "https://" + domain + req.url });
        return res.end();
      }
      const url = new URL(req.url, "http://localhost"),
        route = url.pathname;
      if (route === "/api/health") {
        await db.query("SELECT 1");
        return send(200, { ok: true });
      }
      if (route === "/config.js" && req.method === "GET")
        return send(
          200,
          "window.NETORA_ARCGIS=" + JSON.stringify(process.env.ARCGIS_KEY || null) + ";",
          "text/javascript",
        );
      // Old addresses: the landing used to live at /inicio.
      if (route === "/inicio" && /^(GET|HEAD)$/.test(req.method)) {
        res.writeHead(301, { ...headers, Location: "/" });
        return res.end();
      }
      // The app needs a session: without one, send the visitor to the login page (the
      // browser keeps #project across the redirect). Signed-in visitors skip the login.
      if ((route === "/app" || route === "/login") && /^(GET|HEAD)$/.test(req.method)) {
        const signedIn = !!(await currentUser(req));
        if (route === "/app" && !signedIn) {
          res.writeHead(302, { ...headers, Location: "/login" });
          return res.end();
        }
        if (route === "/login" && signedIn) {
          res.writeHead(302, { ...headers, Location: "/app" });
          return res.end();
        }
      }
      if (Object.hasOwn(files, route) && req.method === "GET" && !url.search) {
        const ext = route.slice(route.lastIndexOf("."));
        if (Object.hasOwn(binary, ext)) {
          res.writeHead(200, { ...headers, "Content-Type": binary[ext], "Cache-Control": "public, max-age=86400" });
          return res.end(await readFile(files[route]));
        }
        return send(
          200,
          await readFile(files[route]),
          files[route].endsWith(".html") ? "text/html" : route.endsWith(".css") ? "text/css" : "text/javascript",
        );
      }
      if (!route.startsWith("/api/")) return send(404, "Ruta inexistente");
      // Writes must come from this same site: blocks cross-site requests.
      if (req.method !== "GET") {
        const origin = req.headers.origin;
        const ok = local.test(host) ? origin === "http://" + host : origin === "https://" + domain;
        if (!ok) return send(403, "Origen incorrecto");
      }
      const ip = String(req.headers["x-forwarded-for"] || req.socket.remoteAddress).split(",")[0].trim();
      if (route === "/api/login" && req.method === "POST") {
        if (!authOn) return send(400, "El acceso local no usa contraseña");
        const { email, password } = await body(req, 2000);
        const mail = String(email || "").trim().toLowerCase();
        if (logins.blocked(ip, mail)) return send(429, "Demasiados intentos. Espera 15 minutos.");
        const { rows } = await db.query("SELECT * FROM users WHERE email = $1", [mail]);
        const user = rows[0];
        const ok = await verifyPassword(String(password || ""), user?.password);
        if (!ok || user.disabled) {
          logins.fail(ip, mail);
          return send(401, "Correo o contraseña incorrectos");
        }
        logins.clear(mail);
        const token = newToken();
        await db.query("DELETE FROM sessions WHERE expires_at < now()");
        await db.query(
          "INSERT INTO sessions(token, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))",
          [hashToken(token), user.id, sessionDays],
        );
        res.setHeader("Set-Cookie", sessionCookie(token, sessionDays * 86400));
        return send(200, { user: publicUser(user) });
      }
      const user = await currentUser(req);
      if (route === "/api/me") return user ? send(200, { user: publicUser(user), roles }) : send(401, "Inicia sesión");
      if (!user) return send(401, "Inicia sesión");
      if (route === "/api/logout" && req.method === "POST") {
        const token = cookies(req.headers.cookie).netora_session;
        if (token) await db.query("DELETE FROM sessions WHERE token = $1", [hashToken(token)]);
        res.setHeader("Set-Cookie", sessionCookie("", 0));
        return send(200, { ok: true });
      }
      if (route === "/api/password" && req.method === "POST") {
        if (user.local) return send(400, "El acceso local no usa contraseña");
        const { current, next } = await body(req, 2000);
        const { rows } = await db.query("SELECT password FROM users WHERE id = $1", [user.id]);
        if (!(await verifyPassword(String(current || ""), rows[0].password)))
          return send(400, "La contraseña actual no coincide");
        const problem = passwordProblem(next);
        if (problem) return send(400, problem);
        if (next === current) return send(400, "Elige una contraseña distinta de la actual");
        await db.query("UPDATE users SET password = $1, must_change = false WHERE id = $2", [
          await hashPassword(next),
          user.id,
        ]);
        const token = cookies(req.headers.cookie).netora_session;
        await db.query("DELETE FROM sessions WHERE user_id = $1 AND token <> $2", [user.id, hashToken(token)]);
        return send(200, { ok: true });
      }
      if (user.must_change) return send(403, "Cambia tu contraseña temporal para continuar");
      const people = /^\/api\/users(?:\/(\d+)(\/reset)?)?$/.exec(route);
      if (people) {
        if (user.role !== "admin" || user.local) return send(403, "Solo para administradores");
        const id = people[1] && +people[1];
        if (!id && req.method === "GET")
          return send(
            200,
            (
              await db.query(
                `SELECT u.id, u.email, u.name, u.role, u.must_change, u.disabled,
                  coalesce(array_agg(p.id ORDER BY p.id) FILTER (WHERE p.id IS NOT NULL), '{}') AS projects
                 FROM users u LEFT JOIN project_access a ON a.user_id = u.id
                 LEFT JOIN projects p ON p.id = a.project AND p.archived_at IS NULL
                 GROUP BY u.id ORDER BY u.name`,
              )
            ).rows.map((u) => ({ ...publicUser(u), projects: u.projects })),
          );
        if (!id && req.method === "POST") {
          const { email, name, role, projects } = await body(req, 50000);
          const mail = String(email || "").trim().toLowerCase(),
            label = String(name || "").trim();
          if (!validEmail(mail) || !label || label.length > 60 || !Object.hasOwn(roles, role))
            return send(400, "Revisa correo, nombre y rol");
          // An administrator sees every city: their list is ignored.
          const list = role === "admin" ? null : cityList(projects);
          const password = temporaryPassword(),
            hash = await hashPassword(password);
          const made = await transaction(async (client) => {
            const { rows } = await client.query(
              "INSERT INTO users(email, name, role, password) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING RETURNING *",
              [mail, label, role, hash],
            );
            if (!rows[0]) throw new Reply(409, "Ya existe un usuario con ese correo");
            if (list) await setAccess(client, rows[0].id, list);
            return { ...publicUser(rows[0]), projects: await activeAccess(client, rows[0].id) };
          });
          return send(200, { user: made, password });
        }
        if (id && people[2] && req.method === "POST") {
          const password = temporaryPassword();
          const { rowCount } = await db.query("UPDATE users SET password = $1, must_change = true WHERE id = $2", [
            await hashPassword(password),
            id,
          ]);
          await db.query("DELETE FROM sessions WHERE user_id = $1", [id]);
          return rowCount ? send(200, { password }) : send(404, "Usuario inexistente");
        }
        if (id && !people[2] && req.method === "PUT") {
          const { name, role, disabled, projects } = await body(req, 50000);
          const label = String(name || "").trim();
          if (!label || label.length > 60 || !Object.hasOwn(roles, role) || typeof disabled !== "boolean")
            return send(400, "Revisa nombre, rol y estado");
          if (id === user.id && (role !== "admin" || disabled))
            return send(400, "No puedes quitarte el rol de administrador ni desactivarte");
          // Saved as editor or reader, access becomes exactly the cities sent now, so a demoted
          // administrator never keeps every city by accident. An administrator's rows are left alone.
          const list = role === "admin" ? null : cityList(projects);
          await transaction(async (client) => {
            const { rowCount } = await client.query("UPDATE users SET name = $1, role = $2, disabled = $3 WHERE id = $4", [
              label,
              role,
              disabled,
              id,
            ]);
            if (!rowCount) throw new Reply(404, "Usuario inexistente");
            if (list) await setAccess(client, id, list);
          });
          if (disabled) await db.query("DELETE FROM sessions WHERE user_id = $1", [id]);
          return send(200, { ok: true });
        }
        return send(405, "Método no permitido");
      }
      const cities = /^\/api\/projects(?:\/([^/]*))?$/.exec(route);
      if (cities) {
        const id = cities[1];
        if (id === undefined && req.method === "GET") {
          if (url.searchParams.get("all") === "1" && user.role === "admin") {
            const { rows } = await db.query("SELECT id, name, center, archived_at FROM projects ORDER BY lower(name), id");
            return send(
              200,
              rows.map(({ id, name, center, archived_at }) => ({ id, name, center, archivedAt: archived_at })),
            );
          }
          const { rows } = await db.query(
            `SELECT p.id, p.name, p.center FROM projects p WHERE p.archived_at IS NULL
             AND ($1 OR EXISTS (SELECT 1 FROM project_access a WHERE a.project = p.id AND a.user_id = $2))
             ORDER BY lower(p.name), p.id`,
            [user.role === "admin", user.id],
          );
          return send(200, rows);
        }
        if (user.role !== "admin") return send(403, "Solo para administradores");
        if (id === undefined && req.method === "POST") {
          const data = (await body(req, 2000)) ?? {};
          const label = cleanName(data.name);
          if (!label) return send(400, "Revisa el nombre de la ciudad");
          const center = data.center ?? null;
          if (center !== null && !validCenter(center)) return send(400, "Revisa la ubicación de la ciudad");
          try {
            const city = await transaction(async (client) => {
              // One creation at a time, so the free internal name read here is still free when inserted.
              await client.query("SELECT pg_advisory_xact_lock(hashtext('netora:projects'))");
              const taken = new Set((await client.query("SELECT id FROM projects")).rows.map((r) => r.id));
              const cityId = slugify(label, taken);
              await client.query("INSERT INTO projects(id, name, center) VALUES ($1, $2, $3)", [
                cityId,
                label,
                center && JSON.stringify(center),
              ]);
              await client.query("INSERT INTO revisions(project, version, network, author) VALUES ($1, 1, $2, $3)", [
                cityId,
                empty(),
                user.id,
              ]);
              return { id: cityId, name: label, center };
            });
            return send(200, city);
          } catch (err) {
            if (err.code === "23505") return send(409, nameTaken);
            throw err;
          }
        }
        if (id !== undefined && req.method === "PUT") {
          if (!validId(id)) return send(404, "Ciudad inexistente");
          const data = (await body(req, 2000)) ?? {};
          const label = data.name === undefined ? null : cleanName(data.name);
          if (data.name !== undefined && !label) return send(400, "Revisa el nombre de la ciudad");
          if (data.archived !== undefined && typeof data.archived !== "boolean") return send(400, "Revisa los datos de la ciudad");
          try {
            const { rowCount } = await db.query(
              `UPDATE projects SET name = coalesce($2, name),
                archived_at = CASE WHEN $3::boolean IS NULL THEN archived_at WHEN $3 THEN coalesce(archived_at, now()) END
               WHERE id = $1`,
              [id, label, data.archived ?? null],
            );
            return rowCount ? send(200, { ok: true }) : send(404, "Ciudad inexistente");
          } catch (err) {
            if (err.code !== "23505") throw err;
            return send(409, data.archived === false && !label ? nameTaken + ". Renombra una de las dos." : nameTaken);
          }
        }
        return send(405, "Método no permitido");
      }
      // Every per-city route goes through access() before touching that city's data.
      const city = /^\/api\/([a-z0-9-]+)(\/fiber|\/stats|\/versions(\/\d{1,9})?)?$/.exec(route);
      if (!city || !(await access(user, city[1]))) return send(404, "Ruta inexistente");
      const project = city[1],
        part = city[2] ?? "";
      if (part && req.method !== "GET") return send(405, "Método no permitido");
      if (part === "/fiber") {
        const id = url.searchParams.get("cable"),
          n = url.searchParams.get("n");
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !/^[1-9]\d{0,2}$/.test(n)) return send(400, "Hilo inválido");
        return send(200, (await db.query(fiberSql, [project, id, n, id + ":" + n + ":a", id + ":" + n + ":b"])).rows);
      }
      // Daily totals for the last 30 days, plus the last version before them as a baseline.
      if (part === "/stats") {
        const { rows } = await db.query(
          `WITH daily AS (
             SELECT DISTINCT ON (created_at::date) version, created_at, network FROM revisions
             WHERE project = $1 AND created_at >= now() - interval '30 days'
             ORDER BY created_at::date, version DESC),
           base AS (
             SELECT version, created_at, network FROM revisions
             WHERE project = $1 AND created_at < now() - interval '30 days' ORDER BY version DESC LIMIT 1)
           SELECT x.version, x.created_at,
             jsonb_array_length(x.network->'nodes') AS nodes, jsonb_array_length(x.network->'cables') AS cables,
             jsonb_array_length(x.network->'splices') AS splices,
             (SELECT count(*) FROM jsonb_array_elements(x.network->'nodes') n WHERE n->>'kind' = 'NAP')::int AS naps,
             (SELECT count(*) FROM jsonb_array_elements(x.network->'nodes') n WHERE n ? 'client')::int AS clients,
             (SELECT coalesce(sum(ST_Length(l.line::geography) + coalesce((c->>'slackA')::float, 0) + coalesce((c->>'slackB')::float, 0)), 0)
              FROM jsonb_array_elements(x.network->'cables') c
              CROSS JOIN LATERAL (
                SELECT ST_MakeLine(ST_SetSRID(ST_Point((pt->>1)::float, (pt->>0)::float), 4326) ORDER BY i) AS line
                FROM jsonb_array_elements(c->'points') WITH ORDINALITY AS p(pt, i)) l)::float AS meters
           FROM (SELECT * FROM base UNION ALL SELECT * FROM daily) x ORDER BY x.version`,
          [project],
        );
        return send(200, rows);
      }
      // Version history: a page of versions, or one version with the one before it.
      if (part.startsWith("/versions")) {
        const n = city[3]?.slice(1);
        if (!n) {
          const before = url.searchParams.get("before");
          if (before !== null && !/^\d{1,9}$/.test(before)) return send(400, "Versión inválida");
          const { rows } = await db.query(
            `SELECT r.version, r.created_at, u.name AS author,
              jsonb_array_length(r.network->'nodes') AS nodes, jsonb_array_length(r.network->'cables') AS cables,
              jsonb_array_length(r.network->'splices') AS splices,
              (SELECT count(*) FROM jsonb_array_elements(r.network->'nodes') n WHERE n ? 'client')::int AS clients
             FROM revisions r LEFT JOIN users u ON u.id = r.author
             WHERE r.project = $1 AND ($2::integer IS NULL OR r.version < $2)
             ORDER BY r.version DESC LIMIT 50`,
            [project, before],
          );
          return send(200, rows);
        }
        const { rows } = await db.query(
          `SELECT r.version, r.created_at, r.network, u.name AS author FROM revisions r LEFT JOIN users u ON u.id = r.author
           WHERE r.project = $1 AND r.version IN ($2::integer, $2::integer - 1) ORDER BY r.version DESC`,
          [project, n],
        );
        if (rows[0]?.version !== +n) return send(404, "Versión inexistente");
        return send(200, { ...rows[0], previous: rows[1]?.network ?? null });
      }
      if (req.method === "GET")
        return send(
          200,
          (
            await db.query(
              "SELECT r.version, r.network, u.name AS author FROM revisions r LEFT JOIN users u ON u.id = r.author WHERE project=$1 ORDER BY version DESC LIMIT 1",
              [project],
            )
          ).rows[0],
        );
      if (req.method !== "PUT") return send(405, "Método no permitido");
      if (!canEdit(user)) return send(403, "Tu usuario es de solo lectura");
      const data = await body(req);
      try {
        validate(data.network);
        if (!Number.isSafeInteger(data.version)) throw Error();
      } catch {
        return send(400, "Revisa la red y sus conexiones");
      }
      const result = await db.query(
        "INSERT INTO revisions(project,version,network,author) SELECT $1,$2::integer+1,$3,$4 WHERE $2=(SELECT max(version) FROM revisions WHERE project=$1) AND EXISTS (SELECT 1 FROM projects WHERE id=$1 AND archived_at IS NULL) ON CONFLICT DO NOTHING RETURNING version",
        [project, data.version, data.network, user.id],
      );
      if (result.rowCount) return send(200, result.rows[0]);
      // Nothing inserted: the city was archived meanwhile, or the version is stale.
      if (!(await access(user, project))) return send(404, "Ruta inexistente");
      return send(409, "Otra persona o pestaña modificó la red. Recarga la página.");
    } catch (err) {
      if (err instanceof Reply) return send(err.code, err.message);
      console.error(err.code || err.message);
      send(500, "Error al acceder a la red");
    }
  })
  .listen(8080);
