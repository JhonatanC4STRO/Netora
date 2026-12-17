export const types = [
  "Sin especificar",
  "ADSS",
  "ASU",
  "Drop",
  "Figura 8",
  "Dieléctrico para ducto",
  "Armado",
  "Patch cord",
  "Otro",
];
const delta = (p, q) => [p[0] - q[0], p[1] - q[1]];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const edge = (poly, i) => poly[(i + 1) % poly.length];
const eps = 1e-14;
function onSegment(a, b, p) {
  return (
    Math.abs(cross(delta(b, a), delta(p, a))) < eps &&
    p.every(
      (v, i) =>
        v >= Math.min(a[i], b[i]) - eps && v <= Math.max(a[i], b[i]) + eps,
    )
  );
}
// Return the intersection parameters along AB, including coincident boundaries.
function intersections(a, b, c, d) {
  const r = delta(b, a),
    s = delta(d, c),
    q = delta(c, a),
    det = cross(r, s);
  if (Math.abs(det) < eps) {
    const axis = Math.abs(r[0]) > Math.abs(r[1]) ? 0 : 1;
    if (!r[axis]) return [];
    return [c, d]
      .filter((p) => onSegment(a, b, p))
      .map((p) => (p[axis] - a[axis]) / r[axis]);
  }
  const t = cross(q, s) / det,
    u = cross(q, r) / det;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [t] : [];
}
export function simple(poly) {
  if (poly.length < 3 || new Set(poly.map(String)).size !== poly.length)
    return false;
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = edge(poly, i),
      c = edge(poly, i + 1);
    area += cross(delta(a, poly[0]), delta(b, poly[0]));
    if (onSegment(a, b, c) || onSegment(b, c, a)) return false;
    for (let j = i + 2; j < poly.length; j++) {
      if (!i && j === poly.length - 1) continue;
      if (intersections(a, b, poly[j], edge(poly, j)).length) return false;
    }
  }
  return Math.abs(area) > eps;
}
export function inside(p, poly) {
  let hit = false;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = edge(poly, i);
    if (onSegment(a, b, p)) return true;
    if (
      a[0] > p[0] !== b[0] > p[0] &&
      p[1] < a[1] + ((p[0] - a[0]) * (b[1] - a[1])) / (b[0] - a[0])
    )
      hit = !hit;
  }
  return hit;
}
export function regionalCable(c, poly, distance) {
  let meters = 0;
  for (let i = 1; i < c.points.length; i++) {
    const a = c.points[i - 1],
      b = c.points[i];
    const cuts = [0, 1];
    poly.forEach((v, k) => cuts.push(...intersections(a, b, v, edge(poly, k))));
    cuts.sort((u, v) => u - v);
    const pos = (t) => a.map((n, j) => n + (b[j] - n) * t);
    for (let j = 1; j < cuts.length; j++) {
      const l = cuts[j - 1],
        r = cuts[j];
      if (r > l && inside(pos((l + r) / 2), poly))
        meters += distance(pos(l), pos(r));
    }
  }
  const slack =
    (inside(c.points[0], poly) ? c.slackA || 0 : 0) +
    (inside(c.points.at(-1), poly) ? c.slackB || 0 : 0);
  return Math.round(meters) + slack;
}
export function validatePlan(net, point, check) {
  const { folders = [], regions = [], nodes, cables } = net;
  check(Array.isArray(folders) && Array.isArray(regions));
  const ids = new Set([...nodes, ...cables].map((x) => x.id));
  const rgb = (s) => typeof s === "string" && /^#[a-f0-9]{6}$/i.test(s);
  for (const x of [...folders, ...regions]) {
    check(
      typeof x.id === "string" &&
        /^[a-zA-Z0-9_-]{1,64}$/.test(x.id) &&
        !ids.has(x.id),
    );
    ids.add(x.id);
    check(
      typeof x.name === "string" && x.name.trim() && x.name.length <= 48,
      "Nombre inválido",
    );
  }
  const parents = new Map(folders.map((f) => [f.id, f.parent]));
  for (const x of [...folders, ...nodes, ...cables, ...regions]) {
    let id = parents.has(x.id) ? x.parent : x.folder;
    const seen = new Set();
    while (id != null) {
      check(
        parents.has(id) && !seen.has(id) && seen.size < 12,
        "Jerarquía de carpetas inválida",
      );
      seen.add(id);
      id = parents.get(id);
    }
  }
  for (const r of regions) {
    check(
      rgb(r.color) &&
        Array.isArray(r.points) &&
        r.points.length <= 300 &&
        r.points.every(point) &&
        simple(r.points),
      "La región necesita entre 3 y 300 puntos sin cruces",
    );
  }
  for (const c of cables) {
    for (const v of [c.owner, c.maker])
      check(v === undefined || (typeof v === "string" && v.length <= 80));
    check(c.product === undefined || types.includes(c.product));
    check(c.color === undefined || rgb(c.color));
    check(
      c.price == null ||
        (Number.isFinite(c.price) && c.price >= 0 && c.price <= 100000000),
      "Precio inválido",
    );
  }
}
