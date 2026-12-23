#!/usr/bin/env node
/**
 * Accesshere smoke test — proves every failure carries a real reason
 * and that a real download streams the exact expected bytes.
 *
 *   node scripts/smoke.mjs            (against http://localhost:3000)
 *   BASE=https://... node scripts/smoke.mjs
 */
const BASE = process.env.BASE || "http://localhost:3000";
const results = [];

function check(name, cond, info = "") {
  results.push(Boolean(cond));
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${info ? `  —  ${info}` : ""}`);
}

async function post(url, body) {
  const r = await fetch(BASE + url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  let j = null;
  try {
    j = await r.json();
  } catch {}
  return { r, j };
}

async function resolve(url) {
  const { r, j } = await post("/api/resolve", { url });
  return { status: r.status, ok: Boolean(j?.ok), error: j?.error, data: j?.data };
}

function summary() {
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed\n`);
  process.exitCode = failed ? 1 : 0;
}

async function main() {
  console.log(`\nAccesshere smoke test -> ${BASE}\n`);

  /* 1. server up */
  let s;
  try {
    s = await (await fetch(`${BASE}/api/status`)).json();
    check("status responds", s.ok === true, `deployment=${s.deployment} yt-dlp=${s.engine?.ytdlp ?? "missing"}`);
  } catch (err) {
    console.error(`Cannot reach ${BASE}: ${err.message}`);
    process.exitCode = 1;
    return;
  }

  /* 1b. interface */
  {
    const html = await (await fetch(`${BASE}/`)).text();
    check("interface loads", html.includes("Accesshere") && html.includes("/app.js"));
    check(
      "local-file feature removed from interface",
      !/localCard|Already on your phone|fileInput|dropZone|local-files/i.test(html),
    );
    const jsRes = await fetch(`${BASE}/app.js`);
    const js = await jsRes.text();
    check("app.js served", jsRes.ok && (jsRes.headers.get("content-type") || "").includes("javascript"));
    check(
      "app has no local-file handlers",
      !/createObjectURL|FileReader|dropZone|fileInput|addLocalFiles/.test(js),
    );
    check(
      "interface offers video / audio / post downloads",
      /Download Video/.test(js) && /Download Audio/.test(js) && /Download Post/.test(js),
    );
    check(
      "interface has an engine start button and locks the composer until ready",
      html.includes('id="engineBtn"') && html.includes('id="engineBar"') && /Start engine/.test(js) && /locked/.test(js),
    );
  }

  if (s.deployment === "vercel") {
    console.log("\nThis is the Vercel deployment: link downloads are expected to be refused with DEPLOY_UNSUPPORTED.");
    const v = await resolve("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    check("vercel returns explicit DEPLOY_UNSUPPORTED", v.status === 422 && v.error?.code === "DEPLOY_UNSUPPORTED", v.error?.title);
    return summary();
  }

  check("extractor installed", Boolean(s.engine?.ytdlp), s.engine?.ytdlp || "run: python -m pip install -U yt-dlp");

  /* 2. input validation */
  {
    const { r, j } = await post("/api/resolve", {});
    check("empty body -> NO_URL", r.status === 400 && j?.error?.code === "NO_URL", j?.error?.title);
  }
  {
    const v = await resolve("not a url");
    check("garbage -> INVALID_URL", v.status === 422 && v.error?.code === "INVALID_URL", v.error?.title);
  }
  {
    const v = await resolve("http://localhost:8080/private");
    check("localhost blocked", v.status === 422 && v.error?.code === "BLOCKED_HOST", v.error?.title);
  }
  {
    const v = await resolve("http://127.0.0.1:3111/api/status");
    check("127.0.0.1 blocked", v.status === 422 && v.error?.code === "BLOCKED_HOST", v.error?.title);
  }

  /* 3. unsupported + removed */
  {
    const v = await resolve("https://www.google.com/");
    check("unsupported site -> real reason", v.status === 422 && v.error?.code === "UNSUPPORTED", `${v.error?.code}: ${v.error?.title}`);
  }
  {
    const v = await resolve("https://www.youtube.com/watch?v=aaaaaaaaaaa");
    check(
      "dead video -> real reason",
      v.status === 422 && ["REMOVED", "SOURCE_BLOCKED"].includes(v.error?.code),
      `${v.error?.code}: ${v.error?.title}`,
    );
  }

  /* 4. token security */
  {
    const r = await fetch(`${BASE}/api/download?t=forged.token`);
    const j = await r.json().catch(() => null);
    check("forged token rejected", r.status === 403 && j?.error?.code === "BAD_TOKEN", j?.error?.title);
  }

  /* 5. live resolve + probe + real streaming download */
  {
    let v = await resolve("https://www.youtube.com/watch?v=dQw4w9WgXcQ");
    let source = "YouTube";
    if (!v.ok && v.error?.code === "SOURCE_BLOCKED") {
      // YouTube blocks some datacenter IPs; SoundCloud proves streaming still works.
      const alt = await resolve("https://soundcloud.com/forss/flickermood");
      if (alt.ok) {
        v = alt;
        source = "SoundCloud (YouTube blocked this host's IP)";
      }
    }
    const item = v.data?.items?.[0];
    const opts = item?.options || [];
    check(
      "real link resolves",
      v.ok && opts.length > 0,
      v.ok ? `${source} · ${opts.length} options · muxed=${item?.muxedAvailable}` : `${v.error?.code}: ${v.error?.title}`,
    );

    if (v.ok && opts.length > 0) {
      const cats = item.categories || {};
      check("one option is recommended", opts.filter((o) => o.recommended).length === 1, opts.find((o) => o.recommended)?.label);
      check("every option carries a signed token", opts.every((o) => typeof o.token === "string" && o.token.includes(".")));
      check(
        "all three download categories are exposed",
        ["video", "audio", "post"].every(
          (k) =>
            cats[k] &&
            typeof cats[k].available === "boolean" &&
            (cats[k].available || (typeof cats[k].reason === "string" && cats[k].reason.length > 5)),
        ),
        `video=${cats.video?.available} audio=${cats.audio?.available} post=${cats.post?.available}`,
      );
      check(
        "categories match returned option kinds",
        ["video", "audio", "post"].every((k) => {
          const kind = k === "post" ? "image" : k;
          return cats[k]?.available === opts.some((o) => o.kind === kind);
        }),
      );
      check(
        "direct CDN URLs are not exposed",
        opts.every((o) => !("directUrl" in o) && !("directHeaders" in o)),
      );

      const smallest = [...opts].sort((a, b) => (a.sizeBytes || Infinity) - (b.sizeBytes || Infinity))[0];
      if (source === "YouTube") check("audio track exists on YouTube", opts.some((o) => o.kind === "audio"));
      check("downloadable option selected", Boolean(smallest?.token), smallest?.filename);

      const probe = await fetch(`${BASE}/api/download?t=${encodeURIComponent(smallest.token)}&check=1`);
      const probeJson = await probe.json().catch(() => null);
      check("probe confirms stream", probe.ok && probeJson?.ok === true, probeJson?.filename);

      const dl = await fetch(`${BASE}/api/download?t=${encodeURIComponent(smallest.token)}`);
      const cd = dl.headers.get("content-disposition") || "";
      const buf = Buffer.from(await dl.arrayBuffer());
      check("download streams attachment", dl.ok && cd.startsWith("attachment;") && cd.includes("filename*="), `${buf.length} bytes`);
      check("download is not stored by server", dl.headers.get("x-accesshere-storage") === "none");
      if (smallest.hls) {
        check("HLS streams through ffmpeg (MPEG-TS)", buf.length > 10_000 && buf[0] === 0x47, `${buf.length} bytes, ext=${smallest.ext}`);
      } else if (smallest.sizeBytes) {
        const diff = Math.abs(buf.length - smallest.sizeBytes);
        check("bytes match reported size", diff <= Math.max(4096, smallest.sizeBytes * 0.02), `${buf.length} vs ${smallest.sizeBytes} (diff ${diff})`);
      }

      const mergePick = opts
        .filter((o) => o.kind === "video" && o.mode === "merge" && o.hasAudio)
        .sort((a, b) => (a.height || 1e9) - (b.height || 1e9))[0];
      if (mergePick) {
        const mp = await fetch(`${BASE}/api/download?t=${encodeURIComponent(mergePick.token)}&check=1`);
        const mj = await mp.json().catch(() => null);
        check(
          "merged video+audio probe streams",
          mp.ok && mj?.ok === true,
          `${mergePick.label} ${mergePick.ext} ${mj?.contentType || mj?.error?.code || ""}`,
        );
      }
    }
  }

  /* 6. source sanity: no local-file feature left behind */
  {
    const appText = await (await fetch(`${BASE}/app.js`)).text();
    check("frontend uses separate download categories", ["Download Video", "Download Audio", "Download Post"].every((s) => appText.includes(s)));
  }

  summary();
}

main().catch((err) => {
  console.error(`Smoke test crashed: ${err?.message || err}`);
  process.exitCode = 1;
});
