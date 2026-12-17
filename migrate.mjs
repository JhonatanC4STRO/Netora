// Runs once per start with the database superuser. The app itself connects as netora_app.
import pg from "pg";
import { readFile } from "node:fs/promises";
import { validate, demo, empty, pon } from "./public/model.mjs";
const password = process.env.APP_DB_PASSWORD;
if (!password || password.length < 24) {
  console.error("Falta APP_DB_PASSWORD en .env (al menos 24 caracteres). Ver README.");
  process.exit(1);
}
const db = new pg.Client();
await db.connect();
try {
  await db.query("BEGIN");
  await db.query(await readFile("schema.sql", "utf8"));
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
    GRANT SELECT ON cable_routes TO netora_app;
    GRANT SELECT, INSERT, UPDATE ON users TO netora_app;
    GRANT SELECT, INSERT, DELETE ON sessions TO netora_app;
    GRANT USAGE ON SEQUENCE users_id_seq TO netora_app;`);
  for (const [project, net] of [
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
