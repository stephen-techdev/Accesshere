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

### Vercel — static frontend (wired to the Render backend)

Live frontend: <https://accesshere-stephen08.vercel.app>

Vercel hosts only the static interface (`public/`). `public/config.js` points the
browser at the full Node backend (<https://accesshere.onrender.com>) whenever
the page is served from a `*.vercel.app` host, so paste-a-link previews and
downloads work from the Vercel URL as well. On every other host the API stays
same-origin.

Vercel's own serverless functions **cannot** run the downloader:

1. Serverless functions use Node, where the Python `yt-dlp` engine is not installed and cannot be bundled per request.
2. Vercel caps function responses at **4.5 MB**, far below any video file.
3. Datacenter IPs are routinely blocked by YouTube/Instagram bot checks.

Direct calls to `/api/*` on Vercel therefore still answer with error code
`DEPLOY_UNSUPPORTED`, explaining why. The interface itself works there; link
downloads need the Render backend.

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
- YouTube separates video and audio tracks. With ffmpeg the merged options (fragmented MP4) and separate audio streams are offered; without ffmpeg each stream is offered as its own file and clearly labelled.
- Instagram photo-only posts and photo carousels use `src/instagram_fallback.py`, which reads the same logged-out GraphQL payload yt-dlp uses and returns photo slides as image formats. Direct image URLs are sealed inside the signed download token and streamed by the server; nothing is stored.
