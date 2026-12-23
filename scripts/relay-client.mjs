/* ==========================================================================
   Accesshere — local relay client

   Holds an outbound WebSocket to the Cloudflare Worker's Relay Durable Object
   and pipes /api/* requests from the hosted frontend to the local backend on
   127.0.0.1. Downloads stream back in binary frames with a small sliding
   window, so neither side buffers a whole file in memory.
   ========================================================================== */

const reconnectDelay = (attempt) => Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
const PING_IDLE_MS = 30_000;
const PONG_TIMEOUT_MS = 90_000;
// Keep the in-flight window around half a megabyte so the PC's uplink queue
// (and therefore ping/ack latency) stays small even on slow connections.
const CHUNK = 64 * 1024;
const WINDOW_CHUNKS = 8;
const WINDOW_BYTES = 512 * 1024;

const OFFLINE_JSON = JSON.stringify({
  ok: false,
  error: {
    code: "ENGINE_OFFLINE",
    title: "Engine unavailable",
    reason: "The local backend on the PC did not answer.",
    hint: "Make sure the PC is awake and the Accesshere host daemon is running, then retry.",
  },
});

export function startRelay({ port, log, token, relayUrl = "wss://accesshere.accesshere.workers.dev/__relay" }) {
  if (!token) {
    log("relay disabled: no token");
    return { isConnected: () => false, stop() {} };
  }

  let ws = null;
  let stopped = false;
  let attempts = 0;
  let reconnectTimer = null;
  let pingTimer = null;
  let lastActivity = 0;
  let lastPingSent = 0;
  /** @type {Map<number, any>} */
  const active = new Map();
  const endpoint = `${relayUrl}?token=${encodeURIComponent(token)}`;

  function sendJson(obj) {
    if (!ws) return false;
    try {
      ws.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  function abortAll() {
    for (const state of active.values()) {
      state.closed = true;
      try { state.controller.abort(); } catch {}
      wake(state);
    }
    active.clear();
  }

  function onClose(sock) {
    if (ws !== sock) return;
    ws = null;
    clearInterval(pingTimer);
    abortAll();
    if (stopped) return;
    const delay = reconnectDelay(attempts++);
    log("relay disconnected, retrying in", Math.round(delay / 1000), "s");
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, delay);
  }

  function connect() {
    if (stopped || ws) return;
    let sock;
    try {
      sock = new WebSocket(endpoint);
    } catch (err) {
      log("relay connect error", err?.message || err);
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, reconnectDelay(attempts++));
      return;
    }
    ws = sock;
    sock.binaryType = "arraybuffer";

    sock.addEventListener("open", () => {
      if (ws !== sock) return;
      attempts = 0;
      lastActivity = Date.now();
      lastPingSent = 0;
      log("relay connected to Cloudflare");
      clearInterval(pingTimer);
      pingTimer = setInterval(() => {
        if (ws !== sock) return;
        const now = Date.now();
        // Any frame from the Durable Object (pong, ack, cancel) proves the
        // connection is alive; only probe when the link has been quiet.
        if (now - lastActivity > PONG_TIMEOUT_MS) {
          log("relay ping timeout, reconnecting");
          try { sock.close(4000, "ping timeout"); } catch {}
          return;
        }
        if (now - lastActivity >= PING_IDLE_MS && now - lastPingSent >= PING_IDLE_MS) {
          lastPingSent = now;
          sendJson({ type: "ping", t: now });
        }
      }, 5_000);
    });

    sock.addEventListener("message", (ev) => {
      if (ws === sock) onMessage(ev.data);
    });

    sock.addEventListener("close", () => onClose(sock));
    sock.addEventListener("error", () => {
      if (ws === sock) log("relay socket error");
    });
  }

  function onMessage(data) {
    if (typeof data !== "string") return;
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      return;
    }
    lastActivity = Date.now();
    if (m.type === "pong") {
      return;
    }
    if (m.type === "req") {
      handleRequest(m);
      return;
    }
    const state = active.get(m.id);
    if (!state) return;
    if (m.type === "ack") {
      state.unackedChunks = Math.max(0, state.unackedChunks - 1);
      state.unackedBytes = Math.max(0, state.unackedBytes - (Number(m.bytes) || 0));
      wake(state);
    } else if (m.type === "cancel") {
      state.closed = true;
      active.delete(m.id);
      try { state.controller.abort(); } catch {}
      wake(state);
    }
  }

  function wake(state) {
    const waiters = state.waiters.splice(0);
    for (const fn of waiters) fn();
  }

  function sendChunk(state, chunk) {
    if (!ws || state.closed || !active.has(state.id)) return false;
    const frame = new Uint8Array(4 + chunk.byteLength);
    new DataView(frame.buffer).setUint32(0, state.id);
    frame.set(chunk, 4);
    try {
      ws.send(frame);
    } catch {
      return false;
    }
    state.unackedChunks += 1;
    state.unackedBytes += chunk.byteLength;
    return true;
  }

  async function waitForCredit(state) {
    while (!state.closed && active.has(state.id) && ws) {
      if (state.unackedChunks < WINDOW_CHUNKS && state.unackedBytes < WINDOW_BYTES) return true;
      await new Promise((resolve) => state.waiters.push(resolve));
    }
    return false;
  }

  async function failBeforeHeaders(state, id, err) {
    if (state.closed || !active.has(id)) return;
    log("relay local fetch failed", id, err?.message || err);
    const payload = new TextEncoder().encode(OFFLINE_JSON);
    sendJson({ type: "res", id, status: 503, headers: { "content-type": "application/json; charset=utf-8" } });
    state.unackedChunks = 0;
    state.unackedBytes = 0;
    sendChunk(state, payload);
    sendJson({ type: "end", id });
    active.delete(id);
  }

  async function handleRequest(m) {
    const id = Number(m.id);
    const state = {
      id,
      controller: new AbortController(),
      waiters: [],
      unackedChunks: 0,
      unackedBytes: 0,
      sentBytes: 0,
      closed: false,
    };
    const startedAt = Date.now();
    const pathOnly = String(m.url || "/").split("?")[0];
    const summarize = (status, note = "") => {
      if (pathOnly === "/api/status" && status === 200) return;
      log(`relay ${m.method} ${pathOnly} ${status} ${state.sentBytes}B in ${Date.now() - startedAt}ms${note}`);
    };
    active.set(id, state);

    const headers = {};
    for (const name of ["content-type", "accept", "x-forwarded-for"]) {
      if (typeof m.headers?.[name] === "string") headers[name] = m.headers[name];
    }

    let res;
    try {
      const init = { method: m.method || "GET", headers, signal: state.controller.signal };
      if (m.body != null && m.method !== "GET" && m.method !== "HEAD") {
        init.body = Buffer.from(String(m.body), "utf8");
      }
      res = await fetch(`http://127.0.0.1:${port}${m.url}`, init);
    } catch (err) {
      if (!state.closed) await failBeforeHeaders(state, id, err);
      return;
    }
    if (state.closed || !active.has(id)) {
      try { await res.body?.cancel(); } catch {}
      return;
    }

    const responseHeaders = {};
    for (const [key, value] of res.headers.entries()) {
      if (["connection", "keep-alive", "transfer-encoding", "content-encoding", "content-length"].includes(key)) continue;
      responseHeaders[key] = value;
    }
    sendJson({ type: "res", id, status: res.status, headers: responseHeaders });

    if (!res.body) {
      sendJson({ type: "end", id });
      active.delete(id);
      summarize(res.status);
      return;
    }

    const reader = res.body.getReader();
    let acc = Buffer.alloc(0);
    let ok = true;
    let failure = null;
    try {
      while (ok) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value?.byteLength) {
          const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
          acc = acc.length ? Buffer.concat([acc, chunk]) : chunk;
        }
        while (ok && acc.length >= CHUNK) {
          if (!(await waitForCredit(state))) { ok = false; break; }
          const frame = acc.subarray(0, CHUNK);
          acc = acc.subarray(CHUNK);
          if (!sendChunk(state, frame)) { ok = false; break; }
          state.sentBytes += CHUNK;
        }
      }
      if (ok && acc.length && active.has(id) && !state.closed && (await waitForCredit(state))) {
        if (sendChunk(state, acc)) state.sentBytes += acc.length;
        else ok = false;
      }
    } catch (err) {
      failure = err;
      ok = false;
    }

    if (!active.has(id) || state.closed) {
      try { await reader.cancel(); } catch {}
      summarize(res.status, " (cancelled)");
      return;
    }
    if (failure) {
      if (!state.closed) {
        sendJson({ type: "end", id, error: String(failure?.message || failure) });
        active.delete(id);
        summarize(res.status, ` (${failure?.message || failure})`);
      }
      return;
    }
    sendJson({ type: "end", id });
    active.delete(id);
    summarize(res.status);
  }

  connect();

  return {
    isConnected: () => Boolean(ws && ws.readyState === 1),
    stop() {
      stopped = true;
      clearTimeout(reconnectTimer);
      clearInterval(pingTimer);
      abortAll();
      try { ws?.close(1000, "shutdown"); } catch {}
      ws = null;
    },
  };
}
