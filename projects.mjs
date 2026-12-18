// Reglas de nombre de ciudad. Sin dependencias de Node: también lo importa el navegador.
const MAX_ID = 40;
const MAX_NAME = 60;

export const reserved = new Set(["users", "me", "login", "logout", "password", "health", "projects", "config"]);

export const validId = (id) =>
  typeof id === "string" && id.length <= MAX_ID && /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(id);

export function cleanName(name) {
  if (typeof name !== "string") return null;
  const t = name.trim();
  return t && t.length <= MAX_NAME ? t : null;
}

export function slugify(name, taken) {
  const base =
    String(name)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, MAX_ID)
      .replace(/-+$/, "") || "ciudad";
  const free = (id) => !taken.has(id) && !reserved.has(id);
  if (free(base)) return base;
  for (let n = 2; ; n++) {
    const suffix = `-${n}`;
    const id = base.slice(0, MAX_ID - suffix.length).replace(/-+$/, "") + suffix;
    if (free(id)) return id;
  }
}

export function pickProject(hashId, storedId, list) {
  const has = (id) => list.some((p) => p.id === id);
  const denied = !!hashId && !has(hashId);
  if (hashId && !denied) return { id: hashId, denied };
  if (storedId && has(storedId)) return { id: storedId, denied };
  return { id: list[0]?.id ?? null, denied };
}
