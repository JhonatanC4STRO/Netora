// Login page. On success it opens the app, keeping the project from the address (#pon, #demo…).
const $ = (id) => document.getElementById(id);
globalThis.lucide?.createIcons({ attrs: { "aria-hidden": "true" } });
const next = "/app" + location.hash;
// Already signed in (or open local mode): go straight to the map.
fetch("/api/me").then((res) => res.ok && location.replace(next));
$("loginForm").onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target;
  $("loginError").textContent = "";
  if (!form.checkValidity()) {
    $("loginError").textContent = "Escribe tu correo y tu contraseña.";
    return;
  }
  $("loginSubmit").disabled = true;
  $("loginSubmit").textContent = "Entrando…";
  try {
    const res = await fetch("/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: $("loginEmail").value, password: $("loginPassword").value }),
    });
    if (!res.ok) throw Error((await res.json().catch(() => null)) || "No se pudo iniciar sesión");
    location.replace(next);
  } catch (err) {
    $("loginError").textContent = err.message;
    $("loginSubmit").disabled = false;
    $("loginSubmit").textContent = "Entrar";
  }
};
