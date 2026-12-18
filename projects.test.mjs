import test from "node:test";
import assert from "node:assert/strict";
import { slugify, validId, cleanName, pickProject } from "./projects.mjs";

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
