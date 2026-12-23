/* ==========================================================================
   Accesshere — local host daemon

   Runs the full backend on this computer (residential connection) and keeps
   an outbound WebSocket open to the Accesshere Worker's Relay Durable Object,
   so the Cloudflare-hosted frontend can reach /api/* on this PC without any
   public port, tunnel URL or custom domain.

   Started at logon by the shortcut in the Windows Startup folder. Logs and the
   installed binaries live in %LOCALAPPDATA%\Programs\Accesshere.
   ========================================================================== */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startRelay } from "./relay-client.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const BIN_DIR = path.join(process.env.LOCALAPPDATA || os.homedir(), "Programs", "Accesshere");
const LOG_DIR = path.join(BIN_DIR, "logs");
const LOCK = path.join(BIN_DIR, "host.pid");
const STATUS = path.join(BIN_DIR, "status.json");
const TOKEN_FILE = path.join(BIN_DIR, "relay-token.txt");

const PORT = Number(process.env.ACCESSHERE_HOST_PORT || 3111);
const HOST = "127.0.0.1";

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
let relay = null;
let stopping = false;

function writeStatus() {
  try {
    fs.writeFileSync(
      STATUS,
      JSON.stringify(
        {
          pid: process.pid,
          port: PORT,
          serverPid: serverProc?.pid || null,
          relayConnected: Boolean(relay?.isConnected()),
          updatedAt: new Date().toISOString(),
        },
        null,
        2,
      ),
    );
  } catch {}
}

setInterval(writeStatus, 15000).unref();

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
  try { relay?.stop(); } catch {}
  if (serverProc) {
    try { serverProc.kill(); } catch {}
  }
  try { fs.unlinkSync(LOCK); } catch {}
}

process.on("exit", cleanup);
process.on("SIGINT", () => { cleanup(); process.exit(0); });
process.on("SIGTERM", () => { cleanup(); process.exit(0); });

let token = "";
try {
  token = fs.readFileSync(TOKEN_FILE, "utf8").trim();
} catch (err) {
  log("relay token missing at", TOKEN_FILE);
}

rotateLogs();
log("host daemon starting", { port: PORT, root: ROOT });
startServer();
relay = startRelay({ port: PORT, log, token });
