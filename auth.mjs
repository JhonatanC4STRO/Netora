import { scrypt, randomBytes, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
const derive = promisify(scrypt);
export const roles = { admin: "Administrador", editor: "Editor", lector: "Lector" };
export const canEdit = (user) => user?.role === "admin" || user?.role === "editor";
export const minPassword = 10;
const N = 32768,
  r = 8,
  p = 1,
  options = { N, r, p, maxmem: 64 * 1024 * 1024 };

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await derive(password.normalize("NFC"), salt, 32, options);
  return ["scrypt", N, r, p, salt.toString("base64url"), key.toString("base64url")].join("$");
}
// A fixed hash keeps the timing similar when the email does not exist.
const dummy = await hashPassword(randomBytes(12).toString("hex"));
export async function verifyPassword(password, stored = dummy) {
  const [kind, n, rr, pp, salt, key] = String(stored).split("$");
  if (kind !== "scrypt") return false;
  const expected = Buffer.from(key, "base64url");
  const actual = await derive(String(password).normalize("NFC"), Buffer.from(salt, "base64url"), expected.length, {
    N: +n,
    r: +rr,
    p: +pp,
    maxmem: options.maxmem,
  });
  return timingSafeEqual(actual, expected);
}
export const newToken = () => randomBytes(32).toString("base64url");
export const hashToken = (token) => createHash("sha256").update(String(token)).digest("base64url");
// Readable temporary password: 4 groups of 4 characters without ambiguous ones.
export function temporaryPassword() {
  const abc = "abcdefghjkmnpqrstuvwxyzACDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = randomBytes(16);
  return Array.from(bytes, (b, i) => (i && i % 4 === 0 ? "-" : "") + abc[b % abc.length]).join("");
}
export function passwordProblem(password) {
  if (typeof password !== "string" || password.length < minPassword)
    return "La contraseña necesita al menos " + minPassword + " caracteres.";
  if (password.length > 200) return "La contraseña es demasiado larga.";
  return null;
}
export const validEmail = (s) => typeof s === "string" && s.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

// Failed logins per key (IP or email) in a sliding window.
export function limiter({ max = 10, windowMs = 15 * 60 * 1000, now = Date.now } = {}) {
  const fails = new Map();
  const recent = (key) => (fails.get(key) || []).filter((t) => now() - t < windowMs);
  return {
    blocked: (...keys) => keys.some((k) => recent(k).length >= max),
    fail: (...keys) => keys.forEach((k) => fails.set(k, [...recent(k), now()])),
    clear: (...keys) => keys.forEach((k) => fails.delete(k)),
  };
}
export function cookies(header = "") {
  return Object.fromEntries(
    header
      .split(";")
      .map((part) => part.trim().split("="))
      .filter(([k, v]) => k && v !== undefined)
      .map(([k, ...v]) => [k, decodeURIComponent(v.join("="))]),
  );
}
