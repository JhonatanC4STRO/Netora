import { changes } from "./model.mjs";
const esc = (s) =>
  String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const when = (t) =>
  new Date(t).toLocaleString("es-CO", { dateStyle: "medium", timeStyle: "short" });
async function get(url) {
  const res = await fetch(url);
  if (res.status === 401) {
    alert("Tu sesión terminó. Vuelve a entrar.");
    location.reload();
  }
  if (!res.ok) throw Error(await res.text());
  return res.json();
}
// List of saved versions. Picking one shows what changed and lets an editor restore it.
export function historyDialog({ project, popup, current, editable, restore }) {
  const d = popup("Historial de versiones");
  d.classList.add("history");
  d.insertAdjacentHTML(
    "beforeend",
    '<p>Cada guardado crea una versión. Restaurar una versión antigua guarda una copia nueva: no se borra nada.</p><div class="versions" role="list"></div><button id="moreVersions" hidden>Ver versiones anteriores</button><div id="versionDetail"></div>',
  );
  const list = d.querySelector(".versions");
  let oldest = null;
  async function page() {
    const rows = await get(
      "/api/" + project + "/versions" + (oldest ? "?before=" + oldest : ""),
    ).catch((e) => {
      list.insertAdjacentHTML("beforeend", "<p>No se pudo cargar el historial.</p>");
      console.error(e);
      return [];
    });
    for (const r of rows)
      list.insertAdjacentHTML(
        "beforeend",
        '<button class="item list-group-item list-group-item-action" role="listitem" data-version="' +
          r.version +
          '"><b>v' +
          r.version +
          (r.version === current() ? " · actual" : "") +
          "</b><span>" +
          esc(when(r.created_at)) +
          " · " +
          esc(r.author ?? "Sin autor") +
          "</span><em>" +
          r.nodes +
          " nodos · " +
          r.cables +
          " cables · " +
          r.clients +
          " clientes</em></button>",
      );
    oldest = rows.at(-1)?.version ?? oldest;
    d.querySelector("#moreVersions").hidden = rows.length < 50;
    list.querySelectorAll("[data-version]").forEach((b) => (b.onclick = () => show(+b.dataset.version)));
  }
  d.querySelector("#moreVersions").onclick = page;
  async function show(v) {
    list
      .querySelectorAll("[data-version]")
      .forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.version === v)));
    const box = d.querySelector("#versionDetail");
    box.textContent = "Cargando…";
    try {
      const r = await get("/api/" + project + "/versions/" + v);
      const diff = r.previous ? changes(r.previous, r.network) : ["Primera versión guardada"];
      box.innerHTML =
        "<h3>Versión " +
        r.version +
        "</h3><p>" +
        esc(when(r.created_at)) +
        " · " +
        esc(r.author ?? "Sin autor") +
        "</p><ul>" +
        (diff.length ? diff : ["Sin cambios visibles en la red"])
          .slice(0, 60)
          .map((t) => "<li>" + esc(t) + "</li>")
          .join("") +
        (diff.length > 60 ? "<li>y " + (diff.length - 60) + " cambios más</li>" : "") +
        "</ul>" +
        (editable && r.version !== current()
          ? '<button class="primary btn btn-success btn-sm" id="restoreVersion">Restaurar esta versión</button>'
          : "");
      const btn = box.querySelector("#restoreVersion");
      if (btn)
        btn.onclick = async () => {
          if (
            !confirm(
              "¿Restaurar la versión " +
                r.version +
                "? Se guardará como una versión nueva y podrás deshacerlo.",
            )
          )
            return;
          d.close();
          await restore(r.network);
        };
    } catch (e) {
      console.error(e);
      box.textContent = "No se pudo cargar esta versión.";
    }
  }
  page();
}

// Latest versions with their first changes, for the activity feed.
export async function recentActivity(project, count = 5) {
  const rows = (await get("/api/" + project + "/versions")).slice(0, count);
  return Promise.all(
    rows.map(async (r) => {
      const v = await get("/api/" + project + "/versions/" + r.version).catch(() => null);
      const diff = v?.previous ? changes(v.previous, v.network) : ["Primera versión guardada"];
      return { ...r, changes: diff };
    }),
  );
}
