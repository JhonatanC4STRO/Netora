// Inicio: dashboard of the project, computed from the loaded network.
// Trends come from /api/{p}/stats and the activity feed from the version history.
import { usage, subscriberLinks, installed } from "./model.mjs";
import { recentActivity } from "./history.mjs";
const $ = (id) => document.getElementById(id);
const icon = (i) => '<i data-lucide="' + i + '"></i>';
const fmt = (n, d = 0) =>
  n.toLocaleString("es-CO", { maximumFractionDigits: d, minimumFractionDigits: d });

export function startHome(ctx) {
  const { project, esc } = ctx;
  const home = $("home"),
    main = document.querySelector("main"),
    button = $("homeButton");
  let preview = null,
    stats = null,
    statsVersion = null,
    mapShown = false;

  // #pon/inicio shows the dashboard; #pon, as before, the map. No address opens Inicio.
  const isHome = () => {
    const [p, v] = location.hash.slice(1).split("/");
    return !p || v === "inicio";
  };
  function route() {
    const on = isHome();
    home.hidden = !on;
    main.hidden = on;
    button.classList.toggle("current", on);
    document.title = on ? "Inicio · Netora" : "Netora · Red óptica";
    if (on) return draw();
    if (preview) (preview.remove(), (preview = null));
    ctx.map.invalidateSize();
    if (!mapShown && ctx.net) {
      mapShown = true;
      ctx.fit();
    }
  }
  const toMap = () => {
    if (isHome()) location.hash = project;
  };
  button.onclick = () => (location.hash = project + "/inicio");
  // Any editing tool in the header takes you to the map first.
  document.querySelector("header nav").addEventListener(
    "click",
    (e) => {
      if (e.target.closest("button") && e.target.closest("button") !== button) toMap();
    },
    true,
  );
  addEventListener("hashchange", route);
  const open = (id) => {
    toMap();
    ctx.focus(id);
  };

  function totals(net) {
    return {
      nodes: net.nodes.length,
      cables: net.cables.length,
      splices: net.splices.length,
      naps: net.nodes.filter((n) => n.kind === "NAP").length,
      clients: net.nodes.filter((n) => n.client).length,
      meters: net.cables.reduce((s, c) => s + installed(c, ctx.length(c)), 0),
    };
  }
  function served(net) {
    const onus = net.nodes.filter((n) => n.kind === "ONU");
    const ok = new Set(onus.filter((n) => subscriberLinks(net, n.id, ctx.length).length).map((n) => n.id));
    return { onus, ok };
  }
  function alerts(net, route) {
    const out = [];
    for (const n of net.nodes) {
      if (n.kind !== "NAP") continue;
      const u = usage(n);
      if (!n.ports) out.push({ sev: "low", i: "split", t: n.name + " sin splitter", d: "Instala el divisor para asignar clientes", id: n.id });
      else if (u.level === "full") out.push({ sev: "high", i: "box", t: n.name + " sin puertos libres", d: u.outputs + " salidas ocupadas o reservadas", id: n.id });
      else if (u.level === "low") out.push({ sev: "mid", i: "box", t: n.name + " casi llena", d: u.free + " de " + u.outputs + " salidas libres", id: n.id });
    }
    for (const n of route.onus) {
      if (!route.ok.has(n.id))
        out.push({ sev: "high", i: "unplug", t: (n.client?.name ?? n.name) + " sin ruta a la OLT", d: "Revisa fusiones y puertos del recorrido", id: n.id });
      else if (!n.client)
        out.push({ sev: "low", i: "user-round-pen", t: n.name + " sin datos del cliente", d: "Agrega nombre, dirección y contrato", id: n.id });
    }
    const damaged = net.cables.filter((c) => Object.values(c.marks ?? {}).some((m) => m.state === "damaged"));
    if (damaged.length)
      out.push({ sev: "mid", i: "triangle-alert", t: damaged.length + (damaged.length === 1 ? " cable con hilos dañados" : " cables con hilos dañados"), d: damaged.map((c) => c.name).join(", "), id: damaged[0].id });
    const unpriced = net.cables.filter((c) => c.price == null);
    if (unpriced.length)
      out.push({ sev: "low", i: "badge-dollar-sign", t: unpriced.length + (unpriced.length === 1 ? " cable sin precio" : " cables sin precio"), d: "Completa la ficha para el reporte de costos", id: unpriced[0].id });
    const rank = { high: 0, mid: 1, low: 2 };
    return out.sort((a, b) => rank[a.sev] - rank[b.sev]);
  }
  function delta(now, base, digits = 0) {
    if (base == null || Math.abs(now - base) < 10 ** -digits / 2) return '<span class="delta">—</span>';
    const d = now - base;
    return '<span class="delta ' + (d > 0 ? "up" : "down") + '">' + (d > 0 ? "↑ +" : "↓ −") + fmt(Math.abs(d), digits) + "</span>";
  }
  function when(t) {
    const d = new Date(t),
      time = d.toLocaleTimeString("es-CO", { hour: "numeric", minute: "2-digit" }),
      days = Math.round((new Date(new Date().toDateString()) - new Date(d.toDateString())) / 864e5);
    return days === 0 ? "Hoy, " + time : days === 1 ? "Ayer, " + time : d.toLocaleDateString("es-CO", { day: "numeric", month: "short" }) + ", " + time;
  }

  function draw() {
    const net = ctx.net;
    if (!net) {
      home.innerHTML = '<p class="empty">No se pudo cargar la red. Recarga la página.</p>';
      return;
    }
    if (statsVersion !== ctx.version()) stats = null;
    const now = totals(net),
      route = served(net),
      list = alerts(net, route),
      boxes = net.nodes.filter((n) => n.ports).map(usage),
      ports = boxes.reduce((s, u) => ({ outputs: s.outputs + u.outputs, connected: s.connected + u.connected, reserved: s.reserved + u.reserved }), { outputs: 0, connected: 0, reserved: 0 }),
      busy = ports.outputs ? Math.round(((ports.connected + ports.reserved) / ports.outputs) * 100) : 0,
      okPct = route.onus.length ? (route.ok.size / route.onus.length) * 100 : 0,
      full = boxes.filter((u) => u.level === "full").length,
      damaged = net.cables.reduce((s, c) => s + Object.values(c.marks ?? {}).filter((m) => m.state === "damaged").length, 0),
      base = stats && stats.length > 1 ? stats[0] : null;
    const kpi = (label, value, ico, tone, d) =>
      '<div class="kpi"><div class="ico ' + tone + '">' + icon(ico) + "</div><span>" + label + "</span><strong>" + value + d + "</strong></div>";
    const check = (good, text, note = "") =>
      '<p class="' + (good ? "ok" : "bad") + '">' + icon(good ? "circle-check" : "circle-alert") + "<span>" + text + (note ? "<small>" + note + "</small>" : "") + "</span></p>";
    home.innerHTML =
      '<div class="homeHead"><div><h1>Inicio</h1><p>Resumen del proyecto <b>' +
      esc($("project").selectedOptions[0].text) +
      '</b></p></div><span class="period">' +
      icon("calendar") +
      'Últimos 30 días</span></div><div class="kpis">' +
      kpi("Nodos", fmt(now.nodes), "network", "green", delta(now.nodes, base?.nodes)) +
      kpi("Cables", fmt(now.cables), "cable", "blue", delta(now.cables, base?.cables)) +
      kpi("Fusiones", fmt(now.splices), "git-merge", "purple", delta(now.splices, base?.splices)) +
      kpi("Cajas NAP", fmt(now.naps), "box", "teal", delta(now.naps, base?.naps)) +
      kpi("Clientes", fmt(now.clients), "users", "orange", delta(now.clients, base?.clients)) +
      kpi("Fibra instalada", fmt(now.meters / 1000, 2) + " km", "ruler", "green", delta(now.meters / 1000, base ? base.meters / 1000 : null, 2)) +
      '</div><div class="dash"><div class="card"><div class="cardHead">' +
      icon("map") +
      '<div><h2>Mapa de la red</h2><p>Vista previa. Pulsa un elemento o Editar red para abrir el mapa.</p></div><button class="primary" id="editNet">' +
      icon("pencil") +
      'Editar red</button></div><div id="homeMap"></div><div class="legend">' +
      ctx.kinds
        .filter((k) => net.nodes.some((n) => n.kind === k))
        .map((k) => '<span><i style="background:' + ctx.colors[ctx.kinds.indexOf(k)] + '"></i>' + ctx.terms[k][0] + "</span>")
        .join("") +
      '<span><i class="line"></i>Cable</span></div></div><div class="stack"><div class="card"><div class="cardHead">' +
      icon("triangle-alert") +
      "<h2>Alertas y tareas</h2>" +
      (list.length ? '<span class="count">' + list.length + "</span>" : "") +
      '</div><div id="alerts">' +
      (list.length
        ? list
            .map(
              (a, i) =>
                '<button class="alert" data-alert="' + i + '"' + (i > 4 ? " hidden" : "") + '><span class="sev ' + a.sev + '">' + icon(a.i) + "</span><span><b>" + esc(a.t) + "</b><small>" + esc(a.d) + "</small></span>" + icon("chevron-right") + "</button>",
            )
            .join("") + (list.length > 5 ? '<button class="link" id="allAlerts">Ver todas (' + list.length + ")</button>" : "")
        : '<p class="empty">Sin alertas: la red no tiene tareas pendientes.</p>') +
      '</div></div><div class="card"><div class="cardHead">' +
      icon("layers") +
      "<h2>Capacidad de la red</h2></div>" +
      (ports.outputs
        ? '<div class="usage"><div class="bar"><i style="width:' + (ports.connected / ports.outputs) * 100 + '%;background:var(--h-green)"></i><i style="width:' + (ports.reserved / ports.outputs) * 100 + '%;background:var(--h-warn)"></i></div><b>' + busy + ' %</b></div><div class="capacity"><p><i style="background:var(--h-green)"></i>Puertos ocupados<b>' + ports.connected + '</b></p><p><i style="background:var(--h-warn)"></i>Puertos reservados<b>' + ports.reserved + '</b></p><p><i style="background:var(--h-line-2)"></i>Puertos disponibles<b>' + (ports.outputs - ports.connected - ports.reserved) + '</b></p><div class="total">Total de puertos<b>' + ports.outputs + "</b></div></div>"
        : '<p class="empty">Aún no hay splitters instalados en las cajas.</p>') +
      '</div></div></div><div class="dash three"><div class="card"><div class="cardHead">' +
      icon("activity") +
      '<h2>Estado del servicio</h2></div><div class="service"><div class="donut"><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="15.9" fill="none" stroke="var(--h-hover)" stroke-width="3.4"/><circle cx="18" cy="18" r="15.9" fill="none" stroke="' +
      (okPct === 100 ? "var(--h-green)" : okPct >= 80 ? "var(--h-warn)" : "var(--h-red)") +
      '" stroke-width="3.4" stroke-linecap="round" stroke-dasharray="' + okPct.toFixed(1) + ' 100"/></svg><div><b>' +
      (route.onus.length ? fmt(okPct, okPct % 1 ? 1 : 0) + " %" : "—") +
      '</b><span>Con ruta a la OLT</span></div></div><div class="checks">' +
      check(route.ok.size === route.onus.length, route.ok.size + " de " + route.onus.length + " ONU conectadas", "Según fusiones y puertos registrados") +
      check(!full, full ? full + (full === 1 ? " caja sin puertos libres" : " cajas sin puertos libres") : "Todas las cajas con puertos libres") +
      check(!damaged, damaged ? damaged + (damaged === 1 ? " hilo dañado" : " hilos dañados") : "Sin hilos dañados") +
      '</div></div></div><div class="card"><div class="cardHead">' +
      icon("cable") +
      '<h2>Longitud de fibra</h2></div><div class="bigNumber">' +
      fmt(now.meters / 1000, 2) + " km" + delta(now.meters / 1000, base ? base.meters / 1000 : null, 2) +
      '</div><div id="fiberChart"><p class="empty">Cargando…</p></div></div><div class="card"><div class="cardHead">' +
      icon("clock") +
      '<h2>Actividad reciente</h2><button class="link" id="feedMore">Ver historial →</button></div><div id="feed"><p class="empty">Cargando…</p></div></div></div>';
    lucide.createIcons();
    $("editNet").onclick = toMap;
    $("feedMore").onclick = () => (toMap(), $("history").click());
    if ($("allAlerts"))
      $("allAlerts").onclick = () => {
        for (const b of $("alerts").querySelectorAll("[hidden]")) b.hidden = false;
        $("allAlerts").remove();
      };
    for (const b of home.querySelectorAll("[data-alert]")) b.onclick = () => open(list[+b.dataset.alert].id);
    drawPreview();
    if (stats) chart();
    else {
      const v = ctx.version();
      fetch("/api/" + project + "/stats")
        .then((r) => (r.ok ? r.json() : []))
        .catch(() => [])
        .then((rows) => {
          stats = rows;
          statsVersion = v;
          if (isHome()) draw();
        });
    }
    recentActivity(project, 5)
      .then((rows) => {
        if (!$("feed")) return;
        $("feed").innerHTML = rows.length
          ? rows
              .map((r) => {
                const first = r.changes[0] ?? "Sin cambios visibles";
                const [tone, i] = /agregad|nuev|Primera/.test(first) ? ["low", "plus"] : /eliminad|separad/.test(first) ? ["high", "minus"] : ["mid", "pencil"];
                return '<div class="feed"><span class="sev ' + tone + '">' + icon(i) + "</span><div><b>" + esc(first) + (r.changes.length > 1 ? " y " + (r.changes.length - 1) + " cambios más" : "") + "</b><small>" + esc(when(r.created_at)) + " · " + esc(r.author ?? "Sin autor") + " · v" + r.version + "</small></div></div>";
              })
              .join("")
          : '<p class="empty">Sin cambios registrados</p>';
        lucide.createIcons();
      })
      .catch(() => $("feed") && ($("feed").innerHTML = '<p class="empty">No se pudo cargar la actividad</p>'));
  }

  function chart() {
    const box = $("fiberChart");
    if (!box) return;
    if (stats.length < 2) {
      box.innerHTML = '<p class="empty">La gráfica aparece cuando haya cambios en más de un día.</p>';
      return;
    }
    const w = 600,
      h = 170,
      pad = { l: 44, r: 12, t: 10, b: 22 },
      xs = stats.map((r) => +new Date(r.created_at)),
      ys = stats.map((r) => r.meters / 1000),
      x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      top = Math.max(...ys) * 1.15 || 1,
      X = (t) => pad.l + ((t - x0) / (x1 - x0 || 1)) * (w - pad.l - pad.r),
      Y = (v) => h - pad.b - (v / top) * (h - pad.t - pad.b),
      pts = xs.map((t, i) => X(t).toFixed(1) + "," + Y(ys[i]).toFixed(1)).join(" "),
      day = (t) => new Date(t).toLocaleDateString("es-CO", { day: "numeric", month: "short" });
    box.innerHTML =
      '<svg class="chart" viewBox="0 0 ' + w + " " + h + '" preserveAspectRatio="none" role="img" aria-label="Kilómetros de fibra por día"><defs><linearGradient id="fiberFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#16a34a" stop-opacity=".28"/><stop offset="1" stop-color="#16a34a" stop-opacity="0"/></linearGradient></defs>' +
      [0, 1, 2, 3]
        .map((k) => {
          const v = (top / 3) * k;
          return '<line x1="' + pad.l + '" x2="' + (w - pad.r) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="#e4e8ed"/><text x="' + (pad.l - 6) + '" y="' + (Y(v) + 3) + '" text-anchor="end">' + fmt(v, 1) + " km</text>";
        })
        .join("") +
      '<polygon fill="url(#fiberFill)" points="' + X(x0) + "," + Y(0) + " " + pts + " " + X(x1) + "," + Y(0) + '"/><polyline fill="none" stroke="#16a34a" stroke-width="2.4" points="' + pts + '"/><circle r="4" fill="#16a34a" cx="' + X(x1) + '" cy="' + Y(ys.at(-1)) + '"/><text x="' + X(x0) + '" y="' + (h - 6) + '">' + day(x0) + '</text><text x="' + X(x1) + '" y="' + (h - 6) + '" text-anchor="end">' + day(x1) + "</text></svg>";
  }

  function drawPreview() {
    const net = ctx.net,
      el = $("homeMap");
    if (preview) preview.remove();
    // No animations: the dashboard redraws when the trends arrive, and Leaflet
    // fails if a map is removed in the middle of a zoom animation.
    const shown = (preview = L.map(el, { scrollWheelZoom: false, zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false }).setView([4.657, -74.061], 14));
    shown.attributionControl.setPrefix(false);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(shown);
    for (const c of net.cables)
      L.polyline(c.points, { color: c.color || "#1763d5", weight: 3.5 }).addTo(shown).bindTooltip(esc(c.name) + " · " + c.count + " FO").on("click", () => open(c.id));
    for (const n of net.nodes)
      L.circleMarker(n.pos, { radius: 7, color: "#fff", weight: 2, fillColor: ctx.colors[ctx.kinds.indexOf(n.kind)], fillOpacity: 1 })
        .addTo(shown)
        .bindTooltip(esc(ctx.visibleName(n)))
        .on("click", () => open(n.id));
    const pts = [...net.nodes.map((n) => n.pos), ...net.cables.flatMap((c) => c.points)];
    requestAnimationFrame(() => {
      if (shown !== preview || !el.isConnected) return;
      shown.invalidateSize();
      if (pts.length) shown.fitBounds(pts, { padding: [24, 24], maxZoom: 17, animate: false });
    });
  }
  route();
}
