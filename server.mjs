import http from "node:http";
import { readFile } from "node:fs/promises";
import pg from "pg";
import { validate } from "./public/model.mjs";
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
const projects = ["local", "demo", "pon"];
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
            (await db.query("SELECT id, email, name, role, must_change, disabled FROM users ORDER BY name")).rows.map(publicUser),
          );
        if (!id && req.method === "POST") {
          const { email, name, role } = await body(req, 2000);
          const mail = String(email || "").trim().toLowerCase(),
            label = String(name || "").trim();
          if (!validEmail(mail) || !label || label.length > 60 || !Object.hasOwn(roles, role))
            return send(400, "Revisa correo, nombre y rol");
          const password = temporaryPassword();
          const { rows } = await db.query(
            "INSERT INTO users(email, name, role, password) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING RETURNING *",
            [mail, label, role, await hashPassword(password)],
          );
          return rows[0] ? send(200, { user: publicUser(rows[0]), password }) : send(409, "Ya existe un usuario con ese correo");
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
          const { name, role, disabled } = await body(req, 2000);
          const label = String(name || "").trim();
          if (!label || label.length > 60 || !Object.hasOwn(roles, role) || typeof disabled !== "boolean")
            return send(400, "Revisa nombre, rol y estado");
          if (id === user.id && (role !== "admin" || disabled))
            return send(400, "No puedes quitarte el rol de administrador ni desactivarte");
          const { rowCount } = await db.query("UPDATE users SET name = $1, role = $2, disabled = $3 WHERE id = $4", [
            label,
            role,
            disabled,
            id,
          ]);
          if (disabled) await db.query("DELETE FROM sessions WHERE user_id = $1", [id]);
          return rowCount ? send(200, { ok: true }) : send(404, "Usuario inexistente");
        }
        return send(405, "Método no permitido");
      }
      const fiber = /^\/api\/(local|demo|pon)\/fiber$/.exec(route);
      if (fiber && req.method === "GET") {
        const id = url.searchParams.get("cable"),
          n = url.searchParams.get("n");
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !/^[1-9]\d{0,2}$/.test(n)) return send(400, "Hilo inválido");
        return send(200, (await db.query(fiberSql, [fiber[1], id, n, id + ":" + n + ":a", id + ":" + n + ":b"])).rows);
      }
      // Daily totals for the last 30 days, plus the last version before them as a baseline.
      const stats = /^\/api\/(local|demo|pon)\/stats$/.exec(route);
      if (stats && req.method === "GET") {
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
          [stats[1]],
        );
        return send(200, rows);
      }
      // Version history: a page of versions, or one version with the one before it.
      const versions = /^\/api\/(local|demo|pon)\/versions(?:\/(\d{1,9}))?$/.exec(route);
      if (versions && req.method === "GET") {
        if (!versions[2]) {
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
            [versions[1], before],
          );
          return send(200, rows);
        }
        const { rows } = await db.query(
          `SELECT r.version, r.created_at, r.network, u.name AS author FROM revisions r LEFT JOIN users u ON u.id = r.author
           WHERE r.project = $1 AND r.version IN ($2::integer, $2::integer - 1) ORDER BY r.version DESC`,
          [versions[1], versions[2]],
        );
        if (rows[0]?.version !== +versions[2]) return send(404, "Versión inexistente");
        return send(200, { ...rows[0], previous: rows[1]?.network ?? null });
      }
      const project = /^\/api\/(local|demo|pon)$/.exec(route)?.[1];
      if (!project || !projects.includes(project)) return send(404, "Ruta inexistente");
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
        "INSERT INTO revisions(project,version,network,author) SELECT $1,$2::integer+1,$3,$4 WHERE $2=(SELECT max(version) FROM revisions WHERE project=$1) ON CONFLICT DO NOTHING RETURNING version",
        [project, data.version, data.network, user.id],
      );
      return result.rowCount
        ? send(200, result.rows[0])
        : send(409, "Otra persona o pestaña modificó la red. Recarga la página.");
    } catch (err) {
      if (err instanceof Reply) return send(err.code, err.message);
      console.error(err.code || err.message);
      send(500, "Error al acceder a la red");
    }
  })
  .listen(8080);
