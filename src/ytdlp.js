import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { makeError, mapYtDlpError } from "./errors.js";

const PYTHON =
  process.env.ACCESSHERE_PYTHON || (process.platform === "win32" ? "python" : "python3");

const BASE = ["-m", "yt_dlp"];

// YouTube serves JS challenges from datacenter IPs; yt-dlp solves them with
// Node + yt-dlp-ejs when a runtime is enabled explicitly (only Deno is on by
// default). Detect Node once and pass it through if this host has it.
const JS_RUNTIME = (() => {
  const bin = process.env.ACCESSHERE_JS_RUNTIME || "node";
  try {
    const probe = spawnSync(bin, ["--version"], { windowsHide: true, timeout: 5000 });
    return probe.status === 0 ? bin : null;
  } catch {
    return null;
  }
})();
const JS_ARGS = JS_RUNTIME ? ["--js-runtimes", JS_RUNTIME] : [];
const IMAGE_EXT = new Set(["jpg", "jpeg", "png", "webp", "gif", "heic", "avif", "bmp"]);
const SKIP_EXT = new Set(["mhtml", "json", "txt", "vtt", "srt", "ttml", "dfxp"]);

/* ------------------------------------------------------------------ */
/* low level                                                           */
/* ------------------------------------------------------------------ */

function run(args, timeoutMs = 60000) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(PYTHON, [...BASE, ...args], { windowsHide: true });
    } catch (err) {
      return resolve({ code: -1, stdout: "", stderr: String(err), spawnError: err });
    }

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.on("data", (d) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: `${stderr}\n${err.message}`, spawnError: err });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

/* ------------------------------------------------------------------ */
/* format shaping                                                      */
/* ------------------------------------------------------------------ */

function shortCodec(v) {
  if (!v || v === "none") return null;
  if (/avc|h264/i.test(v)) return "H.264";
  if (/hev|h265/i.test(v)) return "H.265";
  if (/av01|av1/i.test(v)) return "AV1";
  if (/vp0?9/i.test(v)) return "VP9";
  if (/vp0?8/i.test(v)) return "VP8";
  if (/mp4a|aac/i.test(v)) return "AAC";
  if (/opus/i.test(v)) return "Opus";
  if (/vorbis/i.test(v)) return "Vorbis";
  return String(v).split(".")[0].slice(0, 10);
}

export function formatBytes(bytes) {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null;
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let n = bytes;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

export function safeName(input, fallback = "accesshere") {
  const base = String(input || fallback)
    .replace(/[\u0000-\u001f<>:"/\\|?*\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (base || fallback).slice(0, 90);
}

function pickThumbnail(info) {
  if (info.thumbnail) return info.thumbnail;
  const thumbs = Array.isArray(info.thumbnails) ? info.thumbnails.filter(Boolean) : [];
  if (!thumbs.length) return null;
  const sorted = [...thumbs].sort(
    (a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0),
  );
  return sorted[0]?.url || null;
}

/**
 * Turn a yt-dlp info dict into a clean, deduplicated option list.
 * Only single-file formats are offered: that is what lets us stream
 * without ever writing to disk.
 */
function buildOptions(info, hasFfmpeg = false) {
  const formats = Array.isArray(info.formats) ? info.formats.filter(Boolean) : [];
  const title = safeName(info.title || info.id || "media");
  const best = new Map();

  const consider = (opt, score) => {
    const key = `${opt.kind}:${opt.height || 0}:${opt.hasAudio ? 1 : 0}:${opt.ext}`;
    const current = best.get(key);
    if (!current || score > current.score) best.set(key, { opt, score });
  };

  for (const f of formats) {
    if (!f.format_id) continue;
    if (f.format_note === "storyboard" || f.ext === "sb0") continue;
    if (SKIP_EXT.has(f.ext)) continue;

    const hasVideo = Boolean(f.vcodec && f.vcodec !== "none");
    const hasAudio = Boolean(f.acodec && f.acodec !== "none");

    let kind;
    if (hasVideo) kind = "video";
    else if (hasAudio) kind = "audio";
    else if (IMAGE_EXT.has(f.ext)) kind = "image";
    else continue;

    const height = Number(f.height) || 0;
    const width = Number(f.width) || 0;
    const sizeBytes = Number(f.filesize) || Number(f.filesize_approx) || null;
    const fps = Number(f.fps) || null;
    const bitrate = Number(f.abr) || Number(f.tbr) || null;

    let label;
    let quality = null;
    let note = null;

    if (kind === "video") {
      quality = height ? `${height}p` : "video";
      label = height ? `${height}p` : "Video";
      if (fps && fps >= 48) label += ` ${Math.round(fps)}fps`;
      if (!hasAudio) note = "video only · no sound";
    } else if (kind === "audio") {
      label = bitrate ? `Audio · ${Math.round(bitrate)} kbps` : "Audio";
      note = "audio only";
    } else {
      label = height && width ? `Image · ${width}×${height}` : "Image";
    }

    const rawProtocol = String(f.protocol || "");
    const isHls = /m3u8|hls/i.test(rawProtocol);
    const rawExt = f.ext || (kind === "audio" ? "m4a" : kind === "image" ? "jpg" : "mp4");
    // ffmpeg pipes HLS to stdout as MPEG-TS (nothing touches disk), so the
    // offered file is a .ts container. Native HLS keeps the original container.
    const ext = isHls && hasFfmpeg && kind !== "image" ? "ts" : rawExt;
    const suffix =
      kind === "video" ? quality || "video" : kind === "audio" ? (bitrate ? `${Math.round(bitrate)}kbps` : "audio") : "image";
    const silentVideo = kind === "video" && !hasAudio;
    const filename = `${title} [${suffix}]${silentVideo ? " (muted)" : ""}.${ext}`;

    consider(
      {
        formatId: f.format_id,
        kind,
        ext,
        label,
        quality,
        height,
        width,
        fps,
        hasAudio,
        videoCodec: shortCodec(f.vcodec),
        audioCodec: hasAudio ? shortCodec(f.acodec) : null,
        sizeBytes,
        sizeLabel: formatBytes(sizeBytes),
        note,
        filename,
        protocol: rawProtocol || null,
        hls: isHls,
      },
      (sizeBytes || 0) + (Number(f.tbr) || 0) * 1000,
    );
  }

  const options = [...best.values()].map((v) => v.opt);

  // A page with no format list but a direct URL (single image, direct file).
  if (!options.length && info.url) {
    const ext = (info.ext || "bin").toLowerCase();
    const kind = IMAGE_EXT.has(ext) ? "image" : "video";
    options.push({
      formatId: null,
      kind,
      ext,
      label: kind === "image" ? "Image" : "File",
      quality: null,
      height: Number(info.height) || 0,
      width: Number(info.width) || 0,
      fps: null,
      hasAudio: kind === "video",
      videoCodec: null,
      audioCodec: null,
      sizeBytes: Number(info.filesize) || null,
      sizeLabel: formatBytes(Number(info.filesize) || null),
      note: null,
      filename: `${safeName(info.title || "file")}.${ext}`,
      protocol: null,
      hls: false,
    });
  }

  const rank = { video: 0, image: 1, audio: 2 };
  options.sort((a, b) => {
    if (rank[a.kind] !== rank[b.kind]) return rank[a.kind] - rank[b.kind];
    if (a.kind === "video") {
      if (b.height !== a.height) return b.height - a.height;
      return Number(b.hasAudio) - Number(a.hasAudio);
    }
    return (b.sizeBytes || 0) - (a.sizeBytes || 0);
  });

  // One recommended pick.
  // 1) highest resolution that already carries sound (pre-muxed formats),
  // 2) otherwise a sane video-only default: 720p mp4, else best mp4.
  //    (Streaming platforms like YouTube split video/audio into DASH tracks;
  //    without ffmpeg on the host we cannot mux them into one file.)
  const recommended =
    options.find((o) => o.kind === "video" && o.hasAudio) ||
    options.find((o) => o.kind === "video" && o.height === 720 && o.ext === "mp4") ||
    options.find((o) => o.kind === "video" && o.ext === "mp4") ||
    options.find((o) => o.kind === "video") ||
    options[0];
  if (recommended) recommended.recommended = true;

  return options;
}

function itemFrom(info, options) {
  return {
    title: info.title || "Untitled",
    thumbnail: pickThumbnail(info),
    duration: Number(info.duration) || null,
    uploader: info.uploader || info.channel || info.creator || null,
    webpageUrl: info.webpage_url || null,
    options,
    // true when at least one option is a single file that already has sound.
    // When false, the platform only served separate video/audio tracks.
    muxedAvailable: options.some((o) => o.kind === "video" && o.hasAudio),
  };
}

/* ------------------------------------------------------------------ */
/* public api                                                          */
/* ------------------------------------------------------------------ */

export async function resolveMedia(url) {
  const args = [
    "-J",
    "--no-warnings",
    "--no-progress",
    "--socket-timeout",
    "20",
    "--retries",
    "2",
    "--extractor-retries",
    "1",
    "--playlist-items",
    "1-15",
    ...JS_ARGS,
    url,
  ];

  const { code, stdout, stderr, timedOut, spawnError } = await run(args, 80000);
  const hasFfmpeg = Boolean((await engineInfo()).ffmpeg);

  if (spawnError && /ENOENT/.test(String(spawnError.message))) {
    return { ok: false, error: makeError("ENGINE_MISSING", spawnError.message) };
  }
  if (timedOut) return { ok: false, error: makeError("TIMEOUT") };
  if (!stdout.trim()) return { ok: false, error: mapYtDlpError(stderr) };
  if (code !== 0) return { ok: false, error: mapYtDlpError(stderr) };

  let info;
  try {
    info = JSON.parse(stdout);
  } catch {
    return { ok: false, error: makeError("PARSE", stderr) };
  }

  // Carousels / multi-item posts arrive as a playlist.
  if (info._type === "playlist" && Array.isArray(info.entries)) {
    const entries = info.entries.filter(Boolean).slice(0, 15);
    const items = [];
    for (const entry of entries) {
      const options = buildOptions(entry, hasFfmpeg);
      if (options.length) items.push(itemFrom(entry, options));
    }
    if (!items.length) return { ok: false, error: makeError("NO_MEDIA") };
    return {
      ok: true,
      data: {
        kind: "collection",
        title: info.title || "Collection",
        extractor: info.extractor_key || info.extractor || null,
        webpageUrl: info.webpage_url || url,
        count: items.length,
        items,
      },
    };
  }

  const options = buildOptions(info, hasFfmpeg);
  if (!options.length) return { ok: false, error: makeError("NO_MEDIA") };

  return {
    ok: true,
    data: {
      kind: "single",
      title: info.title || "Untitled",
      extractor: info.extractor_key || info.extractor || null,
      uploader: info.uploader || info.channel || info.creator || null,
      duration: Number(info.duration) || null,
      thumbnail: pickThumbnail(info),
      webpageUrl: info.webpage_url || url,
      isLive: Boolean(info.is_live),
      count: 1,
      items: [itemFrom(info, options)],
    },
  };
}

/**
 * Spawn a download straight to stdout. Nothing is written to disk:
 * yt-dlp's output goes into the HTTP response as it arrives.
 */
export function spawnDownload({ url, formatId, hls = false, ffmpeg = false }) {
  const args = ["--quiet", "--no-warnings", "--no-progress", "--no-part", "-o", "-", ...JS_ARGS];
  let cwd;
  let tmpDir = null;

  if (hls) {
    if (ffmpeg) {
      // ffmpeg reads the HLS manifest and pipes the stream straight to stdout,
      // so no fragment ever touches the disk.
      args.push("--downloader", "m3u8:ffmpeg");
    } else {
      // Native HLS writes one short-lived fragment at a time in the working
      // directory; point it at a private OS temp folder and remove it after.
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "accesshere-hls-"));
      cwd = tmpDir;
    }
  }

  if (formatId) args.push("-f", formatId);
  args.push("--concurrent-fragments", "4", "--no-playlist", url);

  const child = spawn(PYTHON, [...BASE, ...args], { windowsHide: true, cwd });

  if (tmpDir) {
    const cleanup = () => {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    };
    child.once("close", cleanup);
    child.once("error", cleanup);
  }

  return child;
}

let cachedEngine = null;
export async function engineInfo(force = false) {
  if (cachedEngine && !force) return cachedEngine;

  const [version, ffmpeg] = await Promise.all([
    run(["--version"], 20000),
    new Promise((resolve) => {
      let out = "";
      const c = spawn("ffmpeg", ["-version"], { windowsHide: true });
      c.stdout.on("data", (d) => (out += d.toString()));
      c.on("error", () => resolve(null));
      c.on("close", (code) => resolve(code === 0 ? out.split(/\r?\n/)[0] : null));
    }),
  ]);

  cachedEngine = {
    ytdlp: version.stdout.trim() || null,
    ffmpeg,
    python: PYTHON,
    mergeSupported: Boolean(ffmpeg),
  };
  return cachedEngine;
}
