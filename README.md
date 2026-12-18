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

### Vercel — interface works, link downloads do not

Live deployment: <https://accesshere-stephen08.vercel.app> (UI + real error reasons only).

This repository includes `vercel.json` and `api/[...all].js`, so `vercel --prod` deploys the UI and API. **Vercel cannot run the downloader** because:

1. Serverless functions use Node, where the Python `yt-dlp` engine is not installed and cannot be bundled per request.
2. Vercel caps function responses at **4.5 MB**, far below any video file.
3. Datacenter IPs are routinely blocked by YouTube/Instagram bot checks.

On Vercel, the API answers with error code `DEPLOY_UNSUPPORTED` explaining this, the interface still loads and the local-file tool still works.

### Any long-running host (recommended for actual downloads)

Use the included `Dockerfile` on Render, Railway, Fly.io, or a VPS:

```bash
docker build -t accesshere .
docker run -p 3000:3000 accesshere
```

The image bundles Python 3, yt-dlp and ffmpeg.

## Notes

- Only **public** content can be fetched. Private accounts, members-only and age-restricted posts are reported with their real reason.
- Downloading may conflict with platform terms of service; use for content you have the right to save.
- YouTube separates video and audio tracks. Without ffmpeg on the host, each is offered as its own file and clearly labelled.
