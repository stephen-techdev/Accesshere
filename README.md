# Accesshere

Paste a public post link, choose a quality, take the file. The server streams media straight through to the browser — no media is written to disk, no upload folder, no account.

If a link cannot be fetched, Accesshere says **why** using a specific reason code (private post, region block, bot check, expired format, login wall, …), not a generic error.

## Features

- Resolve public links from Instagram (posts, reels, carousels), TikTok, YouTube, Facebook, X, Reddit, Pinterest, Vimeo, SoundCloud and 1000+ other extractors
- Lists every real format the platform serves with resolution, container, codec, size, and warns when a track is **video only / muted**
- One-click download with a signed, 30-minute token (CDN links are never exposed or stored)
- Multi-item posts (e.g. Instagram carousels) are shown item by item
- **Local file tool:** pick or drop files on your device to get instant download links via `URL.createObjectURL` — 0 bytes uploaded
- Recent links kept only in `localStorage`
- Per-IP rate limiting, SSRF guard (blocks localhost/private ranges)
- Streams download with `Content-Disposition: attachment`; cancelling stops the upstream transfer
- Works without `ffmpeg`; install it on the host for video+audio muxing

## Run locally

Requires Node 20+, Python 3.10+.

```bash
npm install
python -m pip install --upgrade yt-dlp
npm start
# http://localhost:3000
```

Optional: install `ffmpeg` (e.g. `winget install Gyan.FFmpeg` on Windows) to enable merged video+audio downloads.

Environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `ACCESSHERE_SECRET` | random per boot | HMAC key for download tokens |
| `ACCESSHERE_PYTHON` | `python` (win) / `python3` | Python interpreter that has `yt_dlp` |

## API

| Endpoint | Description |
|---|---|
| `GET /api/status` | Engine version, ffmpeg presence, limits |
| `POST /api/resolve` `{ "url": "..." }` | Returns metadata + options, each with a signed `token` |
| `GET /api/download?t=<token>` | Streams the file as an attachment |
| `GET /api/download?t=<token>&check=1` | Probe: returns `{ ok: true }` once the first byte is flowing, otherwise the reason |
| `GET /api/download?t=<token>&inline=1` | Inline preview (used for images) |

Errors have the shape:

```json
{ "ok": false, "error": { "code": "PRIVATE", "title": "This post is private", "reason": "...", "hint": "...", "detail": "..." } }
```

## Deploy

### Vercel — static frontend (wired to the Render backend)

Live frontend: <https://accesshere-stephen08.vercel.app>

Vercel hosts only the static interface (`public/`). `public/config.js` points the
browser at the full Node backend (<https://accesshere.onrender.com>) whenever
the page is served from a `*.vercel.app` host, so paste-a-link downloads work
from the Vercel URL as well. On every other host the API stays same-origin.

Vercel's own serverless functions **cannot** run the downloader:

1. Serverless functions use Node, where the Python `yt-dlp` engine is not installed and cannot be bundled per request.
2. Vercel caps function responses at **4.5 MB**, far below any video file.
3. Datacenter IPs are routinely blocked by YouTube/Instagram bot checks.

Direct calls to `/api/*` on Vercel therefore still answer with error code
`DEPLOY_UNSUPPORTED`, explaining why. The interface itself and the local-file
tool work there regardless.

### Docker backend on Render (streams downloads)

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
- YouTube separates video and audio tracks. Without ffmpeg on the host, each is offered as its own file and clearly labelled.
