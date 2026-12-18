import crypto from "node:crypto";

/**
 * Short-lived HMAC tokens.
 *
 * A download token never contains the platform's CDN URL - only the page URL,
 * the chosen format id and a display filename. The CDN link is re-derived on
 * demand, so it is always fresh and never leaks to the browser.
 */
const SECRET = process.env.ACCESSHERE_SECRET || crypto.randomBytes(32).toString("hex");
const TTL_MS = 30 * 60 * 1000; // 30 minutes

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
