#!/usr/bin/env python3
"""Extract Instagram photo posts and mixed carousels.

yt-dlp's Instagram extractor only builds video formats, so photo posts and
carousels that contain photos fail with "There is no video in this post".
This helper uses the same logged-out GraphQL extraction yt-dlp performs,
captures the raw product payload, and returns a normal yt-dlp-shaped info
dict where photo slides are represented as image formats (with their direct
URLs, which the Node backend seals inside a signed download token).

Usage: python instagram_fallback.py <instagram-post-url>
Prints a single JSON object on stdout. Nothing is written to disk.
"""
import json
import sys

from yt_dlp import YoutubeDL
from yt_dlp.extractor.instagram import InstagramIE


class CaptureIE(InstagramIE):
    """Capture the raw media payload before yt-dlp rejects photo-only posts."""

    captured = None

    def _extract_product(self, product_info, *args, **kwargs):
        self.captured = product_info
        # Return a harmless dummy so _real_extract finishes without raising
        # before our caller reads the captured payload.
        return {
            "id": "capture",
            "title": "capture",
            "formats": [{"format_id": "capture", "url": "https://example.com/capture"}],
        }


def image_candidates(media):
    return [
        c for c in ((media.get("image_versions2") or {}).get("candidates") or [])
        if isinstance(c, dict) and c.get("url")
    ]


def image_url(media):
    cands = image_candidates(media)
    if cands:
        # GraphQL lists the original/largest rendition first, followed by
        # progressively smaller crops (p720, s640, s480 ...).
        return cands[0]["url"]
    return media.get("display_uri")


def build_item(ie, media, user, page_url, index=None):
    username = (user or {}).get("username") or ""
    full_name = (user or {}).get("full_name") or username or None
    img = image_url(media)
    media_type = media.get("media_type")
    is_video = (
        media_type == 2
        or bool(media.get("video_versions"))
        or bool(media.get("video_dash_manifest"))
        or bool(media.get("video_url"))
    )

    formats = []
    duration = None
    thumb = img

    if is_video:
        try:
            extracted = ie._extract_product_media(media) or {}
        except Exception:
            extracted = {}

        for f in extracted.get("formats") or []:
            if not isinstance(f, dict) or not f.get("url"):
                continue
            f = dict(f)
            if not f.get("format_id"):
                continue
            f["format_id"] = str(f["format_id"])
            f.setdefault("ext", "mp4")
            f.setdefault("protocol", "https")
            if not f.get("vcodec") and not f.get("acodec"):
                # Some carousel video tracks have no codec metadata; keep the
                # stream as video so it is still offered.
                f["vcodec"] = "unknown"
            f.setdefault("http_headers", {"Referer": "https://www.instagram.com/"})
            formats.append(f)

        if not formats and media.get("video_url"):
            formats.append({
                "format_id": "video",
                "url": media["video_url"],
                "ext": "mp4",
                "protocol": "https",
                "vcodec": "unknown",
                "http_headers": {"Referer": "https://www.instagram.com/"},
            })

        duration = extracted.get("duration") or media.get("video_duration")
    else:
        if img:
            fmt = {
                "format_id": "image-original",
                "url": img,
                # Instagram's CDN serves JPEG bytes even when the URL path
                # ends in .png (the upload was converted), so always use jpg.
                "ext": "jpg",
                "protocol": "https",
                "format_note": "Image",
                "http_headers": {"Referer": "https://www.instagram.com/"},
            }
            width = int(media.get("original_width") or 0)
            height = int(media.get("original_height") or 0)
            if width and height:
                fmt["width"] = width
                fmt["height"] = height
            formats.append(fmt)

    kind_word = "Video" if is_video else "Photo"
    if index is not None:
        title = f"{kind_word} {index}"
        if username:
            title += f" by {username}"
    else:
        title = f"{kind_word} by {username}" if username else kind_word

    code = media.get("code") or ""
    return {
        "id": code or str(media.get("pk") or ""),
        "title": title,
        "formats": formats,
        "thumbnail": thumb,
        "duration": duration,
        "uploader": full_name,
        "channel": username or None,
        "uploader_id": (user or {}).get("pk"),
        "webpage_url": page_url,
        "description": ((media.get("caption") or {}).get("text") or None),
        "http_headers": {"Referer": "https://www.instagram.com/"},
    }


def build_result(post, url):
    user = post.get("user") or {}
    username = user.get("username") or ""
    full_name = user.get("full_name") or username or None
    carousel = post.get("carousel_media") or []

    if carousel:
        entries = []
        for idx, media in enumerate(carousel, start=1):
            code = media.get("code") or ""
            item_url = f"https://www.instagram.com/p/{code}/" if code else url
            entries.append(build_item(ie_ref, media, user, item_url, index=idx))
        return {
            "_type": "playlist",
            "id": post.get("code") or str(post.get("pk") or ""),
            "title": f"Post by {username}" if username else "Instagram post",
            "uploader": full_name,
            "channel": username or None,
            "webpage_url": url,
            "extractor": "Instagram",
            "extractor_key": "Instagram",
            "entries": entries,
        }

    item = build_item(ie_ref, post, user, url)
    item.update({
        "_type": "video",
        "extractor": "Instagram",
        "extractor_key": "Instagram",
        "webpage_url": url,
    })
    if not item.get("title"):
        item["title"] = "Photo by Instagram" if username else "Instagram post"
    return item


def emit(obj):
    # Write UTF-8 bytes directly: Windows consoles default to cp1252, which
    # cannot encode captions that contain non-Latin text.
    sys.stdout.buffer.write(json.dumps(obj, ensure_ascii=False).encode("utf-8", "replace"))
    sys.stdout.buffer.write(b"\n")
    sys.stdout.buffer.flush()


def main():
    if len(sys.argv) < 2 or not sys.argv[1].strip():
        emit({"error": "missing Instagram URL"})
        return 1

    url = sys.argv[1].strip()
    ydl = YoutubeDL({
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 20,
        "retries": 2,
        "extractor_retries": 1,
    })
    ie = CaptureIE(ydl)

    err = None
    try:
        ie._real_initialize()
        ie._real_extract(url)
    except BaseException as exc:  # extraction can raise after capturing the payload
        err = str(exc)

    post = getattr(ie, "captured", None)
    if not post:
        emit({"error": err or "Instagram returned no media payload"})
        return 1

    global ie_ref
    ie_ref = ie
    result = build_result(post, url)
    emit(result)
    return 0


ie_ref = None

if __name__ == "__main__":
    sys.exit(main())
