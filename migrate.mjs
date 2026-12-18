// Runs once per start with the database superuser. The app itself connects as netora_app.
import pg from "pg";
import { readFile } from "node:fs/promises";
import { validate, demo, empty, pon } from "./public/model.mjs";
const password = process.env.APP_DB_PASSWORD;
if (!password || password.length < 24) {
  console.error("Falta APP_DB_PASSWORD en .env (al menos 24 caracteres). Ver README.");
  process.exit(1);
}
const domain = process.env.NETORA_DOMAIN || "";
const db = new pg.Client();
await db.connect();
try {
  await db.query("BEGIN");
  // Only the migration that first creates "projects" may clear the example networks.
  const fresh = !(await db.query("SELECT to_regclass('public.projects') AS t")).rows[0].t;
  await db.query(await readFile("schema.sql", "utf8"));
  if (fresh && domain) await db.query("DELETE FROM revisions WHERE project IN ('demo','pon','local')");
  if (!domain) {
    for (const [id, name] of [
      ["demo", "Bogotá · Ejemplo"],
      ["pon", "Bogotá · Red PON"],
      ["local", "Mi red"],
    ])
      await db.query("INSERT INTO projects(id,name) VALUES ($1,$2) ON CONFLICT DO NOTHING", [id, name]);
  }
  await db.query(`
    DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'revisions_project_fk') THEN
        ALTER TABLE revisions ADD CONSTRAINT revisions_project_fk FOREIGN KEY (project) REFERENCES projects(id);
      END IF;
    END $$`);
  const exists = (await db.query("SELECT 1 FROM pg_roles WHERE rolname = 'netora_app'")).rowCount;
  const literal = db.escapeLiteral(password);
  await db.query(
    (exists ? "ALTER" : "CREATE") +
      " ROLE netora_app WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD " +
      literal,
  );
  await db.query(`
    REVOKE ALL ON ALL TABLES IN SCHEMA public FROM netora_app;
    GRANT CONNECT ON DATABASE ${db.escapeIdentifier(process.env.PGDATABASE || "netora")} TO netora_app;
    GRANT USAGE ON SCHEMA public TO netora_app;
    GRANT SELECT, INSERT ON revisions TO netora_app;
    GRANT SELECT, INSERT, UPDATE ON projects TO netora_app;
    GRANT SELECT, INSERT, DELETE ON project_access TO netora_app;
    GRANT SELECT ON cable_routes TO netora_app;
    GRANT SELECT, INSERT, UPDATE ON users TO netora_app;
    GRANT SELECT, INSERT, DELETE ON sessions TO netora_app;
    GRANT USAGE ON SEQUENCE users_id_seq TO netora_app;`);
  for (const [project, net] of domain
    ? []
    : [
        ["demo", demo()],
        ["pon", pon()],
        ["local", empty()],
      ]) {
    validate(net);
    await db.query(
      "INSERT INTO revisions(project,version,network) VALUES ($1,1,$2) ON CONFLICT DO NOTHING",
      [project, net],
    );
  }
  await db.query("COMMIT");
  console.log("Base lista");
} catch (err) {
  await db.query("ROLLBACK");
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await db.end();
}
