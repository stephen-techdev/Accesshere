/* ==========================================================================
   Accesshere — Cloudflare Worker

   Serves the static interface from ./public (Workers static assets) and
   relays /api/* requests to the local PC backend through a Durable Object.
   The PC's host daemon holds an outbound WebSocket to the same Durable
   Object, so the machine behind a residential connection never needs a
   public tunnel or a custom domain.
   ========================================================================== */

const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

function offlineResponse(detail = "") {
  return Response.json(
    {
      ok: false,
      error: {
        code: "ENGINE_OFFLINE",
        title: "Engine offline",
        reason: "The local Accesshere backend on the PC is not connected.",
        hint: "Make sure the PC is on and the Accesshere host daemon is running, then press Start engine.",
        ...(detail ? { detail } : {}),
      },
    },
    { status: 503 },
  );
}

function safeResponseHeaders(headers) {
  const out = new Headers();
  for (const [key, value] of Object.entries(headers || {})) {
    const k = key.toLowerCase();
    if (HOP_BY_HOP.has(k) || k === "content-length" || k === "content-encoding") continue;
    if (typeof value === "string") out.set(key, value);
  }
  return out;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/") && url.pathname !== "/__relay") {
      return env.ASSETS.fetch(request);
    }
    const stub = env.RELAY.get(env.RELAY.idFromName("host"));
    return stub.fetch(request);
  },
};

/* --------------------------------------------------------------- relay DO */

export class Relay {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.nextId = 1;
    /** @type {Map<number, any>} */
    this.pending = new Map();
  }

  hostSocket() {
    for (const ws of this.ctx.getWebSockets("host")) {
      if (ws.readyState === WebSocket.OPEN) return ws;
    }
    return null;
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === "/__relay") {
      if ((request.headers.get("Upgrade") || "").toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket", { status: 426 });
      }
      const token = url.searchParams.get("token") || "";
      if (!this.env.RELAY_TOKEN || token !== this.env.RELAY_TOKEN) {
        return new Response("Forbidden", { status: 403 });
      }
      for (const stale of this.ctx.getWebSockets("host")) {
        try { stale.close(1000, "replaced"); } catch {}
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server, ["host"]);
      return new Response(null, { status: 101, webSocket: client });
    }

    const host = this.hostSocket();
    if (!host) return offlineResponse();

    const id = this.nextId++;
    let resolveHeaders;
    let rejectHeaders;
    const headersPromise = new Promise((resolve, reject) => {
      resolveHeaders = resolve;
      rejectHeaders = reject;
    });

    const entry = {
      id,
      queue: [],
      ended: false,
      error: null,
      closed: false,
      controller: null,
      pullResolve: null,
      gotHeaders: false,
      resolveHeaders,
      rejectHeaders,
    };
    this.pending.set(id, entry);
    // If the browser disconnects before the PC even sends response headers,
    // tell the host daemon to abort its local request/extractor right away.
    try {
      request.signal?.addEventListener("abort", () => this.cancelEntry(entry), { once: true });
    } catch {}

    const headers = {};
    for (const name of ["content-type", "accept", "x-forwarded-for"]) {
      const value = request.headers.get(name);
      if (value) headers[name] = value;
    }
    if (!headers["x-forwarded-for"]) {
      const ip = request.headers.get("cf-connecting-ip");
      if (ip) headers["x-forwarded-for"] = ip;
    }

    let body = null;
    if (request.method !== "GET" && request.method !== "HEAD") {
      body = await request.text();
    }

    try {
      host.send(
        JSON.stringify({
          type: "req",
          id,
          method: request.method,
          url: url.pathname + url.search,
          headers,
          body: body || null,
        }),
      );
    } catch (err) {
      this.pending.delete(id);
      return offlineResponse(String(err?.message || err));
    }

    let head;
    try {
      head = await headersPromise;
    } catch {
      this.pending.delete(id);
      return offlineResponse("relay connection closed");
    }

    const responseHeaders = safeResponseHeaders(head.headers);
    if ([204, 205, 304].includes(head.status) || request.method === "HEAD") {
      this.pending.delete(id);
      entry.closed = true;
      return new Response(null, { status: head.status, headers: responseHeaders });
    }

    const self = this;
    const stream = new ReadableStream({
      start(controller) {
        entry.controller = controller;
      },
      pull() {
        return new Promise((resolve) => {
          entry.pullResolve = resolve;
          self.drain(entry);
        });
      },
      cancel() {
        self.cancelEntry(entry);
      },
    });

    return new Response(stream, { status: head.status, headers: responseHeaders });
  }

  // Hand one queued chunk to the response stream only when the consumer is
  // actually pulling, then acknowledge that single chunk to the host daemon.
  // This keeps at most the daemon's small flow-control window in memory and
  // prevents a slow client from ballooning the WebSocket send queues.
  drain(entry) {
    if (entry.closed || !entry.pullResolve) return;
    const ctrl = entry.controller;
    if (entry.queue.length) {
      const chunk = entry.queue.shift();
      try {
        ctrl.enqueue(chunk);
      } catch {
        this.cancelEntry(entry);
        return;
      }
      const host = this.hostSocket();
      if (host) {
        try {
          host.send(JSON.stringify({ type: "ack", id: entry.id, bytes: chunk.byteLength }));
        } catch {}
      }
      const resolve = entry.pullResolve;
      entry.pullResolve = null;
      resolve();
      return;
    }
    if (entry.ended) {
      const resolve = entry.pullResolve;
      entry.pullResolve = null;
      entry.closed = true;
      this.pending.delete(entry.id);
      try {
        if (entry.error) ctrl.error(new Error(entry.error));
        else ctrl.close();
      } catch {}
      resolve();
    }
  }

  cancelEntry(entry) {
    if (entry.closed) return;
    entry.closed = true;
    entry.queue.length = 0;
    this.pending.delete(entry.id);
    if (!entry.gotHeaders) {
      try { entry.rejectHeaders(new Error("cancelled")); } catch {}
    }
    if (entry.pullResolve) {
      const resolve = entry.pullResolve;
      entry.pullResolve = null;
      try { resolve(); } catch {}
    }
    const host = this.hostSocket();
    if (host) {
      try { host.send(JSON.stringify({ type: "cancel", id: entry.id })); } catch {}
    }
  }

  failAll() {
    for (const entry of [...this.pending.values()]) {
      if (!entry.gotHeaders) {
        entry.closed = true;
        this.pending.delete(entry.id);
        try { entry.rejectHeaders(new Error("relay disconnected")); } catch {}
      } else {
        entry.ended = true;
        entry.error = "The PC relay disconnected";
        this.drain(entry);
      }
    }
  }

  webSocketMessage(ws, message) {
    if (typeof message === "string") {
      let m;
      try {
        m = JSON.parse(message);
      } catch {
        return;
      }
      if (m.type === "ping") {
        try { ws.send(JSON.stringify({ type: "pong", t: m.t || 0 })); } catch {}
        return;
      }
      const entry = this.pending.get(m.id);
      if (!entry) return;
      if (m.type === "res") {
        entry.gotHeaders = true;
        entry.resolveHeaders({ status: Number(m.status) || 502, headers: m.headers || {} });
      } else if (m.type === "end") {
        entry.ended = true;
        entry.error = m.error || null;
        this.drain(entry);
      }
      return;
    }

    const buf = message instanceof ArrayBuffer ? message : message?.buffer;
    if (!buf || buf.byteLength <= 4) return;
    const id = new DataView(buf).getUint32(0);
    const entry = this.pending.get(id);
    if (!entry || entry.closed || entry.ended) return;
    entry.queue.push(new Uint8Array(buf, 4));
    this.drain(entry);
  }

  webSocketClose() {
    this.failAll();
  }

  webSocketError() {
    this.failAll();
  }
}
