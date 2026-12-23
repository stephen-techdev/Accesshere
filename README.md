# Accesshere

Paste a public post, reel or video link, preview it, and download it as **video**, **audio** or the **post image**. The server streams media straight through to the browser — no media is written to disk, no upload folder, no account.

Every result shows three clearly separated groups: **Download Video**, **Download Audio** and **Download Post**. When a group has files they are listed with format, size and codec details; when the platform does not expose that kind of media, the group explains the actual reason instead (for example, a photo post has no video or audio stream).

If a link cannot be fetched at all, Accesshere says **why** using a specific reason code (private post, region block, bot check, expired format, login wall, …), not a generic error.

## Features

- Resolve public links from Instagram (reels, videos, photo posts, carousels and mixed carousels), TikTok, YouTube, Facebook, X, Reddit, Pinterest, Vimeo, SoundCloud and 1000+ other extractors
- Preview the media straight from the post: inline video player for video links and the post image for photo links (plus thumbnails for audio-only links and collection items)
- Three download groups on every item:
  - **Download Video** — the actual video formats the platform serves. On hosts with `ffmpeg`, split video+audio streams are merged on the fly into a streamable fragmented MP4/WebM; without `ffmpeg` the video-only streams are listed and clearly labelled **Muted**
  - **Download Audio** — the platform's own audio-only streams (M4A, Opus, MP3, …). When a platform only serves sound inside a muxed video file and `ffmpeg` is present, an MP3 is extracted on the fly through a `yt-dlp → ffmpeg` pipe
  - **Download Post** — photo / image files from image posts, photo carousels and image formats. Instagram photo posts and image carousels are read through a small fallback helper (`src/instagram_fallback.py`) because yt-dlp alone rejects those posts
- Multi-item posts (e.g. Instagram carousels, mixed photo+video carousels) are shown item by item, each with its own video / audio / post choices
- One-click download with a signed, 30-minute token; CDN links are sealed inside tokens (AES-GCM) and never exposed or stored
- Recent links kept only in `localStorage` in your browser
- **Start engine** control above the link box: the page checks the backend on load, and if it is not answering yet the link box stays locked with a **Start engine** button that retries for up to 60 seconds. Once the engine answers, the box unlocks and you can paste a link. The button is still needed because the backend runs on a PC that can be off, asleep or offline.
- Per-IP rate limiting, SSRF guard (blocks localhost/private ranges)
- Streams download with `Content-Disposition: attachment`; cancelling stops the upstream transfer
- Works without `ffmpeg`; install it on the host for video+audio merging and MP3 audio extraction

## Run locally

Requires Node 20+, Python 3.10+.

```bash
npm install
python -m pip install --upgrade "yt-dlp[default]"
npm start
# http://localhost:3000
```

Optional: install `ffmpeg` (e.g. `winget install Gyan.FFmpeg` on Windows) to enable merged video+audio downloads and MP3 audio extraction.

Environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address (`127.0.0.1` for the local host daemon, which is reached through the Cloudflare relay) |
| `ACCESSHERE_SECRET` | random per boot | HMAC key for download tokens (also derives the AES-GCM sealing key) |
| `ACCESSHERE_PYTHON` | `python` (win) / `python3` | Python interpreter that has `yt_dlp` |

## API

| Endpoint | Description |
|---|---|
| `GET /api/status` | Engine version, ffmpeg presence, limits |
| `POST /api/resolve` `{ "url": "..." }` | Returns metadata, preview thumbnail, `categories` (`video` / `audio` / `post` availability + reasons) and options, each with a signed `token` |
| `GET /api/download?t=<token>` | Streams the file as an attachment |
| `GET /api/download?t=<token>&check=1` | Probe: returns `{ ok: true }` once the first byte is flowing, otherwise the reason |
| `GET /api/download?t=<token>&inline=1` | Inline stream used by the preview player and image preview |

Errors have the shape:

```json
{ "ok": false, "error": { "code": "PRIVATE", "title": "This post is private", "reason": "...", "hint": "...", "detail": "..." } }
```

## Deploy

### Current live setup — Cloudflare Worker + local PC relay

Live site: <https://accesshere.accesshere.workers.dev>

The interface (`public/`) is served by a Cloudflare Worker using Workers
static assets. There is no separate backend hostname or subdomain: `/api/*`
on the same origin is relayed to the full Node backend running on the Windows
PC through a Durable Object.

How it works:

- `worker/index.js` — Worker entry plus the `Relay` Durable Object. Static
  assets are served from `./public`; `/api/*` goes to `Relay`. The Durable
  Object holds one outbound WebSocket from the host daemon, forwards each API
  request to it, streams binary response chunks back, and answers `503`
  `ENGINE_OFFLINE` when no PC is connected.
- `scripts/relay-client.mjs` — runs inside the host daemon. It keeps an
  outbound WebSocket to `wss://accesshere.accesshere.workers.dev/__relay`
  (authenticated with the `RELAY_TOKEN` secret), fetches each request from
  `http://127.0.0.1:3111`, and streams responses back in 256 KB chunks with a
  small flow-control window. It reconnects automatically and aborts local
  downloads when the browser cancels.
- `scripts/host.mjs` — local host daemon. It starts `server.js` bound to
  `127.0.0.1:3111` (with `ffmpeg.exe` / `ffprobe.exe` from
  `%LOCALAPPDATA%\Programs\Accesshere` on `PATH`), starts the relay client,
  restarts either part if it exits, and writes `status.json`.
- `wrangler.jsonc` — Worker config: static assets binding `ASSETS`, Durable
  Object binding `RELAY`, SQLite-backed `Relay` migration.

Deploy / update the Worker:

```bash
npx wrangler deploy
```

Rotate the relay token (save the same value to
`%LOCALAPPDATA%\Programs\Accesshere\relay-token.txt` on the PC):

```bash
npx wrangler secret put RELAY_TOKEN
```

Windows persistence:

- `%LOCALAPPDATA%\Programs\Accesshere\` holds `ffmpeg.exe`, `ffprobe.exe`,
  `relay-token.txt`, `start-host.vbs`, `status.json` and rotating `logs/`
- `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Accesshere Host.lnk`
  launches `start-host.vbs` at logon (hidden window)

Run it manually from the repo instead:

```powershell
node scripts/host.mjs
# status: %LOCALAPPDATA%\Programs\Accesshere\status.json
```

Caveats:

- The PC must stay powered on, connected and logged in; if it sleeps, shuts
  down or loses connectivity the page shows **Engine offline** until the PC
  and daemon are back. That is why the Start engine button remains.
- Downloads flow PC → Cloudflare → browser, so the PC's internet **upload**
  speed caps download throughput. A slow uplink means slow downloads; if the
  PC is asleep or offline nothing can be downloaded.
- The Worker URL `accesshere.accesshere.workers.dev` stays fixed; no custom
  domain, tunnel URL or extra subdomain is involved in this setup.

### Docker (alternative long-running host)

The included `Dockerfile` runs the full Node + yt-dlp + ffmpeg stack on any
long-running host:

```bash
docker build -t accesshere .
docker run -p 3000:3000 accesshere
```

The image installs `yt-dlp[default]` (includes `yt-dlp-ejs`) and yt-dlp is
given `--js-runtimes node` so it can solve YouTube's JS challenges. The API
sends open CORS headers. Note that datacenter IPs are often rejected by
YouTube (`SOURCE_BLOCKED`); a host on a residential connection is preferred.

HLS formats (e.g. SoundCloud) stream through ffmpeg to stdout as MPEG-TS
(`.ts`), so no fragment touches disk on hosts that have ffmpeg. Without ffmpeg
the native HLS downloader runs in a private temp folder that is removed after
the request.

## Notes

- Only **public** content can be fetched. Private accounts, members-only and age-restricted posts are reported with their real reason.
- Downloading may conflict with platform terms of service; use for content you have the right to save.
- YouTube separates video and audio tracks. With ffmpeg the merged options (fragmented MP4) and separate audio streams are offered; without ffmpeg each stream is offered as its own file and clearly labelled.
- Instagram photo-only posts and photo carousels use `src/instagram_fallback.py`, which reads the same logged-out GraphQL payload yt-dlp uses and returns photo slides as image formats. Direct image URLs are sealed inside the signed download token and streamed by the server; nothing is stored.
