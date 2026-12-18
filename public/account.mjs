// Login, own password and user administration. Without a public domain the server answers
// with a local administrator and these screens never appear.
const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");

export async function api(path, method = "GET", data) {
  const res = await fetch(path, {
    method,
    headers: data ? { "Content-Type": "application/json" } : {},
    body: data ? JSON.stringify(data) : undefined,
  });
  const out = await res.json().catch(() => null);
  if (!res.ok)
    throw Object.assign(Error(typeof out === "string" ? out : "Error " + res.status), {
      status: res.status,
    });
  return out;
}
export function modal(html, closable = true) {
  const d = document.createElement("dialog");
  d.className = "tree calc account";
  d.innerHTML = (closable ? '<button class="dismiss btn btn-sm btn-outline-secondary" type="button">Cerrar</button>' : "") + html;
  document.body.append(d);
  if (closable) d.querySelector(".dismiss").onclick = () => d.close();
  else d.addEventListener("cancel", (e) => e.preventDefault());
  d.addEventListener("close", () => d.remove());
  d.showModal();
  return d;
}
export async function session() {
  for (;;) {
    const res = await fetch("/api/me");
    if (res.status === 401) {
      await login();
      continue;
    }
    if (!res.ok) throw Error("Sesión no disponible");
    const data = await res.json();
    if (data.user.mustChange) {
      await changePassword(true);
      continue;
    }
    return data;
  }
}
function login() {
  return new Promise((resolve) => {
    const d = modal(
      '<small>NETORA</small><h2>Iniciar sesión</h2><form id="loginForm"><label>Correo<input class="form-control form-control-sm" id="loginEmail" type="email" required autocomplete="username"></label><label>Contraseña<input class="form-control form-control-sm" id="loginPassword" type="password" required autocomplete="current-password"></label><p id="loginError" class="error" role="alert"></p><button class="primary btn btn-success btn-sm">Entrar</button></form>',
      false,
    );
    $("loginForm").onsubmit = async (e) => {
      e.preventDefault();
      $("loginError").textContent = "";
      try {
        await api("/api/login", "POST", {
          email: $("loginEmail").value,
          password: $("loginPassword").value,
        });
        d.close();
        resolve();
      } catch (err) {
        $("loginError").textContent = err.message;
      }
    };
    $("loginEmail").focus();
  });
}
export function changePassword(forced) {
  return new Promise((resolve) => {
    const d = modal(
      "<small>CUENTA</small><h2>" +
        (forced ? "Elige tu contraseña" : "Cambiar contraseña") +
        "</h2>" +
        (forced ? "<p>Entraste con una contraseña temporal. Reemplázala para continuar.</p>" : "") +
        '<form id="passwordForm"><label>Contraseña actual<input class="form-control form-control-sm" id="pwCurrent" type="password" required autocomplete="current-password"></label><label>Nueva contraseña · mínimo 10 caracteres<input class="form-control form-control-sm" id="pwNext" type="password" required minlength="10" maxlength="200" autocomplete="new-password"></label><label>Repite la nueva<input class="form-control form-control-sm" id="pwRepeat" type="password" required autocomplete="new-password"></label><p id="pwError" class="error" role="alert"></p><button class="primary btn btn-success btn-sm">Guardar contraseña</button></form>',
      !forced,
    );
    d.addEventListener("close", () => resolve(false));
    $("passwordForm").onsubmit = async (e) => {
      e.preventDefault();
      if ($("pwNext").value !== $("pwRepeat").value) {
        $("pwError").textContent = "Las contraseñas nuevas no coinciden.";
        return;
      }
      try {
        await api("/api/password", "POST", { current: $("pwCurrent").value, next: $("pwNext").value });
        resolve(true);
        d.close();
      } catch (err) {
        $("pwError").textContent = err.message;
      }
    };
    $("pwCurrent").focus();
  });
}
export function accountMenu(user, roles) {
  $("accountName").textContent = user.name;
  $("account").title = user.name + " · " + roles[user.role];
  $("account").onclick = () => {
    const d = modal(
      "<small>CUENTA</small><h2>" +
        esc(user.name) +
        "</h2><p>" +
        (user.local
          ? "Acceso local sin contraseña. Al publicar con dominio cada persona entra con su usuario."
          : esc(user.email) + " · " + roles[user.role]) +
        "</p>" +
        (user.local
          ? ""
          : '<div class="tools d-flex flex-wrap gap-2"><button id="ownPassword">Cambiar contraseña</button>' +
            (user.role === "admin" ? '<button id="manageUsers">Usuarios</button>' : "") +
            '<button id="logout" class="primary btn btn-success btn-sm">Salir</button></div>'),
    );
    if (user.local) return;
    $("ownPassword").onclick = () => {
      d.close();
      changePassword(false);
    };
    if ($("manageUsers"))
      $("manageUsers").onclick = () => {
        d.close();
        usersDialog(user, roles);
      };
    $("logout").onclick = async () => {
      await api("/api/logout", "POST", {}).catch(() => {});
      location.reload();
    };
  };
}
function usersDialog(me, roles) {
  const options = (selected) =>
    Object.entries(roles)
      .map(([k, v]) => '<option value="' + k + '"' + (k === selected ? " selected" : "") + ">" + v + "</option>")
      .join("");
  const d = modal(
    '<small>ADMINISTRACIÓN</small><h2>Usuarios</h2><div id="userList">Cargando…</div><div id="secret" role="status"></div><h3>Nuevo usuario</h3><form id="newUser"><label>Nombre<input class="form-control form-control-sm" id="nuName" required maxlength="60"></label><label>Correo<input class="form-control form-control-sm" id="nuEmail" type="email" required maxlength="120"></label><label>Rol<select class="form-select form-select-sm" id="nuRole" name="role">' +
      options("editor") +
      '</select></label><div id="nuCities"></div><p>Editor dibuja y modifica la red. Lector solo consulta. Administrador además gestiona usuarios.</p><p id="nuError" class="error" role="alert"></p><button class="primary btn btn-success btn-sm">Crear usuario</button></form>',
  );
  // Active cities, then the checkbox group of one form: administrators see them all, locked.
  let cities = [];
  const citiesHtml = (chosen, locked) =>
    '<fieldset class="cities"><legend>Ciudades</legend>' +
    (cities.length
      ? cities
          .map(
            (c) =>
              '<label class="check"><input type="checkbox" name="projects" value="' +
              esc(c.id) +
              '"' +
              (locked || chosen.includes(c.id) ? " checked" : "") +
              (locked ? " disabled" : "") +
              ">" +
              esc(c.name) +
              "</label>",
          )
          .join("")
      : "<p>No hay ciudades activas.</p>") +
    '<p class="all"' +
    (locked ? "" : " hidden") +
    ">El administrador ve todas las ciudades</p></fieldset>";
  // Role changes on screen: administrators lock every box checked, others show the stored selection.
  const syncCities = (form, stored) => {
    const admin = form.elements.role.value === "admin";
    for (const b of form.querySelectorAll("input[name=projects]")) {
      b.disabled = admin;
      b.checked = admin || stored.includes(b.value);
    }
    form.querySelector(".cities .all").hidden = !admin;
  };
  const chosenIn = (form) => [...form.querySelectorAll("input[name=projects]:checked")].map((b) => b.value);
  const secret = (email, password) => {
    $("secret").innerHTML =
      '<div class="planning"><p>Contraseña temporal de ' +
      esc(email) +
      '</p><b class="secret">' +
      esc(password) +
      "</b><p>Entrégala por un canal privado. Solo se muestra esta vez y se pedirá cambiarla al entrar.</p></div>";
    $("secret").scrollIntoView({ block: "nearest" });
  };
  async function load() {
    const [list, active] = await Promise.all([api("/api/users"), api("/api/projects")]);
    cities = active;
    const keep = chosenIn($("newUser"));
    $("nuCities").innerHTML = citiesHtml(keep, false);
    syncCities($("newUser"), keep);
    $("userList").innerHTML = list
      .map(
        (u) =>
          '<form class="userRow" data-user="' +
          u.id +
          '"><p><b>' +
          esc(u.email) +
          "</b>" +
          (u.mustChange ? " · contraseña temporal" : "") +
          (u.disabled ? " · desactivado" : "") +
          '</p><input class="form-control form-control-sm" name="name" required maxlength="60" aria-label="Nombre" value="' +
          esc(u.name) +
          '"><select class="form-select form-select-sm" name="role" aria-label="Rol"' +
          (u.id === me.id ? " disabled" : "") +
          ">" +
          options(u.role) +
          '</select><label class="check"><input type="checkbox" name="active"' +
          (u.disabled ? "" : " checked") +
          (u.id === me.id ? " disabled" : "") +
          '>Activo</label>' +
          citiesHtml(u.projects || [], u.role === "admin") +
          '<div class="tools d-flex flex-wrap gap-2"><button>Guardar</button><button type="button" data-reset>Nueva contraseña</button></div></form>',
      )
      .join("");
    for (const form of d.querySelectorAll(".userRow")) {
      const id = +form.dataset.user,
        u = list.find((x) => x.id === id);
      form.onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api("/api/users/" + id, "PUT", {
            name: form.elements.name.value.trim(),
            role: form.elements.role.value,
            disabled: !form.elements.active.checked,
            projects: chosenIn(form),
          });
          await load();
        } catch (err) {
          alert(err.message);
        }
      };
      form.elements.role.onchange = () => syncCities(form, u.projects || []);
      form.querySelector("[data-reset]").onclick = async () => {
        if (!confirm("¿Generar una contraseña temporal nueva para " + u.email + "? Se cerrarán sus sesiones.")) return;
        try {
          const out = await api("/api/users/" + id + "/reset", "POST", {});
          // Re-render the list first so the password never shows before a list that is about to change.
          await load().catch(() => {});
          secret(u.email, out.password);
        } catch (err) {
          alert(err.message);
        }
      };
    }
  }
  $("newUser").onsubmit = async (e) => {
    e.preventDefault();
    $("nuError").textContent = "";
    try {
      const out = await api("/api/users", "POST", {
        name: $("nuName").value.trim(),
        email: $("nuEmail").value.trim(),
        role: $("nuRole").value,
        projects: chosenIn(e.target),
      });
      e.target.reset();
      syncCities(e.target, []);
      // The list is redrawn before the password shows; a failed refresh must not hide it.
      await load().catch(() => {});
      secret(out.user.email, out.password);
    } catch (err) {
      $("nuError").textContent = err.message;
    }
  };
  $("nuRole").onchange = () => syncCities($("newUser"), []);
  load().catch((err) => ($("userList").textContent = err.message));
}
