/* ==========================================================================
   Accesshere — front-end controller
   ========================================================================== */
(() => {
  "use strict";

  // Base URL of the backend API. Empty on the Node host (same origin);
  // on Vercel it points at the current local tunnel published in config.js.
  let API = String(window.ACCESSHERE_API || "").replace(/\/+$/, "");
  const IS_VERCEL = /\.vercel\.app$/i.test(location.hostname);

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  const stage = $("#stage");
  const form = $("#linkForm");
  const input = $("#urlInput");
  const goBtn = $("#goBtn");
  const pasteBtn = $("#pasteBtn");
  const detected = $("#detected");
  const platforms = $("#platforms");
  const enginePill = $("#enginePill");
  const engineBar = $("#engineBar");
  const engineTitle = $("#engineTitle");
  const engineSub = $("#engineSub");
  const engineBtn = $("#engineBtn");
  const engineBtnIco = $("#engineBtnIco");
  const engineBtnLabel = $("#engineBtnLabel");
  const footEngine = $("#footEngine");
  const recentWrap = $("#recentWrap");
  const recentList = $("#recentList");
  const toasts = $("#toasts");

  const RECENT_KEY = "accesshere.recent.v1";
  const MAX_RECENT = 8;

  let busy = false;
  let lastUrl = "";
  let scanTimer = null;
  let engineState = "checking";
  let engineData = null;
  let engineRun = 0;

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------------------------------------------------------------- icons */

  const ICON = {
    video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="14" height="14" rx="3"/><path d="m17 10 4-2v8l-4-2"/></svg>',
    audio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V6l10-2v12"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/></svg>',
    image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-4.5-4.5L7 20"/></svg>',
    down: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11"/><path d="m7.5 11 4.5 4.5L16.5 11"/><path d="M5 20h14"/></svg>',
    spinner: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 3a9 9 0 1 0 9 9" /></svg>',
    alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4"/><path d="M12 17h.01"/><path d="M10.3 4.2 2.7 17.4A2 2 0 0 0 4.4 20.4h15.2a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0Z"/></svg>',
    bulb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2V18h6v-1.3c0-.8.4-1.5 1-2A7 7 0 0 0 12 2Z"/></svg>',
    link: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>',
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    ext: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
    power: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 3v9"/><path d="M6.4 6.4a8 8 0 1 0 11.2 0"/></svg>',
    ok: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m4 12 5 5L20 6"/></svg>',
    info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/></svg>',
    play: '<svg viewBox="0 0 24 24"><path d="M7 4.5v15l13-7.5Z"/></svg>',
  };

  /* ---------------------------------------------------------------- toast */

  function toast(message, kind = "info") {
    const t = document.createElement("div");
    t.className = `toast ${kind}`;
    const icon = kind === "ok" ? ICON.ok : kind === "err" ? ICON.alert : ICON.info;
    t.innerHTML = `${icon}<span>${esc(message)}</span>`;
    toasts.appendChild(t);
    setTimeout(() => {
      t.classList.add("out");
      setTimeout(() => t.remove(), 280);
    }, 3800);
  }

  /* ---------------------------------------------------------------- detect */

  const PLATFORMS = [
    [/(?:^|\.)instagram\.com$|(?:^|\.)instagr\.am$/, "instagram", "Instagram"],
    [/(?:^|\.)tiktok\.com$|(?:^|\.)vm\.tiktok\.com$/, "tiktok", "TikTok"],
    [/(?:^|\.)youtube\.com$|(?:^|\.)youtu\.be$|(?:^|\.)youtube-nocookie\.com$/, "youtube", "YouTube"],
    [/(?:^|\.)facebook\.com$|(?:^|\.)fb\.watch$|(?:^|\.)fb\.com$/, "facebook", "Facebook"],
    [/(?:^|\.)x\.com$|(?:^|\.)twitter\.com$|(?:^|\.)t\.co$/, "x", "X / Twitter"],
    [/(?:^|\.)reddit\.com$|(?:^|\.)redd\.it$/, "reddit", "Reddit"],
    [/(?:^|\.)pinterest\.[a-z.]+$|(?:^|\.)pin\.it$/, "pinterest", "Pinterest"],
    [/(?:^|\.)vimeo\.com$/, "vimeo", "Vimeo"],
    [/(?:^|\.)soundcloud\.com$/, "soundcloud", "SoundCloud"],
    [/(?:^|\.)snapchat\.com$/, "snapchat", "Snapchat"],
    [/(?:^|\.)threads\.(?:net|com)$/, "threads", "Threads"],
    [/(?:^|\.)twitch\.tv$/, "twitch", "Twitch"],
    [/(?:^|\.)dailymotion\.com$|(?:^|\.)dai\.ly$/, "dailymotion", "Dailymotion"],
    [/(?:^|\.)vk\.com$|(?:^|\.)vkvideo\.ru$/, "vk", "VK"],
    [/(?:^|\.)rumble\.com$/, "rumble", "Rumble"],
    [/(?:^|\.)tumblr\.com$/, "tumblr", "Tumblr"],
  ];

  function detectPlatform(raw) {
    let host;
    try {
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      host = u.hostname.toLowerCase().replace(/^www\./, "");
    } catch {
      return null;
    }
    for (const [re, id, name] of PLATFORMS) if (re.test(host)) return { id, name };
    return { id: null, name: host || "Link" };
  }

  function updateDetect() {
    const val = input.value.trim();
    const p = val ? detectPlatform(val) : null;
    $$("span", platforms).forEach((s) => s.classList.toggle("active", Boolean(p && s.dataset.p === p.id)));
    if (p) {
      detected.hidden = false;
      detected.textContent = `detected: ${p.name}`;
    } else {
      detected.hidden = true;
      detected.textContent = "";
    }
  }

  input.addEventListener("input", updateDetect);

  /* ---------------------------------------------------------------- status */

  function timeoutSignal(ms) {
    if (typeof AbortSignal !== "undefined" && AbortSignal.timeout) return AbortSignal.timeout(ms);
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), ms);
    return ctrl.signal;
  }

  // On Vercel the backend URL lives in /config.js and is republished whenever
  // the local tunnel reconnects. Re-read it before an engine start attempt so
  // an already-open tab can follow a new tunnel URL without a page reload.
  async function refreshApiBase() {
    if (!IS_VERCEL) return;
    try {
      const r = await fetch(`/config.js?cb=${Date.now()}`, { cache: "no-store", signal: timeoutSignal(5000) });
      if (!r.ok) return;
      const text = await r.text();
      const m = text.match(/const LOCAL_TUNNEL\s*=\s*"([^"]+)"/);
      if (!m) return;
      const u = new URL(m[1]);
      if (u.protocol === "https:" || u.protocol === "http:") API = u.origin;
    } catch {}
  }

  function describeError(err) {
    if (!err) return "network error";
    if (err.name === "TimeoutError" || err.name === "AbortError") return "request timed out";
    return String(err.message || err).slice(0, 160);
  }

  async function fetchStatus({ refresh = false, timeoutMs = 8000 } = {}) {
    if (refresh) await refreshApiBase();
    const r = await fetch(`${API}/api/status`, { cache: "no-store", signal: timeoutSignal(timeoutMs) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j?.ok) {
      const reason = j?.error?.title || `HTTP ${r.status}`;
      const err = new Error(reason);
      err.httpStatus = r.status;
      throw err;
    }
    return j;
  }

  function applyStatus(j) {
    const e = j.engine || {};
    if (e.ytdlp) {
      enginePill.textContent = `yt-dlp ${e.ytdlp}`;
      enginePill.className = "pill pill-quiet";
      enginePill.title = `Extractor ready${e.ffmpeg ? " · ffmpeg present (video+audio merge, MP3 audio)" : " · ffmpeg not installed (no merging or audio extraction)"}`;
    } else {
      enginePill.textContent = "engine missing";
      enginePill.className = "pill pill-warn";
      enginePill.title = "yt-dlp is not installed on this server. Run: python -m pip install --upgrade yt-dlp";
    }
    footEngine.textContent = `engine: ${e.ytdlp ? `yt-dlp ${e.ytdlp}` : "not installed"} · ffmpeg: ${e.ffmpeg ? "present" : "absent"}`;
    if (j.deploymentNote) enginePill.title = j.deploymentNote;
    return e;
  }

  function setOfflinePill() {
    enginePill.textContent = "server offline";
    enginePill.className = "pill pill-warn";
    enginePill.title = "The downloader engine is not responding.";
    footEngine.textContent = "engine: unreachable";
  }

  function setEngineState(state, { engine = null, detail = "", title = "", sub = "" } = {}) {
    engineState = state;
    engineBar.dataset.state = state;
    const ready = state === "ready";
    const busyState = state === "checking" || state === "starting";

    if (state === "ready") {
      const e = engine || engineData?.engine || {};
      engineTitle.textContent = "Engine ready";
      engineSub.textContent = `yt-dlp ${e.ytdlp || "installed"} · ${e.ffmpeg ? "ffmpeg ready" : "ffmpeg missing"} — paste any link below.`;
      engineBtnLabel.textContent = "Engine ready";
      engineBtnIco.innerHTML = ICON.ok;
    } else if (state === "starting") {
      engineTitle.textContent = "Starting engine…";
      engineSub.textContent = sub || "Waiting for the backend to respond. This can take up to 60 seconds.";
      engineBtnLabel.textContent = "Starting…";
      engineBtnIco.innerHTML = ICON.spinner;
    } else if (state === "checking") {
      engineTitle.textContent = "Checking engine…";
      engineSub.textContent = "Connecting to the downloader engine.";
      engineBtnLabel.textContent = "Please wait";
      engineBtnIco.innerHTML = ICON.spinner;
    } else if (state === "offline") {
      engineTitle.textContent = title || "Engine is off";
      engineSub.textContent = sub || `No response from the backend${detail ? ` (${detail})` : ""}. Press Start engine to try again.`;
      engineBtnLabel.textContent = "Start engine";
      engineBtnIco.innerHTML = ICON.power;
    } else {
      engineTitle.textContent = title || "Engine did not start";
      engineSub.textContent = sub || `The engine could not be reached${detail ? ` (${detail})` : ""}.`;
      engineBtnLabel.textContent = "Retry start";
      engineBtnIco.innerHTML = ICON.power;
    }

    engineBtn.disabled = ready || busyState;
    engineBtn.classList.toggle("spinning", busyState);
    input.disabled = !ready;
    pasteBtn.disabled = !ready;
    goBtn.disabled = !ready || busy;
    form.classList.toggle("locked", !ready);
    input.placeholder = ready
      ? "Paste a reel, video, post or image link…"
      : busyState
        ? "Starting engine…"
        : "Start the engine, then paste a link…";
  }

  async function initEngine() {
    setEngineState("checking");
    try {
      const j = await fetchStatus({ refresh: true });
      const e = applyStatus(j);
      if (!e.ytdlp) {
        setEngineState("error", { title: "Engine missing", sub: "The backend is online but yt-dlp is not installed on it." });
        return;
      }
      engineData = j;
      setEngineState("ready", { engine: e });
      input.focus({ preventScroll: true });
    } catch (err) {
      setOfflinePill();
      setEngineState("offline", { detail: describeError(err) });
    }
  }

  async function startEngine() {
    if (engineState === "starting" || engineState === "ready") return engineState === "ready";
    const run = ++engineRun;
    const startedAt = Date.now();
    const limitMs = 60000;
    let lastReason = "";
    setEngineState("starting");

    while (run === engineRun && Date.now() - startedAt < limitMs) {
      try {
        const j = await fetchStatus({ refresh: true, timeoutMs: 7000 });
        if (run !== engineRun) return false;
        const e = applyStatus(j);
        if (!e.ytdlp) {
          engineData = null;
          setEngineState("error", { title: "Engine missing", sub: "The backend is online, but yt-dlp is not installed on it." });
          return false;
        }
        engineData = j;
        setEngineState("ready", { engine: e });
        toast("Engine started — paste a link to get your file", "ok");
        input.focus({ preventScroll: true });
        return true;
      } catch (err) {
        lastReason = describeError(err);
        if (run !== engineRun) return false;
        const secs = Math.floor((Date.now() - startedAt) / 1000);
        engineSub.textContent = `Waiting for the engine… ${secs}s${lastReason ? ` (${lastReason})` : ""}`;
      }
      await new Promise((res) => setTimeout(res, 1800));
    }
    if (run !== engineRun) return false;
    setOfflinePill();
    setEngineState("error", {
      title: "Engine did not start",
      sub: `No response after 60s${lastReason ? ` (${lastReason})` : ""}. If your PC is off or asleep, turn it on first, then retry.`,
    });
    return false;
  }

  /* ---------------------------------------------------------------- render */

  const PLAYABLE_VIDEO = new Set(["mp4", "m4v", "mov", "webm"]);
  const MIME = {
    mp4: "video/mp4",
    m4v: "video/mp4",
    mov: "video/quicktime",
    webm: "video/webm",
    m4a: "audio/mp4",
    mp3: "audio/mpeg",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    gif: "image/gif",
  };

  const CAT_DEFS = [
    {
      key: "video",
      kind: "video",
      heading: "Download Video",
      sub: "Video file with picture",
      icon: ICON.video,
      fallbackReason: "The extractor returned no video stream for this link.",
    },
    {
      key: "audio",
      kind: "audio",
      heading: "Download Audio",
      sub: "Sound only — separate from the video",
      icon: ICON.audio,
      fallbackReason: "The extractor returned no audio stream for this link.",
    },
    {
      key: "post",
      kind: "image",
      heading: "Download Post",
      sub: "Photo / image from the post",
      icon: ICON.image,
      fallbackReason: "The extractor returned no photo or image for this link.",
    },
  ];

  function optionCard(opt) {
    const ico = opt.kind === "audio" ? ICON.audio : opt.kind === "image" ? ICON.image : ICON.video;
    const base = [];
    if (opt.ext) base.push(String(opt.ext).toUpperCase());
    if (opt.sizeLabel) base.push(opt.sizeLabel);
    if (opt.videoCodec) base.push(opt.videoCodec);
    if (opt.audioCodec) base.push(opt.audioCodec);
    const noteWarn = opt.muted || /no sound|silent/i.test(opt.note || "");
    let sub = base.map(esc).join(" · ");
    if (opt.note) sub += `${sub ? " · " : ""}<span class="${noteWarn ? "warn" : "soft"}">${esc(opt.note)}</span>`;

    const flags = [];
    if (opt.recommended) flags.push('<span class="opt-flag">Best pick</span>');
    if (opt.muted) flags.push('<span class="opt-flag muted-flag">Muted</span>');

    const previewAttr =
      opt.kind === "image" && opt.token
        ? ` data-preview="${esc(opt.token)}" role="button" tabindex="0" title="Open image preview in a new tab"`
        : "";
    const label = opt.label || "File";
    return `
      <div class="opt ${opt.recommended ? "rec" : ""}">
        <span class="opt-kind ${esc(opt.kind)}"${previewAttr}>${ico}</span>
        <div class="opt-info">
          <div class="opt-label">${esc(label)} ${flags.join("")}</div>
          <div class="opt-sub">${sub}</div>
        </div>
        <button type="button" class="opt-btn" data-dl="${esc(opt.token)}" aria-label="Download ${esc(label)}" title="Download ${esc(opt.filename || label)}">
          ${ICON.down}<span>Download</span>
        </button>
      </div>`;
  }

  function categoriesHtml(item) {
    const options = Array.isArray(item.options) ? item.options : [];
    const cats = item.categories || {};
    return `<div class="cats">${CAT_DEFS.map((cat) => {
      const opts = options.filter((o) => o.kind === cat.kind);
      const meta = cats[cat.key] || {};
      const available = opts.length > 0 && meta.available !== false;
      const stateHtml = available
        ? `<span class="cat-state ok">${opts.length} option${opts.length === 1 ? "" : "s"}</span>`
        : '<span class="cat-state off">Not available</span>';
      const body = available
        ? `<div class="opt-list">${opts.map(optionCard).join("")}</div>`
        : `<p class="cat-reason">${ICON.info}<span>${esc(meta.reason || cat.fallbackReason)}</span></p>`;
      return `
        <section class="cat cat-${cat.key}${available ? "" : " unavailable"}" aria-label="${esc(cat.heading)}">
          <div class="cat-head">
            <span class="cat-ico">${cat.icon}</span>
            <div class="cat-label">
              <h4>${esc(cat.heading)}</h4>
              <span>${esc(cat.sub)}</span>
            </div>
            ${stateHtml}
          </div>
          ${body}
        </section>`;
    }).join("")}</div>`;
  }

  function metaLine(data, item) {
    const bits = [];
    if (data?.extractor || item?.extractor) bits.push(`<span class="src"><i></i>${esc(data?.extractor || item?.extractor)}</span>`);
    if (item?.uploader) bits.push(`<span>${esc(item.uploader)}</span>`);
    const dur = item?.duration ?? data?.duration;
    if (dur) bits.push(`<span>${fmtDuration(dur)}</span>`);
    if (data?.isLive) bits.push('<span style="color:var(--amber)">● live</span>');
    return bits.join("");
  }

  function pickPlayableVideo(item) {
    const vids = (item.options || []).filter(
      (o) => o.kind === "video" && o.token && !o.hls && PLAYABLE_VIDEO.has(String(o.ext || "").toLowerCase()),
    );
    if (!vids.length) return null;
    // Preview uses the lightest playable file (smallest resolution) so the
    // preview does not stream a 4K file when a 360p/480p copy exists.
    const bySize = [...vids].sort((a, b) => (a.height || 1e9) - (b.height || 1e9));
    return bySize.find((o) => o.hasAudio) || bySize[0];
  }

  function pickImage(item) {
    return (item.options || []).find((o) => o.kind === "image" && o.token) || null;
  }

  function imgTag(src, fallbackSrc, cls = "") {
    const initial = src || fallbackSrc;
    if (!initial) return "";
    const fb = src && fallbackSrc ? ` data-fallback="${esc(fallbackSrc)}"` : "";
    return `<img class="${esc(cls)}" src="${esc(initial)}"${fb} alt="" loading="lazy" referrerpolicy="no-referrer" />`;
  }

  function previewHtml(item) {
    const video = pickPlayableVideo(item);
    const image = pickImage(item);

    if (video) {
      const src = `${API}/api/download?t=${encodeURIComponent(video.token)}&inline=1`;
      const poster = item.thumbnail ? ` poster="${esc(item.thumbnail)}"` : "";
      return `
        <div class="preview preview-video-wrap">
          <video class="preview-video" controls preload="none" playsinline${poster}>
            <source src="${esc(src)}" type="${esc(MIME[String(video.ext || "").toLowerCase()] || "video/mp4")}" />
          </video>
          <div class="preview-fallback" hidden>
            ${imgTag(item.thumbnail, null, "preview-img")}
            <p>Inline playback is not available for this link. <b>Download Video</b> below still works.</p>
          </div>
          <div class="preview-note"><span class="live-dot"></span> Actual video preview${video.label ? ` (${esc(video.label)})` : ""} — streamed on demand, nothing stored.</div>
        </div>`;
    }

    if (image) {
      const proxied = `${API}/api/download?t=${encodeURIComponent(image.token)}&inline=1`;
      const src = item.thumbnail || proxied;
      return `
        <div class="preview preview-image">
          ${imgTag(src, item.thumbnail ? proxied : null, "preview-img")}
          <div class="preview-note"><span class="live-dot"></span> Preview of the post image — streamed on demand, nothing stored.</div>
        </div>`;
    }

    if (item.thumbnail) {
      return `
        <div class="preview preview-image">
          ${imgTag(item.thumbnail, null, "preview-img")}
          <div class="preview-note"><span class="live-dot"></span> Preview image from the post.</div>
        </div>`;
    }

    return "";
  }

  function renderSingle(data) {
    const item = data.items[0];
    const url = data.sourceUrl || data.webpageUrl || "";
    stage.innerHTML = `
      <article class="card result fade-up">
        ${previewHtml(item)}
        <div class="result-head">
          <div class="meta">
            <h3>${esc(data.title || item.title || "Untitled")}</h3>
            <div class="meta-line">${metaLine(data, item)}</div>
            ${url ? `<div class="meta-url" title="${esc(url)}">${esc(url)}</div>` : ""}
            <div class="meta-actions">
              <button type="button" class="mini-btn" data-copy="${esc(url)}">${ICON.copy} Copy link</button>
              ${url ? `<a class="mini-btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${ICON.ext} Open original</a>` : ""}
            </div>
          </div>
        </div>
        <div class="options">
          <div class="options-title">
            <h4>Choose what to download</h4>
            <span>${esc(data.extractor || "source")} · streamed, not stored</span>
          </div>
          ${categoriesHtml(item)}
        </div>
      </article>`;
  }

  function renderCollection(data) {
    const items = data.items
      .map((item, i) => {
        const hasVideo = (item.options || []).some((o) => o.kind === "video");
        const bits = [];
        if (item.uploader) bits.push(item.uploader);
        if (item.duration) bits.push(fmtDuration(item.duration));
        const imageOpt = (item.options || []).find((o) => o.kind === "image" && o.token);
        const proxied = imageOpt ? `${API}/api/download?t=${encodeURIComponent(imageOpt.token)}&inline=1` : "";
        const thumbSrc = item.thumbnail || proxied;
        const thumbFb = item.thumbnail && proxied ? ` data-fallback="${esc(proxied)}"` : "";
        return `
          <div class="col-item">
            <div class="col-top">
              <div class="col-thumb">
                ${thumbSrc ? `<img src="${esc(thumbSrc)}"${thumbFb} alt="" loading="lazy" referrerpolicy="no-referrer" />` : ""}
                ${hasVideo ? `<span class="col-play">${ICON.play}</span>` : ""}
              </div>
              <div class="col-meta">
                <div class="col-title">${esc(item.title || `Item ${i + 1}`)}</div>
                <div class="col-sub">${bits.length ? bits.map(esc).join(" · ") : `Item ${i + 1}`}</div>
              </div>
            </div>
            ${categoriesHtml(item)}
          </div>`;
      })
      .join("");

    stage.innerHTML = `
      <article class="collection fade-up">
        <div class="card">
          <div class="col-head">
            <div>
              <h3>${esc(data.title || "Collection")}</h3>
              <div class="col-head-sub">Each item has its own Download Video, Download Audio and Download Post choices.</div>
            </div>
            <span class="pill pill-quiet">${esc(data.count)} items · ${esc(data.extractor || "")}</span>
          </div>
          ${items}
        </div>
      </article>`;
  }

  function renderError(error, url, status) {
    const canRetry = error?.retry !== false;
    stage.innerHTML = `
      <article class="card error-card fade-up">
        <div class="error-head">
          <div class="error-ico">${ICON.alert}</div>
          <div class="error-body">
            <div class="error-code">✕ ${esc(error?.code || "FAILED")}${status ? ` · HTTP ${esc(status)}` : ""}</div>
            <div class="error-title">${esc(error?.title || "Could not get this file")}</div>
            <p class="error-reason">${esc(error?.reason || "The server could not explain why.")}</p>
            ${error?.hint ? `<div class="error-hint">${ICON.bulb}<div><b>What to do:</b> ${esc(error.hint)}</div></div>` : ""}
            ${error?.detail ? `<details class="tech"><summary>Technical detail from the extractor</summary><pre>${esc(error.detail)}</pre></details>` : ""}
            <div class="error-foot">
              ${canRetry && url ? `<button type="button" class="mini-btn" data-retry>${ICON.arrow} Try again</button>` : ""}
              <span class="muted" style="font-size:12px">The reason above comes straight from the extractor — nothing is guessed.</span>
            </div>
          </div>
        </div>
      </article>`;
  }

  function renderLoading() {
    stage.innerHTML = `
      <div class="card scan-card fade-up">
        <div class="scan-top">
          <div class="scan-ring" aria-hidden="true"></div>
          <div>
            <div class="scan-title">Searching the link</div>
            <div class="scan-step" id="scanStep">Starting…</div>
          </div>
        </div>
        <div class="scan-bar" aria-hidden="true"></div>
        <div class="skeleton-grid" aria-hidden="true">${'<div class="skel"></div>'.repeat(6)}</div>
      </div>`;
  }

  function cycleScanSteps() {
    const steps = [
      "Contacting the platform…",
      "Finding the video, image and audio streams…",
      "Reading available qualities and sizes…",
      "Preparing the preview and download options…",
    ];
    let i = 0;
    const el = () => document.getElementById("scanStep");
    if (el()) el().textContent = steps[0];
    scanTimer = setInterval(() => {
      i = (i + 1) % steps.length;
      const node = el();
      if (node) node.textContent = steps[i];
    }, 1400);
  }

  function stopScan() {
    if (scanTimer) clearInterval(scanTimer);
    scanTimer = null;
  }

  /* ---------------------------------------------------------------- actions */

  function setBusy(on) {
    busy = on;
    goBtn.disabled = on || engineState !== "ready";
    $(".btn-label", goBtn).textContent = on ? "Searching…" : "Search link";
    form.classList.toggle("busy", on);
  }

  async function submit(rawUrl) {
    const url = (rawUrl ?? input.value).trim();
    if (!url) {
      toast("Paste a link first", "err");
      input.focus();
      return;
    }
    if (busy) return;
    if (engineState !== "ready") {
      toast("Start the engine first", "info");
      return;
    }
    lastUrl = url;
    setBusy(true);
    renderLoading();
    cycleScanSteps();
    stage.scrollIntoView({ behavior: "smooth", block: "nearest" });

    try {
      const res = await fetch(`${API}/api/resolve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const json = await res.json().catch(() => null);
      stopScan();

      if (!res.ok || !json?.ok) {
        if ([502, 503, 530].includes(res.status)) {
          setOfflinePill();
          if (engineState === "ready") setEngineState("offline", { detail: `HTTP ${res.status}` });
        }
        const error = json?.error || { code: "UNKNOWN", title: "Request failed", reason: `Server answered HTTP ${res.status}.` };
        renderError(error, url, res.status);
        return;
      }
      if (json.data.kind === "collection") renderCollection(json.data);
      else renderSingle(json.data);
      saveRecent(url, json.data.title);
    } catch (err) {
      stopScan();
      setOfflinePill();
      if (engineState === "ready") setEngineState("offline", { detail: describeError(err) });
      renderError(
        {
          code: "ENGINE_OFFLINE",
          title: "Engine stopped responding",
          reason: "The downloader backend did not answer. The tunnel may be reconnecting or the engine may have stopped.",
          hint: "Press Retry to start the engine again. If your PC is off or asleep, turn it on first.",
          detail: describeError(err),
          retry: true,
        },
        url,
      );
    } finally {
      setBusy(false);
    }
  }

  function triggerDownload(token) {
    let frame = document.getElementById("dlFrame");
    if (!frame) {
      frame = document.createElement("iframe");
      frame.id = "dlFrame";
      frame.hidden = true;
      frame.style.display = "none";
      document.body.appendChild(frame);
    }
    frame.src = `${API}/api/download?t=${encodeURIComponent(token)}`;
    setTimeout(() => {
      // let the browser pick up the response, then clear the frame
      try { frame.src = "about:blank"; } catch {}
    }, 90_000);
  }

  async function handleDownload(btn) {
    const token = btn.dataset.dl;
    if (!token || btn.classList.contains("busy")) return;
    const original = btn.innerHTML;
    btn.classList.add("busy");
    btn.innerHTML = `${ICON.spinner}<span>Starting…</span>`;

    try {
      // Probe first: the server only answers OK once the first byte of the
      // real file is flowing. If the extractor refuses, we can show the reason.
      const res = await fetch(`${API}/api/download?t=${encodeURIComponent(token)}&check=1`, { cache: "no-store" });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        const error = json?.error;
        toast(error?.title ? `${error.title}` : "Download refused", "err");
        showInlineError(error || { code: "FAILED", title: "Download failed", reason: `HTTP ${res.status}` });
        return;
      }
      triggerDownload(token);
      toast("Download started — your browser is saving it", "ok");
    } catch {
      toast("Network error while starting the download", "err");
    } finally {
      btn.classList.remove("busy");
      btn.innerHTML = original;
    }
  }

  function showInlineError(error) {
    $$(".inline-error", stage).forEach((n) => n.remove());
    const wrap = document.createElement("div");
    wrap.className = "inline-error";
    wrap.innerHTML = `
      <div class="card error-card" style="margin-top:12px">
        <div class="error-head">
          <div class="error-ico">${ICON.alert}</div>
          <div class="error-body">
            <div class="error-code">✕ ${esc(error.code || "DOWNLOAD_FAILED")}</div>
            <div class="error-title" style="font-size:16px">${esc(error.title || "Download refused")}</div>
            <p class="error-reason">${esc(error.reason || "")}</p>
            ${error.hint ? `<div class="error-hint">${ICON.bulb}<div><b>What to do:</b> ${esc(error.hint)}</div></div>` : ""}
            ${error.detail ? `<details class="tech"><summary>Technical detail</summary><pre>${esc(error.detail)}</pre></details>` : ""}
          </div>
        </div>
      </div>`;
    stage.prepend(wrap);
    wrap.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  /* ---------------------------------------------------------------- stage events */

  stage.addEventListener("click", (e) => {
    const dl = e.target.closest("[data-dl]");
    if (dl) return handleDownload(dl);

    const preview = e.target.closest("[data-preview]");
    if (preview) {
      window.open(`${API}/api/download?t=${encodeURIComponent(preview.dataset.preview)}&inline=1`, "_blank", "noopener");
      return;
    }

    if (e.target.closest("[data-retry]")) {
      (async () => {
        if (engineState === "ready") return submit(lastUrl);
        const ok = await startEngine();
        if (ok && lastUrl) submit(lastUrl);
      })();
      return;
    }

    const copy = e.target.closest("[data-copy]");
    if (copy) {
      const text = copy.dataset.copy;
      navigator.clipboard?.writeText(text).then(
        () => toast("Link copied", "ok"),
        () => toast("Could not copy", "err"),
      );
    }
  });

  stage.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const preview = e.target.closest("[data-preview]");
    if (!preview) return;
    e.preventDefault();
    window.open(`${API}/api/download?t=${encodeURIComponent(preview.dataset.preview)}&inline=1`, "_blank", "noopener");
  });

  // Resource errors do not bubble; capture them for preview fallbacks.
  stage.addEventListener(
    "error",
    (e) => {
      const t = e.target;
      if (t instanceof HTMLImageElement && t.dataset.fallback) {
        if (t.src !== t.dataset.fallback) {
          const fallback = t.dataset.fallback;
          delete t.dataset.fallback;
          t.src = fallback;
          return;
        }
        delete t.dataset.fallback;
      }
      if (t instanceof HTMLImageElement) {
        t.style.visibility = "hidden";
        return;
      }
      let vid = null;
      if (t instanceof HTMLVideoElement) vid = t;
      else if (t && t.tagName === "SOURCE" && t.parentElement instanceof HTMLVideoElement) vid = t.parentElement;
      if (vid && vid.classList.contains("preview-video")) {
        vid.style.display = "none";
        const wrap = vid.closest(".preview");
        const fb = wrap?.querySelector(".preview-fallback");
        if (fb) fb.hidden = false;
        const note = wrap?.querySelector(".preview-note");
        if (note) note.style.display = "none";
      }
    },
    true,
  );

  /* ---------------------------------------------------------------- form */

  engineBtn.addEventListener("click", () => {
    startEngine();
  });

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    submit();
  });

  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      input.value = "";
      updateDetect();
      stage.innerHTML = "";
    }
  });

  pasteBtn.addEventListener("click", async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text || !text.trim()) return toast("Clipboard is empty", "err");
      input.value = text.trim();
      updateDetect();
      submit();
    } catch {
      input.focus();
      toast("Your browser blocked clipboard access — press Ctrl+V in the box", "info");
    }
  });

  // Pasting anywhere on the page should land in the box.
  document.addEventListener("paste", (e) => {
    if (e.target === input || busy) return;
    const text = (e.clipboardData?.getData("text") || "").trim();
    if (!/^https?:\/\//i.test(text) && !/^[\w-]+(\.[\w-]+)+/.test(text)) return;
    e.preventDefault();
    input.value = text;
    updateDetect();
    if (e.clipboardData.getData("text").length > 10) input.focus();
  });

  /* ---------------------------------------------------------------- recent */

  function getRecent() {
    try {
      const arr = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  }

  function saveRecent(url, title) {
    const arr = getRecent().filter((x) => x.u !== url);
    arr.unshift({ u: url, t: title || "", ts: Date.now() });
    localStorage.setItem(RECENT_KEY, JSON.stringify(arr.slice(0, MAX_RECENT)));
    renderRecent();
  }

  function timeAgo(ts) {
    const s = Math.floor((Date.now() - ts) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)} min ago`;
    if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
    return `${Math.floor(s / 86400)} d ago`;
  }

  function renderRecent() {
    const arr = getRecent();
    recentWrap.hidden = arr.length === 0;
    recentList.innerHTML = arr
      .map(
        (x) => `
        <button type="button" class="rec-item" data-url="${esc(x.u)}">
          <span class="rec-ico">${ICON.link}</span>
          <span class="rec-text">
            <span class="rec-url">${esc(x.u)}</span>
            <span class="rec-when">${esc(timeAgo(x.ts))}</span>
          </span>
          <span class="rec-arrow">${ICON.arrow}</span>
        </button>`,
      )
      .join("");
  }

  recentList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-url]");
    if (!btn) return;
    input.value = btn.dataset.url;
    updateDetect();
    submit(btn.dataset.url);
  });

  $("#clearRecent").addEventListener("click", () => {
    localStorage.removeItem(RECENT_KEY);
    renderRecent();
  });

  /* ---------------------------------------------------------------- helpers */

  function fmtDuration(sec) {
    const s = Math.round(Number(sec) || 0);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = (n) => String(n).padStart(2, "0");
    return h ? `${h}:${pad(m)}:${pad(r)}` : `${m}:${pad(r)}`;
  }

  /* ---------------------------------------------------------------- boot */

  initEngine();
  renderRecent();
})();
