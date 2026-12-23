/* ==========================================================================
   Accesshere — local host daemon

   Runs the full backend on this computer (residential connection) and exposes
   it through a Cloudflare quick tunnel. Whenever the tunnel URL changes, the
   daemon updates public/config.js and pushes that single file so the Vercel
   frontend follows the new URL automatically.

   Started at logon by the shortcut in the Windows Startup folder. Logs and the
   installed binaries live in %LOCALAPPDATA%\Programs\Accesshere.
   ========================================================================== */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const BIN_DIR = path.join(process.env.LOCALAPPDATA || os.homedir(), "Programs", "Accesshere");
const LOG_DIR = path.join(BIN_DIR, "logs");
const CF = path.join(BIN_DIR, "cloudflared.exe");
const LOCK = path.join(BIN_DIR, "host.pid");
const STATUS = path.join(BIN_DIR, "status.json");
const CONFIG = path.join(ROOT, "public", "config.js");
const MARKER_RE = /const LOCAL_TUNNEL = "[^"]*"; \/\/ local-tunnel-url/;
const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

const PORT = Number(process.env.ACCESSHERE_HOST_PORT || 3111);
const HOST = "127.0.0.1";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.mkdirSync(LOG_DIR, { recursive: true });

/* ---------------------------------------------------------------- logging */

const LOG_FILE = path.join(LOG_DIR, "host.log");
let logLines = 0;

function rotateLogs() {
  try {
    if (fs.statSync(LOG_FILE).size > 5 * 1024 * 1024) {
      fs.renameSync(LOG_FILE, `${LOG_FILE}.1`);
    }
  } catch {}
}

function log(...parts) {
  const line = `[${new Date().toISOString()}] ${parts
    .map((p) => (p instanceof Error ? p.message : typeof p === "string" ? p : JSON.stringify(p)))
    .join(" ")}`;
  try {
    if (++logLines % 200 === 0) rotateLogs();
    fs.appendFileSync(LOG_FILE, line + "\n");
  } catch {}
  if (process.stdout.isTTY) console.log(line);
}

/* ------------------------------------------------------------- singleton */

try {
  const old = Number(fs.readFileSync(LOCK, "utf8").trim());
  if (old && old !== process.pid) {
    process.kill(old, 0); // throws when the old process is gone
    log("another host instance is already running", old);
    process.exit(0);
  }
} catch {}
fs.writeFileSync(LOCK, String(process.pid));

/** @type {import("node:child_process").ChildProcess | null} */
let serverProc = null;
/** @type {import("node:child_process").ChildProcess | null} */
let cfProc = null;
let currentTunnelUrl = null;
let stopping = false;
let pendingPush = false;
let pushing = false;

function writeStatus() {
  try {
    fs.writeFileSync(
      STATUS,
      JSON.stringify(
        {
          pid: process.pid,
          port: PORT,
          serverPid: serverProc?.pid || null,
          tunnelPid: cfProc?.pid || null,
          tunnelUrl: currentTunnelUrl,
          pendingPush,
          updatedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
  } catch {}
}

/* ---------------------------------------------------------------- tunnel */

let cfBuffer = "";

function startTunnel() {
  if (stopping) return;
  if (!fs.existsSync(CF)) {
    log("cloudflared missing at", CF);
    return;
  }
  log("starting cloudflared quick tunnel");
  cfBuffer = "";
  currentTunnelUrl = null;
  rotateLogs();

  const out = fs.createWriteStream(path.join(LOG_DIR, "cloudflared.log"), { flags: "a" });
  cfProc = spawn(
    CF,
    ["tunnel", "--no-autoupdate", "--protocol", "http2", "--url", `http://${HOST}:${PORT}`],
    { cwd: ROOT, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
  );

  const handle = (chunk) => {
    const text = chunk.toString();
    out.write(text);
    cfBuffer = (cfBuffer + text).slice(-8192);
    for (const line of text.split(/\r?\n/)) {
      if (line.trim()) log("[cloudflared]", line.trim().slice(0, 500));
    }
    const m = cfBuffer.match(URL_RE);
    if (m && !currentTunnelUrl) {
      currentTunnelUrl = m[0].toLowerCase();
      log("tunnel url", currentTunnelUrl);
      writeStatus();
      verifyAndPublish(currentTunnelUrl);
    }
  };

  cfProc.stdout.on("data", handle);
  cfProc.stderr.on("data", handle);
  cfProc.on("error", (err) => log("cloudflared spawn error", err));
  cfProc.on("exit", (code, signal) => {
    log("cloudflared exited", { code, signal });
    try { out.end(); } catch {}
    cfProc = null;
    if (!stopping) {
      currentTunnelUrl = null;
      writeStatus();
      setTimeout(startTunnel, 4000);
    }
  });
  writeStatus();
}

async function verifyAndPublish(url, attempt = 0) {
  if (stopping || currentTunnelUrl !== url) return;
  try {
    const res = await fetch(`${url}/api/status`, { signal: AbortSignal.timeout(10000) });
    if (res.ok) {
      const json = await res.json().catch(() => null);
      if (json?.ok) {
        log("tunnel verified", url);
        await publishTunnelUrl(url);
        return;
      }
    }
  } catch {}
  if (currentTunnelUrl === url && attempt < 40) {
    setTimeout(() => verifyAndPublish(url, attempt + 1), 3000);
  } else if (currentTunnelUrl === url) {
    log("tunnel did not verify", url);
  }
}

/* ------------------------------------------------------------------ git */

function git(args, timeout = 90000) {
  return spawnSync("git", args, {
    cwd: ROOT,
    encoding: "utf8",
    timeout,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
}

async function publishTunnelUrl(url) {
  if (!URL_RE.test(url)) return;
  let text = "";
  try {
    text = fs.readFileSync(CONFIG, "utf8");
  } catch (err) {
    log("cannot read config.js", err);
    return;
  }
  if (!MARKER_RE.test(text)) {
    log("config.js tunnel marker missing");
    return;
  }
  const next = text.replace(MARKER_RE, `const LOCAL_TUNNEL = "${url}"; // local-tunnel-url`);
  if (next === text) {
    writeStatus();
    return;
  }
  fs.writeFileSync(CONFIG, next);

  const status = git(["status", "--porcelain", "--", "public/config.js"]);
  if (status.status !== 0) {
    log("git status failed", (status.stderr || status.stdout || "").trim());
    pendingPush = true;
    writeStatus();
    return;
  }
  if (!status.stdout.trim()) {
    writeStatus();
    return;
  }
  const add = git(["add", "--", "public/config.js"]);
  if (add.status !== 0) {
    log("git add failed", (add.stderr || add.stdout || "").trim());
    pendingPush = true;
    writeStatus();
    return;
  }
  const host = new URL(url).hostname;
  const commit = git(["commit", "-m", `chore: point frontend at local tunnel ${host}`, "--", "public/config.js"]);
  if (commit.status !== 0) {
    log("git commit failed", (commit.stderr || commit.stdout || "").trim());
    pendingPush = true;
    writeStatus();
    return;
  }
  log("committed tunnel URL", host);
  pendingPush = true;
  writeStatus();
  await pushPending();
}

async function pushPending() {
  if (!pendingPush || pushing) return;
  pushing = true;
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      const push = git(["push", "origin", "main"], 90000);
      if (push.status === 0) {
        pendingPush = false;
        log("pushed tunnel URL to main");
        writeStatus();
        return;
      }
      log("git push failed", (push.stderr || push.stdout || "").trim().slice(0, 300));
      await sleep(4000);
    }
  } finally {
    pushing = false;
  }
}

setInterval(() => {
  if (pendingPush) pushPending();
}, 30000);

/* ---------------------------------------------------------------- server */

function startServer() {
  if (stopping) return;
  rotateLogs();
  log("starting backend server");
  const out = fs.createWriteStream(path.join(LOG_DIR, "server.log"), { flags: "a" });
  const env = {
    ...process.env,
    PORT: String(PORT),
    HOST,
    PATH: `${BIN_DIR};${process.env.PATH || ""}`,
  };
  serverProc = spawn(process.execPath, ["server.js"], {
    cwd: ROOT,
    env,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  serverProc.stdout.on("data", (d) => out.write(d));
  serverProc.stderr.on("data", (d) => {
    out.write(d);
    log("[server]", d.toString().trim().slice(0, 500));
  });
  serverProc.on("error", (err) => log("server spawn error", err));
  serverProc.on("exit", (code, signal) => {
    log("server exited", { code, signal });
    try { out.end(); } catch {}
    serverProc = null;
    writeStatus();
    if (!stopping) setTimeout(startServer, 4000);
  });
  writeStatus();
}

/* --------------------------------------------------------------- startup */

function cleanup() {
  stopping = true;
  for (const child of [serverProc, cfProc]) {
    if (!child) continue;
    try { child.kill(); } catch {}
  }
  try { fs.unlinkSync(LOCK); } catch {}
}

process.on("exit", cleanup);
process.on("SIGINT", () => { cleanup(); process.exit(0); });
process.on("SIGTERM", () => { cleanup(); process.exit(0); });

rotateLogs();
log("host daemon starting", { port: PORT, root: ROOT });
startServer();
startTunnel();
