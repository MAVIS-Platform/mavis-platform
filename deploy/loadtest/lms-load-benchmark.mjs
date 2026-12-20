#!/usr/bin/env node
/**
 * MAVIS LMS Load Benchmark (Node 24 zero-dependency HTTP load generator).
 *
 * Safety guard:
 *   Refuses ANY write traffic or high concurrency (>10) against maviss.site.
 *   Requires both --read-only and --allow-prod-readonly to run a light smoke against maviss.site.
 *
 * Example (isolated local staging):
 *   node deploy/loadtest/lms-load-benchmark.mjs --base-url http://127.0.0.1:8088 --concurrency 100 --duration 60
 *
 * Example (safe production read-only smoke):
 *   node deploy/loadtest/lms-load-benchmark.mjs --base-url https://maviss.site --concurrency 5 --duration 15 --read-only --allow-prod-readonly
 */
import fs from "node:fs";
import path from "node:path";

function parseArgs(argv) {
  const opts = {
    baseUrl: "http://127.0.0.1:3094",
    concurrency: 50,
    durationSec: 20,
    rampUpSec: 3,
    readOnly: false,
    allowProdReadonly: false,
    publicOnly: false,
    timeoutMs: 10000,
    email: process.env.MAVIS_BENCH_EMAIL || "",
    password: process.env.MAVIS_BENCH_PASSWORD || "",
    outJson: "",
    outMd: "",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === "--base-url") opts.baseUrl = next();
    else if (arg.startsWith("--base-url=")) opts.baseUrl = arg.slice(11);
    else if (arg === "--concurrency") opts.concurrency = Number(next());
    else if (arg.startsWith("--concurrency=")) opts.concurrency = Number(arg.slice(14));
    else if (arg === "--duration") opts.durationSec = Number(next());
    else if (arg.startsWith("--duration=")) opts.durationSec = Number(arg.slice(11));
    else if (arg === "--ramp-up") opts.rampUpSec = Number(next());
    else if (arg.startsWith("--ramp-up=")) opts.rampUpSec = Number(arg.slice(10));
    else if (arg === "--timeout-ms") opts.timeoutMs = Number(next());
    else if (arg.startsWith("--timeout-ms=")) opts.timeoutMs = Number(arg.slice(13));
    else if (arg === "--email") opts.email = next();
    else if (arg.startsWith("--email=")) opts.email = arg.slice(8);
    else if (arg === "--password") opts.password = next();
    else if (arg.startsWith("--password=")) opts.password = arg.slice(11);
    else if (arg === "--out-json") opts.outJson = next();
    else if (arg.startsWith("--out-json=")) opts.outJson = arg.slice(11);
    else if (arg === "--out-md") opts.outMd = next();
    else if (arg.startsWith("--out-md=")) opts.outMd = arg.slice(9);
    else if (arg === "--read-only") opts.readOnly = true;
    else if (arg === "--allow-prod-readonly") opts.allowProdReadonly = true;
    else if (arg === "--public-only") opts.publicOnly = true;
    else if (arg === "--help" || arg === "-h") {
      console.log("Usage: node lms-load-benchmark.mjs --base-url <url> --concurrency <n> --duration <s> [--read-only] [--allow-prod-readonly] [--email <e> --password <p>] [--out-json <f>] [--out-md <f>]");
      process.exit(0);
    }
  }
  opts.baseUrl = opts.baseUrl.replace(/\/+$/, "");
  return opts;
}

function assertSafety(opts) {
  const host = new URL(opts.baseUrl).hostname.toLowerCase();
  const isProd = host === "maviss.site" || host.endsWith(".maviss.site");
  if (isProd) {
    if (!opts.readOnly || !opts.allowProdReadonly) {
      throw new Error("SAFETY BLOCK: maviss.site requires both --read-only and --allow-prod-readonly.");
    }
    if (opts.concurrency > 10) {
      throw new Error(`SAFETY BLOCK: Refusing concurrency=${opts.concurrency} (>10) against production maviss.site.`);
    }
    if (opts.durationSec > 30) {
      throw new Error(`SAFETY BLOCK: Refusing duration=${opts.durationSec}s (>30s) against production maviss.site.`);
    }
  }
  if (!Number.isFinite(opts.concurrency) || opts.concurrency < 1 || opts.concurrency > 500) {
    throw new Error(`Invalid concurrency: ${opts.concurrency}`);
  }
  if (!Number.isFinite(opts.durationSec) || opts.durationSec < 1 || opts.durationSec > 600) {
    throw new Error(`Invalid duration: ${opts.durationSec}`);
  }
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(1));
}

async function signIn(baseUrl, email, password, timeoutMs) {
  const res = await fetch(`${baseUrl}/api/mavis/signIn`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: baseUrl },
    body: JSON.stringify({ email, password }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`signIn failed: HTTP ${res.status}`);
  const cookies = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  return cookies.map((c) => c.split(";")[0]).join("; ");
}

function buildTargets(opts, cookie) {
  const commonHeaders = cookie ? { cookie } : {};
  const targets = [
    { name: "GET /login", weight: 3, method: "GET", path: "/login", headers: {} },
    { name: "GET /api/auth-config", weight: 2, method: "GET", path: "/api/auth-config", headers: {} },
  ];
  if (cookie) {
    targets.push(
      {
        name: "GET /api/mavis/catalogCourses",
        weight: 3,
        method: "GET",
        path: `/api/mavis/catalogCourses?input=${encodeURIComponent(JSON.stringify({ q: "", sort: "NEWEST", page: 0, size: 12 }))}`,
        headers: commonHeaders,
      },
      {
        name: "GET /api/mavis/workspaces",
        weight: 3,
        method: "GET",
        path: "/api/mavis/workspaces",
        headers: commonHeaders,
      },
      {
        name: "GET /api/mavis/notifications",
        weight: 2,
        method: "GET",
        path: `/api/mavis/notifications?input=${encodeURIComponent(JSON.stringify({ page: 0, size: 20, unreadOnly: false }))}`,
        headers: commonHeaders,
      },
      {
        name: "GET /api/mavis/adminHealth",
        weight: 1,
        method: "GET",
        path: "/api/mavis/adminHealth",
        headers: commonHeaders,
      },
    );
    if (!opts.readOnly) {
      targets.push({
        name: "GET /api/mavis/session",
        weight: 2,
        method: "GET",
        path: "/api/mavis/session",
        headers: commonHeaders,
      });
    }
  } else if (opts.publicOnly) {
    targets.push(
      { name: "GET /", weight: 2, method: "GET", path: "/", headers: {} },
    );
  } else {
    targets.push(
      { name: "GET /api/mavis/session", weight: 1, method: "GET", path: "/api/mavis/session", headers: {} },
    );
  }
  const pool = [];
  for (const t of targets) {
    for (let i = 0; i < t.weight; i++) pool.push(t);
  }
  return pool;
}

function summarizeLatencies(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const avg = sorted.length ? sorted.reduce((s, v) => s + v, 0) / sorted.length : 0;
  return {
    count: sorted.length,
    avgMs: Number(avg.toFixed(1)),
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    minMs: sorted.length ? Number(sorted[0].toFixed(1)) : 0,
    maxMs: sorted.length ? Number(sorted[sorted.length - 1].toFixed(1)) : 0,
  };
}

function toMarkdown(report) {
  const lines = [
    `### Load Benchmark (${report.baseUrl} · ${report.concurrency} CCU · ${report.elapsedSec}s)`,
    ``,
    `| Endpoint | Requests | Avg (ms) | p50 (ms) | p95 (ms) | p99 (ms) | 4xx | 5xx | Network Err |`,
    `|---|---:|---:|---:|---:|---:|---:|---:|---:|`,
  ];
  for (const [name, s] of Object.entries(report.byEndpoint)) {
    lines.push(`| \`${name}\` | ${s.count} | ${s.avgMs} | ${s.p50Ms} | ${s.p95Ms} | ${s.p99Ms} | ${s.count4xx} | ${s.count5xx} | ${s.networkErrors} |`);
  }
  lines.push(
    `| **TOTAL** | **${report.totalRequests}** | **${report.latency.avgMs}** | **${report.latency.p50Ms}** | **${report.latency.p95Ms}** | **${report.latency.p99Ms}** | **${report.count4xx}** | **${report.count5xx}** | **${report.networkErrors}** |`,
    ``,
    `- **RPS:** \`${report.rps}\` · **Error Rate (5xx + Net):** \`${report.serverErrorRatePct}%\` · **4xx Rate:** \`${report.clientErrorRatePct}%\``,
  );
  return lines.join("\n");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  assertSafety(opts);
  const watchdogMs = (opts.durationSec + opts.rampUpSec + 30) * 1000;
  const watchdog = setTimeout(() => {
    console.error(JSON.stringify({ ok: false, error: `WATCHDOG TIMEOUT (${watchdogMs / 1000}s)` }));
    process.exit(124);
  }, watchdogMs);
  watchdog.unref();

  let cookie = "";
  if (opts.email && opts.password) {
    cookie = await signIn(opts.baseUrl, opts.email, opts.password, opts.timeoutMs);
  }
  const pool = buildTargets(opts, cookie);

  const allLatencies = [];
  const byEndpoint = new Map();
  const statusCounts = {};
  let count4xx = 0;
  let count5xx = 0;
  let networkErrors = 0;

  const ensureBucket = (name) => {
    if (!byEndpoint.has(name)) {
      byEndpoint.set(name, { latencies: [], count4xx: 0, count5xx: 0, networkErrors: 0 });
    }
    return byEndpoint.get(name);
  };

  const startedAt = Date.now();
  const stopAt = startedAt + opts.durationSec * 1000;

  const runWorker = async (workerIdx) => {
    const rampDelay = opts.concurrency > 1
      ? Math.floor((workerIdx / opts.concurrency) * opts.rampUpSec * 1000)
      : 0;
    if (rampDelay > 0) await new Promise((r) => setTimeout(r, rampDelay));
    let cursor = workerIdx;
    while (Date.now() < stopAt) {
      const target = pool[cursor % pool.length];
      cursor++;
      const bucket = ensureBucket(target.name);
      const t0 = performance.now();
      try {
        const res = await fetch(`${opts.baseUrl}${target.path}`, {
          method: target.method,
          headers: target.headers,
          signal: AbortSignal.timeout(opts.timeoutMs),
        });
        await res.arrayBuffer();
        const dt = performance.now() - t0;
        allLatencies.push(dt);
        bucket.latencies.push(dt);
        const key = String(res.status);
        statusCounts[key] = (statusCounts[key] || 0) + 1;
        if (res.status >= 500) {
          count5xx++;
          bucket.count5xx++;
        } else if (res.status >= 400) {
          count4xx++;
          bucket.count4xx++;
        }
      } catch {
        const dt = performance.now() - t0;
        allLatencies.push(dt);
        bucket.latencies.push(dt);
        networkErrors++;
        bucket.networkErrors++;
      }
    }
  };

  await Promise.all(Array.from({ length: opts.concurrency }, (_, i) => runWorker(i)));
  const elapsedSec = Number(((Date.now() - startedAt) / 1000).toFixed(2));
  const totalRequests = allLatencies.length;
  const endpointSummary = {};
  for (const [name, b] of byEndpoint.entries()) {
    endpointSummary[name] = {
      ...summarizeLatencies(b.latencies),
      count4xx: b.count4xx,
      count5xx: b.count5xx,
      networkErrors: b.networkErrors,
    };
  }

  const report = {
    timestamp: new Date().toISOString(),
    baseUrl: opts.baseUrl,
    readOnly: opts.readOnly,
    authenticated: Boolean(cookie),
    concurrency: opts.concurrency,
    elapsedSec,
    totalRequests,
    rps: elapsedSec > 0 ? Number((totalRequests / elapsedSec).toFixed(1)) : 0,
    latency: summarizeLatencies(allLatencies),
    statusCounts,
    count4xx,
    count5xx,
    networkErrors,
    clientErrorRatePct: totalRequests ? Number(((count4xx / totalRequests) * 100).toFixed(2)) : 0,
    serverErrorRatePct: totalRequests ? Number((((count5xx + networkErrors) / totalRequests) * 100).toFixed(2)) : 0,
    byEndpoint: endpointSummary,
  };

  const md = toMarkdown(report);
  if (opts.outJson) {
    fs.mkdirSync(path.dirname(path.resolve(opts.outJson)), { recursive: true });
    fs.writeFileSync(opts.outJson, JSON.stringify(report, null, 2), "utf8");
  }
  if (opts.outMd) {
    fs.mkdirSync(path.dirname(path.resolve(opts.outMd)), { recursive: true });
    fs.writeFileSync(opts.outMd, md, "utf8");
  }
  console.log(JSON.stringify(report, null, 2));
}

let exitCode = 0;
try {
  await main();
} catch (err) {
  console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
  exitCode = 1;
} finally {
  setTimeout(() => process.exit(exitCode), 50).unref();
}
