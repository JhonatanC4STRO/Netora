// Create or reset an administrator. Usage inside the container:
//   docker compose exec app node admin.mjs correo@empresa.com "Nombre Apellido"
import pg from "pg";
import { hashPassword, temporaryPassword, validEmail } from "./auth.mjs";
const [email, ...rest] = process.argv.slice(2);
const name = rest.join(" ").trim() || "Administrador";
if (!validEmail(email)) {
  console.error('Uso: node admin.mjs correo@empresa.com "Nombre"');
  process.exit(1);
}
const db = new pg.Client();
await db.connect();
const password = temporaryPassword();
const { rows } = await db.query(
  `INSERT INTO users(email, name, role, password) VALUES ($1, $2, 'admin', $3)
   ON CONFLICT (email) DO UPDATE SET role = 'admin', password = $3, must_change = true, disabled = false
   RETURNING id`,
  [email.toLowerCase(), name.slice(0, 60), await hashPassword(password)],
);
await db.query("DELETE FROM sessions WHERE user_id = $1", [rows[0].id]);
await db.end();
console.log("Administrador " + email.toLowerCase() + "\nContraseña temporal: " + password + "\nSe pedirá cambiarla al entrar.");
