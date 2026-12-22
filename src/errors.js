/**
 * Every failure gets a real reason, not "something went wrong".
 *
 * Each entry: code, title (short), reason (what actually happened),
 * hint (what the person can do), retry (is retrying sane?).
 */
export const ERROR = {
  NO_URL: {
    title: "No link given",
    reason: "The request arrived without a link to work on.",
    hint: "Paste a post, reel or video URL into the box.",
  },
  INVALID_URL: {
    title: "That is not a usable link",
    reason: "It could not be parsed as an http(s) address.",
    hint: "Copy the full link from the app's Share menu, including https://.",
  },
  BLOCKED_HOST: {
    title: "Link points to a private address",
    reason:
      "Accesshere refuses localhost and private network ranges so the server cannot be used to probe its own network.",
    hint: "Only public social media links are accepted.",
  },
  UNSUPPORTED: {
    title: "This site is not supported",
    reason:
      "The extractor engine has no handler for this domain, so it cannot read the media behind the link.",
    hint:
      "Supported: Instagram, TikTok, Facebook, YouTube, X/Twitter, Reddit, Vimeo, Pinterest, SoundCloud and 1000+ more.",
  },
  LOGIN_REQUIRED: {
    title: "The platform wants a signed-in session",
    reason:
      "This post is only served to logged-in accounts, so an anonymous request is refused.",
    hint: "Only public posts can be fetched. Private accounts cannot be read.",
  },
  PRIVATE: {
    title: "This post is private",
    reason: "The owner restricted it to approved followers or a private group.",
    hint: "Nothing can bypass that. Ask the owner to make it public.",
  },
  REMOVED: {
    title: "The post no longer exists",
    reason: "The platform reports it as deleted, removed or unavailable.",
    hint: "Open the link in a browser to confirm. If it loads there, the post may be region-locked.",
  },
  GEO_BLOCKED: {
    title: "Blocked in the server's country",
    reason: "The platform refuses to serve this media to the region this server runs in.",
    hint: "A server in another region would see it. Nothing else can change this.",
  },
  AGE_RESTRICTED: {
    title: "Age-restricted",
    reason: "The platform requires a verified adult account before it will release the media.",
    hint: "Anonymous extraction is not possible for these.",
  },
  MEMBERS_ONLY: {
    title: "Paid or members-only content",
    reason: "The post sits behind a subscription or channel membership.",
    hint: "Only free, public posts can be fetched.",
  },
  LIVE: {
    title: "It is still live",
    reason: "A stream that has not ended has no finished file to hand over.",
    hint: "Wait until the broadcast ends and try again.",
  },
  DRM: {
    title: "DRM-protected",
    reason: "The media is encrypted with Widevine/PlayReady and cannot be decrypted.",
    hint: "This is intentional copy protection. It cannot be worked around.",
  },
  BOT_CHECK: {
    title: "The platform demanded a bot check",
    reason:
      "YouTube and Instagram increasingly refuse datacenter IPs and ask for a proof-of-origin token or a captcha.",
    hint:
      "Retry in a minute. If it persists, this server's IP is flagged - run Accesshere from a residential connection.",
    retry: true,
  },
  SOURCE_BLOCKED: {
    title: "The platform rejected this server's IP",
    reason:
      "The extractor tried every player client and got no usable player response - YouTube does this to anonymous requests from datacenter IP ranges.",
    hint:
      "This is a block on the server's network address, not on your link. Run Accesshere from a different host or region, or a residential connection.",
  },
  RATE_LIMITED: {
    title: "The platform is rate-limiting this server",
    reason: "Too many requests came from this IP in a short window and the platform pushed back.",
    hint: "Wait a few minutes. Public instances of this pattern get throttled quickly.",
    retry: true,
  },
  FORBIDDEN: {
    title: "The platform returned 403",
    reason:
      "The media URL was rejected - usually because it is bound to a different IP, session or a stale signature.",
    hint: "Retry once; a fresh signature is requested on every attempt.",
    retry: true,
  },
  NETWORK: {
    title: "Could not reach the platform",
    reason: "The connection failed, timed out or DNS did not resolve.",
    hint: "Check the link is correct and retry.",
    retry: true,
  },
  TIMEOUT: {
    title: "The platform took too long",
    reason: "Extraction exceeded the time limit before any media metadata came back.",
    hint: "Retry - large or slow posts often succeed on a second attempt.",
    retry: true,
  },
  FORMAT_GONE: {
    title: "That quality just disappeared",
    reason: "The format you picked is no longer offered for this post.",
    hint: "Run the link again to refresh the list of available qualities.",
  },
  NO_MEDIA: {
    title: "Nothing downloadable here",
    reason:
      "The page loaded but contains no video, audio or image the engine can extract - it may be a text-only post or a login wall.",
    hint: "Try the direct post URL rather than a profile or feed link.",
  },
  EMPTY_RESPONSE: {
    title: "The platform returned an empty page",
    reason: "The extractor got a 200 response with no media payload - typical of a soft login wall.",
    hint: "Confirm the post is public and visible without logging in.",
  },
  PARSE: {
    title: "Unreadable response",
    reason: "The extractor's output could not be parsed. Usually a truncated or changed page format.",
    hint: "Retry. If it keeps happening the site changed its layout.",
    retry: true,
  },
  BUSY: {
    title: "Server is at capacity",
    reason: "Too many simultaneous extractions on this instance.",
    hint: "Wait a few seconds and retry.",
    retry: true,
  },
  CLIENT_RATE_LIMIT: {
    title: "You are going too fast",
    reason: "This browser hit the per-IP request limit for the current window.",
    hint: "Pause for a moment before the next link.",
    retry: true,
  },
  BAD_TOKEN: {
    title: "Download link expired",
    reason: "Download tokens are signed and valid for 30 minutes only.",
    hint: "Resolve the link again to get a fresh set of download buttons.",
  },
  ENGINE_MISSING: {
    title: "Extractor engine not installed",
    reason: "The yt-dlp Python module was not found on this machine.",
    hint: "Run: python -m pip install --upgrade yt-dlp",
  },
  DEPLOY_UNSUPPORTED: {
    title: "This host cannot run the extractor",
    reason:
      "Accesshere is running on a serverless platform (Vercel). Serverless functions cannot execute the yt-dlp engine, and Vercel caps responses at 4.5 MB — far below any video — so media cannot be streamed from here.",
    hint:
      "Deploy the included Dockerfile on Render, Railway, Fly.io or any VPS. The interface works here; link downloads need a long-running Node host.",
  },
  DOWNLOAD_TIMEOUT: {
    title: "The platform did not start sending the file",
    reason: "The extractor waited for the first byte of media too long and was stopped.",
    hint: "Retry. Slow or newly posted media can take longer the first time.",
    retry: true,
  },
};

export function makeError(code, detail) {
  const base = ERROR[code] || {
    title: "Extraction failed",
    reason: "The engine stopped without a recognised reason.",
    hint: "Open the technical detail below.",
  };
  return { code, ...base, detail: detail ? String(detail).slice(0, 1200) : null };
}

/** Ordered pattern -> code. First match wins, so put specific ones first. */
const PATTERNS = [
  [/sign in to confirm|confirm you.?re not a bot|not a bot|po.?token|captcha/i, "BOT_CHECK"],
  [/failed to extract any player response|no player response/i, "SOURCE_BLOCKED"],
  [/this video is private|private video|account is private|is a private account/i, "PRIVATE"],
  [/members-only|join this channel|channel membership|subscriber/i, "MEMBERS_ONLY"],
  [/age.?restricted|inappropriate for some users|confirm your age/i, "AGE_RESTRICTED"],
  [/drm|widevine|playready|encrypted/i, "DRM"],
  [/is live|live event will begin|premieres in|upcoming/i, "LIVE"],
  [/not available in your country|geo.?restrict|blocked in your|unavailable in your/i, "GEO_BLOCKED"],
  [/login required|log in to|sign in to view|requires authentication|cookies/i, "LOGIN_REQUIRED"],
  [/video unavailable|video is unavailable|has been removed|does not exist|no longer available|content isn.?t available|this post is unavailable|404/i, "REMOVED"],
  [/unsupported url|no suitable extractor|is not a valid url/i, "UNSUPPORTED"],
  [/http error 429|too many requests|rate.?limit/i, "RATE_LIMITED"],
  [/http error 403|forbidden/i, "FORBIDDEN"],
  [/requested format is not available|format .* not available/i, "FORMAT_GONE"],
  [/unable to download webpage|failed to resolve|getaddrinfo|connection|timed out|temporary failure|ssl/i, "NETWORK"],
  [/unexpected content-type|no media|no video formats|no formats|there are no|empty media/i, "NO_MEDIA"],
  [/there is no video in this post/i, "NO_MEDIA"],
];

export function mapYtDlpError(stderr, fallback = "PARSE") {
  const text = String(stderr || "");
  for (const [re, code] of PATTERNS) {
    if (re.test(text)) return makeError(code, cleanDetail(text));
  }
  return makeError(fallback, cleanDetail(text));
}

function cleanDetail(text) {
  return text
    .split(/\r?\n/)
    .map((l) => l.replace(/^ERROR:\s*/i, "").trim())
    .filter(Boolean)
    .slice(-4)
    .join("\n");
}
