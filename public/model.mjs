import { validatePlan } from "./planning.mjs";
export const kinds = [
  "OLT",
  "Manga",
  "NAP",
  "Poste",
  "ONU",
  "ODF",
  "Roseta",
  "Camara",
];
export function installed(c, meters) {
  return meters + (c.slackA ?? 0) + (c.slackB ?? 0);
}
export const sizes = [1, 2, 4, 6, 8, 12, 24, 48, 96, 144];
// Built-in color code. Confirm the sequence with each manufacturer.
export const tia598 = {
  id: "tia598",
  name: "TIA-598 · 12 colores",
  colors: [
    ["Azul", "#2379ec"],
    ["Naranja", "#ff8719"],
    ["Verde", "#15964b"],
    ["Marrón", "#935631"],
    ["Gris", "#9098a0"],
    ["Blanco", "#ffffff"],
    ["Rojo", "#e23939"],
    ["Negro", "#212637"],
    ["Amarillo", "#ffe033"],
    ["Violeta", "#9853d8"],
    ["Rosa", "#ff87c3"],
    ["Aqua", "#32dad4"],
  ],
};
// Manual states. Free and connected are derived from the connections.
export const fiberStates = { reserved: "Reservado", damaged: "Dañado" };
export function tubeSizes(count) {
  return [1, 2, 4, 6, 8, 12, 24].filter(
    (t) => t <= count && count % t === 0 && count / t <= 24,
  );
}
export const defaultTube = (count) => Math.min(count, 12);
export function palette(net, id) {
  return net.palettes?.find((p) => p.id === id) ?? tia598;
}
// Position 13 onwards repeats the 12 colors with a ring mark.
export function strand(net, c, i) {
  const size = c.tube ?? defaultTube(c.count),
    tube = Math.ceil(i / size),
    k = (i - 1) % size,
    { colors } = palette(net, c.palette),
    ring = (n) => (n >= 12 ? " con anillo" : "");
  const [name, color] = colors[k % 12],
    [tubeName, tubeColor] = colors[(tube - 1) % 12];
  return {
    i,
    tube,
    size,
    name: name + ring(k),
    color,
    tubeName: tubeName + ring(tube - 1),
    tubeColor,
    label: "T" + tube + " · H" + i + " " + name + ring(k),
  };
}
export const empty = () => ({ nodes: [], cables: [], splices: [] });
export function demo() {
  const nodes = [
    ["o", "Central Norte", "OLT", 4.6582, -74.067],
    ["m", "Mufa 01", "Manga", 4.6566, -74.0608],
    ["n", "Caja NAP 01", "NAP", 4.659, -74.0564],
    ["u", "Cliente 01", "ONU", 4.6604, -74.0553],
    ["v", "Cliente 02", "ONU", 4.6538, -74.0584],
  ].map(([id, name, kind, x, y]) => ({ id, name, kind, pos: [x, y] }));
  const cable = (id, name, a, b, count, ...via) => ({
    id,
    name,
    a: nodes[a].id,
    b: nodes[b].id,
    count,
    points: [nodes[a].pos, ...via, nodes[b].pos],
  });
  return {
    nodes,
    cables: [
      cable("t", "Troncal 01", 0, 1, 12, [4.656, -74.0638], [4.6574, -74.062]),
      cable(
        "d",
        "Distribución 01",
        1,
        2,
        6,
        [4.6558, -74.0596],
        [4.6584, -74.0559],
      ),
      cable("a", "Acometida 01", 2, 3, 1, [4.6597, -74.0557]),
      cable("b", "Acometida 02", 1, 4, 1, [4.6541, -74.0589]),
    ],
    splices: [
      ["t:1:b", "d:3:a"],
      ["d:3:b", "a:1:a"],
      ["t:2:b", "b:1:a"],
    ],
  };
}
export function ends(net, node) {
  return net.cables.flatMap((c) =>
    ["a", "b"]
      .filter((s) => c[s] === node)
      .flatMap((s) =>
        Array.from({ length: c.count }, (_, i) => ({
          key: c.id + ":" + (i + 1) + ":" + s,
          cable: c.id,
          label: c.name + " · H" + (i + 1) + " " + strand(net, c, i + 1).name,
        })),
      ),
  );
}
export function validate(net) {
  const check = (v, msg = "Red inválida") => {
    if (!v) throw Error(msg);
  };
  const { nodes, cables, splices } = net;
  check([nodes, cables, splices].every(Array.isArray));
  const { palettes = [] } = net;
  check(Array.isArray(palettes));
  const paletteIds = new Set([tia598.id]);
  for (const p of palettes) {
    check(
      typeof p.id === "string" &&
        /^[a-zA-Z0-9_-]{1,64}$/.test(p.id) &&
        !paletteIds.has(p.id) &&
        typeof p.name === "string" &&
        p.name.trim() &&
        p.name.length <= 48 &&
        Array.isArray(p.colors) &&
        p.colors.length === 12 &&
        p.colors.every(
          (e) =>
            Array.isArray(e) &&
            e.length === 2 &&
            typeof e[0] === "string" &&
            e[0].trim() &&
            e[0].length <= 20 &&
            /^#[0-9a-f]{6}$/i.test(e[1]),
        ),
      "Código de colores inválido",
    );
    paletteIds.add(p.id);
  }
  const ids = new Set();
  const point = (p) =>
    Array.isArray(p) &&
    p.length === 2 &&
    p.every(Number.isFinite) &&
    Math.abs(p[0]) <= 85 &&
    Math.abs(p[1]) <= 180;
  const positions = new Map();
  validatePlan(net, point, check);
  for (const x of [...nodes, ...cables]) {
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
  for (const n of nodes) {
    check(kinds.includes(n.kind) && point(n.pos));
    positions.set(n.id, n.pos);
    if (n.client !== undefined)
      check(n.kind === "ONU" && validClient(n.client), "Datos del cliente inválidos");
  }
  const byId = new Map();
  for (const c of cables) {
    for (const v of [c.slackA, c.slackB])
      check(
        v === undefined || (Number.isSafeInteger(v) && v >= 0 && v <= 100000),
        "Reserva inválida",
      );
    check(
      c.a !== c.b &&
        sizes.includes(c.count) &&
        Array.isArray(c.points) &&
        c.points.length >= 2 &&
        c.points.every(point),
    );
    check(
      c.tube === undefined || tubeSizes(c.count).includes(c.tube),
      "Tubos incompatibles con la cantidad de hilos",
    );
    check(
      c.palette === undefined || paletteIds.has(c.palette),
      "Código de colores inexistente",
    );
    for (const [s, i] of [
      ["a", 0],
      ["b", -1],
    ])
      check(
        String(positions.get(c[s])) === String(c.points.at(i)),
        "Extremo incorrecto",
      );
    byId.set(c.id, c);
  }
  const used = new Set();
  for (const n of nodes) {
    if (n.adapters !== undefined) {
      check(
        ["ODF", "Roseta"].includes(n.kind) &&
          Array.isArray(n.adapters) &&
          n.adapters.length === (n.kind === "ODF" ? 24 : 1),
      );
      const local = new Set(ends(net, n.id).map((e) => e.key));
      for (const pair of n.adapters) {
        if (pair === null) continue;
        check(Array.isArray(pair) && pair.length === 2);
        for (const k of pair) {
          check(local.has(k) && !used.has(k), "Extremo incompatible u ocupado");
          used.add(k);
        }
        check(
          pair[0].split(":")[0] !== pair[1].split(":")[0],
          "Selecciona cables distintos",
        );
      }
    }
    if (n.ports === undefined) continue;
    check(
      ["Manga", "NAP"].includes(n.kind) &&
        Array.isArray(n.ports) &&
        [3, 5, 9, 17, 33, 65].includes(n.ports.length),
    );
    const local = new Set(ends(net, n.id).map((e) => e.key));
    for (const k of n.ports) {
      if (k === null) continue;
      check(local.has(k) && !used.has(k), "Puerto incompatible u ocupado");
      used.add(k);
    }
    // A reserved output stays empty until it is released.
    if (n.reserved === undefined) continue;
    check(
      n.reserved && typeof n.reserved === "object" && !Array.isArray(n.reserved),
      "Reserva de puerto inválida",
    );
    for (const [i, r] of Object.entries(n.reserved)) {
      check(
        /^[1-9]\d*$/.test(i) &&
          +i < n.ports.length &&
          r &&
          typeof r === "object" &&
          Object.keys(r).every((k) => k === "note") &&
          (r.note === undefined ||
            (typeof r.note === "string" && r.note.length <= 200)),
        "Reserva de puerto inválida",
      );
      check(n.ports[i] === null, "El puerto P" + i + " de " + n.name + " está reservado");
    }
  }
  for (const n of nodes)
    check(n.reserved === undefined || n.ports !== undefined, "Reserva de puerto inválida");
  for (const pair of splices) {
    check(Array.isArray(pair) && pair.length === 2);
    const locations = pair.map((k) => {
      check(typeof k === "string" && /^[\w-]+:[1-9]\d*:[ab]$/.test(k));
      const [id, i, s] = k.split(":"),
        c = byId.get(id);
      check(c && +i <= c.count);
      check(!used.has(k), "Extremo ocupado");
      used.add(k);
      return c[s];
    });
    check(
      locations[0] === locations[1] &&
        pair[0].split(":")[0] !== pair[1].split(":")[0],
      "Fusión incompatible",
    );
  }
  // A reserved or damaged fiber cannot be connected at either end.
  for (const c of cables) {
    if (c.marks === undefined) continue;
    check(
      c.marks && typeof c.marks === "object" && !Array.isArray(c.marks),
      "Estado de hilo inválido",
    );
    for (const [i, m] of Object.entries(c.marks)) {
      check(
        /^[1-9]\d*$/.test(i) &&
          +i <= c.count &&
          m &&
          Object.hasOwn(fiberStates, m.state) &&
          Object.keys(m).every((k) => k === "state" || k === "note") &&
          (m.note === undefined ||
            (typeof m.note === "string" && m.note.length <= 200)),
        "Estado de hilo inválido",
      );
      check(
        !used.has(c.id + ":" + i + ":a") && !used.has(c.id + ":" + i + ":b"),
        "El hilo H" + i + " de " + c.name + " está reservado o dañado",
      );
    }
  }
}
// Subscriber data kept on the ONU. Only name is required.
export const clientFields = [
  ["name", "Nombre o razón social", 80],
  ["address", "Dirección", 160],
  ["phone", "Teléfono", 40],
  ["contract", "Contrato o código", 40],
  ["plan", "Plan", 60],
  ["note", "Notas", 300],
];
function validClient(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return false;
  const limits = new Map(clientFields.map(([k, , max]) => [k, max]));
  return (
    typeof c.name === "string" &&
    !!c.name.trim() &&
    Object.entries(c).every(
      ([k, v]) => limits.has(k) && typeof v === "string" && v.length <= limits.get(k),
    )
  );
}
// Splitter outputs of a box: connected, reserved and free.
export function usage(n) {
  if (!n.ports) return null;
  const outputs = n.ports.length - 1,
    connected = n.ports.slice(1).filter(Boolean).length,
    reserved = Object.keys(n.reserved ?? {}).length,
    free = outputs - connected - reserved;
  return {
    outputs,
    connected,
    reserved,
    free,
    level: free === 0 ? "full" : free <= Math.max(1, Math.floor(outputs / 4)) ? "low" : "ok",
  };
}
// Free outputs, in order, that can take a new subscriber.
export function freePorts(n) {
  return (n.ports ?? []).flatMap((k, i) => (i && !k && !n.reserved?.[i] ? [i] : []));
}
export function meters(p, q) {
  const r = Math.PI / 180,
    a =
      Math.sin(((q[0] - p[0]) * r) / 2) ** 2 +
      Math.cos(p[0] * r) * Math.cos(q[0] * r) * Math.sin(((q[1] - p[1]) * r) / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(a));
}
// Boxes with a splitter near a point, nearest first. Straight-line distance.
export function feasibility(net, pos, radius) {
  return net.nodes
    .filter((n) => n.kind === "NAP" && n.ports)
    .map((n) => ({ node: n, distance: meters(pos, n.pos), ...usage(n) }))
    .filter((b) => b.distance <= radius)
    .sort((a, b) => (b.free > 0) - (a.free > 0) || a.distance - b.distance);
}
// Readable summary of what changed between two versions of a network.
export function changes(before, after) {
  const out = [],
    label = { nodes: "Nodo", cables: "Cable" };
  for (const key of ["nodes", "cables"]) {
    const old = new Map(before[key].map((x) => [x.id, x])),
      now = new Map(after[key].map((x) => [x.id, x]));
    for (const [id, x] of now) {
      const y = old.get(id);
      if (!y) {
        out.push(label[key] + " agregado: " + x.name);
        continue;
      }
      const what = [];
      if (x.name !== y.name) what.push("nombre (antes " + y.name + ")");
      if (String(x.pos ?? x.points) !== String(y.pos ?? y.points))
        what.push(key === "nodes" ? "ubicación" : "recorrido");
      if (JSON.stringify(x.ports) !== JSON.stringify(y.ports)) what.push("puertos del splitter");
      if (JSON.stringify(x.reserved) !== JSON.stringify(y.reserved)) what.push("reservas de puertos");
      if (JSON.stringify(x.adapters) !== JSON.stringify(y.adapters)) what.push("adaptadores");
      if (JSON.stringify(x.client) !== JSON.stringify(y.client)) what.push("datos del cliente");
      if (JSON.stringify(x.marks) !== JSON.stringify(y.marks)) what.push("estado de hilos");
      const shown = ["name", "pos", "points", "ports", "reserved", "adapters", "client", "marks"];
      const rest = (z) =>
        JSON.stringify(
          Object.keys(z)
            .filter((k) => !shown.includes(k) && z[k] != null)
            .sort()
            .map((k) => [k, z[k]]),
        );
      if (rest(x) !== rest(y)) what.push("ficha");
      if (what.length) out.push(label[key] + " " + x.name + ": " + what.join(", "));
    }
    for (const [id, y] of old) if (!now.has(id)) out.push(label[key] + " eliminado: " + y.name);
  }
  const pairs = (n) => new Set(n.splices.map((p) => [...p].sort().join("|")));
  const a = pairs(before),
    b = pairs(after),
    added = [...b].filter((k) => !a.has(k)).length,
    removed = [...a].filter((k) => !b.has(k)).length;
  if (added) out.push(added + (added === 1 ? " fusión nueva" : " fusiones nuevas"));
  if (removed) out.push(removed + (removed === 1 ? " fusión separada" : " fusiones separadas"));
  for (const [key, text] of [
    ["regions", "Regiones"],
    ["folders", "Carpetas"],
    ["palettes", "Códigos de color"],
  ])
    if (JSON.stringify(before[key] ?? []) !== JSON.stringify(after[key] ?? []))
      out.push(text + " modificadas");
  return out;
}
export function pon() {
  const n = demo();
  n.splices = [n.splices[0]];
  const box = n.nodes[2];
  box.ports = ["d:3:b", "a:1:a", "b:1:a", ...Array(6).fill(null)];
  n.cables[3].a = box.id;
  n.cables[3].points = [box.pos, [4.657, -74.0548], n.nodes[4].pos];
  return n;
}
export function occupied(net) {
  return new Set([
    ...net.nodes
      .flatMap((n) => n.adapters || [])
      .flat()
      .filter(Boolean),
    ...net.splices.flat(),
    ...net.nodes.flatMap((n) => n.ports || []).filter(Boolean),
  ]);
}
export function marked(net) {
  return new Set(
    net.cables.flatMap((c) =>
      Object.keys(c.marks ?? {}).flatMap((i) => [
        c.id + ":" + i + ":a",
        c.id + ":" + i + ":b",
      ]),
    ),
  );
}
// Ends that cannot take a new connection: connected, reserved or damaged.
export function unavailable(net) {
  return new Set([...occupied(net), ...marked(net)]);
}
// Keep the versions where the fiber changed. Rows arrive newest first.
export function fiberHistory(rows) {
  const sig = (r) =>
    JSON.stringify([
      r.present,
      r.mark ?? null,
      r.splices.map((s) => [...s].sort()).sort(),
      r.ports,
      r.adapters,
    ]);
  return rows.filter(
    (r, j) => j === rows.length - 1 || sig(r) !== sig(rows[j + 1]),
  );
}
export function trace(net, key) {
  const links = new Map(
    [
      ...net.splices,
      ...net.nodes.flatMap((n) => n.adapters || []).filter(Boolean),
    ].flatMap(([a, b]) => [
      [a, b],
      [b, a],
    ]),
  );
  const seen = new Set(),
    steps = [];
  const todo = [{ key, depth: 0, port: null }];
  let cycle = false;
  while (todo.length) {
    const task = todo.pop();
    key = task.key;
    const [id, i, s] = key.split(":"),
      c = net.cables.find((c) => c.id === id),
      other = s === "a" ? "b" : "a";
    if (seen.has(key)) {
      cycle = true;
      continue;
    }
    seen.add(key);
    const end = id + ":" + i + ":" + other;
    const dest = net.nodes.find((n) => n.id === c[other]);
    const ports = dest.ports;
    const idx = ports?.indexOf(end) ?? -1;
    steps.push({
      adapter: (dest.adapters?.findIndex((p) => p?.includes(end)) ?? -1) + 1,
      id,
      i,
      from: c[s],
      to: c[other],
      depth: task.depth,
      port: task.port,
      idx,
    });
    const push = (key, port = null) => {
      if (key) todo.push({ key, port, depth: task.depth + 1 });
    };
    if (idx === 0) {
      for (let j = ports.length - 1; j > 0; j--) push(ports[j], j);
    } else if (idx > 0) push(ports[0], 0);
    else push(links.get(end));
  }
  return { steps, cycle };
}
// Compare reachability from all OLTs, treating a splitter as directional.
export function cutImpact(net, cableId) {
  const nodes = new Map(net.nodes.map((n) => [n.id, n]));
  const onward = new Map(),
    fibers = new Map(),
    roots = [];
  for (const [a, b] of [
    ...net.splices,
    ...net.nodes.flatMap((n) => n.adapters || []).filter(Boolean),
  ]) {
    onward.set(a, [b]);
    onward.set(b, [a]);
  }
  for (const n of net.nodes) {
    if (n.ports?.[0]) onward.set(n.ports[0], n.ports.slice(1).filter(Boolean));
  }
  for (const c of net.cables)
    for (let i = 1; i <= c.count; i++)
      for (const s of ["a", "b"]) {
        const key = c.id + ":" + i + ":" + s,
          other = s === "a" ? "b" : "a";
        fibers.set(key, {
          id: c.id,
          end: c.id + ":" + i + ":" + other,
          to: nodes.get(c[other]),
        });
        if (nodes.get(c[s]).kind === "OLT") roots.push(key);
      }
  function reachable(blocked) {
    const queue = roots.slice(),
      seen = new Set(),
      clients = new Set();
    while (queue.length) {
      const key = queue.pop();
      if (seen.has(key)) continue;
      seen.add(key);
      const f = fibers.get(key);
      if (f.id === blocked) continue;
      if (f.to.kind === "ONU") clients.add(f.to.id);
      else queue.push(...(onward.get(f.end) || []));
    }
    return clients;
  }
  const before = reachable(null),
    after = reachable(cableId);
  return {
    lost: new Set([...before].filter((id) => !after.has(id))),
    retained: after.size,
    unlinked: net.nodes.filter((n) => n.kind === "ONU" && !before.has(n.id))
      .length,
  };
}

// Follow the subscriber side back to the OLT. Reject reversed splitters.
export function subscriberLinks(net, id, measure) {
  const devices = new Map(net.nodes.map((n) => [n.id, n]));
  const cables = new Map(net.cables.map((c) => [c.id, c]));
  const links = [];
  for (const { key } of ends(net, id)) {
    const { steps, cycle } = trace(net, key);
    if (
      cycle ||
      steps.some((s) => s.idx === 0) ||
      devices.get(steps.at(-1)?.to)?.kind !== "OLT"
    )
      continue;
    let meters = 0,
      splices = 0,
      adapters = 0;
    const ratios = [];
    for (const s of steps) {
      const c = cables.get(s.id);
      meters += installed(c, measure(c));
      if (s.idx > 0) ratios.push(devices.get(s.to).ports.length - 1);
      else if (s.adapter) adapters++;
      else if (s !== steps.at(-1)) splices++;
    }
    links.push({ key, steps, meters, splices, adapters, ratios });
  }
  return links;
}
export function budget(link, params) {
  const fiber = (link.meters / 1000) * params.attenuation;
  const fusion = link.splices * params.splice;
  const connections = (link.adapters + params.extra) * params.connector;
  const split = link.ratios.reduce((sum, n) => sum + params["split" + n], 0);
  const loss = fiber + fusion + connections + split;
  const rx = params.tx - loss;
  const margin = rx - params.min;
  const state =
    rx > params.max
      ? "high"
      : margin < 0
        ? "low"
        : margin < params.reserve
          ? "tight"
          : "ok";
  return { fiber, fusion, connections, split, loss, rx, margin, state };
}
