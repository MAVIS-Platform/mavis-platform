#!/usr/bin/env node
/**
 * MAVIS Multi-Tab Session, Role Guard & Memory Benchmark (Playwright).
 *
 * Credentials MUST be provided via environment variables or CLI flags (zero hardcoded credentials):
 *   MAVIS_STUDENT_EMAIL / MAVIS_STUDENT_PASSWORD
 *   MAVIS_LECTURER_EMAIL / MAVIS_LECTURER_PASSWORD
 *   MAVIS_ADMIN_EMAIL / MAVIS_ADMIN_PASSWORD
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const playwrightCandidates = [
  path.resolve(process.cwd(), "MAVIS-Frontend/node_modules/playwright"),
  path.resolve(scriptDir, "../../MAVIS-Frontend/node_modules/playwright"),
];
const resolvedPlaywright = playwrightCandidates.find((p) => fs.existsSync(p)) || "playwright";
const { chromium } = require(resolvedPlaywright);

function parseArgs(argv) {
  const opts = {
    baseUrl: process.env.MAVIS_BENCH_URL || "https://maviss.site",
    tabs: 5,
    watchdogSec: 90,
    outJson: "",
    studentEmail: process.env.MAVIS_STUDENT_EMAIL || "",
    studentPassword: process.env.MAVIS_STUDENT_PASSWORD || "",
    lecturerEmail: process.env.MAVIS_LECTURER_EMAIL || "",
    lecturerPassword: process.env.MAVIS_LECTURER_PASSWORD || "",
    adminEmail: process.env.MAVIS_ADMIN_EMAIL || "",
    adminPassword: process.env.MAVIS_ADMIN_PASSWORD || "",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--base-url") opts.baseUrl = next();
    else if (a.startsWith("--base-url=")) opts.baseUrl = a.slice(11);
    else if (a === "--tabs") opts.tabs = Number(next());
    else if (a.startsWith("--tabs=")) opts.tabs = Number(a.slice(7));
    else if (a === "--watchdog-sec") opts.watchdogSec = Number(next());
    else if (a === "--out-json") opts.outJson = next();
    else if (a.startsWith("--out-json=")) opts.outJson = a.slice(11);
  }
  opts.baseUrl = opts.baseUrl.replace(/\/+$/, "");
  return opts;
}

async function loginPage(page, baseUrl, email, password) {
  await page.goto(`${baseUrl}/login`, { waitUntil: "networkidle", timeout: 25000 });
  await page.fill("#login-email", email);
  await page.fill("#login-password", password);
  await page.waitForTimeout(300);
  await Promise.all([
    page.waitForURL((u) => !u.pathname.startsWith("/login"), { waitUntil: "commit", timeout: 20000 }),
    page.click('button[type="submit"]'),
  ]);
}

async function readMetrics(context, page) {
  try {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    const { metrics } = await cdp.send("Performance.getMetrics");
    const map = Object.fromEntries(metrics.map((m) => [m.name, m.value]));
    return {
      jsHeapUsedMB: Number(((map.JSHeapUsedSize || 0) / (1024 * 1024)).toFixed(2)),
      jsHeapTotalMB: Number(((map.JSHeapTotalSize || 0) / (1024 * 1024)).toFixed(2)),
      domNodes: map.Nodes || 0,
    };
  } catch {
    return null;
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.studentEmail || !opts.studentPassword || !opts.lecturerEmail || !opts.lecturerPassword) {
    throw new Error("Missing credentials. Set MAVIS_STUDENT_EMAIL/PASSWORD and MAVIS_LECTURER_EMAIL/PASSWORD.");
  }

  const watchdog = setTimeout(() => {
    console.error(JSON.stringify({ ok: false, error: `WATCHDOG TIMEOUT (${opts.watchdogSec}s)` }));
    process.exit(124);
  }, opts.watchdogSec * 1000);
  watchdog.unref();

  const browser = await chromium.launch({ headless: true, channel: process.env.PW_CHANNEL || "chrome" });
  const results = {
    timestamp: new Date().toISOString(),
    baseUrl: opts.baseUrl,
    tabCount: opts.tabs,
    roleGuardBleeds: 0,
    roleGuardChecks: {},
    crossTabLogoutSyncMs: null,
    concurrentBurstLogouts: 0,
    concurrentBurstRequests: 0,
    server5xxCount: 0,
    consoleErrorCount: 0,
    postLogoutConsoleMessages: 0,
    memoryMetrics: null,
  };

  try {
    // 1. Role Guard + F5 for Lecturer
    {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      page.on("response", (r) => {
        if (r.status() >= 500 && r.url().startsWith(opts.baseUrl)) results.server5xxCount++;
      });
      await loginPage(page, opts.baseUrl, opts.lecturerEmail, opts.lecturerPassword);
      await page.goto(`${opts.baseUrl}/home`, { waitUntil: "domcontentloaded", timeout: 20000 });
      await page.waitForTimeout(800);
      await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 });
      await page.waitForTimeout(800);
      const lecPath = new URL(page.url()).pathname;
      const lecBleed = lecPath === "/home" || lecPath === "/all-courses";
      if (lecBleed) results.roleGuardBleeds++;
      results.roleGuardChecks.lecturerFromHome = { finalPath: lecPath, bleed: lecBleed };
      await ctx.close();
    }

    // 2. Role Guard + F5 for Admin (if provided)
    if (opts.adminEmail && opts.adminPassword) {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      page.on("response", (r) => {
        if (r.status() >= 500 && r.url().startsWith(opts.baseUrl)) results.server5xxCount++;
      });
      await loginPage(page, opts.baseUrl, opts.adminEmail, opts.adminPassword);
      await page.goto(`${opts.baseUrl}/home`, { waitUntil: "domcontentloaded", timeout: 20000 });
      await page.waitForTimeout(800);
      await page.reload({ waitUntil: "domcontentloaded", timeout: 20000 });
      await page.waitForTimeout(800);
      const admPath = new URL(page.url()).pathname;
      const admBleed = admPath === "/home" || admPath === "/all-courses";
      if (admBleed) results.roleGuardBleeds++;
      results.roleGuardChecks.adminFromHome = { finalPath: admPath, bleed: admBleed };
      await ctx.close();
    }

    // 3. Multi-Tab Concurrent Burst + Memory Metrics + Cross-Tab Logout Sync
    {
      const ctx = await browser.newContext();
      const pages = [];
      let loggingOut = false;
      for (let i = 0; i < opts.tabs; i++) {
        const p = await ctx.newPage();
        p.on("response", (r) => {
          if (r.status() >= 500 && r.url().startsWith(opts.baseUrl)) results.server5xxCount++;
        });
        p.on("console", (m) => {
          if (m.type() === "error") {
            if (loggingOut) results.postLogoutConsoleMessages++;
            else results.consoleErrorCount++;
          }
        });
        pages.push(p);
      }

      await loginPage(pages[0], opts.baseUrl, opts.studentEmail, opts.studentPassword);
      await pages[0].waitForTimeout(600);
      await Promise.all(
        pages.slice(1).map((p) => p.goto(`${opts.baseUrl}/home`, { waitUntil: "domcontentloaded", timeout: 20000 })),
      );
      await pages[0].waitForTimeout(800);

      // Measure concurrent read burst across all tabs
      const burstResults = await Promise.all(
        pages.map((p) =>
          p.evaluate(async () => {
            const out = [];
            for (const path of ["/api/mavis/session", "/api/mavis/notifications", "/api/mavis/workspaces"]) {
              const r = await fetch(path, { credentials: "include" });
              out.push(r.status);
            }
            return out;
          }),
        ),
      );
      for (const arr of burstResults) {
        for (const s of arr) {
          results.concurrentBurstRequests++;
          if (s === 401) results.concurrentBurstLogouts++;
        }
      }

      // Check none of the tabs redirected to /login during burst
      for (const p of pages) {
        if (new URL(p.url()).pathname.startsWith("/login")) results.concurrentBurstLogouts++;
      }

      // Capture CDP memory metrics from Tab 0
      results.memoryMetrics = await readMetrics(ctx, pages[0]);

      // Measure cross-tab logout sync latency: signOut from Tab 1 + broadcast exact AuthSyncEvent
      loggingOut = true;
      const t0 = performance.now();
      await pages[1].evaluate(async () => {
        await fetch("/api/mavis/signOut", { method: "POST", credentials: "include" });
        const evt = {
          type: "LOGOUT",
          userId: null,
          role: null,
          tabId: `bench-${Math.random().toString(36).slice(2)}`,
          ts: Date.now(),
        };
        try {
          const ch = new BroadcastChannel("mavis:auth-sync");
          ch.postMessage(evt);
          ch.close();
        } catch {}
        try {
          localStorage.setItem("mavis:auth-sync-event", JSON.stringify(evt));
        } catch {}
      });
      await pages[0]
        .waitForURL((u) => u.pathname.startsWith("/login"), { timeout: 5000 })
        .then(() => {
          results.crossTabLogoutSyncMs = Number((performance.now() - t0).toFixed(1));
        })
        .catch(() => {
          results.crossTabLogoutSyncMs = null;
        });

      await ctx.close();
    }
  } finally {
    clearTimeout(watchdog);
    await browser.close();
  }

  results.ok =
    results.roleGuardBleeds === 0 &&
    results.concurrentBurstLogouts === 0 &&
    results.server5xxCount === 0;

  if (opts.outJson) {
    fs.mkdirSync(path.dirname(path.resolve(opts.outJson)), { recursive: true });
    fs.writeFileSync(opts.outJson, JSON.stringify(results, null, 2), "utf8");
  }
  console.log(JSON.stringify(results, null, 2));
  return results.ok ? 0 : 1;
}

let exitCode = 0;
try {
  exitCode = await main();
} catch (err) {
  console.error(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
  exitCode = 1;
} finally {
  setTimeout(() => process.exit(exitCode), 50).unref();
}
