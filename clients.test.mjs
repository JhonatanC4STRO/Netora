import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validate,
  pon,
  usage,
  freePorts,
  feasibility,
  meters,
  changes,
} from "./public/model.mjs";
const box = (n) => n.nodes.find((x) => x.id === "n");
test("Datos del cliente solo en ONU y con nombre", () => {
  const n = pon();
  n.nodes.find((x) => x.id === "u").client = {
    name: "Ana Ruiz",
    address: "Cra 7 # 72-10",
    phone: "3001234567",
  };
  validate(n);
  for (const bad of [
    { address: "sin nombre" },
    { name: "  " },
    { name: "Ana", extra: "x" },
    { name: "Ana", phone: 300 },
    { name: "x".repeat(81) },
  ]) {
    const m = structuredClone(n);
    m.nodes.find((x) => x.id === "u").client = bad;
    assert.throws(() => validate(m), /cliente/);
  }
  const m = structuredClone(n);
  box(m).client = { name: "Caja" };
  assert.throws(() => validate(m), /cliente/);
});
test("Un puerto reservado no se puede conectar", () => {
  const n = pon();
  box(n).reserved = { 4: { note: "Cliente en trámite" } };
  validate(n);
  assert.deepEqual(freePorts(box(n)), [3, 5, 6, 7, 8]);
  const u = usage(box(n));
  assert.deepEqual([u.outputs, u.connected, u.reserved, u.free, u.level], [8, 2, 1, 5, "ok"]);
  const m = structuredClone(n);
  box(m).reserved = { 1: {} };
  assert.throws(() => validate(m), /reservado/);
  for (const bad of [{ 9: {} }, { 0: {} }, { 3: { note: 5 } }, { 3: { x: 1 } }, []]) {
    const k = structuredClone(n);
    box(k).reserved = bad;
    assert.throws(() => validate(k));
  }
  const k = structuredClone(n);
  delete box(k).ports;
  assert.throws(() => validate(k), /Reserva/);
});
test("Nivel de ocupación de la caja", () => {
  const b = { ports: ["x", "a", "b", "c", null, null, null, null, null] };
  assert.equal(usage(b).level, "ok");
  b.reserved = { 4: {}, 5: {}, 6: {} };
  assert.equal(usage(b).free, 2);
  assert.equal(usage(b).level, "low");
  b.reserved = { 4: {}, 5: {}, 6: {}, 7: {}, 8: {} };
  assert.equal(usage(b).level, "full");
  assert.equal(usage({}), null);
});
test("Factibilidad ordena por puertos libres y distancia", () => {
  const n = pon();
  assert.ok(Math.abs(meters([4.65, -74.05], [4.651, -74.05]) - 111.2) < 0.5);
  const near = [box(n).pos[0] + 0.001, box(n).pos[1]];
  const found = feasibility(n, near, 300);
  assert.equal(found.length, 1);
  assert.equal(found[0].node.id, "n");
  assert.equal(found[0].free, 6);
  assert.equal(feasibility(n, near, 50).length, 0);
  n.nodes.push({ id: "z", name: "Caja llena", kind: "NAP", pos: near, ports: [null, null, null] });
  n.nodes.at(-1).reserved = { 1: {}, 2: {} };
  validate(n);
  assert.deepEqual(
    feasibility(n, near, 300).map((b) => b.node.id),
    ["n", "z"],
  );
});
test("Resumen de cambios entre versiones", () => {
  const a = pon(),
    b = structuredClone(a);
  assert.deepEqual(changes(a, b), []);
  b.nodes.find((x) => x.id === "u").client = { name: "Ana" };
  b.nodes.find((x) => x.id === "m").name = "Mufa norte";
  b.nodes.find((x) => x.id === "m").pos = [4.6567, -74.0609];
  b.nodes.push({ id: "p", name: "Poste 9", kind: "Poste", pos: [4.65, -74.06] });
  b.cables = b.cables.filter((c) => c.id !== "t");
  b.splices = [];
  box(b).reserved = { 5: {} };
  const out = changes(a, b);
  assert.ok(out.includes("Nodo agregado: Poste 9"));
  assert.ok(out.includes("Cable eliminado: Troncal 01"));
  assert.ok(out.includes("Nodo Cliente 01: datos del cliente"));
  assert.ok(out.includes("Nodo Mufa norte: nombre (antes Mufa 01), ubicación"));
  assert.ok(out.includes("Nodo Caja NAP 01: reservas de puertos"));
  assert.ok(out.includes("1 fusión separada"));
});
