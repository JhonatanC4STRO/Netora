import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hashPassword,
  verifyPassword,
  limiter,
  cookies,
  temporaryPassword,
  passwordProblem,
  hashToken,
  canEdit,
} from "./auth.mjs";

test("Contraseñas con scrypt y sal propia", async () => {
  const a = await hashPassword("una clave larga");
  const b = await hashPassword("una clave larga");
  assert.notEqual(a, b);
  assert.match(a, /^scrypt\$32768\$8\$1\$/);
  assert.equal(await verifyPassword("una clave larga", a), true);
  assert.equal(await verifyPassword("otra clave larga", a), false);
  assert.equal(await verifyPassword("cualquiera"), false);
  assert.equal(await verifyPassword("x", "texto plano"), false);
});

test("Límite de intentos por clave y ventana", () => {
  let t = 0;
  const l = limiter({ max: 3, windowMs: 1000, now: () => t });
  l.fail("ip", "correo");
  l.fail("ip");
  assert.equal(l.blocked("ip"), false);
  l.fail("ip");
  assert.equal(l.blocked("otra", "ip"), true);
  assert.equal(l.blocked("correo"), false);
  t = 1500;
  assert.equal(l.blocked("ip"), false);
  l.fail("ip");
  l.clear("ip");
  assert.equal(l.blocked("ip"), false);
});

test("Cookies, tokens, contraseñas temporales y permisos", () => {
  assert.deepEqual(cookies("a=1; netora_session=x%3Dy; vacía"), { a: "1", netora_session: "x=y" });
  assert.match(temporaryPassword(), /^([a-zA-Z2-9]{4}-){3}[a-zA-Z2-9]{4}$/);
  assert.equal(passwordProblem(temporaryPassword()), null);
  assert.match(passwordProblem("corta"), /10 caracteres/);
  assert.equal(hashToken("a"), hashToken("a"));
  assert.notEqual(hashToken("a"), hashToken("b"));
  assert.deepEqual(
    ["admin", "editor", "lector", undefined].map((role) => canEdit({ role })),
    [true, true, false, false],
  );
});
