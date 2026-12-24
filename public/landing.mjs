// Netora landing page: icons, mobile menu, navbar border and progressive reveal. No dependencies beyond Lucide.
// Bookmarks from when the app lived at "/" (e.g. /#pon) still open the map.
if (/^#(demo|pon|local)(\/|$)/.test(location.hash)) location.replace("/app" + location.hash);
const root = document.documentElement;
root.classList.add("js");

globalThis.lucide?.createIcons({
  attrs: { "aria-hidden": "true", focusable: "false" },
});

// ---------- Navbar ----------
const nav = document.querySelector("[data-nav]");
const toggle = nav.querySelector("[data-toggle]");
const menu = document.getElementById(toggle.getAttribute("aria-controls"));
const desktop = matchMedia("(min-width: 60rem)");

function setMenu(open) {
  toggle.setAttribute("aria-expanded", String(open));
  toggle.setAttribute("aria-label", open ? "Cerrar menú" : "Abrir menú");
  menu.toggleAttribute("data-open", open);
}
toggle.addEventListener("click", () =>
  setMenu(toggle.getAttribute("aria-expanded") !== "true"),
);
menu.addEventListener("click", (e) => {
  if (e.target.closest("a")) setMenu(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && toggle.getAttribute("aria-expanded") === "true") {
    setMenu(false);
    toggle.focus();
  }
});
desktop.addEventListener("change", () => setMenu(false));

const onScroll = () => nav.toggleAttribute("data-scrolled", scrollY > 8);
addEventListener("scroll", onScroll, { passive: true });
onScroll();

// ---------- Progressive reveal ----------
const items = document.querySelectorAll("[data-reveal]");
// Items that share a parent appear one after another.
for (const el of items) {
  const siblings = [...el.parentElement.children].filter((c) =>
    c.hasAttribute("data-reveal"),
  );
  const i = siblings.indexOf(el);
  if (i > 0) el.style.transitionDelay = Math.min(i, 5) * 70 + "ms";
}
if ("IntersectionObserver" in globalThis) {
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.setAttribute("data-shown", "");
        io.unobserve(entry.target);
      }
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
  );
  items.forEach((el) => io.observe(el));
} else {
  items.forEach((el) => el.setAttribute("data-shown", ""));
}

document
  .querySelectorAll("[data-year]")
  .forEach((el) => (el.textContent = new Date().getFullYear()));
