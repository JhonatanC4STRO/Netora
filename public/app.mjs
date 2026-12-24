import { kinds, sizes, trace, ends, validate, occupied } from "./model.mjs";
import {
  strand,
  palette,
  tia598,
  tubeSizes,
  defaultTube,
  fiberStates,
  unavailable,
  fiberHistory,
  usage,
  freePorts,
  feasibility,
  clientFields,
} from "./model.mjs";
import { historyDialog } from "./history.mjs";
const $ = (id) => document.getElementById(id),
  esc = (s) =>
    s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
import { cartography } from "./cartography.mjs";
import { api, session, accountMenu } from "./account.mjs";
import { openCities as manageCities } from "./cities.mjs";
import { pickProject } from "./projects.mjs";
// Toolbar icons right away, so the header looks finished while the network loads.
lucide.createIcons();
const map = L.map("map", {
  zoomControl: false,
  minZoom: 2,
  maxZoom: 19,
}).setView([4.657, -74.061], 15);
L.control.zoom({ position: "bottomright" }).addTo(map);
L.control.scale({ imperial: false }).addTo(map);
map.attributionControl.setPrefix(false);
function coordinates(pos) {
  $("coords").textContent =
    "Lat: " + pos.lat.toFixed(6) + "   /   Lng: " + pos.lng.toFixed(6);
  $("zoomLevel").textContent = "Zoom " + map.getZoom();
}
coordinates(map.getCenter());
map
  .on("mousemove", (e) => coordinates(e.latlng))
  .on("moveend", () => coordinates(map.getCenter()));
$("location").oninput = () => $("location").setCustomValidity("");
$("locate").onsubmit = (e) => {
  e.preventDefault();
  const pair = $("location")
    .value.replace(/%2c/gi, ",")
    .match(/(?:^|@|=|\s)(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (!pair || Math.abs(+pair[1]) > 85 || Math.abs(+pair[2]) > 180) {
    const query = $("location").value.trim();
    $("location").disabled = true;
    geocode(query)
      .then((hit) => {
        if (hit) return found(hit.pos, hit.label);
        $("location").setCustomValidity(
          "No se encontró esa dirección. Prueba con ciudad, o usa latitud y longitud.",
        );
      })
      .catch(() =>
        $("location").setCustomValidity(
          "El buscador de direcciones no respondió. Usa latitud y longitud.",
        ),
      )
      .finally(() => {
        $("location").disabled = false;
        $("location").reportValidity();
      });
    return;
  }
  found([+pair[1], +pair[2]]);
};
// The side panel can be hidden from its edge tab or from "Ampliar mapa"; both share one state.
function setPanel(open) {
  document.body.classList.toggle("expanded", !open);
  $("expand").setAttribute("aria-pressed", !open);
  $("expand").title = open ? "Ampliar mapa" : "Restaurar panel";
  $("panelToggle").setAttribute("aria-expanded", open);
  $("panelToggle").title = open ? "Ocultar panel" : "Mostrar panel";
  $("panelToggle").setAttribute("aria-label", $("panelToggle").title);
  localStorage.setItem("netora.panel", open ? "open" : "closed");
  map.invalidateSize();
}
const panelOpen = () => !document.body.classList.contains("expanded");
$("expand").onclick = $("panelToggle").onclick = () => setPanel(!panelOpen());
if (localStorage.getItem("netora.panel") === "closed") setPanel(false);
new ResizeObserver(() => map.invalidateSize()).observe($("map"));
$("quickTree").onclick = () => {
  if (net && !busy) tree();
};
$("quickLayers").onclick = () => {
  if (!net || busy) return;
  if (document.body.classList.contains("expanded")) $("expand").click();
  reset();
  $("layers").open = true;
  $("layers").scrollIntoView({ block: "nearest" });
};
const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution:
    '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
});
const satellite = L.tileLayer(
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  {
    maxZoom: 19,
    attribution:
      '<a href="https://goto.arcgisonline.com/maps/World_Imagery">Esri World Imagery</a> · Vantor, Earthstar Geographics y colaboradores',
  },
);
const streets = L.maplibreGL({
  style: cartography,
  attributionControl: {
    customAttribution:
      '<a href="https://openfreemap.org">OpenFreeMap</a> · <a href="https://openmaptiles.org">OpenMapTiles</a> · © <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>',
  },
});
// Esri imagery with street names. Needs ARCGIS_KEY in .env (see README).
const esri = window.NETORA_ARCGIS
  ? L.maplibreGL({
      style:
        "https://basemapstyles-api.arcgis.com/arcgis/rest/services/styles/v2/styles/arcgis/imagery?language=es&token=" +
        encodeURIComponent(window.NETORA_ARCGIS),
      // The data sources are added from the style by creditEsri.
      attributionControl: { customAttribution: "Powered by Esri" },
    })
  : null;
const bases = { streets, sat: satellite, osm: tiles, ...(esri ? { esri } : {}) };
$("esri").hidden = !esri;
// Esri asks to credit the imagery sources. They come from the style itself, as plain text.
let esriCredit = "";
function creditEsri() {
  const gl = esri?.getMaplibreMap();
  if (!gl?.isStyleLoaded()) return;
  const text = [
    ...new Set(
      Object.keys(gl.getStyle().sources)
        .map((id) => gl.getSource(id)?.attribution)
        .filter(Boolean)
        .map((a) => new DOMParser().parseFromString(a, "text/html").body.textContent.trim()),
    ),
  ]
    .filter(Boolean)
    .join(" · ");
  if (!text || text === esriCredit) return;
  map.attributionControl.removeAttribution(esc(esriCredit));
  esriCredit = text;
  if (map.hasLayer(esri)) map.attributionControl.addAttribution(esc(esriCredit));
}
// The search box starts after the map buttons, whose width depends on the views offered.
new ResizeObserver(([e]) =>
  document.documentElement.style.setProperty(
    "--bases",
    Math.ceil(e.target.getBoundingClientRect().width) + "px",
  ),
).observe(document.querySelector(".bases"));
const vector = new Set(["streets", "esri"]);
let timeout;
function setBase(id) {
  clearTimeout(timeout);
  if (
    vector.has(id) &&
    !document.createElement("canvas").getContext("webgl2")
  ) {
    setBase("osm");
    $("tileError").textContent = "WebGL no disponible. Se muestra OSM.";
    return;
  }
  $("tileError").textContent = "";
  for (const [key, base] of Object.entries(bases)) {
    $(key).setAttribute("aria-pressed", String(id === key));
    if (key !== id) map.removeLayer(base);
  }
  if (esriCredit) map.attributionControl.removeAttribution(esc(esriCredit));
  const base = bases[id];
  base.addTo(map);
  if (id === "esri" && esriCredit) map.attributionControl.addAttribution(esc(esriCredit));
  if (vector.has(id)) {
    const gl = base.getMaplibreMap();
    if (!gl.netoraEvents) {
      gl.netoraEvents = true;
      gl.on("idle", () => {
        if (base.getMaplibreMap() === gl)
          $("map").dataset.ready = String(map.getZoom());
      });
      gl.on("movestart", () => delete $("map").dataset.ready);
      if (id === "esri") gl.on("sourcedata", creditEsri);
      gl.on("error", () => {
        if (base.getMaplibreMap() === gl && map.hasLayer(base))
          $("tileError").textContent =
            id === "esri"
              ? "Esri no respondió: revisa la clave o el cupo mensual. Prueba OSM."
              : "Carga incompleta. Prueba OSM.";
      });
    }
    const fallback = () => {
      if (!map.hasLayer(base) || gl !== base.getMaplibreMap()) return;
      setBase("osm");
      $("tileError").textContent =
        "Mapa vectorial no disponible. Se muestra OSM.";
    };
    if (!gl.getCanvas().getContext("webgl2")) return fallback();
    if (!gl.loaded()) {
      timeout = setTimeout(fallback, 20000);
      gl.once("load", () => {
        if (base.getMaplibreMap() === gl) clearTimeout(timeout);
      });
    }
  }
  try {
    localStorage.setItem("netora.base", id);
  } catch {}
}
for (const [key, base] of Object.entries(bases)) {
  $(key).onclick = () => setBase(key);
  base.on("tileerror", () => {
    if (map.hasLayer(base))
      $("tileError").textContent = "Carga incompleta. Prueba la otra vista.";
  });
  base.on("loading", () => {
    $("tileError").textContent = "";
  });
}
let initial = "streets";
try {
  const saved = localStorage.getItem("netora.base");
  if (Object.hasOwn(bases, saved)) initial = saved;
} catch {}
setBase(initial);
const layer = L.layerGroup().addTo(map);
import { installed } from "./model.mjs";
const icons = [
  "server",
  "git-merge",
  "box",
  "utility-pole",
  "house",
  "panels-top-left",
  "plug",
  "square-dashed",
];
const colors = [
  "#122f56",
  "#8b50cf",
  "#027c70",
  "#57667e",
  "#cc6318",
  "#3842ac",
  "#a03269",
  "#715032",
];
const icon = (i) => '<i data-lucide="' + i + '"></i>';
let net,
  version,
  busy = false,
  mode = "browse",
  selected,
  start,
  via = [],
  route,
  previous = [];
// Who is signed in decides which cities exist for them, so ask before picking one.
const { user: me, roles } = await session();
accountMenu(me, roles);
const editable = me.role !== "lector";
document.body.classList.toggle("readonly", !editable);
let cities = [],
  citiesFailed = false;
try {
  cities = await api("/api/projects");
} catch (e) {
  console.error(e);
  citiesFailed = true;
}
// Accept old dashboard bookmarks (#city/inicio) and keep their city selected.
const [hashProject, oldView] = location.hash.slice(1).split("/");
const stored = (() => {
  try {
    return localStorage.getItem("netora.project");
  } catch {
    return null;
  }
})();
const picked = pickProject(hashProject, stored, cities);
const project = picked.id;
if (project) {
  if (hashProject) history.replaceState(null, "", "#" + project);
  try {
    localStorage.setItem("netora.project", project);
  } catch {}
}
// City-center lookup for new cities: Nominatim restricted to Colombia; null when it fails.
async function cityCenter(q) {
  try {
    const res = await fetch(
      "https://nominatim.openstreetmap.org/search?" +
        new URLSearchParams({ q, format: "jsonv2", limit: "1", "accept-language": "es", countrycodes: "co" }),
      { signal: AbortSignal.timeout(5000) },
    );
    if (!res.ok) return null;
    const [hit] = await res.json();
    return hit ? [+hit.lat, +hit.lon] : null;
  } catch {
    return null;
  }
}
const openCities = () => manageCities({ current: project, geocode: cityCenter });
$("project").replaceChildren(...cities.map((c) => new Option(c.name, c.id)));
if (me.role === "admin") {
  const rule = new Option("──────");
  rule.disabled = true;
  $("project").append(rule, new Option("Gestionar ciudades…", "__manage"));
}
$("project").value = project ?? "";
$("project").disabled = !project && me.role !== "admin";
$("project").onchange = (e) => {
  if (e.target.value === "__manage") {
    $("project").value = project ?? "";
    openCities();
    return;
  }
  location.hash = e.target.value;
  location.reload();
};
const node = (id) => net.nodes.find((n) => n.id === id);
const cable = (id) => net.cables.find((c) => c.id === id);
const terms = {
  ODF: [
    "ODF",
    "Distribuidor óptico de 24 puertos. Conecta el cable de la central con la troncal.",
  ],
  Roseta: [
    "Roseta óptica",
    "Punto de conexión entre la acometida y el patch cord de la ONU.",
  ],
  Camara: [
    "Cámara",
    "Acceso a ductos subterráneos. Para registrar un empalme, ubica una mufa en la cámara.",
  ],
  OLT: ["OLT", "Equipo de la central desde donde sale la señal óptica."],
  Manga: ["Mufa", "Caja de empalme que protege las fusiones entre cables."],
  NAP: [
    "Caja NAP",
    "Caja de distribución del poste o fachada. De aquí sale la acometida hacia el cliente.",
  ],
  Poste: ["Poste", "Soporte para los cables, las mufas y las cajas NAP."],
  ONU: ["ONU/ONT", "Equipo de fibra instalado donde el cliente."],
};
function visibleName(x) {
  if (project !== "local") {
    if (x.id === "m" && x.name === "Manga 01") return "Mufa 01";
    if (x.id === "n" && x.name === "NAP 01") return "Caja NAP 01";
  }
  return x.name;
}
const name = (id) => esc(visibleName(node(id) || cable(id)));
const length = (c) =>
  Math.round(
    c.points.slice(1).reduce((v, p, i) => v + map.distance(p, c.points[i]), 0),
  );
const fit = () => {
  if (!net) return;
  const points = [
    ...net.nodes.filter(inFolder).map((n) => n.pos),
    ...net.cables.filter(inFolder).flatMap((c) => c.points),
    ...(net.regions || []).filter(inFolder).flatMap((r) => r.points),
  ];
  if (points.length) map.fitBounds(points, { padding: [55, 85], maxZoom: 17 });
};
import { cutImpact } from "./model.mjs";
import {importFile,kml,csv} from './exchange.mjs'
import { types, inside, regionalCable, simple } from "./planning.mjs";
let folderId = null,
  regionDraft = null;
const hiddenLayers = new Set();
let simulation = null;
// New subscriber waiting for its position on the map: { box, port, client }.
let pendingClient = null;
function reset(id, tool = "browse") {
  if (busy) return;
  regionDraft = null;
  simulation = null;
  selected = id;
  mode = tool;
  start = null;
  via = [];
  route = null;
  render();
}
function lock(value) {
  busy = value;
  $("project").disabled = value;
  $("undo").disabled = value || !previous.length;
}
async function save(change, id, undo = false) {
  if (busy) return;
  if (!editable) {
    alert("Tu usuario es de solo lectura.");
    return;
  }
  lock(true);
  try {
    const next = undo ? previous.at(-1) : structuredClone(net);
    if (!undo) change(next);
    validate(next);
    $("status").textContent = "Guardando…";
    const res = await fetch("/api/" + project, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ network: next, version }),
    });
    if (res.status === 401) {
      alert("Tu sesión terminó. Vuelve a entrar.");
      location.reload();
      return;
    }
    if (res.status === 404) {
      $("status").textContent = "Ya no tienes acceso a esta ciudad. Recarga la página.";
      return;
    }
    const data = await res.json();
    if (!res.ok) throw Error(data);
    if (undo) previous.pop();
    else previous = [...previous.slice(-19), net];
    net = next;
    version = data.version;
    $("status").textContent = "Guardado · v" + version + (me.local ? "" : " · " + me.name);
    return true
  } catch (e) {
    $("status").textContent = "Sin cambios";
    alert(e.message);
  } finally {
    lock(false);
    reset(id);
  }
}
$("undo").onclick = () => save(null, null, true);
$("fit").onclick = fit;
for (const tool of ["place", "wire", "browse"])
  $(tool).onclick = () => reset(null, tool);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !document.querySelector("dialog[open]") && net)
    reset();
});
function create(pos, end) {
  const wire = !!end,
    dialog = document.querySelector("dialog");
  dialog.onclose = () => $("newFields").replaceChildren();
  $("title").textContent = wire ? "Nuevo cable" : "Nuevo nodo";
  $("name").value = "";
  $("what").textContent = wire ? "Cantidad de hilos" : "Tipo de nodo";
  $("kind").replaceChildren(
    ...(wire ? sizes : kinds).map((x) => new Option(wire ? x : terms[x][0], x)),
  );
  $("kind").onchange = () => {
    $("kindHelp").textContent = wire
      ? "Para la acometida (cable drop) de un cliente suele usarse un hilo."
      : terms[$("kind").value][1];
    if (wire && $("tube")) structure(+$("kind").value, {});
  };
  $("kind").onchange();
  $("newFields").innerHTML =
    folderField(folderId) +
    (wire
      ? cableFields({ points: [node(start).pos, ...via, node(end).pos] })
      : "");
  if (wire) {
    pricePreview({ points: [node(start).pos, ...via, node(end).pos] });
    structure(+$("kind").value, {});
  }
  dialog.showModal();
  $("cancel").onclick = () => dialog.close();
  $("edit").onsubmit = (e) => {
    e.preventDefault();
    const id = crypto.randomUUID(),
      name = $("name").value.trim(),
      type = $("kind").value;
    const folder = $("assetFolder").value || null,
      props = wire ? readCable() : {};
    dialog.close();
    save(
      (n) =>
        wire
          ? n.cables.push({
              id,
              folder,
              ...props,
              name,
              count: +type,
              a: start,
              b: end,
              points: [node(start).pos, ...via, node(end).pos],
            })
          : n.nodes.push({ id, name, kind: type, pos, folder }),
      id,
    );
  };
}
map.on("click", (e) => {
  if (busy || !net) return;
  const pos = [e.latlng.lat, e.latlng.lng];
  if(mode==="measure"){via.push(pos);render();return}
  if (regionDraft) {
    if (regionDraft.points.length >= 300) {
      $("hint").textContent = "Máximo 300 vértices por región";
      return;
    }
    regionDraft.points.push(pos);
    render();
    return;
  }
  if (mode === "client") placeClient(pos);
  else if (mode === "place") create(pos);
  else if (start) {
    via.push(pos);
    render();
  } else if (mode === "browse") reset();
});
function pick(id) {
  if (busy) return;
  if(mode==="measure"&&node(id)){via.push(node(id).pos);render();return}
  if (mode === "wire" && node(id)) {
    if (!start) {
      start = id;
      render();
    } else if (id !== start) create(null, id);
  } else if (mode === "browse") {
    // Selecting an element shows its sheet, so bring the panel back if it was hidden.
    if (!panelOpen()) setPanel(true);
    reset(id);
  }
}
function inventory() {
  return (
    '<small>PROYECTO COMPLETO</small><h2>Inventario de red</h2><div class="stats d-flex justify-content-around text-center">' +
    [
      [net.nodes, "Nodos"],
      [net.cables, "Cables"],
      [net.splices, "Fusiones"],
      [net.nodes.filter((n) => n.client), "Clientes"],
    ]
      .map(([a, t]) => "<div><b>" + a.length + "</b>" + t + "</div>")
      .join("") +
    '</div><input class="form-control form-control-sm" id="search" placeholder="Buscar en la red…" aria-label="Buscar"><div id="items" class="list-group list-group-flush">' +
    [...net.nodes, ...net.cables]
      .filter(inFolder)
      .map(
        (x) =>
          '<button class="item list-group-item list-group-item-action" data-id="' +
          x.id +
          '" data-search="' +
          esc(
            [visibleName(x), ...Object.values(x.client ?? {})].join(" ").toLowerCase(),
          ).replaceAll('"', "&quot;") +
          '">' +
          icon(x.kind ? icons[kinds.indexOf(x.kind)] : "waypoints") +
          "<span>" +
          name(x.id) +
          (x.client && x.client.name !== x.name ? " · " + esc(x.client.name) : "") +
          "</span><em>" +
          (x.kind ? (x.client ? "Cliente" : terms[x.kind][0]) : x.count + " FO") +
          "</em></button>",
      )
      .join("") +
    "</div>" +
    (!net.nodes.length
      ? "<p>Elige Nodo y pulsa sobre el mapa para empezar.</p>"
      : "")
  );
}
function detail(x) {
  let html =
    '<button class="btn btn-outline-secondary btn-sm" id="back">' +
    icon("arrow-left") +
    "Inventario</button><h2>" +
    name(x.id) +
    "</h2>";
  if (x.kind) {
    const all = ends(net, x.id),
      used = unavailable(net),
      free = all.filter((a) => !used.has(a.key));
    html +=
      "<p>" +
      terms[x.kind][0] +
      " · " +
      free.length +
      " extremos libres</p><p>" +
      terms[x.kind][1] +
      "</p>";
    const options = (arr) =>
      arr
        .map(
          (a) => '<option value="' + a.key + '">' + esc(a.label) + "</option>",
        )
        .join("");
    if (all.length)
      html +=
        '<h3>Trazar desde este nodo</h3><select class="form-select form-select-sm" id="origin">' +
        options(all) +
        '</select><button class="primary btn btn-success btn-sm" id="trace">Trazar hilo</button>';
    if (
      new Set(free.map((a) => a.cable)).size > 1 &&
      ["Manga", "NAP"].includes(x.kind)
    ) {
      html +=
        '<h3>Nueva fusión</h3><select class="form-select form-select-sm" id="one">' +
        options(free) +
        '</select><select class="form-select form-select-sm" id="two"></select><button class="btn btn-outline-secondary btn-sm" id="join">Fusionar</button>';
    }
    net.splices.forEach(([a, b], i) => {
      const f = all.find((t) => t.key === a);
      if (f)
        html +=
          "<p>" +
          esc(f.label) +
          " ↔ " +
          esc(all.find((t) => t.key === b).label) +
          '</p><button data-remove="' +
          i +
          '">Separar</button>';
    });
  } else
    html +=
      "<p>" +
      x.count +
      " hilos · " +
      length(x) +
      " m aprox.</p><h3>Extremos</h3>" +
      [x.a, x.b]
        .map(
          (id) =>
            '<button class="item list-group-item list-group-item-action" data-id="' +
            id +
            '">' +
            name(id) +
            "</button>",
        )
        .join("");
  if (route)
    html +=
      '<h3>Recorrido físico</h3><div class="path">' +
      name(x.id) +
      route.steps
        .map(
          (s) =>
            '<div class="twig" style="margin-left:' +
            Math.min(60, s.depth * 14) +
            'px"><p>' +
            (s.port === null
              ? ""
              : s.port
                ? "P" + s.port + " · "
                : "Entrada · ") +
            name(s.id) +
            " · H" +
            s.i +
            "</p>" +
            name(s.to) +
            (s.adapter ? " · Puerto " + s.adapter : "") +
            (s.idx > 0 ? " · P" + s.idx : "") +
            "</div>",
        )
        .join("") +
      (route.cycle ? " · Ciclo" : "") +
      "</div>";
  if (
    !net.cables.some((c) => [c.a, c.b].includes(x.id)) &&
    ![...occupied(net)].some((k) => k.split(":")[0] === x.id)
  )
    html += '<hr><button id="remove">Eliminar</button>';
  return html;
}
function render() {
  if(!net)return
  $("ruler").classList.toggle("primary",mode==="measure")
  if (folderId && !net.folders?.some((f) => f.id === folderId)) folderId = null;
  $("undo").disabled = busy || !!simulation || !previous.length;
  layer.clearLayers();
  for (const t of ["browse", "place", "wire", "region"])
    $(t).classList.toggle("primary", mode === t);
  $("hint").textContent =
    mode === "client"
      ? "Pulsa el mapa donde está el cliente · Esc para cancelar"
      : mode === "place"
      ? "Pulsa el mapa para colocar el nodo"
      : mode === "wire"
        ? start
          ? "Añade vértices o elige el nodo final"
          : "Selecciona el nodo inicial"
        : route
          ? "Ruta resaltada en naranja"
          : "";
  const highlighted = new Set(route?.steps.map((s) => s.id) ?? [selected]);
  drawRegions();
  if (simulation)
    $("hint").textContent =
      "Corte simulado · " + simulation.lost.size + " ONU afectadas";
  for (const c of [...net.cables].sort(
    (a, b) => Number(highlighted.has(a.id)) - Number(highlighted.has(b.id)),
  )) {
    const hot = highlighted.has(c.id);
    if (!hot && !simulation && !inFolder(c)) continue;
    if (!hot && !simulation && hiddenLayers.has("cables")) continue;
    const cut = simulation && hot;
    L.polyline(c.points, {
      color: "white",
      weight: hot ? 11 : 7,
      interactive: false,
    }).addTo(layer);
    L.polyline(c.points, {
      color: cut ? "#dc153d" : hot ? "#fa5900" : c.color || "#1763d5",
      weight: hot ? 7 : 4,
      className: hot ? "route-line" : "network-line",
      dashArray: cut ? "11 8" : route && !hot ? "5 6" : null,
      interactive: mode === "browse",
      bubblingMouseEvents: false,
    })
      .addTo(layer)
      .on("click", () => pick(c.id))
      .bindTooltip(name(c.id) + " · " + c.count + " FO");
  }
  if (start)
    L.polyline([node(start).pos, ...via], {
      dashArray: "6 6",
      interactive: false,
    }).addTo(layer);
  for (const n of net.nodes) {
    if (
      !simulation &&
      mode !== "wire" &&
      n.id !== selected &&
      (hiddenLayers.has(n.kind) || !inFolder(n)) &&
      !route?.steps.some((s) => s.from === n.id || s.to === n.id)
    )
      continue;
    const lost = simulation?.lost.has(n.id);
    const i = kinds.indexOf(n.kind);
    const load = n.kind === "NAP" && !hiddenLayers.has("occupancy") ? usage(n) : null;
    L.marker(n.pos, {
      interactive: !regionDraft,
      draggable: selected === n.id && mode === "browse",
      title: visibleName(n),
      icon: L.divIcon({
        className:
          "pin " +
          (lost
            ? "affected"
            : selected === n.id || start === n.id
              ? "active"
              : ""),
        iconSize: [34, 34],
        html:
          '<div style="background:' +
          colors[i] +
          '">' +
          icon(lost ? "unplug" : icons[i]) +
          "</div>" +
          (load
            ? '<b class="load ' + load.level + '">' + load.free + "</b>"
            : ""),
      }),
    })
      .addTo(layer)
      .bindTooltip(name(n.id) + (load ? " · " + load.free + " de " + load.outputs + " libres" : "") + (n.client && n.client.name !== n.name ? " · " + esc(n.client.name) : ""), {
        permanent:
          lost ||
          (!hiddenLayers.has("labels") &&
            map.getZoom() >= 15 &&
            net.nodes.length < 30),
        direction: "top",
        offset: [0, -17],
      })
      .on("click", () => pick(n.id))
      .on("dragend", (e) => {
        const { lat, lng } = e.target.getLatLng();
        save((d) => {
          const pos = [lat, lng];
          d.nodes.find((v) => v.id === n.id).pos = pos;
          for (const c of d.cables) {
            if (c.a === n.id) c.points[0] = pos;
            if (c.b === n.id) c.points[c.points.length - 1] = pos;
          }
        }, n.id);
      });
  }
  const x = node(selected) || cable(selected);
  if(mode==="measure"){measurePanel();return}
  if (regionDraft) {
    regionPanel();
    lucide.createIcons();
    return;
  }
  if (simulation) {
    $("panel").innerHTML =
      "<small>SIMULACIÓN DE CORTE</small><h2>" +
      name(x.id) +
      '</h2><button id="exitCut">Finalizar simulación</button><div class="impact alert alert-danger" role="status"><b>' +
      simulation.lost.size +
      " ONU sin ruta por el corte</b><p>" +
      simulation.retained +
      " conservan ruta · " +
      simulation.unlinked +
      " ya estaban sin ruta</p></div><p>Estimación según las conexiones registradas. No se modificó la red.</p>" +
      [...simulation.lost]
        .map(
          (id) =>
            '<button class="item list-group-item list-group-item-action" data-focus="' +
            id +
            '">' +
            icon("unplug") +
            name(id) +
            (node(id).client ? " · " + esc(node(id).client.name) : "") +
            "</button>",
        )
        .join("");
    $("exitCut").onclick = () => reset(x.id);
    document
      .querySelectorAll("[data-focus]")
      .forEach(
        (b) => (b.onclick = () => map.setView(node(b.dataset.focus).pos, 18)),
      );
    lucide.createIcons();
    return;
  }
  $("panel").innerHTML = x ? detail(x) : inventory();
  enhance(x);
  optical(x);
  if (!x && mode === "browse") layerMenu();
  if (!x && mode === "browse") organize();
  if (start && mode === "wire") {
    $("panel").insertAdjacentHTML(
      "afterbegin",
      '<div class="planning"><b>' +
        (via.length + 1) +
        " puntos · " +
        length({ points: [node(start).pos, ...via] }) +
        ' m</b><button id="popVertex">Borrar último punto</button></div>',
    );
    $("popVertex").onclick = () => {
      if (via.length) via.pop();
      else start = null;
      render();
    };
  }
  if (x) assetEditor(x);
  if (x && !x.kind) {
    $("rename").insertAdjacentHTML(
      "afterend",
      '<button class="btn btn-outline-secondary btn-sm" id="cut">Simular corte</button>',
    );
    $("cut").onclick = () => {
      if (busy) return;
      simulation = cutImpact(net, x.id);
      render();
      map.fitBounds(
        [...x.points, ...[...simulation.lost].map((id) => node(id).pos)],
        { padding: [48, 90], maxZoom: 17 },
      );
    };
  }
  lucide.createIcons();
  if ($("search"))
    $("search").oninput = (e) =>
      document
        .querySelectorAll(".item")
        .forEach(
          (b) =>
            (b.hidden = !(b.dataset.search ?? b.textContent.toLowerCase()).includes(
              e.target.value.toLowerCase(),
            )),
        );
  document.querySelectorAll("[data-id]").forEach(
    (b) =>
      (b.onclick = () => {
        const id = b.dataset.id;
        pick(id);
        if (node(id)) map.panTo(node(id).pos);
        else map.fitBounds(cable(id).points, { padding: [60, 80] });
      }),
  );
  if (!x) return;
  $("back").onclick = () => reset();
  if ($("trace")) {
    if (route) $("origin").value = route.key;
    $("trace").onclick = () => {
      const key = $("origin").value;
      route = { key, ...trace(net, key) };
      render();
      map.fitBounds(
        route.steps.flatMap((s) => cable(s.id).points),
        { padding: [55, 85], maxZoom: 17 },
      );
    };
  }
  if ($("join")) {
    $("one").onchange = () => {
      $("two").replaceChildren(
        ...Array.from($("one").options)
          .filter((o) => o.value.split(":")[0] !== $("one").value.split(":")[0])
          .map((o) => o.cloneNode(true)),
      );
    };
    $("one").onchange();
    $("join").onclick = () =>
      save((n) => n.splices.push([$("one").value, $("two").value]), selected);
  }
  document
    .querySelectorAll("[data-remove]")
    .forEach(
      (b) =>
        (b.onclick = () =>
          save((n) => n.splices.splice(+b.dataset.remove, 1), selected)),
    );
  if ($("remove"))
    $("remove").onclick = () => {
      if (confirm("¿Eliminar " + visibleName(x) + "?"))
        save((n) => {
          const k = x.kind ? "nodes" : "cables";
          n[k] = n[k].filter((y) => y.id !== x.id);
        });
    };
}
if (!project) {
  $("status").textContent = citiesFailed ? "Error de carga" : "Sin ciudades";
  $("panel").innerHTML = citiesFailed
    ? "No se pudo cargar la lista de ciudades. Recarga la página."
    : me.role === "admin"
      ? '<p>Aún no hay ciudades</p><button class="btn btn-success btn-sm" id="createCity">Crear ciudad</button>'
      : "<p>Aún no tienes ciudades asignadas. Pídele acceso al administrador.</p>";
  if ($("createCity")) $("createCity").onclick = openCities;
} else
try {
  const res = await fetch("/api/" + project);
  if (!res.ok) throw Error();
  const data = await res.json();
  net = data.network;
  version = data.version;
  $("status").textContent =
    "Guardado · v" + version + (data.author ? " · " + data.author : "") + (editable ? "" : " · Solo lectura");
  const center = cities.find((c) => c.id === project)?.center;
  if (center && !net.nodes.length && !net.cables.length) map.setView(center, 14);
  else fit();
  render();
  if (picked.denied) {
    const notice = "No tienes acceso a esa ciudad";
    $("hint").textContent = notice;
    setTimeout(() => {
      if ($("hint").textContent === notice) $("hint").textContent = "";
    }, 4000);
  }
} catch (e) {
  console.error(e);
  $("status").textContent = "Error de carga";
  $("panel").textContent = "No se pudo cargar la red. Recarga la página.";
}
// The network is drawn (or failed): fade the loading skeleton out.
{
  // Freeze its current opacity (it may still be waiting to appear) and fade from there.
  const sk = $("skeleton");
  sk.style.opacity = getComputedStyle(sk).opacity;
  sk.style.animation = "none";
  sk.style.pointerEvents = "none";
  sk.offsetWidth;
  sk.style.opacity = "0";
  setTimeout(() => sk.remove(), 300);
}
// Colors and tube of a fiber end key such as "t:5:a".
const fiberOf = (key) => {
  const [id, i] = key.split(":");
  return strand(net, cable(id), +i);
};
function enhance(x) {
  if (!x) {
    $("panel").insertAdjacentHTML(
      "beforeend",
      "<hr><h3>Metraje de la red</h3><p>" +
        net.cables.reduce((s, c) => s + length(c), 0) +
        " m de trazado · " +
        net.cables.reduce((s, c) => s + installed(c, 0), 0) +
        ' m de reserva</p><button class="btn btn-outline-secondary btn-sm" id="geo">Descargar GeoJSON</button>',
    );
    $("geo").onclick = () => {
      const features = [...net.nodes, ...net.cables].map(
        ({ pos, points, ...properties }) => ({
          type: "Feature",
          properties,
          geometry: pos
            ? { type: "Point", coordinates: [...pos].reverse() }
            : {
                type: "LineString",
                coordinates: points.map(([a, b]) => [b, a]),
              },
        }),
      );
      const a = document.createElement("a");
      for (const { points, ...properties } of net.regions || [])
        features.push({
          type: "Feature",
          properties,
          geometry: {
            type: "Polygon",
            coordinates: [
              [...points, points[0]].map(([lat, lng]) => [lng, lat]),
            ],
          },
        });
      a.href = URL.createObjectURL(
        new Blob([JSON.stringify({ type: "FeatureCollection", features })], {
          type: "application/geo+json",
        }),
      );
      a.download = project + ".geojson";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    };
    return;
  }
  const attached = net.cables.filter((c) => [c.a, c.b].includes(x.id));
  const show = ["Manga", "NAP"].includes(x.kind) && attached.length > 1;
  $("panel")
    .querySelector("h2")
    .insertAdjacentHTML(
      "afterend",
      '<div class="tools d-flex flex-wrap gap-2"><button class="btn btn-outline-secondary btn-sm" id="rename">Renombrar</button>' +
        (show
          ? '<button class="primary btn btn-success btn-sm" id="tray">Abrir bandeja</button>'
          : "") +
        "</div><p>" +
        (x.kind
          ? "Arrastra el nodo para moverlo con sus cables."
          : "Arrastra un punto para ajustar el recorrido. Pulsa un vértice interior para quitarlo.") +
        "</p>",
    );
  $("rename").onclick = () => {
    const val = prompt("Nombre", visibleName(x))?.trim();
    if (val && val !== x.name)
      save(
        (d) =>
          ([...d.nodes, ...d.cables].find((v) => v.id === x.id).name = val),
        x.id,
      );
  };
  if (show)
    $("tray").onclick = () => {
      if (!busy) tray(x, attached);
    };
  if (["ODF", "Roseta"].includes(x.kind)) adapterPanel(x);
  if (x.kind) return;
  $("panel")
    .querySelector(".tools")
    .insertAdjacentHTML(
      "afterend",
      '<form id="reserve" class="split"><small>RESERVA DE CABLE</small>' +
        ["a", "b"]
          .map(
            (k) =>
              "<label>" +
              name(x[k]) +
              ' (m)<input class="form-control form-control-sm" required type="number" min="0" max="100000" step="1" id="slack' +
              k +
              '" value="' +
              (x[k === "a" ? "slackA" : "slackB"] ?? 0) +
              '"></label>',
          )
          .join("") +
        "<p>" +
        length(x) +
        ' m de trazado · <b id="total"></b> con reserva</p><button>Guardar reserva</button></form>',
    );
  const values = () => ({
    slackA: $("slacka").valueAsNumber,
    slackB: $("slackb").valueAsNumber,
  });
  $("reserve").oninput = () => {
    $("total").textContent = $("reserve").checkValidity()
      ? installed(values(), length(x)) + " m"
      : "—";
  };
  $("reserve").oninput();
  $("reserve").onsubmit = (e) => {
    e.preventDefault();
    save(
      (d) =>
        Object.assign(
          d.cables.find((c) => c.id === x.id),
          values(),
        ),
      x.id,
    );
  };
  const used = occupied(net),
    size = x.tube ?? defaultTube(x.count),
    tubes = [];
  for (let i = 1; i <= x.count; i++) {
    const f = strand(net, x, i),
      mark = x.marks?.[i],
      status = (s) => (used.has(x.id + ":" + i + ":" + s) ? "●" : "○");
    (tubes[f.tube - 1] ??= { f, rows: [], free: 0 }).rows.push(
      '<button class="strand" data-fiber="' +
        i +
        '"><i style="background:' +
        f.color +
        '"></i>H' +
        i +
        " " +
        f.name +
        (mark
          ? '<b class="mark ' + mark.state + '">' + fiberStates[mark.state] + "</b>"
          : "") +
        "<span>" +
        status("a") +
        "　" +
        status("b") +
        "</span></button>",
    );
    if (!mark && status("a") + status("b") === "○○") tubes[f.tube - 1].free++;
  }
  $("panel").insertAdjacentHTML(
    "beforeend",
    "<h3>Tubos e hilos · extremos A y B</h3><p>" +
      tubes.length +
      (tubes.length === 1 ? " tubo de " : " tubos de ") +
      size +
      " · " +
      esc(palette(net, x.palette).name) +
      "</p><p>● Conectado　○ Sin conexión · Pulsa un hilo para ver su recorrido, estado e historial.</p>" +
      tubes
        .map(
          ({ f, rows, free }) =>
            '<details class="tube" ' +
            (tubes.length <= 2 ? "open" : "") +
            '><summary><i style="background:' +
            f.tubeColor +
            '"></i>Tubo ' +
            f.tube +
            " · " +
            f.tubeName +
            "<span>" +
            free +
            " libres</span></summary>" +
            rows.join("") +
            "</details>",
        )
        .join(""),
  );
  document
    .querySelectorAll("[data-fiber]")
    .forEach((b) => (b.onclick = () => fiberDialog(x, +b.dataset.fiber)));
  const handle = (pos, i, insert) => {
    const m = L.marker(pos, {
      draggable: true,
      icon: L.divIcon({
        className: insert ? "handle mid" : "handle",
        iconSize: [15, 15],
      }),
    }).addTo(layer);
    m.on("dragend", () => {
      const { lat, lng } = m.getLatLng();
      save(
        (d) =>
          d.cables
            .find((c) => c.id === x.id)
            .points.splice(i, insert ? 0 : 1, [lat, lng]),
        x.id,
      );
    });
    if (!insert)
      m.on("click", () => {
        if (confirm("¿Quitar vértice?"))
          save(
            (d) => d.cables.find((c) => c.id === x.id).points.splice(i, 1),
            x.id,
          );
      });
  };
  x.points.forEach((p, i) => {
    if (i > 0 && i < x.points.length - 1) handle(p, i, false);
    if (i)
      handle(
        p.map((v, k) => (v + x.points[i - 1][k]) / 2),
        i,
        true,
      );
  });
}
function tray(x, cables) {
  const dlg = document.createElement("dialog");
  dlg.className = "tray";
  document.body.append(dlg);
  dlg.innerHTML =
    "<small>EMPALMES / " +
    terms[x.kind][0] +
    "</small><h2>" +
    name(x.id) +
    '</h2><div class="tools d-flex flex-wrap gap-2"><select class="form-select form-select-sm" aria-label="Cable izquierdo" id="left"></select><select class="form-select form-select-sm" aria-label="Cable derecho" id="right"></select></div><p>Selecciona un hilo libre de cada lado para unirlos. Pulsa un hilo conectado para separarlo.</p><div class="board"><div id="rows"></div></div><p id="summary" aria-live="polite"></p><div class="tools d-flex flex-wrap gap-2"><button class="btn btn-outline-secondary btn-sm" id="batch">Unir iguales libres</button><button class="btn btn-outline-secondary btn-sm" id="closeTray">Cancelar</button><button class="primary btn btn-success btn-sm" id="commit">Guardar cambios</button></div>';
  let draft = structuredClone(net.splices),
    active = null;
  const blocked = new Set(
    [...unavailable(net)].filter((k) => !occupied(net).has(k)),
  );
  const all = ends(net, x.id);
  const options = (arr) =>
    arr.map((c) => new Option(c.name + " · " + c.count + " FO", c.id));
  $("left").replaceChildren(...options(cables));
  $("left").onchange = () => {
    $("right").replaceChildren(
      ...options(cables.filter((c) => c.id !== $("left").value)),
    );
    active = null;
    draw();
  };
  $("right").onchange = () => {
    active = null;
    draw();
  };
  function draw() {
    const [a, b] = ["left", "right"].map((id) =>
      all.filter((v) => v.cable === $(id).value),
    );
    const links = new Map(
      draft.flatMap(([u, v]) => [
        [u, v],
        [v, u],
      ]),
    );
    const rows = $("rows");
    const height = Math.max(a.length, b.length) * 50;
    rows.style.height = height + "px";
    rows.innerHTML = "";
    const paths = [];
    for (const side of [a, b])
      side.forEach(({ key }, j) => {
        const other = links.get(key),
          f = fiberOf(key),
          mark = cable(key.split(":")[0]).marks?.[f.i],
          btn = document.createElement("button");
        const port = x.ports?.indexOf(key) ?? -1;
        const dest =
          port >= 0
            ? port
              ? "Puerto " + port
              : "Entrada"
            : other
              ? all.find((o) => o.key === other).label
              : mark
                ? fiberStates[mark.state]
                : "Libre";
        btn.disabled = port >= 0 || !!mark;
        btn.style.top = j * 50 + 3 + "px";
        btn.className = side === a ? "l" : "r";
        btn.dataset.key = key;
        btn.title = dest;
        btn.setAttribute("aria-pressed", String(key === active));
        btn.innerHTML =
          '<i style="background:' +
          f.color +
          '"></i><span>' +
          f.label +
          "<em>" +
          esc(dest) +
          "</em></span>";
        btn.onclick = () => {
          if (other) {
            if (confirm("¿Separar " + f.label + " de " + dest + "?"))
              draft = draft.filter((p) => !p.includes(key));
            active = null;
          } else if (active === key) active = null;
          else if (!active || active.split(":")[0] === key.split(":")[0])
            active = key;
          else {
            draft.push([active, key]);
            active = null;
          }
          draw();
        };
        rows.append(btn);
        if (side === a && other) {
          const k = b.findIndex((t) => t.key === other);
          if (k >= 0)
            paths.push(
              '<path d="M0 ' +
                (j * 50 + 25) +
                " C50 " +
                (j * 50 + 25) +
                " 50 " +
                (k * 50 + 25) +
                " 100 " +
                (k * 50 + 25) +
                '" stroke="' +
                f.color +
                '" vector-effect="non-scaling-stroke"/>',
            );
        }
      });
    rows.insertAdjacentHTML(
      "beforeend",
      '<svg viewBox="0 0 100 ' +
        height +
        '" preserveAspectRatio="none">' +
        paths.join("") +
        "</svg>",
    );
    $("summary").textContent =
      paths.length +
      " fusiones entre estos cables · " +
      [...a, ...b].filter(
        (t) => !links.has(t.key) && !x.ports?.includes(t.key) && !blocked.has(t.key),
      ).length +
      " extremos libres" +
      (active ? " · Elige el otro extremo" : "");
    $("commit").disabled =
      JSON.stringify(draft) === JSON.stringify(net.splices);
    $("batch").onclick = () => {
      a.forEach(({ key }, i) => {
        if (
          b[i] &&
          !blocked.has(key) &&
          !blocked.has(b[i].key) &&
          !x.ports?.includes(key) &&
          !x.ports?.includes(b[i].key) &&
          !links.has(key) &&
          !links.has(b[i].key)
        )
          draft.push([key, b[i].key]);
      });
      active = null;
      draw();
    };
  }
  $("closeTray").onclick = () => dlg.close();
  $("commit").onclick = () => {
    dlg.close();
    save((d) => (d.splices = draft), x.id);
  };
  dlg.onclose = () => dlg.remove();
  $("left").onchange();
  dlg.showModal();
}
function optical(x) {
  if (x?.kind === "ONU") {
    $("panel")
      .querySelector(".tools")
      .insertAdjacentHTML(
        "afterend",
        '<button id="power" class="primary btn btn-success btn-sm">Presupuesto óptico</button>',
      );
    $("power").onclick = () => powerPanel(x.id);
    clientCard(x);
  }
  if (!x) {
    const boxes = net.nodes.filter((n) => n.ports);
    const count = boxes.reduce((s, n) => s + n.ports.length - 1, 0);
    const busyPorts = boxes
      .flatMap((n) => n.ports.slice(1))
      .filter(Boolean).length;
    $("search").insertAdjacentHTML(
      "beforebegin",
      '<div class="ponHero"><small>PLANTA EXTERNA</small><h3>' +
        (count
          ? busyPorts + " de " + count + " salidas conectadas"
          : "Trazabilidad de fibra") +
        '</h3><button class="btn btn-outline-secondary btn-sm" id="tree">Árbol óptico →</button><button class="btn btn-outline-secondary btn-sm" id="power">Presupuesto óptico</button><button class="btn btn-outline-secondary btn-sm" id="pickCut">Simular corte</button></div>',
    );
    $("tree").onclick = tree;
    $("power").onclick = () => powerPanel();
    $("pickCut").onclick = () => {
      const d = popup("Simular corte");
      if (!net.cables.length) {
        d.insertAdjacentHTML("beforeend", "<p>Primero dibuja un cable.</p>");
        return;
      }
      d.insertAdjacentHTML(
        "beforeend",
        '<label>Cable<select class="form-select form-select-sm" id="targetCable"></select></label><p>Solo se simula la interrupción. La red se conserva.</p><button id="runCut" class="primary btn btn-success btn-sm">Simular corte</button>',
      );
      $("targetCable").replaceChildren(
        ...net.cables.map(
          (c) => new Option(c.name + " · " + c.count + " FO", c.id),
        ),
      );
      $("runCut").onclick = () => {
        const id = $("targetCable").value;
        d.close();
        reset(id);
        $("cut").click();
      };
    };
    return;
  }
  if (!["NAP", "Manga"].includes(x.kind)) return;
  const tools = $("panel").querySelector(".tools");
  if (!x.ports) {
    tools.insertAdjacentHTML(
      "afterend",
      '<div class="split"><label>Divisor óptico<select class="form-select form-select-sm" id="ratio">' +
        [2, 4, 8, 16, 32, 64]
          .map(
            (n) =>
              '<option value="' +
              n +
              '" ' +
              (n === 8 ? "selected" : "") +
              ">1:" +
              n +
              "</option>",
          )
          .join("") +
        '</select></label><button id="install">Instalar splitter</button></div>',
    );
    $("install").onclick = () =>
      save(
        (d) =>
          (d.nodes.find((n) => n.id === x.id).ports = Array(
            +$("ratio").value + 1,
          ).fill(null)),
        x.id,
      );
    return;
  }
  const p = x.ports,
    all = ends(net, x.id),
    taken = unavailable(net);
  const label = (k) => esc(all.find((t) => t.key === k).label);
  const use = usage(x);
  tools.insertAdjacentHTML(
    "afterend",
    '<div class="split"><small>SPLITTER 1:' +
      (p.length - 1) +
      "</small><h3>" +
      use.connected +
      " ocupados · " +
      (use.reserved ? use.reserved + " reservados · " : "") +
      use.free +
      ' libres</h3><div class="ports">' +
      p
        .map(
          (k, i) =>
            '<button data-port="' +
            i +
            '" class="' +
            (k ? "linked" : x.reserved?.[i] ? "reserved" : "") +
            '" title="' +
            (k
              ? label(k).replaceAll('"', "&quot;")
              : x.reserved?.[i]
                ? ("Reservado " + (x.reserved[i].note ?? "")).trim().replaceAll('"', "&quot;")
                : "Libre") +
            '">' +
            (i ? "P" + i : "Entrada · " + (k ? label(k) : "Sin conectar")) +
            "</button>",
        )
        .join("") +
      '</div><div id="assign"></div>' +
      (x.kind === "NAP" && editable && use.free
        ? '<button class="primary btn btn-success btn-sm" id="newClient">Asignar cliente nuevo</button>'
        : "") +
      (!p.some(Boolean)
        ? '<button id="uninstall">Retirar splitter</button>'
        : "") +
      "</div>",
  );
  if ($("uninstall"))
    $("uninstall").onclick = () =>
      save((d) => {
        const n = d.nodes.find((n) => n.id === x.id);
        delete n.ports;
        delete n.reserved;
      }, x.id);
  if ($("newClient")) $("newClient").onclick = () => clientDialog({ box: x });
  document.querySelectorAll("[data-port]").forEach(
    (btn) =>
      (btn.onclick = () => {
        const i = +btn.dataset.port;
        document
          .querySelectorAll("[data-port]")
          .forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
        if (i && !p[i] && x.reserved?.[i]) {
          $("assign").innerHTML =
            "<p>Salida " +
            i +
            " reservada" +
            (x.reserved[i].note ? ": " + esc(x.reserved[i].note) : "") +
            '</p><button id="release">Liberar puerto</button>';
          $("release").onclick = () =>
            save((d) => {
              const n = d.nodes.find((n) => n.id === x.id);
              delete n.reserved[i];
              if (!Object.keys(n.reserved).length) delete n.reserved;
            }, x.id);
          return;
        }
        $("assign").innerHTML =
          "<label>" +
          (i ? "Salida " + i : "Entrada") +
          '<select class="form-select form-select-sm" id="strand"><option value="">Sin conectar</option>' +
          all
            .filter((t) => !taken.has(t.key) || t.key === p[i])
            .map(
              (t) =>
                '<option value="' + t.key + '">' + esc(t.label) + "</option>",
            )
            .join("") +
          '</select></label><button id="plug">Aplicar</button>' +
          (i && !p[i]
            ? '<label>Nota de la reserva<input class="form-control form-control-sm" id="reserveNote" maxlength="200" placeholder="Opcional"></label><button id="reservePort">Reservar puerto</button>'
            : "");
        $("strand").value = p[i] || "";
        if ($("reservePort"))
          $("reservePort").onclick = () =>
            save((d) => {
              const n = d.nodes.find((n) => n.id === x.id),
                note = $("reserveNote").value.trim();
              (n.reserved ??= {})[i] = note ? { note } : {};
            }, x.id);
        $("plug").onclick = () =>
          save(
            (d) =>
              (d.nodes.find((n) => n.id === x.id).ports[i] =
                $("strand").value || null),
            x.id,
          );
      }),
  );
}
function tree() {
  const roots = net.nodes
    .filter((n) => n.kind === "OLT")
    .flatMap((n) => ends(net, n.id).map((t) => ({ ...t, source: n })));
  const dlg = document.createElement("dialog");
  document.body.append(dlg);
  dlg.className = "tree";
  dlg.innerHTML =
    '<button id="exitTree">Cerrar</button><small>TOPOLOGÍA</small><h2>Árbol óptico</h2>' +
    (roots.length
      ? '<select class="form-select form-select-sm" id="rootFiber" aria-label="Hilo de origen"></select><div id="branches"></div>'
      : "<p>Conecta un cable a una OLT para ver el recorrido.</p>");
  dlg.onclose = () => dlg.remove();
  $("exitTree").onclick = () => dlg.close();
  dlg.showModal();
  if (!roots.length) return;
  $("rootFiber").replaceChildren(
    ...roots.map((r) => new Option(r.source.name + " / " + r.label, r.key)),
  );
  $("rootFiber").onchange = () => {
    const key = $("rootFiber").value,
      result = trace(net, key);
    const onus = new Set(
      result.steps.filter((s) => node(s.to).kind === "ONU").map((s) => s.to),
    );
    const chain = [],
      paths = [];
    $("branches").innerHTML =
      "<h3>" +
      onus.size +
      " ONU alcanzables" +
      (result.cycle ? " · Ciclo detectado" : "") +
      "</h3><p>Selecciona un destino para ver su recorrido en el mapa.</p>" +
      result.steps
        .map((s, i) => {
          chain.length = s.depth;
          chain.push(s);
          paths.push([...chain]);
          return (
            '<button class="limb" data-step="' +
            i +
            '" style="margin-left:' +
            Math.min(72, 18 * s.depth) +
            'px"><b>' +
            (s.port ? "P" + s.port + " · " : "") +
            name(s.to) +
            (s.adapter ? " · Puerto " + s.adapter : "") +
            "</b><span>" +
            name(s.id) +
            " / H" +
            s.i +
            " · " +
            chain.reduce(
              (m, t) => m + installed(cable(t.id), length(cable(t.id))),
              0,
            ) +
            " m con reservas</span></button>"
          );
        })
        .join("");
    dlg.querySelectorAll("[data-step]").forEach(
      (btn) =>
        (btn.onclick = () => {
          const steps = paths[+btn.dataset.step];
          dlg.close();
          selected = steps[0].from;
          mode = "browse";
          start = null;
          via = [];
          route = { key, steps };
          render();
          map.fitBounds(
            steps.flatMap((s) => cable(s.id).points),
            { padding: [55, 85], maxZoom: 17 },
          );
          $("panel")
            .querySelector(".path")
            .scrollIntoView({ block: "nearest" });
        }),
    );
  };
  $("rootFiber").onchange();
}
function adapterPanel(x) {
  const slots = x.adapters ?? Array(x.kind === "ODF" ? 24 : 1).fill(null);
  const all = ends(net, x.id),
    taken = unavailable(net),
    free = all.filter((t) => !taken.has(t.key));
  const label = (k) => esc(all.find((t) => t.key === k).label);
  $("panel")
    .querySelector(".tools")
    .insertAdjacentHTML(
      "afterend",
      '<div class="split"><small>CONEXIONES</small><h3>' +
        slots.filter(Boolean).length +
        " de " +
        slots.length +
        ' puertos ocupados</h3><div class="ports">' +
        slots
          .map(
            (pair, i) =>
              '<button data-slot="' +
              i +
              '" class="' +
              (pair ? "linked" : "") +
              '">P' +
              (i + 1) +
              "</button>",
          )
          .join("") +
        '</div><div id="patch"></div></div>',
    );
  const buttons = [...document.querySelectorAll("[data-slot]")];
  buttons.forEach(
    (btn, i) =>
      (btn.onclick = () => {
        buttons.forEach((b) =>
          b.setAttribute("aria-pressed", String(b === btn)),
        );
        const pair = slots[i];
        const change = (value) =>
          save((d) => {
            const n = d.nodes.find((v) => v.id === x.id);
            n.adapters = slots.slice();
            n.adapters[i] = value;
          }, x.id);
        const ui = $("patch");
        if (pair) {
          ui.innerHTML =
            "<p>" +
            label(pair[0]) +
            " ↔ " +
            label(pair[1]) +
            '</p><button id="detach">Desconectar P' +
            (i + 1) +
            "</button>";
          $("detach").onclick = () => {
            if (confirm("¿Desconectar el puerto " + (i + 1) + "?"))
              change(null);
          };
        } else if (new Set(free.map((t) => t.cable)).size < 2) {
          ui.textContent =
            "Conecta dos cables con hilos libres a este punto para enlazar el puerto.";
        } else {
          ui.innerHTML =
            '<label>Primer extremo<select class="form-select form-select-sm" id="front"></select></label><label>Segundo extremo<select class="form-select form-select-sm" id="rear"></select></label><button id="patchSave">Conectar P' +
            (i + 1) +
            "</button>";
          const options = (arr) => arr.map((t) => new Option(t.label, t.key));
          $("front").replaceChildren(...options(free));
          $("front").onchange = () =>
            $("rear").replaceChildren(
              ...options(
                free.filter((t) => t.cable !== $("front").value.split(":")[0]),
              ),
            );
          $("front").onchange();
          $("patchSave").onclick = () =>
            change([$("front").value, $("rear").value]);
        }
      }),
  );
  buttons[0].click();
}
function layerMenu() {
  const options = [
    ...kinds.map((k) => [k, terms[k][0]]),
    ["cables", "Cables"],
    ["occupancy", "Ocupación de cajas NAP"],
    ["regions", "Regiones"],
    ["labels", "Etiquetas"],
  ];
  $("search").insertAdjacentHTML(
    "beforebegin",
    '<details id="layers"><summary>Capas del mapa · ' +
      (options.length - hiddenLayers.size) +
      "/" +
      options.length +
      "</summary><div>" +
      options
        .map(
          ([key, label]) =>
            '<label><input type="checkbox" data-layer="' +
            key +
            '" ' +
            (hiddenLayers.has(key) ? "" : "checked") +
            ">" +
            label +
            "</label>",
        )
        .join("") +
      '</div><button id="allLayers">Mostrar todo</button></details>',
  );
  function refresh() {
    const scroll = $("panel").scrollTop,
      query = $("search").value;
    render();
    $("layers").open = true;
    $("search").value = query;
    $("search").dispatchEvent(new Event("input"));
    $("panel").scrollTop = scroll;
  }
  $("allLayers").onclick = () => {
    hiddenLayers.clear();
    refresh();
  };
  document.querySelectorAll("[data-layer]").forEach(
    (el) =>
      (el.onchange = () => {
        if (el.checked) hiddenLayers.delete(el.dataset.layer);
        else hiddenLayers.add(el.dataset.layer);
        refresh();
      }),
  );
}
import { budget, subscriberLinks } from "./model.mjs";
function popup(title) {
  const d = document.createElement("dialog");
  d.className = "tree calc";
  d.innerHTML =
    '<button class="dismiss btn btn-sm btn-outline-secondary">Cerrar</button><small>PLANTA EXTERNA</small><h2>' +
    title +
    "</h2>";
  document.body.append(d);
  d.querySelector(".dismiss").onclick = () => d.close();
  d.onclose = () => d.remove();
  d.showModal();
  return d;
}
function powerPanel(id) {
  const d = popup("Presupuesto óptico");
  const clients = net.nodes.filter((n) => n.kind === "ONU");
  if (!clients.length) {
    d.insertAdjacentHTML(
      "beforeend",
      "<p>Agrega una ONU y conecta su ruta a la OLT.</p>",
    );
    return;
  }
  d.insertAdjacentHTML(
    "beforeend",
    '<label>Cliente<select class="form-select form-select-sm" id="subscriber"></select></label><div id="linkChoice"></div><div id="numbers"></div>',
  );
  $("subscriber").replaceChildren(
    ...clients.map((n) => new Option(n.name, n.id)),
  );
  if (id) $("subscriber").value = id;
  const cached = {};
  function show(link) {
    const host = $("numbers");
    const fields = [
      ["tx", "Salida OLT (dBm)", 3, -100],
      ["attenuation", "Fibra (dB/km)", 0.25, 0],
      ["splice", "Por fusión (dB)", 0.1, 0],
      ["connector", "Por par conectado (dB)", 0.3, 0],
      ["extra", "Pares adicionales", 2, 0],
      ...[...new Set(link.ratios)].map((n) => [
        "split" + n,
        "Divisor 1:" + n + " (dB)",
        { 2: 3.7, 4: 7.3, 8: 10.5, 16: 13.8, 32: 17, 64: 20.5 }[n],
        0,
      ]),
      ["min", "Sensibilidad ONU (dBm)", -27, -100],
      ["max", "Máximo ONU (dBm)", -8, -100],
      ["reserve", "Margen deseado (dB)", 3, 0],
    ];
    host.innerHTML =
      "<p>" +
      link.meters +
      " m con reservas · " +
      link.splices +
      " fusiones · " +
      link.adapters +
      " adaptadores · " +
      (link.ratios.map((n) => "1:" + n).join(" + ") || "Sin divisor") +
      '</p><div id="estimate" aria-live="polite"></div><button id="seePath">Ver recorrido en el mapa</button><h3>Parámetros de ejemplo</h3><form id="settings">' +
      fields
        .map(
          ([k, title, value, min]) =>
            "<label>" +
            title +
            '<input class="form-control form-control-sm" name="' +
            k +
            '" required type="number" min="' +
            min +
            '" max="' +
            (k === "extra" ? 1000 : 100) +
            '" step="' +
            (k === "extra" ? 1 : "any") +
            '" value="' +
            (cached[k] ?? value) +
            '"></label>',
        )
        .join("") +
      "</form><p>Estimación OLT → ONU. Ajusta los valores según las fichas de tus equipos y la longitud de onda. Los dos pares adicionales representan los extremos OLT y ONU. Agrega otros pares si no están incluidos en la pérdida del divisor. Los ajustes duran hasta cerrar esta ventana.</p>";
    $("seePath").onclick = () => {
      const source = $("subscriber").value;
      d.close();
      reset(source);
      $("origin").value = link.key;
      $("trace").click();
    };
    const form = $("settings");
    form.onsubmit = (e) => e.preventDefault();
    form.oninput = () => {
      const p = Object.fromEntries(
        [...new FormData(form)].map(([k, v]) => [k, Number(v)]),
      );
      const out = $("estimate");
      if (!form.checkValidity() || p.min >= p.max) {
        out.textContent =
          "Revisa los valores. La sensibilidad debe ser menor que el máximo.";
        return;
      }
      Object.assign(cached, p);
      const r = budget(link, p);
      const num = (v) => v.toFixed(2).replace(".", ",");
      const states = {
        ok: "Dentro del rango",
        tight: "Margen reducido",
        low: "Por debajo de la sensibilidad",
        high: "Supera el máximo de la ONU",
      };
      out.innerHTML =
        '<div class="rx ' +
        r.state +
        '"><b>' +
        num(r.rx) +
        " dBm</b> " +
        states[r.state] +
        "</div><p>Pérdida total <b>" +
        num(r.loss) +
        " dB</b> · Margen sobre sensibilidad <b>" +
        num(r.margin) +
        " dB</b></p><p>Fibra " +
        num(r.fiber) +
        " · Fusiones " +
        num(r.fusion) +
        " · Conexiones " +
        num(r.connections) +
        " · Divisores " +
        num(r.split) +
        " dB</p>";
    };
    form.oninput();
  }
  $("subscriber").onchange = () => {
    const links = subscriberLinks(net, $("subscriber").value, length);
    $("numbers").replaceChildren();
    $("linkChoice").innerHTML = links.length
      ? '<label>Ruta hacia la central<select class="form-select form-select-sm" id="powerPath"></select></label>'
      : "<p>Sin ruta óptica completa hacia una OLT. Revisa fusiones, puertos y sentido de los divisores.</p>";
    if (!links.length) return;
    $("powerPath").replaceChildren(
      ...links.map(
        ({ steps }, i) =>
          new Option(
            node(steps.at(-1).to).name +
              " · " +
              steps.map((s) => cable(s.id).name + " H" + s.i).join(" / "),
            i,
          ),
      ),
    );
    $("powerPath").onchange = () => show(links[+$("powerPath").value]);
    $("powerPath").onchange();
  };
  $("subscriber").onchange();
}

// Planning tools share the same revision and undo history as the optical network.
function folderPath(id) {
  const names = [];
  while (id) {
    const f = net.folders?.find((f) => f.id === id);
    if (!f) break;
    names.unshift(f.name);
    id = f.parent;
  }
  return names.join(" / ");
}
function inFolder(x) {
  if (!folderId) return true;
  let id = x.folder;
  while (id) {
    if (id === folderId) return true;
    id = net.folders?.find((f) => f.id === id)?.parent;
  }
  return false;
}
function folderField(current, id = "assetFolder", root = "Sin carpeta") {
  const folders = (net.folders || [])
    .slice()
    .sort((a, b) => folderPath(a.id).localeCompare(folderPath(b.id), "es"));
  return (
    '<label>Carpeta<select class="form-select form-select-sm" id="' +
    id +
    '"><option value="">' +
    root +
    "</option>" +
    folders
      .map(
        (f) =>
          '<option value="' +
          f.id +
          '" ' +
          (current === f.id ? "selected" : "") +
          ">" +
          esc(folderPath(f.id)) +
          "</option>",
      )
      .join("") +
    "</select></label>"
  );
}
function cop(value) {
  return "$ " + Math.round(value).toLocaleString("es-CO") + " COP";
}
function cableFields(c) {
  return (
    '<div class="specs"><label>Propietario<input class="form-control form-control-sm" id="owner" maxlength="80"></label><label>Fabricante<input class="form-control form-control-sm" id="maker" maxlength="80"></label><label>Tipo de cable<select class="form-select form-select-sm" id="product">' +
    types
      .map(
        (t) =>
          "<option " +
          (t === c.product ? "selected" : "") +
          ">" +
          t +
          "</option>",
      )
      .join("") +
    '</select></label><label>Color<input class="form-control form-control-sm" type="color" id="cableColor" value="' +
    (c.color || "#1763d5") +
    '"></label><label>Precio por metro (COP)<input class="form-control form-control-sm" type="number" min="0" max="100000000" step="0.01" id="price" placeholder="Sin precio"></label><label>Hilos por tubo<select class="form-select form-select-sm" id="tube"></select></label><label>Código de colores<select class="form-select form-select-sm" id="palette"></select></label></div><p id="subtotal"></p>'
  );
}
// Tube layouts depend on the fiber count; keep the current choice when it still fits.
function structure(count, c) {
  const options = tubeSizes(count),
    chosen = +$("tube").value,
    keep = options.includes(chosen)
      ? chosen
      : options.includes(c.tube)
        ? c.tube
        : defaultTube(count);
  $("tube").replaceChildren(
    ...options.map(
      (t) =>
        new Option(
          count / t + (count / t === 1 ? " tubo de " : " tubos de ") + t,
          t,
          false,
          t === keep,
        ),
    ),
  );
  if ($("palette").options.length) return;
  $("palette").replaceChildren(
    ...[tia598, ...(net.palettes || [])].map(
      (p) =>
        new Option(
          p.name,
          p === tia598 ? "" : p.id,
          false,
          (c.palette ?? "") === (p === tia598 ? "" : p.id),
        ),
    ),
  );
}
function pricePreview(c) {
  $("owner").value = c.owner || "";
  $("maker").value = c.maker || "";
  $("price").value = c.price ?? "";
  const meters = installed(c, length(c));
  $("price").oninput = () =>
    ($("subtotal").textContent =
      c.points.length +
      " puntos · " +
      meters +
      " m con reservas · " +
      ($("price").value && $("price").checkValidity()
        ? cop(meters * $("price").valueAsNumber)
        : "Sin precio"));
  $("price").oninput();
}
function readCable() {
  return {
    owner: $("owner").value.trim(),
    maker: $("maker").value.trim(),
    product: $("product").value,
    color: $("cableColor").value,
    price: $("price").value === "" ? null : $("price").valueAsNumber,
    tube: +$("tube").value,
    palette: $("palette").value || undefined,
  };
}
function assetEditor(x) {
  $("rename").insertAdjacentHTML(
    "beforebegin",
    '<button class="btn btn-outline-secondary btn-sm" id="spec">' +
      (x.kind ? "Mover a carpeta" : "Ficha del cable") +
      "</button>",
  );
  $("panel")
    .querySelector(".tools")
    .insertAdjacentHTML(
      "afterend",
      '<p class="assetSummary">' +
        esc(folderPath(x.folder) || "Sin carpeta") +
        (x.kind
          ? ""
          : " · " +
            esc(x.product || "Sin especificar") +
            " · " +
            (x.price == null
              ? "Sin precio"
              : cop(x.price * installed(x, length(x))))) +
        "</p>",
    );
  $("spec").onclick = () => {
    const d = popup(x.kind ? "Mover a carpeta" : "Ficha del cable");
    d.insertAdjacentHTML(
      "beforeend",
      '<form id="assetEdit"><h3>' +
        name(x.id) +
        "</h3>" +
        folderField(x.folder) +
        (x.kind ? "" : cableFields(x)) +
        '<button class="primary btn btn-success btn-sm">Guardar cambios</button></form>',
    );
    if (!x.kind) {
      pricePreview(x);
      structure(x.count, x);
    }
    $("assetEdit").onsubmit = (e) => {
      e.preventDefault();
      const data = {
        folder: $("assetFolder").value || null,
        ...(x.kind ? {} : readCable()),
      };
      d.close();
      save(
        (n) =>
          Object.assign(
            n[x.kind ? "nodes" : "cables"].find((a) => a.id === x.id),
            data,
          ),
        x.id,
      );
    };
  };
}
function folderDialog(current) {
  const d = popup(current ? "Editar carpeta" : "Nueva carpeta");
  d.insertAdjacentHTML(
    "beforeend",
    '<form id="folderForm"><label>Nombre<input class="form-control form-control-sm" id="folderName" required maxlength="48" placeholder="Municipio, barrio o proyecto"></label>' +
      folderField(
        current ? current.parent : folderId,
        "parentFolder",
        "Nivel principal",
      ) +
      '<p id="folderError" role="alert"></p><div class="tools d-flex flex-wrap gap-2"><button class="primary btn btn-success btn-sm">Guardar carpeta</button>' +
      (current
        ? '<button type="button" id="dropFolder">Eliminar carpeta</button>'
        : "") +
      "</div></form>",
  );
  $("folderName").value = current?.name || "";
  if (current) {
    for (const opt of [...$("parentFolder").options])
      if (opt.value && inFolder({ folder: opt.value })) opt.remove();
    $("dropFolder").onclick = () => {
      if (
        !confirm(
          "¿Eliminar solo esta carpeta y trasladar el contenido al nivel superior?",
        )
      )
        return;
      d.close();
      folderId = current.parent || null;
      save((n) => {
        n.folders = n.folders.filter((f) => f.id !== current.id);
        for (const f of n.folders)
          if (f.parent === current.id) f.parent = folderId;
        for (const a of [...n.nodes, ...n.cables, ...(n.regions || [])])
          if (a.folder === current.id) a.folder = folderId;
      });
    };
  }
  $("folderForm").onsubmit = (e) => {
    e.preventDefault();
    const f = {
      name: $("folderName").value.trim(),
      id: current?.id || crypto.randomUUID(),
      parent: $("parentFolder").value || null,
    };
    const folders = [...(net.folders || []).filter((x) => x.id !== f.id), f];
    try {
      validate({ ...net, folders });
    } catch (err) {
      $("folderError").textContent = err.message;
      return;
    }
    d.close();
    save((n) => (n.folders = folders));
  };
}
function organize() {
  const regions = (net.regions || []).filter(inFolder);
  $("search").insertAdjacentHTML(
    "beforebegin",
    '<div class="organize">' +
      folderField(folderId, "scope", "Toda la red") +
      '<div class="tools d-flex flex-wrap gap-2"><button class="btn btn-outline-secondary btn-sm" id="addFolder">+ Carpeta</button><button id="palettes">Códigos de color</button>' +
      (folderId ? '<button class="btn btn-outline-secondary btn-sm" id="editFolder">Editar</button>' : "") +
      '<button class="btn btn-outline-secondary btn-sm" id="addRegion">+ Región</button></div>' +
      regions
        .map(
          (r) =>
            '<button class="item list-group-item list-group-item-action" data-region="' +
            r.id +
            '"><i style="background:' +
            r.color +
            '"></i>' +
            esc(r.name) +
            "</button>",
        )
        .join("") +
      "</div>",
  );
  $("scope").onchange = () => {
    folderId = $("scope").value || null;
    reset();
    fit();
  };
  $("addFolder").onclick = () => folderDialog();
  $("palettes").onclick = () => paletteDialog();
  $("search").insertAdjacentHTML("beforebegin",'<button class="downloadCSV btn btn-outline-success btn-sm" id="inventoryCSV">Descargar inventario y costos · CSV</button>')
  $("inventoryCSV").onclick=()=>reportCSV(net.nodes.filter(inFolder),net.cables.filter(inFolder).map(c=>({c,m:installed(c,length(c))})),project)
  if (folderId)
    $("editFolder").onclick = () =>
      folderDialog(net.folders.find((f) => f.id === folderId));
  $("addRegion").onclick = () => beginRegion();
  document.querySelectorAll("[data-region]").forEach(
    (b) =>
      (b.onclick = () => {
        const r = regions.find((x) => x.id === b.dataset.region);
        map.fitBounds(r.points, { padding: [40, 70], maxZoom: 18 });
        beginRegion(r);
      }),
  );
}
function beginRegion(r) {
  if (!net || busy) return;
  if (document.body.classList.contains("expanded")) $("expand").click();
  reset(null, "region");
  regionDraft = r
    ? structuredClone(r)
    : {
        id: crypto.randomUUID(),
        name: "",
        points: [],
        color: "#16866a",
        folder: folderId,
      };
  render();
  $("panel").scrollTop = 0;
}
$("region").onclick = () => beginRegion();
function drawRegions() {
  for (const r of net.regions || []) {
    if (!inFolder(r) || r.id === regionDraft?.id || hiddenLayers.has("regions"))
      continue;
    L.polygon(r.points, {
      color: r.color,
      weight: 2,
      fillOpacity: 0.12,
      interactive: mode === "browse" && !simulation && !route,
      bubblingMouseEvents: false,
      className: "coverageArea",
    })
      .addTo(layer)
      .on("click", () => beginRegion(r))
      .bindTooltip(esc(r.name), {
        permanent: !hiddenLayers.has("labels"),
        direction: "center",
      });
  }
  if (!regionDraft) return;
  const { points, color } = regionDraft;
  $("hint").textContent =
    "Región · Pulsa para agregar puntos o arrastra los vértices";
  if (points.length > 1)
    L.polygon(points, {
      color,
      weight: 2,
      fillOpacity: 0.2,
      interactive: false,
      dashArray: "6 3",
    }).addTo(layer);
  points.forEach((p, i) => {
    const add = (pos, mid) => {
      const m = L.marker(pos, {
        draggable: true,
        zIndexOffset: 1100,
        icon: L.divIcon({
          className: mid ? "handle mid" : "handle",
          iconSize: [15, 15],
        }),
      }).addTo(layer);
      m.on("dragend", () => {
        const { lat, lng } = m.getLatLng();
        points.splice(mid ? i + 1 : i, mid ? 0 : 1, [lat, lng]);
        render();
      });
      if (!mid)
        m.on("click", () => {
          if (confirm("¿Quitar este vértice?")) {
            points.splice(i, 1);
            render();
          }
        });
    };
    add(p, false);
    if (points.length > 2)
      add(
        p.map((v, k) => (v + points[(i + 1) % points.length][k]) / 2),
        true,
      );
  });
}
function regionPanel() {
  const r = regionDraft,
    poly = r.points,
    existing = net.regions?.some((x) => x.id === r.id);
  const valid = poly.length >= 3 && poly.length <= 300 && simple(poly);
  $("panel").innerHTML =
    "<small>COBERTURA</small><h2>" +
    (existing ? "Editar región" : "Nueva región") +
    '</h2><form id="regionEdit"><label>Nombre<input class="form-control form-control-sm" id="regionName" maxlength="48" required></label>' +
    folderField(r.folder, "regionFolder") +
    '<label>Color<input class="form-control form-control-sm" type="color" id="regionColor" value="' +
    r.color +
    '"></label><p>' +
    poly.length +
    " puntos · " +
    (valid
      ? "Polígono válido"
      : poly.length < 3
        ? "Marca al menos tres puntos"
        : "Revisa cruces, puntos repetidos o el límite de 300 puntos") +
    '</p><div class="tools d-flex flex-wrap gap-2"><button type="button" id="last" ' +
    (!poly.length ? "disabled" : "") +
    '>Borrar último punto</button><button id="cancelRegion" type="button">Cancelar</button></div><button class="primary btn btn-success btn-sm" id="saveRegion" ' +
    (!valid ? "disabled" : "") +
    '>Guardar región</button></form><div id="report"></div>' +
    (existing ? '<hr><button id="removeRegion">Eliminar región</button>' : "");
  $("regionName").value = r.name;
  $("regionName").pattern = ".*\\S.*";
  $("regionName").oninput = (e) => (r.name = e.target.value);
  $("regionFolder").onchange = (e) => (r.folder = e.target.value || null);
  $("regionColor").onchange = (e) => {
    r.color = e.target.value;
    render();
  };
  $("last").onclick = () => {
    poly.pop();
    render();
  };
  $("cancelRegion").onclick = () => reset();
  if (existing)
    $("removeRegion").onclick = () => {
      if (confirm("¿Eliminar el polígono sin tocar los elementos de la red?"))
        save((n) => (n.regions = n.regions.filter((x) => x.id !== r.id)));
    };
  $("regionEdit").onsubmit = (e) => {
    e.preventDefault();
    if (!valid || !r.name.trim()) return;
    r.name = r.name.trim();
    save(
      (n) =>
        (n.regions = [...(n.regions || []).filter((x) => x.id !== r.id), r]),
    );
  };
  if (!valid) return;
  const nodes = net.nodes.filter((n) => inside(n.pos, poly));
  const cables = net.cables
    .map((c) => ({
      c,
      m: regionalCable(c, poly, (a, b) => map.distance(a, b)),
    }))
    .filter((t) => t.m > 0);
  const unknown = cables.filter((t) => t.c.price == null).length;
  $("report").innerHTML =
    '<div class="planning"><small>TODA LA RED EN ESTA ZONA</small><h3>' +
    nodes.length +
    " nodos · " +
    nodes.filter((n) => n.kind === "ONU").length +
    " ONU</h3><p>" +
    cables.length +
    " cables · " +
    cables.reduce((s, t) => s + t.m, 0) +
    " m con reservas</p><b>Subtotal " +
    cop(cables.reduce((s, t) => s + t.m * (t.c.price || 0), 0)) +
    "</b><p>" +
    unknown +
    ' cables sin precio. Solo material dentro de la región.</p></div><button class="btn btn-outline-secondary btn-sm" id="zoneCSV">Descargar informe CSV</button><button class="btn btn-outline-secondary btn-sm" id="bulk">Editar en grupo</button>' +
    cables
      .map(
        ({ c, m }) =>
          "<p>" +
          name(c.id) +
          " · " +
          m +
          " m · " +
          (c.price == null ? "Sin precio" : cop(m * c.price)) +
          "</p>",
      )
      .join("");
  $("zoneCSV").onclick=()=>reportCSV(nodes,cables,'region')
  $("bulk").onclick=()=>bulkPanel(r,nodes,cables)
}

// Geographic exchange, field measurement and reports
function downloadFile(filename,content,type){
 const a=document.createElement('a')
 a.href=URL.createObjectURL(new Blob([content],{type}))
 a.download=filename
 a.click()
 setTimeout(()=>URL.revokeObjectURL(a.href),3000)
}
function reportCSV(nodes,cables,filename){
 const rows=[['Nombre','Tipo','Carpeta','Latitud','Longitud','Hilos','Hilos por tubo','Propietario','Fabricante','Tipo de cable','Metros con reservas','COP por metro','Subtotal COP','Cliente','Dirección','Teléfono','Contrato','Plan']]
 for(const n of nodes)rows.push([visibleName(n),terms[n.kind][0],folderPath(n.folder),...n.pos,...(n.client?['','','','','','','','',n.client.name,n.client.address,n.client.phone,n.client.contract,n.client.plan]:[])])
 for(const {c,m} of cables)rows.push([c.name,'Cable',folderPath(c.folder),'','',c.count,c.tube??defaultTube(c.count),c.owner,c.maker,c.product,m,c.price??'Sin precio',c.price==null?'':Math.round(m*c.price)])
 rows.push(['Subtotal de material','','','','','','','','','',cables.reduce((s,t)=>s+t.m,0),'',Math.round(cables.reduce((s,t)=>s+t.m*(t.c.price??0),0))])
 downloadFile(filename+'-inventario.csv',csv(rows),'text/csv;charset=utf-8')
}
function bulkPanel(region,nodes,cables){
 const saved=net.regions?.find(z=>z.id===region.id)
 if(!saved||JSON.stringify(saved)!==JSON.stringify(region)){
 alert('Guarda la región y vuelve a abrirla antes de editar en grupo.')
 return
 }
 const d=popup('Editar en grupo')
 d.insertAdjacentHTML('beforeend','<p>'+esc(region.name)+' · '+nodes.length+' nodos · '+cables.length+' cables</p><form id="groupEdit"><label>Elementos<select class="form-select form-select-sm" id="groupType"><option value="cables">Cables</option><option value="nodes">Nodos</option>'+kinds.filter(k=>nodes.some(n=>n.kind===k)).map(k=>'<option value="'+k+'">'+terms[k][0]+'</option>').join('')+'</select></label>'+folderField(null,'groupFolder')+'<div id="groupOptions"><label>Propietario<input class="form-control form-control-sm" id="groupOwner" maxlength="80" placeholder="Conservar"></label><label>Precio por metro (COP)<input class="form-control form-control-sm" id="groupPrice" type="number" min="0" max="100000000" step="0.01" placeholder="Conservar"></label><label>Color del cable<input class="form-control form-control-sm" id="groupColor" placeholder="Conservar o escribir #165acb" pattern="#[a-fA-F0-9]{6}"></label><p>Se modificará la ficha completa de cada cable que atraviese la región, incluso fuera de ella.</p></div><p id="groupList"></p><button class="primary btn btn-success btn-sm" id="applyGroup">Aplicar cambios</button></form>')
 $('groupFolder').prepend(new Option('Conservar carpeta','keep',true,true))
 const targets=()=>$('groupType').value==='cables'?cables.map(t=>t.c):nodes.filter(n=>$('groupType').value==='nodes'||n.kind===$('groupType').value)
 $('groupType').onchange=()=>{
 const selected=targets()
 $('groupOptions').hidden=$('groupType').value!=='cables'
 $('groupOptions').querySelectorAll('input').forEach(el=>el.disabled=$('groupOptions').hidden)
 $('applyGroup').disabled=!selected.length
 $('groupList').textContent=selected.length+' elementos · '+selected.map(visibleName).join(', ')
 }
 $('groupType').onchange()
 $('groupEdit').onsubmit=e=>{
 e.preventDefault()
 const ids=new Set(targets().map(t=>t.id)),fields={}
 if($('groupFolder').value!=='keep')fields.folder=$('groupFolder').value||null
 if($('groupType').value==='cables'){
 if($('groupOwner').value.trim())fields.owner=$('groupOwner').value.trim()
 if($('groupPrice').value!=='')fields.price=$('groupPrice').valueAsNumber
 if($('groupColor').value)fields.color=$('groupColor').value
 }
 if(!Object.keys(fields).length){alert('Selecciona al menos un cambio.');return}
 if(!confirm('¿Aplicar estos cambios a '+ids.size+' elementos de '+region.name+'?'))return
 d.close()
 save(n=>{for(const x of [...n.nodes,...n.cables])if(ids.has(x.id))Object.assign(x,fields)})
 }
}
function revealPanel(){
 if(document.body.classList.contains('expanded'))$('expand').click()
 $('panel').scrollTop=0
}
$('ruler').onclick=()=>{revealPanel();reset(null,'measure')}
function measurePanel(){
 $('hint').textContent='Regla · Pulsa el mapa o un nodo para medir'
 const segments=via.slice(1).map((p,i)=>map.distance(via[i],p))
 const meters=v=>v.toLocaleString('es-CO',{maximumFractionDigits:1})+' m'
 if(via.length>1)L.polyline(via,{color:'#962da9',weight:5,dashArray:'8 6',interactive:false}).addTo(layer)
 via.forEach((p,i)=>L.circleMarker(p,{radius:6,color:'#751187',fillColor:'#fff',fillOpacity:1,interactive:false}).addTo(layer).bindTooltip(String(i+1),{permanent:true,direction:'top'}))
 $('panel').innerHTML='<small>MEDICIÓN</small><h2>Regla</h2><div class="planning"><b>'+meters(segments.reduce((a,b)=>a+b,0))+'</b><p>'+via.length+' puntos · Distancia horizontal aproximada</p></div><div class="tools d-flex flex-wrap gap-2"><button class="btn btn-outline-secondary btn-sm" id="less" '+(via.length?'':'disabled')+'>Quitar último</button><button class="btn btn-outline-secondary btn-sm" id="clearMeasure">Reiniciar</button><button id="stopMeasure" class="primary btn btn-success btn-sm">Terminar</button></div>'+segments.map((m,i)=>'<p>Tramo '+(i+1)+' · '+meters(m)+'</p>').join('')
 $('less').onclick=()=>{via.pop();render()}
 $('clearMeasure').onclick=()=>reset(null,'measure')
 $('stopMeasure').onclick=()=>reset()
}
$('earth').onclick=()=>{
 if(!net||busy)return
 const d=popup('Google Earth')
 d.classList.add('exchange')
 d.insertAdjacentHTML('beforeend','<div class="tools d-flex flex-wrap gap-2"><button id="exportKML">Exportar KML</button><button id="exportKMZ">Exportar KMZ</button></div><p>Se exporta el mapa completo con las fichas de cable. Las fusiones, puertos y carpetas no se transfieren.</p><label>Importar KML o KMZ · hasta 8 MB<input class="form-control form-control-sm" type="file" accept=".kml,.kmz" id="upload"></label><div id="preview" aria-live="polite"></div>')
 for(const format of ['KML','KMZ'])$('export'+format).onclick=()=>{
 const ext=format.toLowerCase()
 const data={...net,nodes:net.nodes.map(n=>({...n,name:visibleName(n)}))}
 downloadFile(project+'.'+ext,kml(data,ext==='kmz'),'application/vnd.google-earth.'+ext+(ext==='kml'?'+xml':''))
 }
 const preview=$('preview'),upload=$('upload')
 let mini
 d.addEventListener('close',()=>mini?.remove())
 upload.onchange=async()=>{
 const file=upload.files[0]
 if(!file)return
 upload.disabled=true
 mini?.remove();mini=null
 preview.textContent='Leyendo geometrías…'
 try{
 const {net:batch,skipped,generated,warning}=await importFile(file)
 if(!d.open)return
 const {nodes,cables,regions}=batch
 preview.innerHTML='<h3>Vista previa · '+nodes.length+' nodos · '+cables.length+' cables · '+regions.length+' regiones</h3><div id="mini"></div><p>'+generated+' postes provisionales en extremos sin punto único · '+skipped+' geometrías omitidas. No se crean fusiones. Si repites la importación se duplicarán elementos. '+esc(warning)+'</p><form id="importSettings"><label>Nueva carpeta<input class="form-control form-control-sm" required id="importName" maxlength="48"></label>'+folderField(folderId,'importParent','Nivel principal')+'<details id="review"><summary>Revisar tipos de nodo y cantidad de hilos</summary><div id="assignTypes"></div></details><p role="alert" id="importError"></p><button class="primary btn btn-success btn-sm" id="confirmImport">Confirmar importación</button></form>'
 $('importName').value=file.name.replace(/\.km[z l]$/i,'').slice(0,48)
 mini=L.map('mini',{attributionControl:false,maxZoom:19,zoomAnimation:false})
 const shapes=L.featureGroup().addTo(mini)
 for(const r of regions)L.polygon(r.points,{color:r.color}).bindTooltip(esc(r.name)).addTo(shapes)
 for(const c of cables)L.polyline(c.points,{color:c.color||'#1763d5'}).bindTooltip(esc(c.name)).addTo(shapes)
 for(const n of nodes)L.circleMarker(n.pos,{radius:5,fillOpacity:1,color:'#087057'}).bindTooltip(esc(n.name)).addTo(shapes)
 mini.fitBounds(shapes.getBounds(),{padding:[15,15],maxZoom:18})
 const review=$('review')
 review.ontoggle=()=>{
 if(!review.open||$('assignTypes').children.length)return
 for(const item of [...nodes,...cables]){
 const row=document.createElement('label'),select=document.createElement('select')
 row.textContent=item.name
 for(const v of (item.kind?kinds:sizes))select.add(new Option(item.kind?terms[v][0]:v+' FO',v,false,v===(item.kind||item.count)))
 select.onchange=()=>{if(item.kind)item.kind=select.value;else{item.count=Number(select.value);if(!tubeSizes(item.count).includes(item.tube))delete item.tube}}
 row.append(select);$('assignTypes').append(row)
 }
 }
 $('importSettings').onsubmit=async e=>{
 e.preventDefault()
 const folder={id:crypto.randomUUID(),name:$('importName').value.trim(),parent:$('importParent').value||null}
 const update=n=>{
 ;(n.folders??=[]).push(folder)
 for(const key of ['nodes','cables','regions']){
 n[key]??=[]
 for(const item of batch[key])n[key].push({...item,folder:folder.id})
 }
 }
 try{
 const test=structuredClone(net);update(test);validate(test)
 if(JSON.stringify(test).length>1999900)throw Error('El proyecto supera el límite. Divide el archivo o usa un proyecto más pequeño.')
 }catch(err){$('importError').textContent=err.message;return}
 $('confirmImport').disabled=true
 const ok=await save(update)
 if(ok){d.close();revealPanel();folderId=folder.id;hiddenLayers.clear();reset();fit()}
 else if(d.open)$('confirmImport').disabled=false
 }
 }catch(err){preview.textContent='No se pudo importar. '+err.message}
 finally{upload.disabled=false}
 }
}

// Fiber detail: current connections, manual state and history from the saved revisions.
function fiberText(r, prefix) {
  if (!r.present) return "El cable no existía";
  const side = (pair) => {
      const mine = pair.find((k) => k.startsWith(prefix));
      return ["Extremo " + mine.split(":")[2].toUpperCase(), pair.find((k) => k !== mine)];
    },
    keyName = (k) => {
      const [id, n] = k.split(":");
      return cable(id) ? name(id) + " H" + n : "cable eliminado H" + n;
    },
    nodeName = (id) => (node(id) ? name(id) : "nodo eliminado"),
    parts = [];
  if (r.mark)
    parts.push(
      fiberStates[r.mark.state] + (r.mark.note ? ": " + esc(r.mark.note) : ""),
    );
  for (const pair of r.splices) {
    const [end, other] = side(pair);
    parts.push(end + ": fusión con " + keyName(other));
  }
  for (const [id, idx, k] of r.ports)
    parts.push(
      side([k])[0] + ": " + nodeName(id) + (idx ? " · salida P" + idx : " · entrada del divisor"),
    );
  for (const [id, slot, pair] of r.adapters) {
    const [end, other] = side(pair);
    parts.push(end + ": " + nodeName(id) + " · puerto " + (slot + 1) + " con " + keyName(other));
  }
  return parts.join(" · ") || "Libre en ambos extremos";
}
function fiberDialog(x, i) {
  const f = strand(net, x, i),
    prefix = x.id + ":" + i + ":",
    keys = [prefix + "a", prefix + "b"],
    used = occupied(net),
    connected = keys.some((k) => used.has(k));
  const now = {
    present: true,
    mark: x.marks?.[i],
    splices: net.splices.filter((p) => keys.some((k) => p.includes(k))),
    ports: net.nodes.flatMap((n) =>
      (n.ports || []).map((k, idx) => [n.id, idx, k]).filter((t) => keys.includes(t[2])),
    ),
    adapters: net.nodes.flatMap((n) =>
      (n.adapters || [])
        .map((p, slot) => [n.id, slot, p])
        .filter((t) => t[2] && keys.some((k) => t[2].includes(k))),
    ),
  };
  const d = popup(name(x.id) + " · H" + i);
  d.insertAdjacentHTML(
    "beforeend",
    '<p class="fiberHead"><i style="background:' +
      f.color +
      '"></i><b>' +
      f.label +
      "</b> · Tubo " +
      f.tube +
      " " +
      esc(f.tubeName) +
      "</p><p>A: " +
      name(x.a) +
      " · B: " +
      name(x.b) +
      '</p><p id="fiberNow">' +
      fiberText(now, prefix) +
      '</p><button id="traceFiber">Ver recorrido en el mapa</button><form id="fiberState"><label>Estado<select class="form-select form-select-sm" id="fiberMark"><option value="">' +
      (connected ? "En uso" : "Libre") +
      "</option>" +
      Object.entries(fiberStates)
        .map(([k, v]) => '<option value="' + k + '">' + v + "</option>")
        .join("") +
      '</select></label><label>Nota<input class="form-control form-control-sm" id="fiberNote" maxlength="200" placeholder="Cliente, orden de trabajo o daño"></label>' +
      (connected
        ? "<p>Separa las conexiones del hilo antes de reservarlo o marcarlo como dañado.</p>"
        : "") +
      '<button class="primary btn btn-success btn-sm" id="saveFiber">Guardar estado</button></form><h3>Historial</h3><div id="fiberLog" aria-live="polite">Cargando…</div>',
  );
  $("fiberMark").value = now.mark?.state || "";
  $("fiberNote").value = now.mark?.note || "";
  for (const id of ["fiberMark", "fiberNote", "saveFiber"]) $(id).disabled = connected;
  $("fiberState").onsubmit = (e) => {
    e.preventDefault();
    const state = $("fiberMark").value,
      note = $("fiberNote").value.trim();
    d.close();
    save((n) => {
      const c = n.cables.find((v) => v.id === x.id),
        marks = { ...c.marks };
      if (state) marks[i] = note ? { state, note } : { state };
      else delete marks[i];
      if (Object.keys(marks).length) c.marks = marks;
      else delete c.marks;
    }, x.id);
  };
  $("traceFiber").onclick = () => {
    const ahead = trace(net, keys[0]),
      behind = trace(net, keys[1]);
    d.close();
    reset(x.id);
    route = {
      key: keys[0],
      steps: [...behind.steps.slice(1), ...ahead.steps],
      cycle: ahead.cycle || behind.cycle,
    };
    render();
    map.fitBounds(
      route.steps.flatMap((s) => cable(s.id).points),
      { padding: [55, 85], maxZoom: 17 },
    );
  };
  fetch("/api/" + project + "/fiber?cable=" + encodeURIComponent(x.id) + "&n=" + i)
    .then((res) => (res.ok ? res.json() : Promise.reject()))
    .then((rows) => {
      if (!d.open) return;
      const changes = fiberHistory(rows);
      $("fiberLog").innerHTML =
        changes
          .map(
            (r) =>
              '<p class="event"><b>v' +
              r.version +
              " · " +
              new Date(r.created_at).toLocaleString("es-CO", {
                dateStyle: "short",
                timeStyle: "short",
              }) +
              (r.author ? " · " + esc(r.author) : "") +
              "</b>" +
              fiberText(r, prefix) +
              "</p>",
          )
          .join("") +
        "<p>" +
        (rows.length >= 500
          ? "Se revisan las últimas 500 versiones del proyecto."
          : "Desde la primera versión guardada.") +
        "</p>";
    })
    .catch(() => {
      if (d.open) $("fiberLog").textContent = "No se pudo cargar el historial.";
    });
}
function paletteDialog() {
  const d = popup("Códigos de color"),
    list = net.palettes || [],
    users = (id) => net.cables.filter((c) => c.palette === id).length;
  d.insertAdjacentHTML(
    "beforeend",
    "<p>Se aplican a hilos y tubos. Desde la posición 13 los colores se repiten con anillo. Confirma la secuencia con la ficha del fabricante.</p>" +
      [tia598, ...list]
        .map(
          (p) =>
            '<div class="paletteRow"><span>' +
            p.colors
              .map(([n, c]) => '<i title="' + esc(n) + '" style="background:' + c + '"></i>')
              .join("") +
            "</span><b>" +
            esc(p.name) +
            "</b>" +
            (p === tia598
              ? "<em>Predeterminado</em>"
              : '<button data-palette="' + p.id + '">Editar</button>') +
            "</div>",
        )
        .join("") +
      '<button id="newPalette">Nuevo código</button><div id="paletteForm"></div>',
  );
  const open = (p) => {
    const editing = list.includes(p);
    $("paletteForm").innerHTML =
      '<form id="paletteEdit"><label>Nombre<input class="form-control form-control-sm" id="paletteName" required maxlength="48" pattern=".*\\S.*" placeholder="Fabricante o norma"></label><div class="swatches">' +
      p.colors
        .map(
          ([, c], k) =>
            "<label><span>" +
            (k + 1) +
            '</span><input class="form-control form-control-sm" data-name="' +
            k +
            '" required maxlength="20" pattern=".*\\S.*" aria-label="Nombre del color ' +
            (k + 1) +
            '"><input class="form-control form-control-sm" type="color" data-color="' +
            k +
            '" value="' +
            c +
            '" aria-label="Color ' +
            (k + 1) +
            '"></label>',
        )
        .join("") +
      '</div><p id="paletteError" role="alert"></p><div class="tools d-flex flex-wrap gap-2"><button class="primary btn btn-success btn-sm">Guardar código</button>' +
      (editing ? '<button type="button" id="dropPalette">Eliminar</button>' : "") +
      "</div></form>";
    $("paletteName").value = editing ? p.name : "";
    p.colors.forEach(([n], k) => (d.querySelector('[data-name="' + k + '"]').value = n));
    if (editing)
      $("dropPalette").onclick = () => {
        if (users(p.id)) {
          $("paletteError").textContent =
            "Lo usan " + users(p.id) + " cables. Cámbialos a otro código primero.";
          return;
        }
        if (!confirm("¿Eliminar " + p.name + "?")) return;
        d.close();
        save((n) => (n.palettes = n.palettes.filter((q) => q.id !== p.id)));
      };
    $("paletteEdit").onsubmit = (e) => {
      e.preventDefault();
      const next = {
        id: editing ? p.id : crypto.randomUUID(),
        name: $("paletteName").value.trim(),
        colors: p.colors.map((_, k) => [
          d.querySelector('[data-name="' + k + '"]').value.trim(),
          d.querySelector('[data-color="' + k + '"]').value,
        ]),
      };
      d.close();
      save(
        (n) =>
          (n.palettes = editing
            ? n.palettes.map((q) => (q.id === next.id ? next : q))
            : [...(n.palettes || []), next]),
      );
    };
    $("paletteName").focus();
  };
  $("newPalette").onclick = () => open({ colors: tia598.colors });
  d.querySelectorAll("[data-palette]").forEach(
    (b) => (b.onclick = () => open(list.find((p) => p.id === b.dataset.palette))),
  );
}

// Address search with OpenStreetMap Nominatim, biased to the visible area.
async function geocode(q) {
  const b = map.getBounds();
  const res = await fetch(
    "https://nominatim.openstreetmap.org/search?" +
      new URLSearchParams({
        q,
        format: "jsonv2",
        limit: "1",
        "accept-language": "es",
        viewbox: [b.getWest(), b.getNorth(), b.getEast(), b.getSouth()].join(","),
      }),
  );
  if (!res.ok) throw Error("geocoder " + res.status);
  const [hit] = await res.json();
  return hit && { pos: [+hit.lat, +hit.lon], label: hit.display_name };
}
// Show a searched place with a shortcut to check service availability there.
function found(pos, label = pos.map((v) => v.toFixed(6)).join(", ")) {
  map.setView(pos, 17, { animate: false });
  const box = document.createElement("div");
  box.className = "foundPlace";
  box.innerHTML = "<p>" + esc(label) + '</p><button class="primary btn btn-success btn-sm">Factibilidad aquí</button>';
  const pop = L.popup().setLatLng(pos).setContent(box).openOn(map);
  box.querySelector("button").onclick = () => {
    map.closePopup(pop);
    if (net) feasibilityDialog(pos, label);
  };
}
map.on("contextmenu", (e) => {
  if (net && !busy && mode === "browse") found([e.latlng.lat, e.latlng.lng]);
});
function feasibilityDialog(pos, label) {
  const d = popup("Factibilidad");
  d.classList.add("feasibility");
  d.insertAdjacentHTML(
    "beforeend",
    "<p>" +
      esc(label) +
      '</p><label>Radio de búsqueda<select class="form-select form-select-sm" id="radius">' +
      [100, 200, 300, 500, 1000]
        .map((r) => '<option value="' + r + '"' + (r === 300 ? " selected" : "") + ">" + r + " m</option>")
        .join("") +
      '</select></label><div id="boxes"></div><p>Distancia en línea recta desde la caja. La acometida real suele ser más larga.</p>',
  );
  const circle = L.circle(pos, {
    radius: 300,
    color: "#1763d5",
    weight: 1,
    fillOpacity: 0.06,
    interactive: false,
  }).addTo(map);
  const closed = d.onclose;
  d.onclose = () => {
    circle.remove();
    closed();
  };
  const draw = () => {
    const r = +$("radius").value,
      boxes = feasibility(net, pos, r),
      open = boxes.filter((b) => b.free > 0).length;
    circle.setRadius(r);
    $("boxes").innerHTML =
      (open
        ? '<p class="verdict ok"><b>Factible</b> · ' +
          open +
          (open === 1 ? " caja con puertos libres" : " cajas con puertos libres") +
          "</p>"
        : boxes.length
          ? '<p class="verdict full"><b>Sin puertos libres</b> en las cajas cercanas</p>'
          : '<p class="verdict full"><b>No factible</b> · no hay cajas NAP con splitter a menos de ' +
            r +
            " m</p>") +
      boxes
        .map(
          (b) =>
            '<div class="nearBox ' +
            b.level +
            '"><b>' +
            name(b.node.id) +
            "</b><span>" +
            Math.round(b.distance) +
            " m · " +
            b.free +
            " de " +
            b.outputs +
            " libres" +
            (b.reserved ? " · " + b.reserved + " reservados" : "") +
            '</span><button data-near="' +
            b.node.id +
            '">Ver</button>' +
            (editable && b.free
              ? '<button class="primary btn btn-success btn-sm" data-take="' + b.node.id + '">Asignar cliente</button>'
              : "") +
            "</div>",
        )
        .join("");
    d.querySelectorAll("[data-near]").forEach(
      (el) =>
        (el.onclick = () => {
          d.close();
          reset(el.dataset.near);
          map.setView(node(el.dataset.near).pos, 18);
        }),
    );
    d.querySelectorAll("[data-take]").forEach(
      (el) =>
        (el.onclick = () => {
          d.close();
          clientDialog({
            box: node(el.dataset.take),
            pos,
            client: /\d+\.\d+, -?\d/.test(label) ? {} : { address: label.slice(0, 160) },
          });
        }),
    );
  };
  $("radius").onchange = draw;
  draw();
  map.fitBounds(circle.getBounds(), { padding: [40, 40] });
}
function clientInputs(c = {}) {
  return clientFields
    .map(
      ([k, label, max]) =>
        "<label>" +
        label +
        (k === "note"
          ? '<textarea class="form-control" id="client_' + k + '" maxlength="' + max + '" rows="2">' + esc(c[k] ?? "") + "</textarea>"
          : '<input class="form-control form-control-sm" id="client_' +
            k +
            '" maxlength="' +
            max +
            '"' +
            (k === "name" ? " required" : "") +
            (k === "phone" ? ' type="tel"' : "") +
            ' value="' +
            esc(c[k] ?? "").replaceAll('"', "&quot;") +
            '">') +
        "</label>",
    )
    .join("");
}
function readClient() {
  const c = {};
  for (const [k] of clientFields) {
    const v = $("client_" + k).value.trim();
    if (v) c[k] = v;
  }
  return c;
}
// New subscriber on a free output: ONU, 1-fiber drop cable and the splitter port.
function clientDialog({ box, pos = null, client = {} }) {
  const ports = freePorts(box);
  if (!ports.length) {
    alert("La caja no tiene puertos libres.");
    return;
  }
  const d = popup("Nuevo cliente");
  d.insertAdjacentHTML(
    "beforeend",
    '<form id="clientForm"><p>' +
      name(box.id) +
      " · " +
      ports.length +
      (ports.length === 1 ? " puerto libre" : " puertos libres") +
      "</p>" +
      clientInputs(client) +
      '<label>Puerto de la caja<select class="form-select form-select-sm" id="clientPort">' +
      ports.map((i) => '<option value="' + i + '">P' + i + "</option>").join("") +
      "</select></label><p>" +
      (pos
        ? "Se creará la ONU en el punto buscado y una acometida de 1 hilo desde la caja."
        : "Después pulsa el mapa donde está el cliente. Se creará la ONU y una acometida de 1 hilo desde la caja.") +
      '</p><button class="primary btn btn-success btn-sm">' +
      (pos ? "Crear cliente" : "Elegir ubicación en el mapa") +
      "</button></form>",
  );
  $("clientForm").onsubmit = (e) => {
    e.preventDefault();
    pendingClient = { box: box.id, port: +$("clientPort").value, client: readClient() };
    d.close();
    if (pos) placeClient(pos);
    else {
      reset(box.id, "client");
      revealPanel();
    }
  };
}
function placeClient(pos) {
  const pc = pendingClient;
  pendingClient = null;
  if (!pc) return reset();
  const onu = crypto.randomUUID(),
    drop = crypto.randomUUID();
  save((n) => {
    const b = n.nodes.find((v) => v.id === pc.box);
    n.nodes.push({
      id: onu,
      name: pc.client.name.slice(0, 48),
      kind: "ONU",
      pos,
      folder: b.folder ?? null,
      client: pc.client,
    });
    n.cables.push({
      id: drop,
      name: ("Acometida " + pc.client.name).slice(0, 48),
      a: b.id,
      b: onu,
      count: 1,
      folder: b.folder ?? null,
      points: [b.pos, pos],
    });
    b.ports[pc.port] = drop + ":1:a";
  }, onu);
}
// Subscriber data on the ONU panel, and the box output that feeds it.
function clientCard(x) {
  const c = x.client,
    feeds = ends(net, x.id)
      .map(({ key }) => trace(net, key).steps[0])
      .filter((s) => s?.idx > 0)
      .map((s) => name(s.to) + " · P" + s.idx);
  $("power").insertAdjacentHTML(
    "afterend",
    '<div class="clientCard card card-body"><small>CLIENTE</small>' +
      (c
        ? clientFields
            .filter(([k]) => c[k])
            .map(([k, label]) => "<p><b>" + label + "</b>" + esc(c[k]) + "</p>")
            .join("")
        : "<p>Sin datos del cliente.</p>") +
      (feeds.length ? "<p><b>Conectado a</b>" + feeds.join(", ") + "</p>" : "") +
      (editable
        ? '<button id="editClient">' +
          (c ? "Editar datos" : "Agregar datos del cliente") +
          "</button>"
        : "") +
      "</div>",
  );
  if (!$("editClient")) return;
  $("editClient").onclick = () => {
    const d = popup("Datos del cliente");
    d.insertAdjacentHTML(
      "beforeend",
      '<form id="clientForm"><p>' +
        name(x.id) +
        "</p>" +
        clientInputs(c ?? { name: x.name }) +
        '<button class="primary btn btn-success btn-sm">Guardar</button>' +
        (c ? '<button type="button" id="dropClient">Quitar datos del cliente</button>' : "") +
        "</form>",
    );
    $("clientForm").onsubmit = (e) => {
      e.preventDefault();
      const data = readClient();
      d.close();
      save((n) => (n.nodes.find((v) => v.id === x.id).client = data), x.id);
    };
    if ($("dropClient"))
      $("dropClient").onclick = () => {
        if (!confirm("¿Quitar los datos del cliente? La ONU y su acometida se conservan.")) return;
        d.close();
        save((n) => delete n.nodes.find((v) => v.id === x.id).client, x.id);
      };
  };
}
$("history").onclick = () => {
  if (!net || busy) return;
  historyDialog({
    project,
    popup,
    editable,
    current: () => version,
    restore: (network) =>
      save((n) => {
        for (const k of Object.keys(n)) delete n[k];
        Object.assign(n, structuredClone(network));
      }),
  });
};

