/* ==========================================================================
   Accesshere — front-end controller
   ========================================================================== */
(() => {
  "use strict";

  // Base URL of the backend API. Empty on the Node host (same origin);
  // the Render backend when this interface is served statically from Vercel.
  const API = String(window.ACCESSHERE_API || "").replace(/\/+$/, "");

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
  const footEngine = $("#footEngine");
  const recentWrap = $("#recentWrap");
  const recentList = $("#recentList");
  const localFiles = $("#localFiles");
  const fileInput = $("#fileInput");
  const dropZone = $("#dropZone");
  const toasts = $("#toasts");

  const RECENT_KEY = "accesshere.recent.v1";
  const MAX_RECENT = 8;

  let busy = false;
  let lastUrl = "";
  let scanTimer = null;
  let localUrls = [];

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
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/></svg>',
    arrow: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>',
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

  async function loadStatus() {
    try {
      const r = await fetch(`${API}/api/status`, { cache: "no-store" });
      const j = await r.json();
      const e = j.engine || {};
      if (e.ytdlp) {
        enginePill.textContent = `yt-dlp ${e.ytdlp}`;
        enginePill.className = "pill pill-quiet";
        enginePill.title = `Extractor ready${e.ffmpeg ? " · ffmpeg present" : " · ffmpeg not installed"}`;
      } else {
        enginePill.textContent = "engine missing";
        enginePill.className = "pill pill-warn";
        enginePill.title = "yt-dlp is not installed on this server. Run: python -m pip install --upgrade yt-dlp";
      }
      footEngine.textContent = `engine: ${e.ytdlp ? `yt-dlp ${e.ytdlp}` : "not installed"} · ffmpeg: ${e.ffmpeg ? "present" : "absent"}`;
      if (j.deploymentNote) {
        enginePill.title = j.deploymentNote;
      }
    } catch {
      enginePill.textContent = "server offline";
      enginePill.className = "pill pill-warn";
      footEngine.textContent = "engine: unreachable";
    }
  }

  /* ---------------------------------------------------------------- render */

  function optionCard(opt) {
    const ico = opt.kind === "audio" ? ICON.audio : opt.kind === "image" ? ICON.image : ICON.video;
    const parts = [String(opt.ext || "").toUpperCase()];
    if (opt.sizeLabel) parts.push(opt.sizeLabel);
    if (opt.videoCodec) parts.push(opt.videoCodec);
    if (opt.audioCodec) parts.push(opt.audioCodec);
    const noteHtml = opt.note ? ` · <span class="warn">${esc(opt.note)}</span>` : "";
    const flags = [];
    if (opt.recommended) flags.push('<span class="opt-flag">Best pick</span>');
    if (opt.note) flags.push('<span class="opt-flag muted-flag">muted</span>');
    const previewAttr = opt.kind === "image" ? ` data-preview="${esc(opt.token)}" title="Preview in a new tab"` : "";
    return `
      <div class="opt ${opt.recommended ? "rec" : ""}">
        <span class="opt-kind ${esc(opt.kind)}"${previewAttr}>${ico}</span>
        <div class="opt-info">
          <div class="opt-label">${esc(opt.label)} ${flags.join("")}</div>
          <div class="opt-sub">${parts.map(esc).join(" · ")}${noteHtml}</div>
        </div>
        <button type="button" class="opt-btn" data-dl="${esc(opt.token)}" aria-label="Download ${esc(opt.label)}" title="Download ${esc(opt.filename)}">
          ${ICON.down}
        </button>
      </div>`;
  }

  function optionList(options, muxedAvailable) {
    let hint = "";
    if (options.some((o) => o.kind === "video") && !muxedAvailable) {
      hint = `
        <div class="error-hint" style="margin: 0 0 12px">
          ${ICON.bulb}
          <div><b>Heads up:</b> this platform serves video and sound as separate streams for this post. Pick a video below and an audio track from the same list — or install <code>ffmpeg</code> on the server to offer one merged file.</div>
        </div>`;
    }
    return `${hint}<div class="opt-list">${options.map(optionCard).join("")}</div>`;
  }

  function metaLine(data, item) {
    const bits = [];
    if (data.extractor) bits.push(`<span class="src"><i></i>${esc(data.extractor)}</span>`);
    if (item && item.uploader) bits.push(`<span>${esc(item.uploader)}</span>`);
    const dur = item?.duration ?? data.duration;
    if (dur) bits.push(`<span>${fmtDuration(dur)}</span>`);
    if (data.isLive) bits.push('<span style="color:var(--amber)">● live</span>');
    return bits.join("");
  }

  function renderSingle(data) {
    const item = data.items[0];
    const thumb = item.thumbnail
      ? `<div class="thumb"><img src="${esc(item.thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()"><span class="play">${ICON.play}</span></div>`
      : "";
    const url = data.sourceUrl || data.webpageUrl || "";
    stage.innerHTML = `
      <article class="card result fade-up">
        <div class="result-head">
          ${thumb}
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
            <h4>Available files</h4>
            <span>${item.options.length} option${item.options.length === 1 ? "" : "s"} · streamed, not stored</span>
          </div>
          ${optionList(item.options, item.muxedAvailable)}
        </div>
      </article>`;
  }

  function renderCollection(data) {
    const items = data.items
      .map(
        (item, i) => `
        <div class="col-item">
          <div class="col-thumb">${item.thumbnail ? `<img src="${esc(item.thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}</div>
          <div class="col-body">
            <div class="col-title">${esc(item.title || `Item ${i + 1}`)}</div>
            ${optionList(item.options, item.muxedAvailable)}
          </div>
        </div>`,
      )
      .join("");

    stage.innerHTML = `
      <article class="collection fade-up">
        <div class="card">
          <div class="col-head">
            <h3>${esc(data.title || "Collection")}</h3>
            <span class="pill pill-quiet">${data.count} items · ${esc(data.extractor || "")}</span>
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
            <div class="scan-title">Reading the link</div>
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
      "Extracting media info…",
      "Listing available formats and sizes…",
      "Checking what can be streamed…",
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
    goBtn.disabled = on;
    $(".btn-label", goBtn).textContent = on ? "Reading…" : "Get file";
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
        const error = json?.error || { code: "UNKNOWN", title: "Request failed", reason: `Server answered HTTP ${res.status}.` };
        renderError(error, url, res.status);
        return;
      }
      if (json.data.kind === "collection") renderCollection(json.data);
      else renderSingle(json.data);
      saveRecent(url, json.data.title);
    } catch {
      stopScan();
      renderError(
        {
          code: "OFFLINE",
          title: "Cannot reach Accesshere",
          reason: API
            ? "The downloader backend is not responding. Free instances sleep after inactivity, so the first request can take up to a minute."
            : "The page loaded but the local server is no longer responding.",
          hint: API ? "Wait a few seconds and hit Retry." : "Make sure `npm start` is still running, then retry.",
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
    btn.classList.add("busy");
    btn.innerHTML = ICON.spinner;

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
      btn.innerHTML = ICON.down;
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

    if (e.target.closest("[data-retry]")) return submit(lastUrl);

    const copy = e.target.closest("[data-copy]");
    if (copy) {
      const text = copy.dataset.copy;
      navigator.clipboard?.writeText(text).then(
        () => toast("Link copied", "ok"),
        () => toast("Could not copy", "err"),
      );
    }
  });

  /* ---------------------------------------------------------------- form */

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

  /* ---------------------------------------------------------------- local files */

  function fmtBytes(n) {
    if (!Number.isFinite(n) || n <= 0) return "0 B";
    const u = ["B", "KB", "MB", "GB"];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${u[i]}`;
  }

  function addLocalFiles(fileList) {
    const files = [...fileList];
    if (!files.length) return;
    for (const file of files) {
      const url = URL.createObjectURL(file);
      localUrls.push(url);
      const row = document.createElement("div");
      row.className = "lf";
      row.innerHTML = `
        <span class="lf-ico">${ICON.file}</span>
        <div class="lf-info">
          <div class="lf-name" title="${esc(file.name)}">${esc(file.name)}</div>
          <div class="lf-size">${esc(fmtBytes(file.size))} · ${esc(file.type || "file")} · 0 bytes uploaded</div>
        </div>
        <a class="dl" href="${url}" download="${esc(file.name)}">${ICON.down} Download</a>`;
      localFiles.prepend(row);
    }
    toast(`${files.length} file${files.length === 1 ? "" : "s"} ready — local links only`, "ok");
    fileInput.value = "";
  }

  dropZone.addEventListener("click", () => fileInput.click());
  dropZone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener("change", () => addLocalFiles(fileInput.files));

  ["dragenter", "dragover"].forEach((ev) =>
    dropZone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropZone.classList.add("over");
    }),
  );
  ["dragleave", "drop"].forEach((ev) =>
    dropZone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropZone.classList.remove("over");
    }),
  );
  dropZone.addEventListener("drop", (e) => {
    if (e.dataTransfer?.files?.length) addLocalFiles(e.dataTransfer.files);
  });
  // Stop the browser from navigating away when a file is dropped elsewhere.
  ["dragover", "drop"].forEach((ev) =>
    window.addEventListener(ev, (e) => e.preventDefault()),
  );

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

  window.addEventListener("beforeunload", () => {
    for (const u of localUrls) URL.revokeObjectURL(u);
  });

  /* ---------------------------------------------------------------- boot */

  loadStatus();
  renderRecent();
  input.focus({ preventScroll: true });
})();
