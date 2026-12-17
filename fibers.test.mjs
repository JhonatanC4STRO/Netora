import { test } from "node:test";
import assert from "node:assert/strict";
import {
  demo,
  validate,
  ends,
  tubeSizes,
  strand,
  unavailable,
  fiberHistory,
  tia598,
} from "./public/model.mjs";

test("Plantillas de tubos según la cantidad de hilos", () => {
  assert.deepEqual(tubeSizes(1), [1]);
  assert.deepEqual(tubeSizes(48), [2, 4, 6, 8, 12, 24]);
  assert.deepEqual(tubeSizes(144), [6, 8, 12, 24]);
  const n = demo();
  validate(n);
  n.cables[0].tube = 6;
  validate(n);
  n.cables[0].tube = 8;
  assert.throws(() => validate(n), /Tubos incompatibles/);
});

test("Colores de hilo y tubo, con anillo desde la posición 13", () => {
  const n = demo();
  const c = { id: "x", count: 48 };
  assert.equal(strand(n, c, 1).label, "T1 · H1 Azul");
  const s = strand(n, c, 38);
  assert.deepEqual(
    [s.tube, s.name, s.tubeName, s.tubeColor],
    [4, "Naranja", "Marrón", "#935631"],
  );
  c.tube = 24;
  assert.equal(strand(n, c, 14).name, "Naranja con anillo");
  assert.equal(strand(n, { count: 6 }, 6).label, "T1 · H6 Blanco");
  assert.equal(ends(n, "m").find((e) => e.key === "d:3:a").label, "Distribución 01 · H3 Verde");
});

test("Código de colores propio y referencias válidas", () => {
  const n = demo();
  const colors = tia598.colors.map(([name, hex]) => [name, hex]);
  colors.reverse();
  n.palettes = [{ id: "dist", name: "Fabricante X", colors }];
  n.cables[0].palette = "dist";
  validate(n);
  assert.equal(strand(n, n.cables[0], 1).name, "Aqua");
  n.cables[0].palette = "otro";
  assert.throws(() => validate(n), /inexistente/);
  n.cables[0].palette = "dist";
  n.palettes[0].colors = colors.slice(1);
  assert.throws(() => validate(n), /Código de colores/);
  n.palettes[0].colors = colors;
  n.palettes[0].id = "tia598";
  assert.throws(() => validate(n), /Código de colores/);
});

test("Hilos reservados o dañados no admiten conexiones", () => {
  const n = demo();
  n.cables[0].marks = { 5: { state: "reserved", note: "Cliente futuro" } };
  validate(n);
  assert.ok(unavailable(n).has("t:5:a"));
  assert.ok(unavailable(n).has("t:1:b"));
  assert.equal(unavailable(n).has("t:6:a"), false);
  n.cables[0].marks = { 1: { state: "damaged" } };
  assert.throws(() => validate(n), /H1 de Troncal 01 está reservado o dañado/);
  for (const marks of [
    { 13: { state: "reserved" } },
    { 2: { state: "libre" } },
    { 2: { state: "reserved", note: "x".repeat(201) } },
    { 2: { state: "reserved", extra: 1 } },
    [],
  ]) {
    n.cables[0].marks = marks;
    assert.throws(() => validate(n), /Estado de hilo/);
  }
});

test("Historial conserva solo las versiones con cambios del hilo", () => {
  const row = (version, extra = {}) => ({
    version,
    present: true,
    mark: null,
    splices: [],
    ports: [],
    adapters: [],
    ...extra,
  });
  const rows = [
    row(6, { splices: [["d:3:a", "t:1:b"]] }),
    row(5, { splices: [["t:1:b", "d:3:a"]] }),
    row(4),
    row(3, { mark: { state: "reserved" } }),
    row(2),
    row(1, { present: false }),
  ];
  assert.deepEqual(
    fiberHistory(rows).map((r) => r.version),
    [5, 4, 3, 2, 1],
  );
});
