// Uso: node migrate-check.mjs   (crea y destruye la pila aparte "netora-mig", puerto 8099)
// Nunca toca la pila normal: todos los comandos llevan -p netora-mig.
// Caso A, sin dominio: projects = demo,pon,local; revisions de demo >= 1; FK presente;
//   netora_app no puede DELETE en revisions pero sí en project_access.
// Caso B, base de la versión anterior (sin projects) + arranque con NETORA_DOMAIN:
//   se borran los ejemplos una sola vez y no se siembran.
// Caso C, con dominio y una ciudad real: un segundo arranque la conserva.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const project = "netora-mig";
const env = { ...process.env, PORT: "8099" };
const dc = (extra, ...args) =>
  execFileSync("docker", ["compose", "-p", project, ...args], {
    encoding: "utf8",
    env: { ...env, ...extra },
    stdio: ["ignore", "pipe", "inherit"],
  });
const sql = (q) => dc({}, "exec", "-T", "db", "psql", "-U", "postgres", "-d", "netora", "-Atc", q).trim();
// "run --rm migrate" reutiliza la imagen construida y aplica el entorno indicado.
const migrate = (extra = {}) => dc(extra, "run", "--rm", "migrate");

try {
  dc({}, "up", "-d", "--build", "--wait", "db");
  dc({}, "build", "migrate");

  // Caso A: sin dominio
  migrate({ NETORA_DOMAIN: "" });
  assert.equal(sql("SELECT string_agg(id, ',' ORDER BY id) FROM projects"), "demo,local,pon");
  assert.ok(Number(sql("SELECT count(*) FROM revisions WHERE project = 'demo'")) >= 1);
  assert.equal(sql("SELECT count(*) FROM pg_constraint WHERE conname = 'revisions_project_fk'"), "1");
  assert.equal(sql("SELECT has_table_privilege('netora_app','revisions','DELETE')"), "f");
  assert.equal(sql("SELECT has_table_privilege('netora_app','project_access','DELETE')"), "t");
  assert.equal(sql("SELECT has_table_privilege('netora_app','projects','UPDATE')"), "t");
  assert.equal(sql("SELECT has_table_privilege('netora_app','projects','DELETE')"), "f");

  // Caso B: base anterior (sin projects) arrancada con dominio
  sql("DROP TABLE project_access, projects CASCADE");
  sql(
    `INSERT INTO revisions(project,version,network) VALUES ('demo', 99, '{"nodes":[],"cables":[],"splices":[]}')`,
  );
  migrate({ NETORA_DOMAIN: "netora.test" });
  assert.equal(sql("SELECT count(*) FROM revisions"), "0");
  assert.equal(sql("SELECT count(*) FROM projects"), "0");

  // Caso C: segundo arranque con dominio conserva la ciudad real
  sql("INSERT INTO projects(id,name) VALUES ('pon','Pon')");
  sql(`INSERT INTO revisions(project,version,network) VALUES ('pon', 1, '{"nodes":[],"cables":[],"splices":[]}')`);
  migrate({ NETORA_DOMAIN: "netora.test" });
  assert.equal(sql("SELECT count(*) FROM projects WHERE id = 'pon'"), "1");
  assert.equal(sql("SELECT count(*) FROM revisions WHERE project = 'pon'"), "1");
  assert.equal(sql("SELECT count(*) FROM projects"), "1");

  console.log("Migración verificada: local, servidor y segundo arranque");
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  try {
    dc({}, "down", "-v");
  } catch (err) {
    console.error("No se pudo limpiar netora-mig:", err.message);
    process.exitCode = 1;
  }
}
