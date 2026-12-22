import crypto from "node:crypto";

/**
 * Short-lived HMAC tokens.
 *
 * A download token never contains the platform's CDN URL in readable form:
 * the page URL and chosen format id are signed (and direct image URLs are
 * additionally sealed with AES-GCM). CDN links are re-derived on demand, so
 * they stay fresh and never leak to the browser.
 */
const SECRET = process.env.ACCESSHERE_SECRET || crypto.randomBytes(32).toString("hex");
const TTL_MS = 30 * 60 * 1000; // 30 minutes
const SEAL_KEY = crypto.createHash("sha256").update(`accesshere-seal:${SECRET}`).digest();

function sign(b64) {
  return crypto.createHmac("sha256", SECRET).update(b64).digest("base64url");
}

export function signToken(payload) {
  const body = { ...payload, exp: Date.now() + TTL_MS };
  const b64 = Buffer.from(JSON.stringify(body), "utf8").toString("base64url");
  return `${b64}.${sign(b64)}`;
}

export function verifyToken(token) {
  if (typeof token !== "string" || !token.includes(".")) return null;
  const [b64, sig] = token.split(".");
  if (!b64 || !sig) return null;

  const expected = sign(b64);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(b64, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!payload || typeof payload.exp !== "number" || payload.exp < Date.now()) return null;
  return payload;
}

/** Encrypt a small JSON value so a direct media URL stays hidden inside a token. */
export function sealSecret(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", SEAL_KEY, iv);
  const enc = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${enc.toString("base64url")}`;
}

export function openSecret(token) {
  if (typeof token !== "string") return null;
  const [ivB64, tagB64, dataB64] = token.split(".");
  if (!ivB64 || !tagB64 || !dataB64) return null;
  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      SEAL_KEY,
      Buffer.from(ivB64, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataB64, "base64url")),
      decipher.final(),
    ]);
    return JSON.parse(dec.toString("utf8"));
  } catch {
    return null;
  }
}
