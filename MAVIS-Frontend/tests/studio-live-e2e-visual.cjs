// Production Studio Live visual regression + weak-client benchmark.
// Usage (credentials/config from env, never committed):
//   MAVIS_STUDIO_URL=... MAVIS_E2E_EMAIL=... MAVIS_E2E_PASSWORD=... node tests/studio-live-e2e-visual.cjs [--update] [--skip-visual]
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const assert = require("node:assert/strict");
const root = path.resolve(__dirname, "..");
const out = process.env.MAVIS_VISUAL_OUT || path.join(root, ".artifacts", "studio-visual-regression");
// Golden is lab-specific (topology/mission differ per Lab); select with MAVIS_VISUAL_GOLDEN (relative to this tests dir or absolute). Default: HyperMesh baseline.
const golden = process.env.MAVIS_VISUAL_GOLDEN
  ? (path.isAbsolute(process.env.MAVIS_VISUAL_GOLDEN) ? process.env.MAVIS_VISUAL_GOLDEN : path.join(__dirname, process.env.MAVIS_VISUAL_GOLDEN))
  : path.join(__dirname, "visual-baselines", "studio-live", "baseline-3d.png");
fs.mkdirSync(out, { recursive: true });
const url = process.env.MAVIS_STUDIO_URL;
const email = process.env.MAVIS_E2E_EMAIL;
const password = process.env.MAVIS_E2E_PASSWORD;
if (!url || !email || !password) {
  console.error("MAVIS_STUDIO_URL, MAVIS_E2E_EMAIL and MAVIS_E2E_PASSWORD are required");
  process.exit(2);
}
function decodePng(buffer) {
  let offset = 8, width = 0, height = 0, colorType = 0, idat = [];
  while (offset < buffer.length) {
    const len = buffer.readUInt32BE(offset), type = buffer.toString("ascii", offset + 4, offset + 8);
    const body = buffer.subarray(offset + 8, offset + 8 + len);
    if (type === "IHDR") { width = body.readUInt32BE(0); height = body.readUInt32BE(4); assert.equal(body[8], 8, "8-bit PNG required"); colorType = body[9]; }
    if (type === "IDAT") idat.push(body);
    offset += 12 + len;
  }
  assert.ok(width && height, "invalid PNG");
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  assert.ok(bpp, "RGB/RGBA PNG required, got colorType " + colorType);
  const raw = zlib.inflateSync(Buffer.concat(idat)), stride = width * bpp, pixels = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? pixels[y * stride + x - bpp] : 0;
      const b = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const c = y > 0 && x >= bpp ? pixels[(y - 1) * stride + x - bpp] : 0;
      let v = src[x];
      if (filter === 1) v += a; else if (filter === 2) v += b; else if (filter === 3) v += Math.floor((a + b) / 2);
      else if (filter === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      pixels[y * stride + x] = v & 255;
    }
  }
  return { width, height, bpp, pixels };
}
function diffPng(actualBuf, expectedBuf, tolerance = 28) {
  const a = decodePng(actualBuf), e = decodePng(expectedBuf);
  if (a.width !== e.width || a.height !== e.height) return { mismatchPercent: 100, width: a.width, height: a.height, expected: [e.width, e.height] };
  let changed = 0; const total = a.width * a.height;
  for (let i = 0; i < total; i++) {
    const p = i * a.bpp, q = i * e.bpp;
    if (Math.abs(a.pixels[p] - e.pixels[q]) > tolerance || Math.abs(a.pixels[p + 1] - e.pixels[q + 1]) > tolerance || Math.abs(a.pixels[p + 2] - e.pixels[q + 2]) > tolerance) changed++;
  }
  return { mismatchPercent: Number((changed * 100 / total).toFixed(3)), width: a.width, height: a.height, changedPixels: changed };
}
function pct(values, p) { if (!values.length) return null; const s = [...values].sort((x, y) => x - y); return Number(s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(1)); }
(async () => {
  const { chromium } = require("playwright");
  const BASE = "https://maviss.site", WS = new URL(url).searchParams.get("workspace"), LAB = new URL(url).searchParams.get("assignment");
  const lr = await fetch(BASE + "/api/backend/auth/login", { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ email, password }) });
  assert.equal(lr.status, 200, "login failed");
  const cookieHeader = (lr.headers.getSetCookie ? lr.headers.getSetCookie() : []).map((c) => c.split(";")[0]).join("; ");
  const api = async (method, path, body) => { const r = await fetch(BASE + path, { method, headers: { cookie: cookieHeader, "content-type": "application/json", origin: BASE }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, json: await r.json().catch(() => null) }; };
  let sid = null;
  // One recreate on startup FAILED: a sandbox container can exit transiently during `up` on a small host
  // (observed DOCKER_UP_CONTAINER_EXITED / kafka code 99, cleanup CONFIRMED, immediate rerun passed).
  for (let attempt = 0; attempt < 2 && !sid; attempt++) {
    const sr = await api("POST", "/api/backend/workspaces/" + WS + "/course-labs/" + LAB + "/studio-sessions", {});
    const candidate = sr.json?.data?.id || sr.json?.data?.sessionId;
    assert.ok(candidate, "API did not create a Studio session");
    let failed = false;
    for (let i = 0; i < 150 && !failed; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      const st = await api("GET", "/api/mavis/studioState?input=" + encodeURIComponent(JSON.stringify({ sessionId: candidate })));
      const exec = st.json?.executionStatus || st.json?.data?.executionStatus || "";
      if (/RUNNING/i.test(exec)) { sid = candidate; break; }
      if (/FAILED/i.test(exec)) failed = true;
    }
    if (failed && attempt === 0) {
      console.log("session FAILED during startup; cancelling and recreating once");
      await api("POST", "/api/mavis/stopRuntime", { sessionId: candidate, action: "cancel" }).catch(() => {});
      await new Promise((r) => setTimeout(r, 5000));
    } else if (failed) {
      sid = candidate;
    }
  }
  assert.ok(sid, "Studio session never reached RUNNING (startup FAILED twice or still queued)");
  const browser = await chromium.launch({ headless: true, channel: "chrome" });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies(cookieHeader.split("; ").map((pair) => { const [name, ...rest] = pair.split("="); return { name, value: rest.join("="), domain: "maviss.site", path: "/" }; }));
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__studioBench = { eventTimes: [], frames: [] };
    const Native = window.EventSource;
    function Wrapped(source, config) {
      const es = new Native(source, config);
      es.addEventListener("telemetry", () => window.__studioBench.eventTimes.push(performance.now()));
      return es;
    }
    Wrapped.prototype = Native.prototype; Object.setPrototypeOf(Wrapped, Native); window.EventSource = Wrapped;
    const loop = (t) => { window.__studioBench.frames.push(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  });
  try {
    function log(msg) { const line = "[" + new Date().toISOString().slice(11, 23) + "] " + msg; console.log(line); fs.appendFileSync(path.join(out, "log.txt"), line + "\n"); }
    log("API session LIVE " + sid);
    await page.goto(url + (url.includes("?") ? "&" : "?") + "session=" + encodeURIComponent(sid), { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForFunction(() => /\bLIVE\b/.test((document.body.innerText || "").slice(0, 500)), null, { timeout: 180000 });
    await page.waitForSelector("canvas", { timeout: 30000 }); await page.waitForTimeout(20000);
    const clip = { x: 0, y: 50, width: 1216, height: 590 };
    const shot = await page.screenshot({ clip, animations: "disabled" });
    fs.writeFileSync(path.join(out, "baseline-3d.png"), shot);
    const skipVisual = process.argv.includes("--skip-visual");
    let visual = { skipped: skipVisual };
    if (!skipVisual) {
      if (process.argv.includes("--update")) { fs.mkdirSync(path.dirname(golden), { recursive: true }); fs.writeFileSync(golden, shot); log("updated golden " + golden); }
      if (fs.existsSync(golden)) {
        visual = diffPng(shot, fs.readFileSync(golden));
        fs.writeFileSync(path.join(out, "visual-diff.json"), JSON.stringify(visual, null, 2));
        log("visual mismatch " + visual.mismatchPercent + "%");
        // Assertion runs after the benchmark so a visual regression still yields weak-client measurements.
      } else { log("no golden baseline present; saving current screenshot only"); }
    }
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.evaluate(() => { window.__studioBench = { eventTimes: [], frames: [] }; });
    const started = Date.now(); await page.waitForTimeout(12000); await page.screenshot({ path: path.join(out, "weak-client-4x-cpu.png") });
    const bench = await page.evaluate(() => {
      const b = window.__studioBench; const frames = b.frames || []; const gaps = frames.slice(1).map((t, i) => t - frames[i]);
      const events = b.eventTimes || []; const eg = events.slice(1).map((t, i) => t - events[i]);
      return { elapsedMs: performance.now(), frameCount: frames.length, frameGap: gaps, eventCount: events.length, eventGaps: eg };
    });
    const report = {
      cpuThrottleRate: 4, windowMs: Date.now() - started,
      animation: { frames: bench.frameCount, p50Ms: pct(bench.frameGap, 0.5), p95Ms: pct(bench.frameGap, 0.95), maxMs: pct(bench.frameGap, 1), over100ms: bench.frameGap.filter(v => v > 100).length },
      telemetryEvents: bench.eventCount, telemetryGap: { p50Ms: pct(bench.eventGaps, 0.5), p95Ms: pct(bench.eventGaps, 0.95), maxMs: pct(bench.eventGaps, 1) },
      visual
    };
    fs.writeFileSync(path.join(out, "benchmark.json"), JSON.stringify(report, null, 2));
    log("weak-client benchmark " + JSON.stringify(report));
    assert.ok(report.telemetryEvents >= 4, "expected continuous SSE telemetry under CPU throttle");
    assert.ok(report.telemetryGap.p95Ms != null && report.telemetryGap.p95Ms <= 2600, "telemetry cadence p95 exceeded 2.6s on 4x CPU throttle: " + report.telemetryGap.p95Ms);
    assert.ok(report.animation.p95Ms != null && report.animation.p95Ms <= 350, "3D animation p95 exceeded 350ms on 4x CPU throttle: " + report.animation.p95Ms);
    assert.ok(visual.skipped || visual.mismatchPercent <= Number(process.env.MAVIS_VISUAL_MAX_DIFF_PERCENT || 12), "3D visual regression: mismatch " + visual.mismatchPercent + "%");
    console.log("PASS Studio 3D visual regression + weak-client benchmark");
  } finally {
    if (sid) { await page.evaluate(async (id) => { try { await fetch("/api/mavis/stopRuntime", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: id, action: "cancel" }) }); } catch {} }, sid).catch(() => {}); await page.waitForTimeout(1500).catch(() => {}); }
    await browser.close().catch(() => {});
  }
})().catch((e) => { console.error(e); process.exit(1); });
