import { spawn, spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough, Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { makeError, mapYtDlpError } from "./errors.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INSTAGRAM_HELPER = path.join(__dirname, "instagram_fallback.py");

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
const MP4_FAMILY = new Set(["mp4", "m4v", "mov"]);
const MP4_AUDIO = new Set(["m4a", "mp4", "m4v", "mov", "aac", "mp3"]);
const AUDIO_ONLY_EXT = new Set(["m4a", "mp3", "aac", "ogg", "oga", "opus", "wav", "flac"]);

/* ------------------------------------------------------------------ */
/* low level                                                           */
/* ------------------------------------------------------------------ */

function collect(program, args, timeoutMs = 60000) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(program, args, {
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
      });
    } catch (err) {
      return resolve({ code: -1, stdout: "", stderr: String(err), spawnError: err });
    }

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill("SIGKILL"); } catch {}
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

function run(args, timeoutMs = 60000) {
  return collect(PYTHON, [...BASE, ...args], timeoutMs);
}

/* ------------------------------------------------------------------ */
/* format shaping                                                      */
/* ------------------------------------------------------------------ */

function shortCodec(v) {
  if (!v || v === "none" || /^unknown$/i.test(String(v))) return null;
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

function pickAudioPartner(video, audios) {
  if (!audios.length) return null;
  if (MP4_FAMILY.has(video.ext)) {
    const compatible = audios.filter((a) => MP4_AUDIO.has(a.ext));
    if (compatible.length) return compatible[0];
  }
  if (video.ext === "webm") {
    const webm = audios.find((a) => a.ext === "webm");
    if (webm) return webm;
  }
  return audios[0];
}

function mergeContainer(videoExt, audioExt) {
  if (MP4_FAMILY.has(videoExt) && MP4_AUDIO.has(audioExt)) return "mp4";
  if (videoExt === "webm" && audioExt === "webm") return "webm";
  return "mkv";
}

/**
 * Turn a yt-dlp info dict into a clean, deduplicated option list.
 *
 * Video options are offered as single files with sound, or (when the host has
 * ffmpeg) as a merged video+audio stream. Audio options are the platform's
 * own audio-only streams; when the platform only serves muxed video, ffmpeg
 * can extract an MP3 from the best muxed format. Image formats (including the
 * Instagram photo fallback) become the "Download Post" options.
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

    const rawExt = (f.ext || "").toLowerCase();
    const hasVCodec = Boolean(f.vcodec && f.vcodec !== "none");
    const hasACodec = Boolean(f.acodec && f.acodec !== "none");
    const codecsMissing = !f.vcodec && !f.acodec;
    // Instagram exposes progressive MP4 renditions without codec metadata.
    // They are silent video-only streams, so keep them as muted video options.
    const hasVideo = hasVCodec || (codecsMissing && MP4_FAMILY.has(rawExt));
    const hasAudio = hasACodec || (codecsMissing && AUDIO_ONLY_EXT.has(rawExt));

    let kind;
    if (hasVideo) kind = "video";
    else if (hasAudio) kind = "audio";
    else if (IMAGE_EXT.has(rawExt)) kind = "image";
    else continue;

    if (kind !== "image" && !f.url) continue;

    const height = Number(f.height) || 0;
    const width = Number(f.width) || 0;
    const sizeBytes = Number(f.filesize) || Number(f.filesize_approx) || null;
    const fps = Number(f.fps) || null;
    const bitrate =
      kind === "audio"
        ? Number(f.abr) || Number(f.tbr) || null
        : Number(f.tbr) || Number(f.vbr) || null;

    let label;
    let quality = null;
    let note = null;
    let muted = false;

    if (kind === "video") {
      // Vertical / square videos are better described by their dimensions
      // than by "height p" (a 720x1280 reel is 720p, not 1280p).
      const portrait = width && height && height >= width;
      quality = height ? (portrait ? `${width}x${height}` : `${height}p`) : "video";
      label = height ? (portrait ? `${width}×${height}` : `${height}p`) : "Video";
      if (fps && fps >= 48) label += ` ${Math.round(fps)}fps`;
      if (!hasAudio) {
        note = "video only · no sound";
        muted = true;
      }
    } else if (kind === "audio") {
      label = bitrate ? `Audio · ${Math.round(bitrate)} kbps` : "Audio";
      note = "audio only";
    } else {
      label = width && height ? `Image · ${width}×${height}` : "Image";
    }

    const rawProtocol = String(f.protocol || "");
    const isHls = /m3u8|hls/i.test(rawProtocol);
    const rawExtFallback =
      f.ext || (kind === "audio" ? "m4a" : kind === "image" ? "jpg" : "mp4");
    // ffmpeg pipes HLS to stdout as MPEG-TS (nothing touches disk), so the
    // offered file is a .ts container. Native HLS keeps the original container.
    const ext =
      isHls && hasFfmpeg && kind !== "image" ? "ts" : rawExtFallback;
    const suffix =
      kind === "video"
        ? quality || "video"
        : kind === "audio"
          ? bitrate
            ? `${Math.round(bitrate)}kbps`
            : "audio"
          : "image";
    const silentVideo = kind === "video" && !hasAudio;
    const filename = `${title} [${suffix}]${silentVideo ? " (muted)" : ""}.${ext}`;

    const opt = {
      formatId: String(f.format_id),
      kind,
      ext,
      label,
      quality,
      height,
      width,
      fps,
      hasAudio: kind === "video" ? hasAudio : kind === "audio" ? true : false,
      videoCodec: hasVideo ? shortCodec(f.vcodec) : null,
      audioCodec: hasAudio ? shortCodec(f.acodec) : null,
      sizeBytes,
      sizeLabel: formatBytes(sizeBytes),
      note,
      muted,
      filename,
      protocol: rawProtocol || null,
      hls: isHls,
      bitrate,
      recommended: false,
    };

    if (kind === "image") {
      opt.directUrl = f.url || null;
      opt.directHeaders = f.http_headers || info.http_headers || null;
    }

    consider(opt, (sizeBytes || 0) + (Number(f.tbr) || 0) * 1000);
  }

  let options = [...best.values()].map((v) => v.opt);

  // A page with no format list but a direct URL (single image, direct file).
  if (!options.length && info.url) {
    const ext = (info.ext || "bin").toLowerCase();
    const kind = IMAGE_EXT.has(ext) ? "image" : "video";
    const opt = {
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
      muted: false,
      filename: `${safeName(info.title || "file")}.${ext}`,
      protocol: null,
      hls: false,
      bitrate: null,
      recommended: false,
    };
    if (kind === "image") {
      opt.directUrl = info.url;
      opt.directHeaders = info.http_headers || null;
    }
    options.push(opt);
  }

  if (!options.length) return [];

  /* ---- video: offer one best file per resolution ------------------- */

  let videos = options.filter((o) => o.kind === "video");
  const audioBase = options
    .filter((o) => o.kind === "audio")
    .sort(
      (a, b) =>
        (b.bitrate || 0) - (a.bitrate || 0) ||
        (b.sizeBytes || 0) - (a.sizeBytes || 0),
    );
  const images = options
    .filter((o) => o.kind === "image")
    .sort(
      (a, b) =>
        (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0) ||
        (b.sizeBytes || 0) - (a.sizeBytes || 0),
    );

  const merged = [];
  if (hasFfmpeg && audioBase.length) {
    const muxedHeights = new Set(
      videos.filter((v) => v.hasAudio).map((v) => v.height || 0),
    );
    const sourceAudios = audioBase.filter((a) => !a.hls);
    const videoOnlyByHeight = new Map();
    const candidateScore = (v) =>
      (MP4_FAMILY.has(v.ext) ? 300 : 0) +
      (v.videoCodec === "H.264" ? 100 : 0) +
      (v.bitrate || 0) / 1000;

    for (const v of videos.filter((x) => !x.hasAudio && !x.hls)) {
      const key = v.height || 0;
      const cur = videoOnlyByHeight.get(key);
      if (!cur || candidateScore(v) > candidateScore(cur)) {
        videoOnlyByHeight.set(key, v);
      }
    }

    const hasKnownHeight = videos.some((v) => (v.height || 0) > 0);
    for (const [height, video] of videoOnlyByHeight) {
      // Skip metadata-less "video" rows when real resolutions exist; they are
      // the same content at an unknown size and only add noise.
      if (!height && hasKnownHeight) continue;
      if (muxedHeights.has(height)) continue;
      const audio = pickAudioPartner(video, sourceAudios);
      if (!audio) continue;
      const mergeExt = mergeContainer(video.ext, audio.ext);
      const sizeBytes =
        video.sizeBytes && audio.sizeBytes ? video.sizeBytes + audio.sizeBytes : null;
      merged.push({
        formatId: `${video.formatId}+${audio.formatId}`,
        kind: "video",
        ext: mergeExt,
        label: video.label,
        quality: video.quality,
        height: video.height,
        width: video.width,
        fps: video.fps,
        hasAudio: true,
        videoCodec: video.videoCodec,
        audioCodec: audio.audioCodec,
        sizeBytes,
        sizeLabel: formatBytes(sizeBytes),
        note: "video + audio",
        muted: false,
        filename: `${title} [${video.quality || "video"}].${mergeExt}`,
        protocol: null,
        hls: false,
        bitrate: video.bitrate,
        mode: "merge",
        recommended: false,
      });
    }

    if (merged.length) {
      const mergedHeights = new Set(merged.map((m) => m.height || 0));
      videos = videos.filter(
        (v) => !(!v.hasAudio && !v.hls && mergedHeights.has(v.height || 0)),
      );
      videos = [...videos, ...merged];
    }
  }

  // One video option per height: prefer files that already include sound,
  // then MP4 / H.264, then merged streams, then bitrate.
  const videoScore = (v) =>
    (v.hasAudio ? 100_000 : 0) +
    (MP4_FAMILY.has(v.ext) ? 10_000 : 0) +
    (v.videoCodec === "H.264" ? 1_000 : 0) +
    (v.mode === "merge" ? 500 : 0) +
    Math.min(v.bitrate || 0, 900);
  const videoByHeight = new Map();
  for (const v of videos) {
    const key = v.height || 0;
    const cur = videoByHeight.get(key);
    if (!cur || videoScore(v) > videoScore(cur)) videoByHeight.set(key, v);
  }
  videos = [...videoByHeight.values()].sort(
    (a, b) =>
      (b.height || 0) - (a.height || 0) ||
      Number(b.hasAudio) - Number(a.hasAudio) ||
      (b.bitrate || 0) - (a.bitrate || 0),
  );

  /* ---- audio: platform audio streams, or MP3 extracted from video -- */

  let audios = audioBase.slice(0, 4);
  if (!audios.length && hasFfmpeg) {
    const muxed = videos.filter((v) => v.hasAudio && v.mode !== "merge");
    if (muxed.length) {
      const src = [...muxed].sort(
        (a, b) =>
          (b.height || 0) - (a.height || 0) ||
          (b.bitrate || 0) - (a.bitrate || 0),
      )[0];
      audios = [
        {
          formatId: src.formatId,
          kind: "audio",
          ext: "mp3",
          label: "Audio · MP3 192 kbps",
          quality: null,
          height: 0,
          width: 0,
          fps: null,
          hasAudio: true,
          videoCodec: null,
          audioCodec: "MP3",
          sizeBytes: null,
          sizeLabel: null,
          note: "extracted from the video",
          muted: false,
          filename: `${title} [192kbps].mp3`,
          protocol: null,
          hls: src.hls,
          bitrate: 192,
          mode: "audio",
          recommended: false,
        },
      ];
    }
  }

  options = [...videos, ...audios, ...images.slice(0, 4)];

  // One recommended pick: best video with sound, else best video, audio or image.
  const recommended =
    videos.find((v) => v.hasAudio) || videos[0] || audios[0] || images[0];
  if (recommended) recommended.recommended = true;

  return options;
}

function categoriesFor(options, hasFfmpeg) {
  const hasVideo = options.some((o) => o.kind === "video");
  const hasAudio = options.some((o) => o.kind === "audio");
  const hasPost = options.some((o) => o.kind === "image");
  const anyMuxed = options.some((o) => o.kind === "video" && o.hasAudio);

  let videoReason = null;
  if (!hasVideo) {
    if (hasPost) {
      videoReason = "This link is a photo or image post; the platform returned no video stream. Use Download Post to save the image.";
    } else if (hasAudio) {
      videoReason = "This link contains audio only — the platform returned no video stream.";
    } else {
      videoReason = "No video stream was returned for this link.";
    }
  }

  let audioReason = null;
  if (!hasAudio) {
    if (anyMuxed && !hasFfmpeg) {
      audioReason = "This platform serves sound only inside the video file, and this server has no ffmpeg to separate it. Download Video keeps the sound.";
    } else if (anyMuxed) {
      audioReason = "The platform serves sound only inside the video file, and audio separation was not available for this link.";
    } else if (hasVideo) {
      audioReason = "The extractor returned only silent video tracks for this link — the platform offered no audio stream.";
    } else if (hasPost) {
      audioReason = "This link is a photo or image post; it has no audio track to download.";
    } else {
      audioReason = "No audio stream was returned for this link.";
    }
  }

  let postReason = null;
  if (!hasPost) {
    if (hasVideo) {
      postReason = "This is a video post — the platform exposed no separate photo or image for it. Use Download Video or Download Audio.";
    } else if (hasAudio) {
      postReason = "This is an audio-only link — the platform exposed no image or photo post.";
    } else {
      postReason = "No image or photo media was returned for this link.";
    }
  }

  return {
    video: { available: hasVideo, reason: videoReason },
    audio: { available: hasAudio, reason: audioReason },
    post: { available: hasPost, reason: postReason },
  };
}

function itemFrom(info, options, hasFfmpeg = false, playlistIndex = null) {
  const item = {
    title: info.title || "Untitled",
    thumbnail: pickThumbnail(info),
    duration: Number(info.duration) || null,
    uploader: info.uploader || info.channel || info.creator || null,
    webpageUrl: info.webpage_url || null,
    options,
    categories: categoriesFor(options, hasFfmpeg),
    // true when at least one video option already includes sound.
    muxedAvailable: options.some((o) => o.kind === "video" && o.hasAudio),
  };
  if (playlistIndex) item.playlistIndex = playlistIndex;
  return item;
}

/* ------------------------------------------------------------------ */
/* Instagram photo / mixed-carousel fallback                           */
/* ------------------------------------------------------------------ */

function isInstagramUrl(url) {
  try {
    return /(?:^|\.)instagram\.com$/i.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

async function resolveInstagramFallback(url) {
  const { code, stdout } = await collect(PYTHON, [INSTAGRAM_HELPER, url], 60000);
  if (code !== 0 || !stdout.trim()) return { ok: false };
  try {
    const info = JSON.parse(stdout);
    if (!info || info.error) return { ok: false };
    if (info._type === "playlist" || Array.isArray(info.formats) || info.formats) {
      return { ok: true, info };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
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
  if (!stdout.trim() && spawnError) {
    return { ok: false, error: mapYtDlpError(stderr) };
  }

  let info = null;
  if (code !== 0 || !stdout.trim()) {
    const mainError = mapYtDlpError(stderr);
    if (isInstagramUrl(url)) {
      // yt-dlp rejects photo posts and mixed carousels; the helper reads the
      // same Instagram payload and returns photo slides as image formats.
      const fallback = await resolveInstagramFallback(url);
      if (fallback.ok) info = fallback.info;
    }
    if (!info) return { ok: false, error: mainError };
  } else {
    try {
      info = JSON.parse(stdout);
    } catch {
      return { ok: false, error: makeError("PARSE", stderr) };
    }
  }

  // Carousels / multi-item posts arrive as a playlist.
  if (info._type === "playlist" && Array.isArray(info.entries)) {
    const entries = info.entries.slice(0, 15);
    const items = [];
    for (let idx = 0; idx < entries.length; idx++) {
      const entry = entries[idx];
      if (!entry) continue;
      const options = buildOptions(entry, hasFfmpeg);
      // The original playlist position (1-based) lets the download endpoint
      // select the exact video item with `-I <index>`.
      if (options.length) items.push(itemFrom(entry, options, hasFfmpeg, idx + 1));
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
      items: [itemFrom(info, options, hasFfmpeg)],
    },
  };
}

/**
 * Extract an MP3 from a single-file (muxed) video stream.
 *
 * yt-dlp streams the chosen format to stdout; ffmpeg reads that pipe and
 * emits MP3 frames on its stdout. Nothing touches disk.
 */
function spawnAudioExtract({ url, formatId, playlistIndex = 0, hls = false }) {
  const handle = new EventEmitter();
  const args = [
    ...BASE,
    "--quiet",
    "--no-warnings",
    "--no-progress",
    "--no-part",
    "-o",
    "-",
    ...JS_ARGS,
  ];
  if (hls) args.push("--downloader", "m3u8:ffmpeg");
  if (formatId) args.push("-f", formatId);
  if (playlistIndex > 0) args.push("-I", String(playlistIndex));
  else args.push("--no-playlist");
  args.push(url);

  const upstream = spawn(PYTHON, args, { windowsHide: true });
  const ffmpeg = spawn(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      "pipe:0",
      "-vn",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "192k",
      "-f",
      "mp3",
      "pipe:1",
    ],
    { windowsHide: true },
  );

  handle.stdout = ffmpeg.stdout;
  handle.stderr = new PassThrough();
  handle.emit("__noop__");

  let finished = false;
  const finish = (code) => {
    if (finished) return;
    finished = true;
    handle.emit("close", code);
  };

  upstream.stdout.on("error", () => {});
  ffmpeg.stdin.on("error", () => {});
  upstream.stdout.pipe(ffmpeg.stdin);

  upstream.stderr.on("data", (d) => handle.stderr.write(d));
  ffmpeg.stderr.on("data", (d) => handle.stderr.write(d));

  upstream.on("error", (err) => {
    handle.stderr.write(`\n${err.message}`);
    try { ffmpeg.kill("SIGKILL"); } catch {}
    finish(-1);
  });
  ffmpeg.on("error", (err) => {
    handle.stderr.write(`\n${err.message}`);
    try { upstream.kill("SIGKILL"); } catch {}
    finish(-1);
  });

  let upstreamCode = null;
  upstream.on("close", (code) => {
    upstreamCode = code;
    if (code !== 0) {
      try { ffmpeg.stdin.end(); } catch {}
    }
  });
  ffmpeg.on("close", (code) => {
    const ok = code === 0 && (upstreamCode === 0 || upstreamCode === null);
    if (!ok) {
      try { upstream.kill("SIGKILL"); } catch {}
    }
    finish(ok ? 0 : code || upstreamCode || 1);
  });

  handle.kill = () => {
    try { upstream.kill("SIGKILL"); } catch {}
    try { ffmpeg.kill("SIGKILL"); } catch {}
  };

  return handle;
}

/**
 * Spawn a download straight to stdout. Nothing is written to disk:
 * yt-dlp's output goes into the HTTP response as it arrives.
 */
export function spawnDownload({
  url,
  formatId,
  hls = false,
  ffmpeg = false,
  mode = null,
  playlistIndex = 0,
  ext = null,
}) {
  if (mode === "audio") {
    return spawnAudioExtract({ url, formatId, playlistIndex, hls });
  }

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

  if (mode === "merge" && ffmpeg) {
    // yt-dlp pipes merged streams through ffmpeg. A normal MP4 needs seeking
    // for its moov atom, which a pipe cannot do, so request fragmented MP4.
    const ffmpegArgs =
      ext === "mp4"
        ? "-f mp4 -movflags frag_keyframe+empty_moov+default_base_moof"
        : ext === "webm"
          ? "-f webm"
          : "-f matroska";
    args.push("--downloader-args", `ffmpeg_o:${ffmpegArgs}`);
  }

  if (formatId) args.push("-f", formatId);
  if (playlistIndex > 0) args.push("-I", String(playlistIndex));
  else args.push("--no-playlist");
  args.push("--concurrent-fragments", "4", url);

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

/**
 * Stream a direct image URL through the server without touching disk.
 * Used for image formats (e.g. Instagram photo posts / carousels) whose
 * signed URL is sealed inside the download token, never exposed to the browser.
 */
export function spawnDirectImage({ url, headers = {}, ext = "jpg" }) {
  const handle = new EventEmitter();
  const controller = new AbortController();
  const out = new PassThrough();
  const err = new PassThrough();
  handle.stdout = out;
  handle.stderr = err;

  let closed = false;
  const finish = (code) => {
    if (closed) return;
    closed = true;
    handle.emit("close", code);
  };
  const fail = (message) => {
    try { out.end(); } catch {}
    err.write(`${message}\n`);
    finish(1);
  };

  if (typeof fetch !== "function") {
    fail("Direct image streaming requires Node 18+ (fetch is unavailable)");
    return handle;
  }

  // Defer the async work so callers can attach listeners first.
  setImmediate(async () => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return fail("Image URL uses an unsupported protocol");
      }
      const res = await fetch(url, {
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
          Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
          ...(headers || {}),
        },
      });
      if (!res.ok || !res.body) return fail(`Image source returned HTTP ${res.status}`);
      const type = (res.headers.get("content-type") || "").toLowerCase();
      if (type && /^text\/|json|html/.test(type)) {
        return fail(`no media: image source returned unexpected content-type ${type}`);
      }
      const stream = Readable.fromWeb(res.body);
      let ended = false;
      const done = (code) => {
        if (ended) return;
        ended = true;
        finish(code);
      };
      stream.on("error", (e) => {
        if (controller.signal.aborted) return;
        err.write(`${e?.message || e}\n`);
        try { out.destroy(); } catch {}
        done(1);
      });
      // A server abort after the first chunk (probe) must not be logged as an error.
      out.on("close", () => {
        if (controller.signal.aborted && !closed) finish(0);
      });
      stream.on("end", () => {
        try { out.end(); } catch {}
        done(0);
      });
      stream.pipe(out);
    } catch (e) {
      if (!controller.signal.aborted) fail(e?.message || String(e));
    }
  });

  handle.kill = () => {
    try { controller.abort(); } catch {}
    try { out.destroy(); } catch {}
  };

  return handle;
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
