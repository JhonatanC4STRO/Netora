import { test } from "node:test";
import assert from "node:assert/strict";
import { validate, demo, trace, ends } from "./public/model.mjs";
test("Ruta inversa y cambio de hilo", () => {
  const n = demo();
  validate(n);
  assert.equal(ends(n, "o").length, 12);
  assert.deepEqual(
    trace(n, "a:1:b").steps.map((s) => [s.to, s.i]),
    [
      ["n", "1"],
      ["m", "3"],
      ["o", "1"],
    ],
  );
  n.splices.shift();
  assert.equal(trace(n, "t:1:a").steps.length, 1);
  assert.equal(trace(n, "t:2:a").steps.length, 2);
});
test("Rechaza extremos ocupados, inexistentes o distantes", () => {
  for (const pair of [
    ["t:1:b", "d:1:a"],
    ["t:13:b", "d:1:a"],
    ["t:3:b", "d:1:b"],
  ]) {
    const n = demo();
    n.splices.push(pair);
    assert.throws(() => validate(n));
  }
});
import { pon } from "./public/model.mjs";
test("Divisor bidireccional y aislamiento entre ramas", () => {
  const n = pon();
  validate(n);
  const destinations = (k) => trace(n, k).steps.map((s) => s.to);
  assert.deepEqual(destinations("t:1:a"), ["m", "n", "u", "v"]);
  assert.deepEqual(destinations("b:1:b"), ["n", "m", "o"]);
  n.nodes[2].ports[1] = null;
  validate(n);
  assert.deepEqual(destinations("t:1:a"), ["m", "n", "v"]);
  assert.deepEqual(destinations("a:1:b"), ["n"]);
  n.nodes[2].ports[1] = "b:1:a";
  assert.throws(() => validate(n));
});
import { installed } from "./public/model.mjs";
test("ODF y roseta enlazan extremos sin duplicarlos", () => {
  const n = demo();
  n.splices = [];
  n.nodes[1].kind = "ODF";
  n.nodes[1].adapters = Array(24).fill(null);
  n.nodes[1].adapters[2] = ["t:1:b", "d:3:a"];
  n.nodes[2].kind = "Roseta";
  n.nodes[2].adapters = [["d:3:b", "a:1:a"]];
  validate(n);
  assert.deepEqual(
    trace(n, "t:1:a").steps.map((s) => s.adapter),
    [3, 1, 0],
  );
  assert.deepEqual(
    trace(n, "a:1:b").steps.map((s) => s.to),
    ["n", "m", "o"],
  );
  n.nodes[1].adapters[1] = ["t:1:b", "d:4:a"];
  assert.throws(() => validate(n));
  n.nodes[1].adapters[1] = null;
  n.cables[0].slackA = -1;
  assert.throws(() => validate(n));
  assert.equal(installed({ slackA: 8, slackB: 12 }, 100), 120);
});
import { cutImpact } from "./public/model.mjs";
test("Corte de troncal, acometida, desconexión previa y ruta alterna", () => {
  const n = pon(),
    original = structuredClone(n);
  assert.deepEqual([...cutImpact(n, "t").lost].sort(), ["u", "v"]);
  assert.deepEqual([...cutImpact(n, "a").lost], ["u"]);
  assert.deepEqual(n, original);
  n.nodes[2].ports[2] = null;
  assert.equal(cutImpact(n, "t").unlinked, 1);
  n.cables.push({
    id: "extra",
    name: "Alterna",
    a: "o",
    b: "u",
    count: 1,
    points: [n.nodes[0].pos, n.nodes[3].pos],
  });
  validate(n);
  assert.equal(cutImpact(n, "t").lost.size, 0);
  assert.equal(cutImpact(n, "t").retained, 1);
});
import { budget, subscriberLinks } from "./public/model.mjs";
test("Presupuesto de un cliente sin sumar la rama vecina", () => {
  const n = pon();
  n.cables[0].slackB = 20;
  const [link] = subscriberLinks(n, "u", () => 100);
  assert.equal(link.meters, 320);
  assert.equal(link.splices, 1);
  assert.deepEqual(link.ratios, [8]);
  const p = {
    tx: 3,
    attenuation: 0.25,
    splice: 0.1,
    connector: 0.3,
    extra: 2,
    split8: 10.5,
    min: -27,
    max: -8,
    reserve: 3,
  };
  assert.equal(budget(link, p).rx.toFixed(2), "-8.28");
  for (const [tx, state] of [
    [4, "high"],
    [3, "ok"],
    [-14, "tight"],
    [-20, "low"],
  ])
    assert.equal(budget(link, { ...p, tx }).state, state);
  n.nodes[2].ports[1] = null;
  assert.equal(subscriberLinks(n, "u", () => 100).length, 0);
});
import { inside, simple, regionalCable } from "./public/planning.mjs";
test("Regiones cóncavas, cruces, bordes y reservas", () => {
  const poly = [
    [0, 0],
    [0, 5],
    [5, 5],
    [5, 4],
    [1, 4],
    [1, 1],
    [5, 1],
    [5, 0],
  ];
  const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) * 100;
  assert.ok(simple(poly));
  assert.equal(inside([3, 3], poly), false);
  assert.ok(inside([3, 1], poly));
  assert.equal(
    simple([
      [0, 0],
      [2, 3],
      [3, 0],
      [0, 4],
    ]),
    false,
  );
  assert.equal(
    regionalCable(
      {
        points: [
          [2, -1],
          [2, 6],
        ],
        slackA: 10,
        slackB: 20,
      },
      poly,
      distance,
    ),
    200,
  );
  assert.equal(
    regionalCable(
      {
        points: [
          [2, 0.5],
          [2, 6],
        ],
        slackA: 10,
        slackB: 20,
      },
      poly,
      distance,
    ),
    160,
  );
  assert.equal(
    regionalCable(
      {
        points: [
          [0, -1],
          [0, 6],
        ],
      },
      poly,
      distance,
    ),
    500,
  );
});
test("Referencias de carpetas, colores y costos", () => {
  const n = demo();
  n.folders = [
    { id: "f1", name: "Bogotá" },
    { id: "f2", name: "Barrio", parent: "f1" },
  ];
  Object.assign(n.cables[0], {
    folder: "f2",
    color: "#aaddbb",
    price: 2550,
    product: "ADSS",
  });
  n.regions = [
    {
      id: "r",
      name: "Sector",
      color: "#256622",
      points: [
        [0, 0],
        [1, 0],
        [1, 1],
      ],
      folder: "f2",
    },
  ];
  validate(n);
  n.folders[0].parent = "f2";
  assert.throws(() => validate(n));
  n.folders[0].parent = null;
  n.cables[0].price = -1;
  assert.throws(() => validate(n));
});
