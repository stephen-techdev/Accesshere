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
- **Start engine** control above the link box: the page checks the backend on load, and if it is not answering yet the link box stays locked with a **Start engine** button that retries for up to 60 seconds (re-reading `/config.js` on Vercel so it follows a new tunnel URL). Once the engine answers, the box unlocks and you can paste a link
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
| `HOST` | `0.0.0.0` | Bind address (`127.0.0.1` for the local host daemon, which is exposed through a tunnel) |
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

### Current live setup — local PC backend + Cloudflare Quick Tunnel

The Vercel frontend (<https://accesshere-stephen08.vercel.app>) is static; the
full Node backend runs on a Windows PC on a residential connection and is
exposed through a free Cloudflare Quick Tunnel. Residential IPs are not blocked
by YouTube/Instagram the way Render's datacenter IPs are.

`scripts/host.mjs` is the local host daemon. It:

- starts `server.js` bound to `127.0.0.1:3111` with `ffmpeg.exe` / `ffprobe.exe`
  from `%LOCALAPPDATA%\Programs\Accesshere` added to `PATH`
- starts `cloudflared.exe tunnel --no-autoupdate --url http://127.0.0.1:3111`
- parses the current `https://<random>.trycloudflare.com` URL, verifies
  `/api/status` through it, writes it into `public/config.js`
  (`// local-tunnel-url` marker), commits that single file and pushes `main`
- restarts `server.js` / `cloudflared.exe` automatically if either exits, and
  updates the config again whenever the Quick Tunnel URL changes

Vercel's Git integration auto-deploys the config commit, so the stable frontend
URL always follows the current tunnel URL. `public/config.js` only uses the
tunnel URL on `*.vercel.app` hosts; locally the frontend calls same-origin.

Windows persistence:

- `%LOCALAPPDATA%\Programs\Accesshere\` holds `cloudflared.exe`, `ffmpeg.exe`,
  `ffprobe.exe`, `start-host.vbs`, `status.json` and rotating `logs/`
- `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Accesshere Host.lnk`
  launches `start-host.vbs` at logon (hidden window)

Run it manually from the repo instead:

```powershell
node scripts/host.mjs
# status: %LOCALAPPDATA%\Programs\Accesshere\status.json
```

Caveats of Option 1:

- The PC must stay powered on, connected and logged in; if it sleeps or loses
  connectivity the backend is unreachable until it comes back.
- Quick Tunnel URLs are random per `cloudflared` start (`trycloudflare.com`);
  the daemon re-publishes a new URL automatically, which means a short gap
  while Cloudflare/Vercel pick up the change. The Vercel site URL itself stays
  stable.
- A truly fixed backend hostname needs a Cloudflare named tunnel on a domain
  managed by Cloudflare (the account currently has no domain attached) or an
  ngrok static domain, both requiring account/domain setup. With a Cloudflare
  named tunnel, `cloudflared` can run with a token and no config commit is
  needed.

### Vercel — static frontend

Live frontend: <https://accesshere-stephen08.vercel.app>

Vercel hosts only the static interface (`public/`). `public/config.js` points
browsers on a `*.vercel.app` host at the full Node backend — currently the
local Quick Tunnel URL above (it previously pointed at
<https://accesshere.onrender.com>) — so paste-a-link previews and downloads
work from the Vercel URL. On every other host the API stays same-origin.

Vercel's own serverless functions **cannot** run the downloader:

1. Serverless functions use Node, where the Python `yt-dlp` engine is not installed and cannot be bundled per request.
2. Vercel caps function responses at **4.5 MB**, far below any video file.
3. Datacenter IPs are routinely blocked by YouTube/Instagram bot checks.

Direct calls to `/api/*` on Vercel therefore still answer with error code
`DEPLOY_UNSUPPORTED`, explaining why. The interface itself works there.

### Docker backend on Render (alternative long-running host)

Live backend: <https://accesshere.onrender.com>

The included `Dockerfile` runs the full Node + yt-dlp + ffmpeg stack on Render
(free plan, Singapore) or any long-running host:

```bash
docker build -t accesshere .
docker run -p 3000:3000 accesshere
```

The image installs `yt-dlp[default]` (includes `yt-dlp-ejs`) and yt-dlp is
given `--js-runtimes node` so it can solve YouTube's JS challenges. The API
sends open CORS headers so the Vercel frontend can call it from the browser.

HLS formats (e.g. SoundCloud) stream through ffmpeg to stdout as MPEG-TS
(`.ts`), so no fragment touches disk on hosts that have ffmpeg. Without ffmpeg
the native HLS downloader runs in a private temp folder that is removed after
the request.

**Known host limitation:** Render's free datacenter IPs are rejected by
YouTube (`SOURCE_BLOCKED` — every player response is refused), and free
instances sleep after inactivity so the first request can take up to a minute
to wake. Other platforms may work or be blocked depending on their own
datacenter-IP policies.

## Notes

- Only **public** content can be fetched. Private accounts, members-only and age-restricted posts are reported with their real reason.
- Downloading may conflict with platform terms of service; use for content you have the right to save.
- YouTube separates video and audio tracks. With ffmpeg the merged options (fragmented MP4) and separate audio streams are offered; without ffmpeg each stream is offered as its own file and clearly labelled.
- Instagram photo-only posts and photo carousels use `src/instagram_fallback.py`, which reads the same logged-out GraphQL payload yt-dlp uses and returns photo slides as image formats. Direct image URLs are sealed inside the signed download token and streamed by the server; nothing is stored.
