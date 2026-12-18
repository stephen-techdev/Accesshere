import app from "../server.js";

/**
 * Vercel serverless entry (catch-all for /api/*).
 *
 * Kept on purpose: it serves the UI and returns real, explained errors.
 * Vercel cannot execute yt-dlp or stream multi-megabyte responses, so link
 * downloads are answered with the DEPLOY_UNSUPPORTED reason instead of a
 * silent failure. Use the Dockerfile for a host that can actually extract.
 */
export default function handler(req, res) {
  if (!req.url.startsWith("/api/")) {
    req.url = `/api${req.url.startsWith("/") ? "" : "/"}${req.url}`;
  }
  return app(req, res);
}
