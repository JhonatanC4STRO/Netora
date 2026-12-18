// City manager (admin): create, rename, archive and restore cities.
import { api, modal } from "./account.mjs";

const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

// current: id of the open city (or null); geocode(q) -> [lat, lng] | null.
export function openCities({ current, geocode }) {
  const d = modal(
    '<small>ADMINISTRACIÓN</small><h2>Ciudades</h2><div id="cityList">Cargando…</div><p id="cityError" class="error" role="alert"></p><h3>Nueva ciudad</h3><form id="newCity"><label>Nombre<input class="form-control form-control-sm" name="cityName" required maxlength="60"></label><button class="primary btn btn-success btn-sm">Crear</button></form>',
  );
  const error = (text) => (d.querySelector("#cityError").textContent = text);
  // Reloading makes the selector and the open network follow the change.
  const reload = (hash) => {
    if (hash === null) history.replaceState(null, "", location.pathname + location.search);
    else if (hash) location.hash = hash;
    location.reload();
  };
  const run = async (task) => {
    error("");
    try {
      await task();
    } catch (err) {
      error(err.message);
    }
  };
  async function load() {
    const all = await api("/api/projects?all=1");
    const row = (c) =>
      '<li data-city="' +
      esc(c.id) +
      '"><b>' +
      esc(c.name) +
      "</b>" +
      (c.archivedAt
        ? " (archivada el " +
          esc(new Date(c.archivedAt).toLocaleDateString("es-CO", { day: "numeric", month: "short" })) +
          ') <button class="btn btn-sm btn-outline-secondary" data-act="restore">Restaurar</button>'
        : ' <button class="btn btn-sm btn-outline-secondary" data-act="rename">Renombrar</button> <button class="btn btn-sm btn-outline-secondary" data-act="archive">Archivar</button>') +
      "</li>";
    const active = all.filter((c) => !c.archivedAt),
      archived = all.filter((c) => c.archivedAt);
    d.querySelector("#cityList").innerHTML =
      "<ul>" +
      active.map(row).join("") +
      "</ul>" +
      (archived.length ? "<h3>Archivadas</h3><ul>" + archived.map(row).join("") + "</ul>" : "");
    for (const li of d.querySelectorAll("li[data-city]")) {
      const c = all.find((x) => x.id === li.dataset.city);
      li.querySelector("[data-act=rename]")?.addEventListener("click", () =>
        run(async () => {
          const name = prompt("Nombre", c.name)?.trim();
          if (!name || name === c.name) return;
          await api("/api/projects/" + c.id, "PUT", { name });
          reload(current);
        }),
      );
      li.querySelector("[data-act=archive]")?.addEventListener("click", () =>
        run(async () => {
          if (!confirm(c.name + " dejará de aparecer para todos. Sus versiones se conservan y puedes restaurarla.")) return;
          await api("/api/projects/" + c.id, "PUT", { archived: true });
          reload(c.id === current ? null : current);
        }),
      );
      li.querySelector("[data-act=restore]")?.addEventListener("click", () =>
        run(async () => {
          await api("/api/projects/" + c.id, "PUT", { archived: false });
          reload(current);
        }),
      );
    }
  }
  d.querySelector("#newCity").onsubmit = (e) => {
    e.preventDefault();
    const button = e.target.querySelector("button");
    button.disabled = true;
    run(async () => {
      try {
        const name = e.target.elements.cityName.value.trim();
        const center = await geocode(name);
        const made = await api("/api/projects", "POST", center ? { name, center } : { name });
        reload(made.id);
      } catch (err) {
        button.disabled = false;
        throw err;
      }
    });
  };
  load().catch((err) => (d.querySelector("#cityList").textContent = err.message));
}
