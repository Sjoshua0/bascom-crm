// BASCOM CRM: shared server helpers (storage, passwords, sign-in tokens, dates).
// Rebuilt December 2026 after the original server source was lost; behaviour matches the live site.
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

export const store = () => getStore({ name: "bascom-crm", consistency: "strong" });

export const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });

export async function readKey(key, fallback) {
  const res = await store().getWithMetadata(key, { type: "json" });
  if (!res) return { data: fallback, exists: false, etag: null };
  return { data: res.data, exists: true, etag: res.etag || null };
}

// Read-modify-write with optimistic concurrency (ETag). The local dev sandbox
// returns no ETag, so there we fall back to a plain write.
export async function mutateKey(key, fallback, fn) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { data, exists, etag } = await readKey(key, structuredClone(fallback));
    const result = await fn(data);
    const opts = etag ? { onlyIfMatch: etag } : exists ? {} : { onlyIfNew: true };
    const w = await store().setJSON(key, data, opts);
    if (w?.modified !== false) return result;
    await new Promise((r) => setTimeout(r, 40 * (attempt + 1) + Math.random() * 40));
  }
  throw new Error("Could not save: too many simultaneous edits. Please retry.");
}

export const DB_KEY = "db";
export const USERS_KEY = "users";
export const emptyDb = () => ({ students: {}, sections: [], faculty: [], settings: {}, updatedAt: null });
export const nowIso = () => new Date().toISOString();

// ---------- passwords ----------
// New hashes: scrypt, 16-byte salt, 64-byte key (hex), recorded as scheme "scrypt64".
// Older accounts have only { salt, hash }; checkPassword also accepts the other common
// 64-byte schemes so those accounts keep working, and the API re-hashes on the next sign-in.
export function hashPassword(pw, salt = crypto.randomBytes(16).toString("hex")) {
  const hash = crypto.scryptSync(String(pw), salt, 64).toString("hex");
  return { salt, hash, scheme: "scrypt64" };
}
const LEGACY = [
  (pw, salt) => crypto.scryptSync(pw, salt, 64),
  (pw, salt) => crypto.scryptSync(pw, Buffer.from(salt, "hex"), 64),
  ...[100000, 210000, 310000, 120000, 600000, 10000, 1000].flatMap((n) => [
    (pw, salt) => crypto.pbkdf2Sync(pw, salt, n, 64, "sha512"),
    (pw, salt) => crypto.pbkdf2Sync(pw, Buffer.from(salt, "hex"), n, 64, "sha512"),
  ]),
];
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
// returns { ok, rehash } — rehash is true when the stored hash used an older scheme
export function checkPassword(pw, user) {
  if (!user?.salt || !user?.hash || typeof pw !== "string") return { ok: false };
  const want = Buffer.from(user.hash, "hex");
  if (user.scheme === "scrypt64") return { ok: same(crypto.scryptSync(pw, user.salt, 64), want), rehash: false };
  for (let i = 0; i < LEGACY.length; i++) if (same(LEGACY[i](pw, user.salt), want)) return { ok: true, rehash: i !== 0 || !user.scheme };
  return { ok: false };
}

// ---------- sign-in tokens (stateless, signed with APP_SECRET) ----------
const TOKEN_HOURS = 12;
function secret() {
  const s = process.env.APP_SECRET || process.env.APP_PASSWORD;
  if (!s) throw Object.assign(new Error("The server isn't configured (APP_SECRET is missing)."), { status: 500 });
  return s;
}
const b64u = (buf) => Buffer.from(buf).toString("base64url");
export function signToken(user) {
  const payload = b64u(JSON.stringify({ uid: user.id, exp: Date.now() + TOKEN_HOURS * 3600e3 }));
  const sig = b64u(crypto.createHmac("sha256", secret()).update(payload).digest());
  return `${payload}.${sig}`;
}
export function verifyToken(token) {
  const [payload, sig] = String(token || "").split(".");
  if (!payload || !sig) return null;
  const want = b64u(crypto.createHmac("sha256", secret()).update(payload).digest());
  if (!same(Buffer.from(sig), Buffer.from(want))) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}

// "YYYY-MM-DDTHH:MM" in the CRM's time zone (Central by default)
export function nowLocalIn(tz = process.env.APP_TIMEZONE || "America/Chicago") {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(new Date()).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour === "24" ? "00" : parts.hour}:${parts.minute}`;
}
