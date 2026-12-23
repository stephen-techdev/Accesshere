import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveMedia, spawnDownload, spawnDirectImage, engineInfo, formatBytes } from "./src/ytdlp.js";
import { signToken, verifyToken, sealSecret, openSecret } from "./src/tokens.js";
import { makeError, mapYtDlpError } from "./src/errors.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const isVercel = Boolean(process.env.VERCEL);

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", true);

// The interface can be hosted on another origin (the Vercel frontend calls
// this Node backend on Render). The API is public and every download link is
// signed, so open CORS is safe and keeps browser fetches working.
app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Access-Control-Max-Age", "86400");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: "16kb" }));
app.use(express.static(path.join(__dirname, "public"), { maxAge: "1h", etag: true }));

/* ------------------------------------------------------------------ */
/* per-IP rate limiting (in memory, per process)                       */
/* ------------------------------------------------------------------ */

const buckets = new Map();
function rateLimit(name, max, windowMs) {
  return (req, res, next) => {
    const key = `${name}:${req.ip || "unknown"}`;
    const now = Date.now();
    let b = buckets.get(key);
    if (!b || now > b.reset) {
      b = { count: 0, reset: now + windowMs };
      buckets.set(key, b);
    }
    b.count += 1;
    if (b.count > max) {
      const wait = Math.max(1, Math.ceil((b.reset - now) / 1000));
      res.setHeader("Retry-After", String(wait));
      const e = makeError("CLIENT_RATE_LIMIT");
      e.reason = `${e.reason} Retry in ${wait}s.`;
      return res.status(429).json({ ok: false, error: e });
    }
    next();
  };
}

// keep the map from growing forever
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of buckets) if (now > v.reset) buckets.delete(k);
}, 60_000).unref();

/* ------------------------------------------------------------------ */
/* URL hygiene                                                         */
/* ------------------------------------------------------------------ */

function isPrivateHost(host) {
  const h = host.toLowerCase();
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h === "[::1]") return true;
  if (h === "0.0.0.0" || h === "::1") return true;
  if (/^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  const m = h.match(/^172\.(\d{1,3})\./);
  if (m) {
    const n = Number(m[1]);
    if (n >= 16 && n <= 31) return true;
  }
  if (/^\[?f[cd][0-9a-f]{2}:/i.test(h)) return true;
  return false;
}

const STRIP_PARAMS = ["list", "index", "start_radio", "pp", "si", "feature", "fbclid", "igsh", "igshid"];

function normalizeUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, code: "NO_URL" };
  let s = raw.trim();
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;

  let u;
  try {
    u = new URL(s);
  } catch {
    return { ok: false, code: "INVALID_URL" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, code: "INVALID_URL" };
  if (isPrivateHost(u.hostname)) return { ok: false, code: "BLOCKED_HOST" };
  if (!u.hostname.includes(".")) return { ok: false, code: "INVALID_URL" };

  // Drop playlist / tracking params so a "watch" link stays a single item.
  for (const p of STRIP_PARAMS) u.searchParams.delete(p);

  // Normalise the common short forms.
  const host = u.hostname.replace(/^www\./, "");
  if (host === "youtu.be") {
    const id = u.pathname.split("/").filter(Boolean)[0];
    if (id) return { ok: true, url: `https://www.youtube.com/watch?v=${id}` };
  }
  if ((host === "instagram.com" || host === "tiktok.com") && !u.pathname.startsWith("/")) {
    return { ok: false, code: "INVALID_URL" };
  }

  return { ok: true, url: u.toString() };
}

/* ------------------------------------------------------------------ */
/* api                                                                 */
/* ------------------------------------------------------------------ */

app.get("/api/status", async (_req, res) => {
  if (isVercel) {
    return res.json({
      ok: true,
      name: "Accesshere",
      version: "1.0.0",
      engine: { ytdlp: null, ffmpeg: null, python: null, mergeSupported: false },
      deployment: "vercel",
      deploymentNote:
        "Vercel serverless cannot run yt-dlp or stream responses above 4.5 MB. Deploy the included Dockerfile on Render / Fly.io / Railway / a VPS for link downloads.",
      storage: "none",
      limits: { resolvePerWindow: 25, downloadPerWindow: 60, tokenMinutes: 30 },
    });
  }
  const engine = await engineInfo();
  res.json({
    ok: true,
    name: "Accesshere",
    version: "1.0.0",
    engine,
    deployment: "node",
    storage: "none",
    limits: { resolvePerWindow: 25, downloadPerWindow: 60, tokenMinutes: 30 },
  });
});

app.post("/api/resolve", rateLimit("resolve", 25, 10 * 60_000), async (req, res) => {
  if (isVercel) return res.status(422).json({ ok: false, error: makeError("DEPLOY_UNSUPPORTED") });
  const normalized = normalizeUrl(req.body?.url);
  if (!normalized.ok) {
    return res.status(normalized.code === "NO_URL" ? 400 : 422).json({
      ok: false,
      error: makeError(normalized.code, normalized.code === "BLOCKED_HOST" ? req.body?.url : null),
    });
  }

  let result;
  try {
    result = await resolveMedia(normalized.url);
  } catch (err) {
    return res.status(500).json({ ok: false, error: makeError("PARSE", err?.message) });
  }

  if (!result.ok) {
    const detail = String(result.error?.detail || "").replace(/\s+/g, " ").slice(0, 260);
    console.warn(`[resolve] ${result.error?.code}: ${detail || result.error?.title}`);
    return res.status(422).json({ ok: false, error: result.error, url: normalized.url });
  }

  // Attach a signed token to every option. The token carries no readable CDN
  // URL: direct image URLs and headers are sealed inside the token with AES-GCM.
  const data = { ...result.data, sourceUrl: normalized.url };
  data.items = data.items.map((item) => ({
    ...item,
    options: item.options.map((opt) => {
      const { directUrl, directHeaders, ...publicOpt } = opt;
      const payload = {
        u: normalized.url,
        f: opt.formatId,
        e: opt.ext,
        n: opt.filename,
        k: opt.kind,
        h: opt.hls ? 1 : 0,
        m: opt.mode || null,
        p: item.playlistIndex || 0,
      };
      if (directUrl) payload.x = sealSecret({ u: directUrl, h: directHeaders || null });
      return { ...publicOpt, token: signToken(payload) };
    }),
  }));

  res.json({ ok: true, data });
});

const CONTENT_TYPES = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mkv: "video/x-matroska",
  mov: "video/quicktime",
  flv: "video/x-flv",
  ts: "video/mp2t",
  m4a: "audio/mp4",
  mp3: "audio/mpeg",
  opus: "audio/ogg",
  ogg: "audio/ogg",
  wav: "audio/wav",
  aac: "audio/aac",
  flac: "audio/flac",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  heic: "image/heic",
};

function contentDisposition(filename, inline) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

app.get("/api/download", rateLimit("download", 60, 10 * 60_000), async (req, res) => {
  if (isVercel) return res.status(422).json({ ok: false, error: makeError("DEPLOY_UNSUPPORTED") });

  const payload = verifyToken(req.query.t);
  if (!payload) {
    return res.status(403).json({ ok: false, error: makeError("BAD_TOKEN") });
  }

  const probe = req.query.check === "1";
  const ext = String(payload.e || "mp4").toLowerCase();
  const filename = String(payload.n || `accesshere.${ext}`);
  const inline = req.query.inline === "1";
  const engine = await engineInfo();

  let direct = null;
  if (payload.x) {
    direct = openSecret(payload.x);
    if (!direct || !direct.u) {
      return res.status(403).json({ ok: false, error: makeError("BAD_TOKEN") });
    }
  }

  let child;
  try {
    child = direct
      ? spawnDirectImage({ url: direct.u, headers: direct.h || {}, ext })
      : spawnDownload({
          url: payload.u,
          formatId: payload.f || null,
          hls: Boolean(payload.h),
          ffmpeg: Boolean(engine.ffmpeg),
          mode: payload.m || null,
          playlistIndex: Number(payload.p) || 0,
          ext,
        });
  } catch (err) {
    return res.status(500).json({ ok: false, error: makeError("ENGINE_MISSING", err?.message) });
  }

  let started = false;
  let stderr = "";
  let finished = false;

  const failNow = (code) => {
    if (started || finished) return;
    finished = true;
    clearTimeout(firstByteTimer);
    const error = mapYtDlpError(stderr, code);
    if (!res.headersSent) res.status(422).json({ ok: false, error });
    else res.end();
  };

  // If the extractor hasn't produced a single byte in time, say so instead of hanging.
  const firstByteTimer = setTimeout(() => {
    if (started || finished) return;
    try { child.kill("SIGKILL"); } catch {}
    if (!res.headersSent) {
      finished = true;
      res.status(504).json({ ok: false, error: makeError("DOWNLOAD_TIMEOUT", stderr) });
    }
  }, 75_000);

  child.stderr.on("data", (d) => {
    stderr += d.toString("utf8");
    if (stderr.length > 8000) stderr = stderr.slice(-8000);
  });

  child.on("error", (err) => {
    stderr += `\n${err.message}`;
    failNow("ENGINE_MISSING");
  });

  child.stdout.once("data", (first) => {
    started = true;
    clearTimeout(firstByteTimer);

    // Probe mode: the real file is flowing, so the browser can safely ask for it.
    if (probe) {
      finished = true;
      try { child.kill("SIGKILL"); } catch {}
      return res.json({ ok: true, filename, contentType: CONTENT_TYPES[ext] || "application/octet-stream" });
    }

    res.status(200);
    res.setHeader("Content-Type", CONTENT_TYPES[ext] || "application/octet-stream");
    res.setHeader("Content-Disposition", contentDisposition(filename, inline));
    res.setHeader("Cache-Control", "no-store, no-transform");
    res.setHeader("X-Accesshere-Storage", "none");
    res.setHeader("X-Accel-Buffering", "no");
    if (payload.k === "image" || inline) res.setHeader("Content-Security-Policy", "sandbox");
    res.write(first);
    child.stdout.pipe(res);
  });

  child.on("close", (code) => {
    clearTimeout(firstByteTimer);
    if (!started) return failNow(code === 0 ? "EMPTY_RESPONSE" : "PARSE");
    if (!finished) {
      finished = true;
      res.end();
    }
  });

  // Client navigated away or cancelled: stop the upstream transfer immediately.
  res.on("close", () => {
    if (!finished) {
      finished = true;
      try {
        child.kill("SIGKILL");
      } catch {}
    }
  });
});

/* ------------------------------------------------------------------ */
/* fallbacks                                                           */
/* ------------------------------------------------------------------ */

app.use("/api", (_req, res) => {
  res.status(404).json({ ok: false, error: makeError("UNSUPPORTED") });
});

// SPA fallback (Express 5 has no bare "*" route).
app.use((req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  if (req.path.startsWith("/api/")) return next();
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

app.use((err, _req, res, _next) => {
  if (res.headersSent) return res.end();
  if (err?.type === "entity.parse.failed" || err?.status === 400) {
    return res.status(400).json({ ok: false, error: makeError("INVALID_URL", err.message) });
  }
  const error = makeError("PARSE", err?.message);
  res.status(500).json({ ok: false, error });
});

// Vercel's Node runtime imports this module as a handler - never listen there.
export default app;

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const engine = await engineInfo();
  app.listen(PORT, HOST, () => {
    console.log("");
    console.log("  Accesshere");
    console.log(`  http://${HOST === "0.0.0.0" ? "localhost" : HOST}:${PORT}`);
    console.log("");
    console.log(`  yt-dlp   ${engine.ytdlp || "NOT FOUND  ->  python -m pip install --upgrade yt-dlp"}`);
    console.log(`  ffmpeg   ${engine.ffmpeg || "not installed (single-file formats only)"}`);
    console.log(`  storage  none - downloads stream straight through`);
    console.log("");
  });
}
