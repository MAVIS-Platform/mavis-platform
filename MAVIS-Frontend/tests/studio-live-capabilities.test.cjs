const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
require.extensions[".ts"] = (module, file) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText.replace(
      /require\(["']@\/([^"']+)["']\)/g,
      (_, name) => `require(${JSON.stringify(path.join(root, "src", name))})`,
    ),
    file,
  );
require.extensions[".tsx"] = (module, file) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText.replace(
      /require\(["']@\/([^"']+)["']\)/g,
      (_, name) => `require(${JSON.stringify(path.join(root, "src", name))})`,
    ),
    file,
  );

const {
  liveCapabilities,
  capabilitySummary,
} = require("../src/features/runtime/studio-live-capabilities.ts");

test("Live parity never presents simulated Sandbox controls as real", () => {
  const capabilities = liveCapabilities({
    hasSession: true,
    hasTopology: true,
    hasTelemetry: true,
    canScale: true,
    hasMeasuredAction: true,
  });
  const state = (id) => capabilities.find((item) => item.id === id).state;

  assert.equal(state("cluster-scenario"), "UNAVAILABLE");
  assert.equal(state("custom-block"), "UNAVAILABLE");
  assert.equal(state("replicas-1-8"), "REAL");
  assert.equal(state("replicas-16-32"), "UNAVAILABLE");
  assert.equal(state("delete-block"), "UNAVAILABLE");
  assert.equal(state("hardware-stress"), "UNAVAILABLE");
  assert.equal(state("resilience-policy"), "OBSERVE");
  assert.equal(state("telemetry"), "OBSERVE");
  assert.equal(state("load-capacity"), "OBSERVE");
  assert.equal(state("prepared-block"), "PREPARED");
  assert.equal(state("service-actions"), "PREPARED");
  assert.ok(capabilities.every((item) => item.reason.trim().length > 0));
});

test("Session facts drive scale, telemetry and block capability states", () => {
  const capabilities = liveCapabilities({
    hasSession: true,
    hasTopology: false,
    hasTelemetry: false,
    canScale: false,
    hasMeasuredAction: false,
  });
  const state = (id) => capabilities.find((item) => item.id === id).state;

  assert.equal(state("replicas-1-8"), "UNAVAILABLE");
  assert.equal(state("telemetry"), "UNAVAILABLE");
  assert.equal(state("load-capacity"), "UNAVAILABLE");
  assert.equal(state("prepared-block"), "REAL");
  assert.equal(state("service-actions"), "REAL");
  assert.equal(state("snapshots"), "REAL");
});

test("No Live session means every surface is unavailable", () => {
  const capabilities = liveCapabilities({
    hasSession: false,
    hasTopology: false,
    hasTelemetry: false,
    canScale: false,
    hasMeasuredAction: false,
  });
  assert.ok(capabilities.every((item) => item.state === "UNAVAILABLE"));
});

test("Capability summary counts every Sandbox surface exactly once", () => {
  const capabilities = liveCapabilities({
    hasSession: true,
    hasTopology: true,
    hasTelemetry: true,
    canScale: true,
    hasMeasuredAction: true,
  });
  const counts = capabilitySummary(capabilities);
  assert.equal(capabilities.length, 13);
  assert.equal(
    counts.REAL + counts.PREPARED + counts.OBSERVE + counts.UNAVAILABLE,
    capabilities.length,
  );
  assert.equal(counts.REAL, 3);
  assert.equal(counts.PREPARED, 2);
  assert.equal(counts.OBSERVE, 3);
  assert.equal(counts.UNAVAILABLE, 5);
});

test("studioState contract preserves simulatedSandbox and derives operationName from Runner httpMethod/route", () => {
  const { validateResponse } = require("../src/lib/api/validate-response.ts");
  const sessionId = "550e8400-e29b-41d4-a716-446655440000";
  const parsed = validateResponse("studioState", { sessionId }, {
    sessionId,
    interactive: true,
    simulatedSandbox: true,
    services: ["orders"],
    finishRequested: false,
    executionStatus: "RUNNING",
    cleanupStatus: "PENDING",
    actions: [],
    telemetry: {
      observedAt: "2026-11-20T19:00:00Z",
      services: [{ service: "orders", replicas: 1, runningReplicas: 1, stats: [], logs: "" }],
      spans: [
        {
          traceId: "a".repeat(32),
          spanId: "1".repeat(16),
          parentSpanId: "0".repeat(16),
          startTimeUnixNano: "1793542700000000000",
          runtimeService: "orders",
          httpMethod: "GET",
          route: "/orders/{id}",
          spanStatus: "Ok",
        },
      ],
      interactions: [],
    },
  });
  assert.equal(parsed.simulatedSandbox, true);
  assert.equal(parsed.telemetry.spans[0].operationName, "GET /orders/{id}");
  assert.equal(parsed.telemetry.spans[0].parentSpanId, "0".repeat(16));
});

test("resolveRunningReplicas reflects post-action container crashes once newer telemetry arrives", () => {
  const originalLoad = Module._load;
  let resolveRunningReplicas, shouldAcceptTelemetryFrame;
  try {
    Module._load = function (id, ...args) {
      if (id.endsWith("use-api") || id.endsWith("studio-observability") || id === "@tanstack/react-query") {
        return {};
      }
      return originalLoad.call(this, id, ...args);
    };
    ({ resolveRunningReplicas, shouldAcceptTelemetryFrame } = require("../src/features/runtime/use-studio-session.ts"));
  } finally {
    Module._load = originalLoad;
  }

  // Telemetry older than confirmed START -> keep confirmed replica count while waiting for fresh frame
  assert.equal(
    resolveRunningReplicas(
      {
        actions: [{ service: "payment", status: "CONFIRMED", completedAt: "2026-11-20T19:00:10Z", result: { replicasAfter: 1 } }],
        telemetry: { observedAt: "2026-11-20T19:00:05Z", services: [{ service: "payment", runningReplicas: 0 }] },
      },
      "payment",
    ),
    1,
  );

  // Telemetry newer than confirmed START reports 0 running -> container crashed, must show 0 immediately!
  assert.equal(
    resolveRunningReplicas(
      {
        actions: [{ service: "payment", status: "CONFIRMED", completedAt: "2026-11-20T19:00:10Z", result: { replicasAfter: 1 } }],
        telemetry: { observedAt: "2026-11-20T19:00:15Z", services: [{ service: "payment", runningReplicas: 0 }] },
      },
      "payment",
    ),
    0,
  );
  assert.equal(shouldAcceptTelemetryFrame("2026-11-20T19:00:15Z", "2026-11-20T19:00:14Z"), false);
  assert.equal(shouldAcceptTelemetryFrame("2026-11-20T19:00:15Z", "2026-11-20T19:00:15Z"), false);
  assert.equal(shouldAcceptTelemetryFrame("2026-11-20T19:00:15Z", "2026-11-20T19:00:16Z"), true);
});

test("terminal timestamp parser normalizes container UTC logs and comparator is strictly transitive", () => {
  const originalLoad = Module._load;
  let parseTimestampPrefix;
  let compareTerminalEntries;
  try {
    Module._load = function (id, ...args) {
      if (id === "lucide-react" || id.endsWith("button") || id.endsWith("input") || id.endsWith("select")) return {};
      return originalLoad.call(this, id, ...args);
    };
    ({ parseTimestampPrefix, compareTerminalEntries } = require("../src/features/runtime/live-terminal-console.tsx"));
  } finally {
    Module._load = originalLoad;
  }

  const bare = parseTimestampPrefix("2026-11-20 19:22:07.123 INFO Ready");
  const utc = parseTimestampPrefix("2026-11-20T19:22:07.123Z INFO Ready");
  assert.equal(bare.timestampMs, utc.timestampMs);
  assert.equal(bare.body, "INFO Ready");

  const items = [
    { timestampMs: 200, seq: 1 },
    { timestampMs: null, seq: 2 },
    { timestampMs: 100, seq: 3 },
    { timestampMs: null, seq: 0 },
  ];
  for (const a of items) {
    for (const b of items) {
      for (const c of items) {
        if (compareTerminalEntries(a, b) <= 0 && compareTerminalEntries(b, c) <= 0) {
          assert.ok(compareTerminalEntries(a, c) <= 0, "Comparator must satisfy transitivity");
        }
      }
    }
  }
  const sorted = [...items].sort(compareTerminalEntries);
  assert.deepEqual(
    sorted.map((x) => x.seq),
    [3, 1, 0, 2],
  );
});

test("BFF path allowlist opens only GET /studio/stream and blocks runner callback endpoints", () => {
  const { allowedBackendPath } = require("../src/lib/api/backend-path.ts");
  const sid = "550e8400-e29b-41d4-a716-446655440000";
  assert.equal(allowedBackendPath(`analyzer/runtime/sessions/${sid}/studio/stream`), true);
  assert.equal(allowedBackendPath(`analyzer/runtime/sessions/${sid}/studio/ack`), false);
  assert.equal(allowedBackendPath(`analyzer/runtime/sessions/${sid}/studio/telemetry`), false);
  assert.equal(allowedBackendPath(`analyzer/runtime/sessions/${sid}/recovery-result`), false);
});

test("Phase B RED series, 30s before/after window, and trace waterfall compute accurately", () => {
  const {
    buildRedSeries,
    computeBeforeAfterWindow,
    buildTraceWaterfall,
  } = require("../src/features/runtime/studio-red-charts.tsx");

  const t0 = Date.parse("2026-11-20T20:00:00Z");
  const history = [
    { observedAt: new Date(t0).toISOString(), probe: { rps: 5, p50Ms: 10, p95Ms: 20, p99Ms: 30, errorRatePercent: 0 } },
    { observedAt: new Date(t0 + 10_000).toISOString(), probe: { rps: 5, p50Ms: 12, p95Ms: 24, p99Ms: 35, errorRatePercent: 0 } },
    { observedAt: new Date(t0 + 25_000).toISOString(), probe: { rps: 5, p50Ms: 80, p95Ms: 160, p99Ms: 220, errorRatePercent: 100 } },
    { observedAt: new Date(t0 + 35_000).toISOString(), probe: { rps: 5, p50Ms: 90, p95Ms: 180, p99Ms: 240, errorRatePercent: 100 } },
  ];
  const actions = [
    {
      actionId: "11111111-1111-1111-1111-111111111111",
      action: "STOP",
      service: "payment",
      status: "CONFIRMED",
      requestedAt: new Date(t0 + 18_000).toISOString(),
      completedAt: new Date(t0 + 20_000).toISOString(),
    },
  ];

  const { points, markers } = buildRedSeries(history, actions);
  assert.equal(points.length, 4);
  assert.equal(markers.length, 1);
  assert.equal(markers[0].label, "STOP payment");
  assert.ok(markers[0].xRatio > 0.5 && markers[0].xRatio < 0.65);

  const diff = computeBeforeAfterWindow(history, actions);
  assert.ok(diff);
  assert.equal(diff.beforeSamples, 2);
  assert.equal(diff.afterSamples, 2);
  assert.equal(diff.p95BeforeMs, 22);
  assert.equal(diff.p95AfterMs, 170);
  assert.equal(diff.p95Aggregation, "mean-of-frame-p95s");
  assert.equal(diff.errorBeforePct, 0);
  assert.equal(diff.errorAfterPct, 100);

  const { rows, totalMs } = buildTraceWaterfall(
    [
      {
        traceId: "t1",
        spanId: "s1",
        parentSpanId: null,
        runtimeService: "gateway",
        operationName: "GET /orders",
        startTimeUnixNano: "1000000000",
        durationNanoseconds: "50000000",
        httpStatusCode: 503,
        spanStatus: "Error",
      },
      {
        traceId: "t1",
        spanId: "s2",
        parentSpanId: "s1",
        runtimeService: "payment",
        operationName: "POST /charge",
        startTimeUnixNano: "1010000000",
        durationNanoseconds: "30000000",
        httpStatusCode: 503,
        spanStatus: "Error",
      },
    ],
    "t1",
  );
  assert.equal(rows.length, 2);
  assert.equal(totalMs, 50);
  assert.equal(rows[0].depth, 0);
  assert.equal(rows[1].depth, 1);
  assert.equal(rows[1].offsetPct, 20);
  assert.equal(rows[1].widthPct, 60);
  assert.equal(rows[1].isError, true);
});

test("Phase C contracts accept SET_LOAD, studioPrediction, and Change Impact exerciseEvaluation", () => {
  const { contracts } = require("../src/lib/api/contracts.ts");
  const { validateResponse } = require("../src/lib/api/validate-response.ts");
  const sessionId = "550e8400-e29b-41d4-a716-446655440000";
  const actionId = "660e8400-e29b-41d4-a716-446655440000";

  assert.equal(
    contracts.studioAction.input.safeParse({
      sessionId,
      actionId,
      action: "SET_LOAD",
      service: "orders",
      targetRps: 30,
    }).success,
    true,
  );
  assert.equal(
    contracts.studioAction.input.safeParse({
      sessionId,
      actionId,
      action: "SET_LOAD",
      service: "orders",
      targetRps: 99,
    }).success,
    false,
  );
  assert.equal(
    contracts.studioPrediction.input.safeParse({
      sessionId,
      predictedServices: ["orders", "payment"],
      rationale: "Orders calls payment synchronously",
    }).success,
    true,
  );

  const parsed = validateResponse("studioState", { sessionId }, {
    sessionId,
    interactive: true,
    services: ["orders", "payment"],
    finishRequested: false,
    executionStatus: "RUNNING",
    cleanupStatus: "PENDING",
    actions: [
      {
        actionId,
        action: "SET_LOAD",
        service: "orders",
        targetRps: 30,
        status: "CONFIRMED",
        requestedAt: "2026-11-21T10:00:00Z",
      },
    ],
    prediction: {
      predictedServices: ["orders", "payment"],
      rationale: "Sync call chain",
      lockedAt: "2026-11-21T09:59:50Z",
    },
    exerciseEvaluation: {
      exerciseType: "CHANGE_IMPACT",
      predictionRequired: true,
      predictionLocked: true,
      predictedServices: ["orders", "payment"],
      observedAffectedServices: ["orders", "payment"],
      impact: {
        truePositives: ["orders", "payment"],
        falsePositives: [],
        falseNegatives: [],
        precision: 1,
        recall: 1,
        f1Score: 1,
      },
      rules: [
        {
          id: "rule-1",
          label: "Change Impact F1 >= 0.7",
          metric: "IMPACT_F1",
          target: "PREDICTION",
          operator: "GTE",
          threshold: 0.7,
          observedValue: 1,
          passed: true,
          reason: "Observed 1 (expected >= 0.7)",
        },
      ],
      passedRules: 1,
      totalRules: 1,
      evaluated: true,
      autoScorePercent: 100,
      passed: true,
    },
  });
  assert.equal(parsed.exerciseEvaluation.impact.f1Score, 1);
  assert.equal(parsed.exerciseEvaluation.passed, true);
});

test("Phase E5 adminRuntimeHealth and adminSweepOrphans contracts enforce admin-only permission", () => {
  const { validateResponse } = require("../src/lib/api/validate-response.ts");
  const { operationPermission } = require("../src/lib/auth/permissions.ts");

  assert.equal(operationPermission("adminRuntimeHealth"), "admin:manage");
  assert.equal(operationPermission("adminSweepOrphans"), "admin:manage");

  const health = validateResponse("adminRuntimeHealth", {}, {
    surveyReadiness: "READY",
    runnerMode: "AUTO",
    configuredOciRuntime: "auto",
    effectiveOciRuntime: "runsc",
    dockerReachable: true,
    gvisorAvailable: true,
    sandboxRegistryConfigured: false,
    activeSessions: 1,
    queuedSessions: 2,
    maxActiveSessions: 2,
    maxQueuedSessions: 30,
    diskFreeMiB: 15000,
    diskTotalMiB: 40960,
    diskLowWarning: false,
    orphansReapedTotal: 3,
    abandonedReapedTotal: 1,
    staleDispatchesReapedTotal: 0,
    oldestQueuedWaitSeconds: 12,
    alertsConfigured: true,
    warnings: [],
  });
  assert.equal(health.effectiveOciRuntime, "runsc");
  assert.equal(health.oldestQueuedWaitSeconds, 12);

  const elasticHealth = validateResponse("adminRuntimeHealth", {}, {
    surveyReadiness: "READY",
    runnerMode: "REMOTE_WORKER",
    configuredOciRuntime: "auto",
    effectiveOciRuntime: "runc",
    dockerReachable: true,
    gvisorAvailable: false,
    sandboxRegistryConfigured: false,
    activeSessions: 10,
    queuedSessions: 0,
    maxActiveSessions: 0,
    maxQueuedSessions: 0,
    diskFreeMiB: 12000,
    diskTotalMiB: 30000,
    diskLowWarning: false,
    orphansReapedTotal: 0,
    abandonedReapedTotal: 0,
    staleDispatchesReapedTotal: 0,
    warnings: [],
    allocationMode: "ELASTIC_UNCAPPED",
    workerNodeCount: 1,
    hostCpuCores: 4,
    hostRamTotalMiB: 8192,
    hostRamAvailableMiB: 3200,
    estimatedSmoothUsers: 4,
    estimatedMaxUsers: 28,
    perUserCpuCores: 0.36,
    perUserRamMiB: 720,
  });
  assert.equal(elasticHealth.allocationMode, "ELASTIC_UNCAPPED");
  assert.equal(elasticHealth.estimatedSmoothUsers, 4);
  assert.equal(elasticHealth.estimatedMaxUsers, 28);
  assert.equal(elasticHealth.hostRamTotalMiB, 8192);

  const sweep = validateResponse("adminSweepOrphans", {}, {
    orphansRemoved: 2,
    diskPruned: true,
  });
  assert.equal(sweep.orphansRemoved, 2);
});

test("LiveTerminalConsole renders service filter as a compact dropdown instead of horizontal pill buttons", () => {
  const src = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-terminal-console.tsx"),
    "utf8",
  );
  assert.match(src, /<Select\s+value=\{activeServiceFilter\}\s+onValueChange=\{setServiceFilter\}>[\s\S]*<SelectTrigger[\s\S]*aria-label="Filter by service"/);
  assert.match(src, /All services[\s\S]{0,40}\{serviceList\.length\}/);
  assert.doesNotMatch(src, /\{\/\* Service filter pills \*\/\}/);
});

test("LiveStudioWorkbench exposes draggable resize handles on inspector, mission card, blocks panel, and bottom drawer", () => {
  const src = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  for (const label of [
    "Resize inspector width",
    "Resize inspector height",
    "Resize inspector panel",
    "Resize mission width",
    "Resize mission height",
    "Resize mission card",
    "Resize blocks panel",
    "Resize telemetry dock",
  ]) {
    assert.ok(src.includes(`aria-label="${label}"`), `Missing resize handle: ${label}`);
  }
});

test("LiveStudioWorkbench left tool rail Snapshots & Logs buttons toggle closed when already active", () => {
  const src = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  assert.match(
    src,
    /Snapshots & History[\s\S]{0,400}if \(!bottomCollapsed && tab === "snapshots"\)\s*\{\s*setBottomCollapsed\(true\);/,
  );
  assert.match(
    src,
    /Logs & Traces[\s\S]{0,400}if \(!bottomCollapsed && tab === "logs"\)\s*\{\s*setBottomCollapsed\(true\);/,
  );
});

test("LiveStudioWorkbench floating Inspector and Mission cards support header drag-to-move", () => {
  const src = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  assert.match(src, /function startPanelDrag\(/);
  assert.ok(src.includes('data-drag-handle="inspector"'));
  assert.ok(src.includes('data-drag-handle="mission"'));
});

test("Author Mode visual save preserves Change Impact successCriteria fields", () => {
  const src = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  assert.match(src, /exerciseType\?:/);
  assert.match(src, /predictionRequired\?:/);
  assert.match(src, /minImpactF1\?:/);
  assert.match(src, /targetChangeAction\?:/);
  assert.match(src, /rules\?:/);
  assert.match(
    src,
    /return \{\s*\.\.\.cur,[\s\S]*successCriteria:\s*\{\s*\.\.\.cur\?\.successCriteria,/,
  );
});

test("Batch 2: LiveStudioWorkbench auto-opens prediction, locks Finish on 0 snapshots, and unifies Light/Dark servicePhase controls", () => {
  const src = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  // Task 2.1: auto-open prediction panel once per session + mission warning
  assert.match(src, /const needsPrediction =/);
  assert.match(src, /autoOpenedPredictionRef/);
  assert.ok(src.includes("Lock your impact prediction before your first action."));
  // Task 2.2: Finish requires >= 1 snapshot
  assert.ok(src.includes("Capture at least one evidence snapshot before finishing."));
  assert.match(src, /!hasConfirmedAction \|\|\s*\(data\.snapshots\?\.length \?\? 0\) === 0/);
  // Task 2.3: shared servicePhase helper + Light/Dark parity for CPU [25, 50, 100], SET_LOAD [1, 5, 15, 30, 50], Pause/Resume
  assert.match(src, /function servicePhase\(/);
  assert.ok(src.includes('selPhase !== "paused"'));
  assert.ok(!src.includes("darkPhase"));
  assert.ok(!src.includes("CPU 20%"));
  const cpuMatches = src.match(/\[10, 25, 50, 100\]\.map/g) || [];
  assert.ok(cpuMatches.length >= 1, "Unified Student Inspector must expose CPU [10, 25, 50, 100] presets");
  const loadMatches = src.match(/\[1, 5, 15, 30, 50\](?: as const)?\)?\.map/g) || [];
  assert.ok(loadMatches.length >= 2, "Both Student live SET_LOAD and Author boot RPS must expose [1, 5, 15, 30, 50] presets");
});

test("Batch 2: lab-submission-v2 removes sample dossiers and fake rubric score preview", () => {
  const src = fs.readFileSync(
    path.join(__dirname, "../src/features/courses/lab-submission-v2.tsx"),
    "utf8",
  );
  assert.doesNotMatch(src, /Fill Passing|Revision-Needed|baseQuiz|sampleDossier|RubricPreview|ScorePreview/);
});

test("Batch 2: Admin Studio Setup points to /workspaces and grading evidence displays exerciseEvaluation hint", () => {
  const adminSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/administration/screens.tsx"),
    "utf8",
  );
  assert.ok(!adminSrc.includes('href="/administration/studio"'));
  assert.ok(adminSrc.includes("Open Studio Live (choose a lab)"));

  const evidenceSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/submissions/studio-evidence.tsx"),
    "utf8",
  );
  assert.ok(evidenceSrc.includes("Studio automated check"));
  assert.ok(evidenceSrc.includes("canReview && evidence.success"));
  assert.match(evidenceSrc, /exerciseEvaluation:\s*exerciseEvaluationSchema/);
  assert.match(evidenceSrc, /\{\s*enabled:\s*available\s*&&/);
});

test("Batch 3: Scale capped at 1..3, PNG snapshot downscales within 440k chars, visible-tab heartbeat active", () => {
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  assert.ok(obsSrc.includes("[1, 2, 3] as const"));
  assert.ok(obsSrc.includes("SNAPSHOT_MAX_DATA_URL_CHARS = 440_000"));
  assert.ok(obsSrc.includes("[1600, 1280, 960, 720]"));
  assert.ok(obsSrc.includes('toDataURL("image/png")'));
  assert.ok(!obsSrc.includes('toDataURL("image/jpeg")'));

  const paritySrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-sandbox-parity.tsx"),
    "utf8",
  );
  assert.ok(paritySrc.includes("Replicas (1–3)"));
  assert.ok(paritySrc.includes("[1, 2, 3].map"));
  assert.ok(!paritySrc.includes("[1, 2, 4, 8].map"));
  assert.ok(paritySrc.includes('id: "palette-scale-2"'));
  assert.ok(paritySrc.includes('id: "palette-scale-3"'));
  assert.ok(!paritySrc.includes('badge: "×4"'));
  assert.ok(!paritySrc.includes('badge: "×8"'));
  assert.ok(!paritySrc.includes("Math.min(8,"));

  // Canvas drop lookup IDs in studio-observability.tsx must stay paired with sidebar Action Toolbox IDs.
  assert.ok(obsSrc.includes('id: "palette-scale-2"'));
  assert.ok(obsSrc.includes('id: "palette-scale-3"'));
  assert.ok(!obsSrc.includes('id: "palette-scale-4"'));
  assert.ok(!obsSrc.includes('id: "palette-scale-8"'));
  assert.ok(!obsSrc.includes("Math.min(8,"));

  const standaloneSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  assert.ok(!standaloneSrc.includes("Math.min(8,"));

  const controlsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-controls.tsx"),
    "utf8",
  );
  assert.ok(controlsSrc.includes("Replicas (1–3)"));
  assert.ok(!controlsSrc.includes("Math.min(8,"));

  const sessionHookSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/use-studio-session.ts"),
    "utf8",
  );
  assert.ok(sessionHookSrc.includes("visibilitychange"));
  assert.ok(sessionHookSrc.includes("cancelledWhileQueued"));

  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  assert.ok(workbenchSrc.includes("Your queued session was cancelled because the tab was inactive. Click Run again."));
});

test("Studio Live defaults to 3D with dynamic camera pitch and interactive 3D camera/layout form", () => {
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );

  assert.match(workbenchSrc, /defaultView="3D"/);
  assert.ok(obsSrc.includes('data-testid="studio-3d-controls"'));
  assert.ok(obsSrc.includes("Math.cos(clampedPitch)"));
  assert.ok(obsSrc.includes("Math.sin(clampedPitch)"));
  assert.ok(obsSrc.includes("const PITCH_MIN = 0.44;"));
  assert.ok(obsSrc.includes("const persp = focal / Math.max(600, focal - depthZ);"));
  assert.ok(obsSrc.includes("project3DPoint((from.wx + to.wx) / 2, -arcLift, (from.wz + to.wz) / 2)"));
  assert.ok(!obsSrc.includes("const sinP = 0.5;"));
  assert.ok(!obsSrc.includes("-380 * 0.33"));
  for (const label of [
    "Isometric",
    "Top-down",
    "Elevation",
    "Rotate left",
    "Rotate right",
    "Tilt up",
    "Tilt down",
    "Layered",
    "Circular",
    "Grid",
  ]) {
    assert.ok(obsSrc.includes(label), `Missing 3D form control: ${label}`);
  }
});

test("Studio Live mounts comprehensive bilingual Guided Tour (?) with confirmation dialog for Student (10 steps) and Author (11 steps)", () => {
  const { resolveScreenTour } = require("../src/lib/guided-tours/catalog.ts");
  const studentTour = resolveScreenTour("studio-live");
  assert.ok(studentTour, "Missing studio-live guided tour catalog entry");
  assert.equal(studentTour.cards.length, 2);
  assert.equal(studentTour.steps.length, 9);
  for (const step of studentTour.steps) {
    assert.ok(step.title.en && step.title.vi, `Missing bilingual title on ${step.id}`);
    assert.ok(step.description.en && step.description.vi, `Missing bilingual description on ${step.id}`);
    assert.ok(step.selectors.length >= 1, `Missing selectors on ${step.id}`);
  }

  const authorTour = resolveScreenTour("studio-live-author");
  assert.ok(authorTour, "Missing studio-live-author guided tour catalog entry");
  assert.equal(authorTour.cards.length, 2);
  assert.equal(authorTour.steps.length, 10);
  for (const step of authorTour.steps) {
    assert.ok(step.title.en && step.title.vi, `Missing bilingual title on author step ${step.id}`);
    assert.ok(step.description.en && step.description.vi, `Missing bilingual description on author step ${step.id}`);
    assert.ok(step.selectors.length >= 1, `Missing selectors on author step ${step.id}`);
  }

  const tourSrc = fs.readFileSync(
    path.join(__dirname, "../src/components/shared/screen-guided-tour.tsx"),
    "utf8",
  );
  assert.ok(tourSrc.includes("data-tour-confirm-dialog={tour.id}"));
  assert.ok(tourSrc.includes('data-testid="confirm-start-guided-tour"'));
  assert.ok(tourSrc.includes('t("Later", "Để sau")'));
  assert.ok(tourSrc.includes('t("Start guided tour", "Bắt đầu hướng dẫn")'));
  assert.ok(tourSrc.includes("onStepChange?:"));

  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  const triggerPos = workbenchSrc.indexOf('screenId={authoring ? "studio-live-author" : "studio-live"}');
  const hudPos = workbenchSrc.indexOf('data-tour="studio-telemetry-hud"');
  assert.ok(triggerPos > 0 && hudPos > triggerPos, "Tour (?) trigger must sit directly before the Telemetry HUD pill");
  assert.ok(workbenchSrc.includes('surfaceTheme={isLight ? "light" : "dark"}'));
  assert.ok(workbenchSrc.includes("onStepChange={(stepId) => {"));
  for (const anchor of [
    'data-tour="studio-top-nav"',
    'data-tour="studio-locale-toggle"',
    'data-tour="studio-mission"',
    'data-tour="studio-canvas"',
    'data-tour="studio-command-dock"',
    'data-tour="studio-tool-rail"',
    'data-tour="studio-telemetry-hud"',
    'data-tour="studio-top-right-tools"',
    'data-tour="studio-style-picker"',
    'data-tour="studio-settings-btn"',
    'data-tour="studio-author-actions"',
    'data-tour="studio-service-inspector"',
  ]) {
    assert.ok(workbenchSrc.includes(anchor), `Missing tour anchor in live-studio-workbench.tsx: ${anchor}`);
  }
  assert.ok(obsSrc.includes('data-tour="studio-3d-controls-group"'));
  assert.ok(obsSrc.includes('data-tour="studio-viewport-pill"'));
  assert.ok(obsSrc.includes('"studio-services-graph"'));
  const stageSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  assert.ok(stageSrc.includes('"studio-services-graph"'));
});

test("Studio 3D/2D service icons and sculptures adapt distinctly to all 4 Studio themes", () => {
  const {
    resolveStudioNodePalette,
    resolveStudioSidebarIconClass,
  } = require("../src/features/runtime/studio-styles.ts");
  const healthy = { isCritical: false, isWarning: false, isSelected: false, isDropTarget: false };

  const daylight = resolveStudioNodePalette("daylight", "order-service", "SERVICE", healthy);
  const blueprint = resolveStudioNodePalette("blueprint", "order-service", "SERVICE", healthy);
  const pop = resolveStudioNodePalette("pop", "order-service", "SERVICE", healthy);
  const control = resolveStudioNodePalette("control", "order-service", "SERVICE", healthy);

  // All 4 themes produce distinct visual signatures for the exact same microservice
  assert.equal(new Set([daylight.cardFill, blueprint.cardFill, pop.cardFill, control.cardFill]).size, 4);
  assert.equal(new Set([daylight.stroke, blueprint.stroke, pop.stroke, control.stroke]).size, 4);
  assert.equal(new Set([daylight.pillChipBg, blueprint.pillChipBg, pop.pillChipBg, control.pillChipBg]).size, 4);

  // Tactile Pop gives each service role a vibrant pastel fill with bold ink outline
  const popOrder = resolveStudioNodePalette("pop", "order-service", "SERVICE", healthy);
  const popPayment = resolveStudioNodePalette("pop", "notification-worker", "SERVICE", healthy);
  const popCatalog = resolveStudioNodePalette("pop", "postgres-db", "DATABASE", healthy);
  const popGateway = resolveStudioNodePalette("pop", "api-gateway", "GATEWAY", healthy);
  assert.equal(popOrder.stroke, "#0f172a");
  assert.equal(
    new Set([popOrder.iconBg, popPayment.iconBg, popCatalog.iconBg, popGateway.iconBg]).size,
    4,
  );

  // Critical outage always overrides to unmistakable red across every theme
  for (const styleId of ["daylight", "blueprint", "pop", "control"]) {
    const crit = resolveStudioNodePalette(styleId, "payment-service", "SERVICE", {
      ...healthy,
      isCritical: true,
    });
    assert.match(crit.stroke, /^#(e11d48|dc2626|f43f5e)$/i);
  }

  // Sidebar icon colors also change per theme
  assert.equal(resolveStudioSidebarIconClass("pop", "order-service"), "text-slate-900");
  assert.equal(resolveStudioSidebarIconClass("blueprint", "order-service"), "text-blue-700");
  assert.notEqual(
    resolveStudioSidebarIconClass("daylight", "order-service"),
    resolveStudioSidebarIconClass("control", "order-service"),
  );
});

test("Studio Live 3D mode uses real Three.js WebGL stage with dynamic import, 3D meshes, and WebGL PNG snapshot capture", () => {
  const stageSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );

  assert.ok(stageSrc.includes('import("three")'), "Three.js must be dynamically imported for 3D mode");
  assert.ok(stageSrc.includes("__mavisRenderNow"), "WebGL must expose synchronous render hook for zero-copy PNG snapshots");
  assert.ok(obsSrc.includes("__mavisRenderNow"), "captureStudioImage must flush WebGL frame before drawImage");
  assert.ok(stageSrc.includes("shadowMap.autoUpdate = false"), "Static shadow maps must be cached so 3D orbit runs at 60fps");
  assert.ok(stageSrc.includes('data-testid="studio-3d-webgl"'));
  assert.ok(stageSrc.includes('data-studio-engine="three-webgl"'));
  assert.ok(stageSrc.includes("TubeGeometry"), "Observed traffic must render true 3D curved tubes");
  assert.ok(stageSrc.includes("Raycaster"), "3D meshes must support click and drag-drop raycasting");
  assert.ok(stageSrc.includes("disposeObjectTree"), "3D resources must dispose cleanly on unmount/rebuild");

  assert.ok(obsSrc.includes("<StudioThreeStage"));
  assert.ok(obsSrc.includes('canvas[data-studio-webgl-canvas]'), "captureStudioImage must capture live WebGL canvas in 3D mode");
});

test("Studio Live terminal parses OTel javaagent timestamps, backfills boot line times, filters JVM noise, and explains errors cleanly", () => {
  const originalLoad = Module._load;
  let parseTimestampPrefix;
  let buildTerminalEntries;
  let isBootNoiseMessage;
  let explainRuntimeDiagnostic;
  try {
    Module._load = function (id, ...args) {
      if (id === "lucide-react" || id.endsWith("button") || id.endsWith("input") || id.endsWith("select")) return {};
      return originalLoad.call(this, id, ...args);
    };
    ({
      parseTimestampPrefix,
      buildTerminalEntries,
      isBootNoiseMessage,
      explainRuntimeDiagnostic,
    } = require("../src/features/runtime/live-terminal-console.tsx"));
  } finally {
    Module._load = originalLoad;
  }

  // OTel javaagent timestamp format with colon milliseconds must parse cleanly
  const otelLine = parseTimestampPrefix(
    "[otel.javaagent 2026-11-23 10:01:21:412 +0000] [main] INFO io.opentelemetry.javaagent.tooling.VersionLogger - opentelemetry-javaagent - version: 2.32.0",
  );
  assert.equal(otelLine.timestampMs, Date.parse("2026-11-23T10:01:21.412Z"));
  assert.match(otelLine.timestampLabel, /^\d{2}:\d{2}:\d{2}$/);
  assert.ok(otelLine.body.startsWith("[otel.javaagent] [main] INFO"));

  // Pre-timestamp JVM lines inherit the container's first parsed timestamp (no missing "—" gaps)
  const entries = buildTerminalEntries({
    sessionId: "s-logs-1",
    interactive: true,
    services: ["api-gateway"],
    finishRequested: false,
    executionStatus: "FAILED",
    cleanupStatus: "CONFIRMED",
    actions: [],
    telemetry: {
      observedAt: "2026-11-23T10:02:24.000Z",
      services: [
        {
          service: "api-gateway",
          replicas: 1,
          runningReplicas: 0,
          stats: [],
          logs: [
            "api-gateway-1 | Picked up JAVA_TOOL_OPTIONS: -javaagent:/mavis-otel/java/opentelemetry-javaagent.jar",
            "api-gateway-1 | OpenJDK 64-Bit Server VM warning: Sharing is only supported for boot loader classes",
            "api-gateway-1 | [otel.javaagent 2026-11-23 10:01:21:412 +0000] [main] INFO io.opentelemetry.javaagent.tooling.VersionLogger - opentelemetry-javaagent - version: 2.32.0",
            "api-gateway-1 | 2026-11-23T10:01:25.100Z ERROR Connection refused to payment-service",
          ].join("\n"),
        },
      ],
      spans: [],
      interactions: [],
      warnings: ["ATTRIBUTES_EVENTS_AND_SPAN_NAMES_OMITTED_FOR_REDACTION"],
    },
  });

  // Every single entry now has a formatted HH:mm:ss timestamp
  assert.ok(entries.every((entry) => /^\d{2}:\d{2}:\d{2}$/.test(entry.timestampLabel)));
  // JVM CDS warning is downgraded from false-alarm WARN to PLAIN noise
  assert.equal(entries[1].level, "PLAIN");
  assert.equal(entries[0].isNoise, true);
  assert.equal(entries[1].isNoise, true);
  assert.equal(entries[2].isNoise, true);
  // Real application ERROR stays clean (isNoise=false) and highlighted
  assert.equal(entries[3].level, "ERROR");
  assert.equal(entries[3].isNoise, false);
  // Cryptic internal warnings are flagged as noise and carry friendly explanations
  assert.equal(isBootNoiseMessage("ATTRIBUTES_EVENTS_AND_SPAN_NAMES_OMITTED_FOR_REDACTION"), true);
  assert.match(explainRuntimeDiagnostic("BACKEND_RESTART_RECOVERY") ?? "", /restarted/i);

  // Studio Live has zero simulated sandbox fallback button
  const standaloneSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  assert.ok(!standaloneSrc.includes("Activate Simulated Sandbox Telemetry"));
});

test("Service inspector RAM card spans full width on a single non-wrapping line", () => {
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const ramBlockStart = workbenchSrc.indexOf('data-testid="studio-inspector-ram-card"');
  assert.ok(ramBlockStart > 0, "Expected studio-inspector-ram-card testid");
  const ramBlock = workbenchSrc.slice(ramBlockStart, ramBlockStart + 900);
  assert.ok(ramBlock.includes("col-span-2"), "RAM tile must span full width across the 2-column metric grid");
  assert.ok(ramBlock.includes("whitespace-nowrap"), "RAM value must not wrap onto multiple lines");
  assert.ok(workbenchSrc.includes("parseMemoryMiB"), "Workbench should reuse parseMemoryMiB for utilization ratio");
});

test("3D WebGL stage uses right-drag orbit, left-drag block movement, and camera-independent world layout", () => {
  const stageSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  // Right-click orbits, left-click drags 3D blocks or pans empty floor
  assert.ok(stageSrc.includes("if (event.button === 2)"), "Right-drag must trigger 3D orbit");
  assert.ok(stageSrc.includes('mode: "NODE"'), "Left-drag on a 3D service block must drag the block");
  assert.ok(stageSrc.includes("raycastGroundWorld("), "3D block dragging must project cursor onto floor plane");
  assert.ok(stageSrc.includes("onMoveNode"), "3D stage must persist dragged block offset via onMoveNode");
  // Scene rebuild effect must NOT depend on hoveredService (prevents lag on mouse hover)
  assert.ok(
    stageSrc.includes("[engineReady, nodes, edges, deckBounds, styleId]"),
    "Three.js scene rebuild must not re-run on hoveredService or dropHoverService",
  );
  // Camera-independent worldPoints keeps orbit at 60fps without rebuilding WebGL meshes
  const threeNodesBlock = obsSrc.slice(
    obsSrc.indexOf("const { threeNodes, threeEdges } = useMemo("),
    obsSrc.indexOf("function nodeAt("),
  );
  assert.ok(threeNodesBlock.includes("worldPoints"), "threeNodes must read from camera-independent worldPoints");
  assert.ok(!threeNodesBlock.includes("positions"), "threeNodes must not depend on camera-projected positions");
});

test("Studio wires deduplicate static vs observed 1-to-1, unify 4-state colors, and clear middle 3D blocks", () => {
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  const stageSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  // 1-to-1 deduplication in both 3D (threeEdges) and 2D (SVG staticEdges)
  assert.ok(
    obsSrc.includes("if (observedPairs.has(`${edge.from}->${edge.to}`)) continue;"),
    "3D threeEdges must suppress duplicate static edge when observed traffic exists",
  );
  assert.ok(
    obsSrc.includes("if (hasObservedOverlay) return null;"),
    "2D SVG staticEdges must suppress duplicate static edge when observed traffic exists",
  );
  // Unified healthy live traffic color (no dull slate gray for healthy observed spans)
  assert.ok(obsSrc.includes("#0d9488"), "Healthy span-observed traffic must render in teal/emerald, not slate gray");
  // 3D rim anchoring & obstacle clearance helper
  assert.ok(stageSrc.includes("export function compute3DEdgeAnchors("));
  const { compute3DEdgeAnchors } = require("../src/features/runtime/studio-three-stage.tsx");
  const nodes = [
    { id: "api-gateway", wx: -220, wz: 0 },
    { id: "order-service", wx: 0, wz: 0 },
    { id: "payment-service", wx: 220, wz: 0 },
  ];
  const clear = compute3DEdgeAnchors(-220 / 82, 0, 220 / 82, 0, nodes, "api-gateway", "payment-service", false);
  // Endpoints are anchored at pedestal rims (pulled inward from center by > 0.5)
  assert.ok(clear.sx > -220 / 82 + 0.45 && clear.ex < 220 / 82 - 0.45);
  // Midpoint bows laterally away from intermediate order-service at (0, 0)
  assert.ok(Math.abs(clear.midZ) >= 0.55, `Expected lateral deflection away from middle node, got midZ=${clear.midZ}`);
});

test("Static Studio wires keep provenance: distinct AI/unverified/config/runtime styles and pure static blast graph", () => {
  const { classifyStaticStudioEdge } = require("../src/features/runtime/studio-authoring-helpers.ts");
  assert.equal(classifyStaticStudioEdge({ originLayer: "STATIC", resolutionStatus: "RESOLVED", protocol: "SERVICE_HTTP_CALL" }), "verified");
  assert.equal(classifyStaticStudioEdge({ originLayer: "STATIC", resolutionStatus: "AMBIGUOUS", protocol: "SERVICE_HTTP_CALL" }), "unverified");
  assert.equal(classifyStaticStudioEdge({ originLayer: "STATIC", resolutionStatus: "UNRESOLVED", protocol: "SERVICE_HTTP_CALL" }), "unverified");
  assert.equal(classifyStaticStudioEdge({ originLayer: "STATIC", resolutionStatus: "RESOLVED", serverMatch: "NOT_FOUND_IN_IMPORTED_SOURCE", protocol: "SERVICE_HTTP_CALL" }), "unverified");
  assert.equal(classifyStaticStudioEdge({ originLayer: "STATIC", resolutionStatus: "RESOLVED", evidenceBasis: "AI_C4_SKILL", protocol: "SERVICE_HTTP_CALL" }), "ai");
  assert.equal(classifyStaticStudioEdge({ originLayer: "STATIC_AND_RUNTIME", resolutionStatus: "RESOLVED", protocol: "SERVICE_HTTP_CALL" }), "runtime");
  assert.equal(classifyStaticStudioEdge({ originLayer: "DEPLOYMENT", resolutionStatus: "RESOLVED", protocol: "DECLARED_COMPOSE" }), "config");

  const obsSrc = fs.readFileSync(path.join(__dirname, "../src/features/runtime/studio-observability.tsx"), "utf8");
  assert.ok(obsSrc.includes("classifyStaticStudioEdge(edge)"), "Studio must classify static edges instead of painting one homogeneous gray");
  for (const token of ['#d97706', '#a855f7', '#10b981', '#38bdf8']) {
    assert.ok(obsSrc.includes(token), "Missing distinct provenance color " + token);
  }
  assert.ok(obsSrc.includes("AI inferred") && obsSrc.includes("Unverified edge"));
  const staticMemo = obsSrc.slice(obsSrc.indexOf("const staticEdges = useMemo"), obsSrc.indexOf("const staticEdgeStyle ="));
  assert.ok(staticMemo.includes("evidenceBasis") && staticMemo.includes("resolutionStatus") && staticMemo.includes("serverMatch"), "staticEdges must preserve provenance fields");
  assert.ok(staticMemo.includes("prior.uncertain = true") && staticMemo.includes("prior.evidenceBasis"), "duplicate service-pair edges must merge uncertainty/AI provenance rather than dropping it");

  const workbenchSrc = fs.readFileSync(path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"), "utf8");
  const blastStart = workbenchSrc.indexOf("const staticEdgesForBlast = useMemo");
  const blastEnd = workbenchSrc.indexOf("const activeGoalId", blastStart);
  const blastBlock = workbenchSrc.slice(blastStart, blastEnd);
  assert.ok(blastBlock.length > 100 && !blastBlock.includes("telemetry?.interactions"), "staticEdgesForBlast must not merge runtime telemetry interactions");
  assert.ok(blastBlock.includes('includes("RUNTIME")'), "staticEdgesForBlast must drop RUNTIME-only model edges");

  const { extractRepoEndpointOptions } = require("../src/features/runtime/studio-authoring-helpers.ts");
  const groundedOpts = extractRepoEndpointOptions({
    detectedEndpoints: [{ method: "GET", service: "orders-api", path: "/api/orders/checkout" }],
    scenario: {
      steps: [
        { method: "GET", service: "orders-api", path: "/api/orders/checkout" },
        { method: "GET", service: "orders-api", path: "/api/orders/ghost" },
      ],
    },
  });
  assert.equal(groundedOpts.find((o) => o.path === "/api/orders/checkout")?.verified, true, "matching scenario step stays repo-verified");
  assert.ok(!groundedOpts.find((o) => o.path === "/api/orders/ghost")?.verified, "ungrounded scenario step must not be labeled repo-verified");

  const wireSrc = fs.readFileSync(path.join(__dirname, "../src/lib/api/java-wire.ts"), "utf8");
  assert.ok(wireSrc.includes('serverMatch') && wireSrc.includes('AI_C4_SKILL'), "java-wire must flag unmatched Feign servers and AI-inferred C4 edges as uncertain");
});

test("3D stage implements SE-standard UML/C4/CodeCity nodes, trust zones, and semantic connectors without business-name toy shapes", () => {
  const stageSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  // Zero business-name hardcoded toy shapes
  assert.ok(!stageSrc.includes("Stepped Fulfillment Pavilion"));
  assert.ok(!stageSrc.includes("Armored Vault Unit"));
  assert.ok(!stageSrc.includes("Parcel Cube"));
  // Authoritative SE stereotypes, CAD plinths, replica pods, data-driven RAM/CPU gauges, and architectural zones
  assert.ok(stageSrc.includes("createRoundedSlabGeo("));
  assert.ok(stageSrc.includes("createTopPlateTexture("));
  assert.ok(stageSrc.includes("attachFrontTelemetryBar("));
  assert.ok(stageSrc.includes("createZonePlateGroup("));
  assert.ok(stageSrc.includes("EDGE / INGRESS"));
  assert.ok(stageSrc.includes("CORE SERVICES · DOCKER NET"));
  assert.ok(stageSrc.includes("DATA & MESSAGING"));
  assert.ok(stageSrc.includes("«gateway»") && stageSrc.includes("«service»") && stageSrc.includes("«database»") && stageSrc.includes("«broker»"));
  // Port socket collars, RPS thickness encoding, and UML Sync vs Async connector semantics
  assert.ok(stageSrc.includes("startPort") && stageSrc.includes("endPort"));
  assert.ok(stageSrc.includes("Math.log2(rpsVal + 1)"));
  assert.ok(stageSrc.includes("isAsync"));
  // Observability passes real RAM/CPU/pause/throttle/RPS/protocol into threeNodes & threeEdges
  assert.ok(obsSrc.includes("ramPct") && obsSrc.includes("cpuPct") && obsSrc.includes("cpuThrottlePct"));
});

test("3D wheel zoom uses native non-passive listener, delta-proportional scaling, debounced React sync, and zero RAF layout reflow", () => {
  const stageSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  const { computeNextWheelZoom } = require("../src/features/runtime/studio-three-stage.tsx");

  // Fine trackpad scroll scales smoothly instead of jumping 10%
  const fineIn = computeNextWheelZoom(1.0, -8, 0, false);
  assert.ok(fineIn > 1.005 && fineIn < 1.03, `Expected smooth fine zoom-in, got ${fineIn}`);
  // Standard mouse wheel notch scales crisply and reversibly
  const notchIn = computeNextWheelZoom(1.0, -100, 0, false);
  const notchBack = computeNextWheelZoom(notchIn, 100, 0, false);
  assert.ok(notchIn > 1.15 && notchIn < 1.25);
  assert.ok(Math.abs(notchBack - 1.0) < 0.001);
  // Clamps cleanly to [0.45, 2.2]
  assert.equal(computeNextWheelZoom(2.15, -500, 0, true), 2.2);
  assert.equal(computeNextWheelZoom(0.46, 500, 0, true), 0.45);
  // Uses native non-passive wheel listener and avoids per-frame container.clientWidth reads in RAF
  assert.ok(stageSrc.includes('addEventListener("wheel", handleWheel, { passive: false })'));
  assert.ok(!stageSrc.includes("onWheel={(event) =>"));
  assert.ok(stageSrc.includes("const { w, h } = viewportSizeRef.current;"));
  assert.ok(stageSrc.includes("!isWheeling && !isCameraSettling"));
});

test("3D base camera distance fits the deck horizontally on narrow sidebar viewports without changing wide framing", () => {
  const { computeStudioBaseDistance } = require("../src/features/runtime/studio-three-stage.tsx");
  const span = 10;
  const wide = computeStudioBaseDistance(span, 2.4);
  assert.ok(Math.abs(wide - Math.max(13.0, span * 1.32)) < 1e-9, `wide aspect keeps vertical framing, got ${wide}`);
  const narrow = computeStudioBaseDistance(span, 1.1);
  assert.ok(narrow > wide * 1.3, `narrow aspect pulls camera back, got wide=${wide} narrow=${narrow}`);
  const tiny = computeStudioBaseDistance(span, 0.5);
  assert.ok(tiny <= wide * 1.9 + 1e-9, `ultra-narrow distance is capped, got ${tiny}`);
  assert.ok(computeStudioBaseDistance(span, 1.1) >= computeStudioBaseDistance(span, 1.6));
  assert.equal(computeStudioBaseDistance(span, Number.NaN), computeStudioBaseDistance(span, 1.6));
});

test("3D node drag live-tracks architectural trust zones and deck floor at 60fps before pointer release", () => {
  const stageSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  const {
    computeLiveDeckBounds,
    computeLiveZoneRects,
  } = require("../src/features/runtime/studio-three-stage.tsx");

  const specs = [
    { key: "EDGE", memberIds: ["api-gateway"] },
    { key: "CORE", memberIds: ["order-service", "catalog-service"] },
  ];
  const beforePos = new Map([
    ["api-gateway", { wx: -200, wz: 0 }],
    ["order-service", { wx: 40, wz: 0 }],
    ["catalog-service", { wx: 180, wz: 120 }],
  ]);
  const b0 = computeLiveDeckBounds([...beforePos.values()]);
  const z0 = computeLiveZoneRects(specs, beforePos, b0.minX / 82, b0.maxX / 82, b0.minZ / 82, b0.maxZ / 82);
  const edgeBefore = z0.find((z) => z.key === "EDGE");
  const coreBefore = z0.find((z) => z.key === "CORE");

  // Drag api-gateway downward/left — EDGE zone center must move immediately with it and deck must expand
  const afterPos = new Map(beforePos);
  afterPos.set("api-gateway", { wx: -340, wz: 220 });
  const b1 = computeLiveDeckBounds([...afterPos.values()]);
  assert.ok(b1.minX < b0.minX && b1.maxZ > b0.maxZ, "Deck bounds must expand live as node moves outward");
  const z1 = computeLiveZoneRects(specs, afterPos, b1.minX / 82, b1.maxX / 82, b1.minZ / 82, b1.maxZ / 82);
  const edgeAfter = z1.find((z) => z.key === "EDGE");
  assert.ok(edgeAfter.cx < edgeBefore.cx - 1.2, "EDGE zone X center must follow dragged api-gateway");
  assert.ok(edgeAfter.cz > edgeBefore.cz + 2.0, "EDGE zone Z center must follow dragged api-gateway");

  // Drag catalog-service further right — CORE zone must grow wider live
  afterPos.set("catalog-service", { wx: 360, wz: 120 });
  const b2 = computeLiveDeckBounds([...afterPos.values()]);
  const z2 = computeLiveZoneRects(specs, afterPos, b2.minX / 82, b2.maxX / 82, b2.minZ / 82, b2.maxZ / 82);
  const coreAfter = z2.find((z) => z.key === "CORE");
  assert.ok(coreAfter.width > coreBefore.width + 1.5, "CORE zone must expand smoothly as a member drags outward");

  // Wired directly into updateLiveNodeAndEdges (no React re-render required mid-drag)
  assert.ok(stageSrc.includes("const liveBounds = computeLiveDeckBounds(allLiveNodes);"));
  assert.ok(stageSrc.includes("const liveLayouts = computeLiveZoneRects(zoneRigs, liveNodePosRef.current"));
});

test("Floating 2D/3D viewport pill restores 3D Auto-layout and Tilt up/down controls with VI/EN labels", () => {
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  const start = obsSrc.indexOf('data-testid="studio-3d-controls"');
  const end = obsSrc.indexOf("</div>", start);
  const pill = obsSrc.slice(start, end);
  assert.ok(!obsSrc.includes('aria-label={t("3D Camera"'), "Separate floating 3D Camera card should stay removed");
  assert.ok(pill.includes('aria-label={t("Rotate left"') && pill.includes('aria-label={t("Rotate right"'));
  assert.ok(pill.includes('aria-label={t("Fit to view"') && pill.includes('aria-label={t("Zoom in"') && pill.includes('aria-label={t("Zoom out"'));
  assert.ok(pill.includes('data-testid="studio-3d-auto-layout"') && pill.includes('<LayoutGrid'), "Auto-layout 4-square button restored in 3D pill");
  assert.ok(pill.includes('aria-label={t("Auto-layout", "Tự sắp xếp")}'));
  assert.ok(pill.includes('data-testid="studio-3d-tilt-up"') && pill.includes('<ArrowUp'), "Tilt up button restored in 3D pill");
  assert.ok(pill.includes('data-testid="studio-3d-tilt-down"') && pill.includes('<ArrowDown'), "Tilt down button restored in 3D pill");
  assert.ok(pill.includes('aria-label={t("Tilt up", "Nâng góc")}') && pill.includes('aria-label={t("Tilt down", "Hạ góc")}'));
  assert.ok(!pill.includes("Right-drag to orbit"), "Verbose 2-line mouse hint should stay removed");
});

test("LiveTerminalConsole omits fake compose header and red error card, streaming diagnostics inline in logs", () => {
  const src = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-terminal-console.tsx"),
    "utf8",
  );
  assert.doesNotMatch(src, /docker compose -p \{projectSlug\} logs -f/);
  assert.doesNotMatch(src, /studio-logs-error-banner/);
  assert.doesNotMatch(src, /Run Fresh Session/);
  assert.doesNotMatch(src, /Errors only \(/);
  assert.match(src, /entry\.service !== "mavis-runner" && activeServiceFilter === "ALL"/);
  assert.doesNotMatch(src, />\s*mavis-runner\s*</);
  assert.match(src, /explainRuntimeDiagnostic\(trimmed\)/);
});

test("Stats tab shows only Cluster Overview metrics without 4-step checklist or duplicate status badge", () => {
  const src = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const start = src.indexOf('aria-labelledby="live-cluster-overview"');
  const end = src.indexOf('tab === "telemetry"', start);
  const statsHeaderAndKpis = src.slice(start, end);
  assert.doesNotMatch(src, /Step 1: Capture baseline snapshot/);
  assert.doesNotMatch(statsHeaderAndKpis, /Timed out/);
  assert.doesNotMatch(statsHeaderAndKpis, /Setup preview/);
  assert.match(statsHeaderAndKpis, /Cluster Overview[\s\S]*<StudioRedCharts[\s\S]*Traffic &amp; reliability[\s\S]*Resource capacity/);
});

test("3D service tag shifts smoothly toward the block's back-top rim and shrinks on close zoom so top-deck stats stay unobstructed", () => {
  const { computeNodeLabelPlacement } = require("../src/features/runtime/studio-three-stage.tsx");
  const iso = computeNodeLabelPlacement(0.68, 0.58, 1.0, 0.88);
  const topDown = computeNodeLabelPlacement(0, 1.05, 1.0, 0.88);
  const zoomedIn = computeNodeLabelPlacement(0.68, 0.58, 2.0, 0.88);

  const dist = (p) => Math.hypot(p.x, p.z);
  assert.ok(dist(topDown) > dist(iso) + 0.25, "Top-down pitch must shift tag further off the top-deck stats screen");
  assert.ok(topDown.z < -0.55, "At yaw=0, shift must move along -Z (upward on screen away from camera)");
  assert.ok(dist(zoomedIn) > dist(iso) + 0.25, "Close zoom must push tag toward the upper rim");
  assert.ok(zoomedIn.scale < 0.8 && zoomedIn.scale > 0.65, "Close zoom must smoothly shrink tag without hiding it");
  assert.equal(iso.scale, 1, "Default 1x zoom preserves full label legibility");
});

test("BFF allows workspace quiz-assets CRUD, references reuse the Lab source picker, and Submit to Assignment is student-only", () => {
  const { allowedBackendPath } = require("../src/lib/api/backend-path.ts");
  const ws = "bff7ac3d-9d2e-41fa-8287-f1bbdde8ae2a";
  const qid = "11111111-2222-3333-4444-555555555555";
  assert.equal(allowedBackendPath(`workspaces/${ws}/quiz-assets`), true);
  assert.equal(allowedBackendPath(`workspaces/${ws}/quiz-assets/${qid}`), true);

  const refManage = fs.readFileSync(
    path.join(__dirname, "../src/features/workspaces/reference-manage.tsx"),
    "utf8",
  );
  assert.match(refManage, /<AssignmentSourcePicker/);
  assert.match(refManage, /usageContext="repository"/);
  assert.doesNotMatch(refManage, /Save Repository Content|Create reference project/);

  const archRoute = fs.readFileSync(
    path.join(__dirname, "../src/routes/architecture.tsx"),
    "utf8",
  );
  assert.match(archRoute, /isStudent && project\.data\?\.workspaceId/);
});

test("Inline module quiz normalizes questions/IDs, Active class Settings shows Passkey, and Lab runtime unlocks when no per-Lab quiz exists", () => {
  const originalLoad = Module._load;
  let parseInlineQuizQuestions;
  try {
    Module._load = function (id, ...args) {
      if (id === "lucide-react" || id.endsWith("button") || id.endsWith("locale")) return {};
      return originalLoad.call(this, id, ...args);
    };
    ({ parseInlineQuizQuestions } = require("../src/features/courses/chapter-quiz-runner.tsx"));
  } finally {
    Module._load = originalLoad;
  }

  const parsed = parseInlineQuizQuestions({
    questions: [
      { prompt: "Q1?", options: ["A", "B"], correctOption: 1, explanation: "Because B" },
      { id: "custom-2", prompt: "Q2?", options: ["X", "Y"], correctOption: 0 },
      { prompt: "", options: ["A", "B"], correctOption: 0 },
      { prompt: "Bad index", options: ["A", "B"], correctOption: 5 },
    ],
  });
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].id, "inline-q-1");
  assert.equal(parsed[1].id, "custom-2");
  assert.equal(parsed[0].explanation, "Because B");

  const outlineSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/courses/course-outline.tsx"),
    "utf8",
  );
  assert.match(outlineSrc, /item\.type === "QUIZ" && item\.assignmentId/);

  const wsScreensSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/workspaces/screens.tsx"),
    "utf8",
  );
  const settingsBlock = wsScreensSrc.slice(
    wsScreensSrc.indexOf('activeTab === "settings" && canManage'),
    wsScreensSrc.indexOf('activeTab === "settings" && canManage') + 2400,
  );
  assert.ok(settingsBlock.includes("<CourseClassCode workspaceId={workspace.id} />"));
  assert.ok(settingsBlock.includes("<WorkspaceControls"));
  assert.ok(settingsBlock.includes('section="details"'));
  assert.ok(settingsBlock.includes('section="lifecycle"'));
  assert.ok(!settingsBlock.includes("<Dialog"));
  assert.ok(!settingsBlock.includes("{canEdit &&"), "Active class Settings tab must stay visible without canEdit guard");

  const courseScreensSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/courses/screens.tsx"),
    "utf8",
  );
  assert.match(courseScreensSrc, /quizNotPublished\s*\|\|\s*\(studentContext\.isSuccess && studentContext\.data\?\.quiz == null\)/);
  assert.match(courseScreensSrc, /runtimePrerequisiteMissing\s*=\s*\n?\s*step === 2 && requiresRuntime && !runtimeReady && !preview && !studentContextLoading/);
  assert.ok(!courseScreensSrc.includes('? "evidence-missing"'), "Step 3 inline recovery card avoids duplicate auto-dialog");

  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  assert.match(workbenchSrc, /border-slate-300 bg-white text-slate-900[\s\S]*Stay on Canvas/);

  const accessSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/workspaces/course-access.tsx"),
    "utf8",
  );
  assert.match(accessSrc, /await cache\.refetchQueries\(\{ queryKey: \["api", "workspaces"\] \}\)/);
});

test("Studio Live exposes extended interactive session lease, auto-finish diagnostic, and formatted lease label", () => {
  const { validateResponse } = require("../src/lib/api/validate-response.ts");
  const sessionId = "550e8400-e29b-41d4-a716-446655440000";
  const parsed = validateResponse("studioState", { sessionId }, {
    sessionId,
    interactive: true,
    services: ["orders"],
    finishRequested: false,
    executionStatus: "RUNNING",
    cleanupStatus: "PENDING",
    actions: [],
    limits: {
      memoryMiB: 512,
      cpus: 0.5,
      timeoutSeconds: 300,
      sessionTimeoutSeconds: 3600,
      idleTimeoutSeconds: 180,
    },
  });
  assert.equal(parsed.limits.sessionTimeoutSeconds, 3600);
  assert.equal(parsed.limits.idleTimeoutSeconds, 180);

  const terminalSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-terminal-console.tsx"),
    "utf8",
  );
  assert.match(terminalSrc, /STUDIO_MAX_DURATION_AUTO_FINISHED/);
  assert.doesNotMatch(terminalSrc, /300-second safety time limit/);

  const paritySrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-sandbox-parity.tsx"),
    "utf8",
  );
  assert.match(paritySrc, /limits\?\.sessionTimeoutSeconds \?\? limits\?\.timeoutSeconds/);
});

test("Studio 3D WYSIWYG authoring: Reverse BFS blast radius (incl. cycles), repo endpoint extraction, Author-by-Doing derivation, and single-door UI", () => {
  const {
    AUTHOR_GOALS,
    AUTHOR_DRAG_CHIPS,
    computeStaticBlastRadius,
    resolveModelServiceEdges,
    extractRepoEndpointOptions,
    deriveExerciseFromLiveActions,
  } = require("../src/features/runtime/studio-authoring-helpers.ts");

  assert.equal(AUTHOR_GOALS.length, 4);
  assert.equal(AUTHOR_DRAG_CHIPS.length, 4);

  // Reverse BFS on cyclic dependency graph must terminate and return all upstream callers + edges
  const blast = computeStaticBlastRadius("payment-service", [
    { from: "api-gateway", to: "order-service" },
    { from: "order-service", to: "payment-service" },
    { from: "payment-service", to: "postgres-db" },
    { from: "payment-service", to: "api-gateway" }, // cycle back to gateway
  ]);
  assert.deepEqual(blast.upstreamImpacted.sort(), ["api-gateway", "order-service"]);
  assert.ok(blast.impactedEdgeKeys.has("order-service->payment-service"));
  assert.ok(blast.impactedEdgeKeys.has("api-gateway->order-service"));
  assert.ok(!blast.impactedEdgeKeys.has("payment-service->postgres-db"));

  // Model element -> Compose service edge resolution
  const resolvedEdges = resolveModelServiceEdges(
    {
      elements: [
        { id: "e-gw", name: "api-gateway" },
        { id: "e-ord", name: "order-service" },
        { id: "e-pay", name: "payment-service" },
        { id: "e-ctrl", name: "OrderController", parentId: "e-ord" },
      ],
      edges: [
        { from: "e-gw", to: "e-ord" },
        { from: "e-ctrl", to: "e-pay" },
      ],
    },
    { "api-gateway": "e-gw", "order-service": "e-ord" },
    ["api-gateway", "order-service", "payment-service"],
  );
  assert.deepEqual(resolvedEdges, [
    { from: "api-gateway", to: "order-service" },
    { from: "order-service", to: "payment-service" },
  ]);

  // Repo endpoint extraction ranks real storefront/gateway endpoints above `/` and `/health`
  const endpoints = extractRepoEndpointOptions(
    {
      scenario: {
        steps: [
          { method: "GET", service: "api-gateway", path: "/api/v1/storefront/live-flow" },
          { method: "POST", service: "order-service", path: "/api/v1/orders" },
        ],
      },
      detectedEndpoints: [
        { method: "GET", service: "order-service", path: "/api/v1/orders/{id}" },
        { method: "GET", service: "catalog-service", path: "/api/v1/catalog/items" },
        { method: "GET", service: "api-gateway", path: "/" },
      ],
    },
    "/",
  );
  assert.equal(endpoints[0].path, "/api/v1/storefront/live-flow");
  assert.ok(endpoints.some((e) => e.path === "/api/v1/catalog/items"));
  assert.ok(!endpoints.some((e) => e.path.includes("{id}")));

  // Author-by-Doing derives Scale-Out, CPU Degradation, Change Impact, and Outage Recovery
  const scaleDemo = deriveExerciseFromLiveActions(
    [
      { action: "SET_LOAD", service: "api-gateway", targetRps: 30, status: "CONFIRMED" },
      { action: "SCALE", service: "order-service", replicas: 2, status: "CONFIRMED" },
    ],
    [],
  );
  assert.equal(scaleDemo.exerciseType, "SCALE_UNDER_LOAD");
  assert.deepEqual(scaleDemo.minReplicas, [{ service: "order-service", count: 2 }]);
  assert.ok(scaleDemo.instructions.includes("30 RPS"));

  const impactDemo = deriveExerciseFromLiveActions(
    [{ action: "PAUSE", service: "payment-service", status: "CONFIRMED" }],
    [],
  );
  assert.equal(impactDemo.exerciseType, "CHANGE_IMPACT");
  assert.equal(impactDemo.predictionRequired, true);
  assert.equal(impactDemo.targetChangeAction.service, "payment-service");

  const cpuDemo = deriveExerciseFromLiveActions(
    [{ action: "THROTTLE_CPU", service: "catalog-service", cpuPercent: 25, status: "CONFIRMED" }],
    [],
  );
  assert.equal(cpuDemo.exerciseType, "CONFIG_REGRESSION");
  assert.equal(cpuDemo.initialCpuLimits["catalog-service"], 25);
  assert.equal(cpuDemo.blindMode, true);
  assert.equal(cpuDemo.predictionMode, "ROOT_CAUSE");

  const recoveryDemo = deriveExerciseFromLiveActions([], ["payment-service"]);
  assert.equal(recoveryDemo.exerciseType, "CIRCUIT_BREAKER");
  assert.deepEqual(recoveryDemo.stoppedServices, ["payment-service"]);

  // Single-door LabStudioSection + icon-free WYSIWYG workbench guards
  const labStudioSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/assignments/lab-studio-section.tsx"),
    "utf8",
  );
  const standaloneSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const threeSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );

  assert.match(labStudioSrc, /Open Visual Studio Builder/);
  assert.doesNotMatch(labStudioSrc, /StudioExerciseEditor|PreparedTopologyEditor/);
  assert.doesNotMatch(standaloneSrc, /StudioExerciseEditor|PreparedTopologyEditor/);
  assert.match(workbenchSrc, /Visual Studio Builder/);
  assert.match(workbenchSrc, /Direct · Hop 1:/);
  assert.doesNotMatch(workbenchSrc, /author-design-docker-off-pill/);
  assert.match(workbenchSrc, /Probe APIs/);
  assert.match(workbenchSrc, /relative z-40 flex h-12 shrink-0/);
  assert.match(threeSrc, /raycastEdgeAt/);
  assert.match(threeSrc, /onSelectEdge/);
  const helpersSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-authoring-helpers.ts"),
    "utf8",
  );
  assert.doesNotMatch(helpersSrc, /[\u26A1\u{1F3AF}\u{1F525}\u{1F680}\u2705\u274C\u{1F527}]/u);
  assert.doesNotMatch(labStudioSrc, /[\u26A1\u{1F3AF}\u{1F525}\u{1F680}\u2705\u274C\u{1F527}]/u);
});

test("Studio deployment metrics distinguish observed data and warn within the supported scale range", () => {
  const observability = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  assert.match(observability, /replicasNow >= 2 && dsReplicas <= 1/);
  assert.doesNotMatch(observability, /replicasNow >= 4 && dsReplicas <= 1/);
  assert.match(observability, /Observed running instances/);
  assert.match(observability, /Average observed CPU \/ container/);
  assert.match(observability, /observedContainerCount/);
  assert.match(observability, /planned \/ not observed/);
});

test("Studio Settings toggles 3D node & edge tags, Stats shows rich Service Health & Lab Scope overview, and SE EN/VI switcher sits next to ?", () => {
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const threeSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  const chartsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-red-charts.tsx"),
    "utf8",
  );
  const exerciseSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-exercise-panel.tsx"),
    "utf8",
  );

  // Task 1: 3D tag toggles in Settings + Three.js instant visibility + raycast skip
  assert.match(workbenchSrc, /data-testid="toggle-3d-node-tags"/);
  assert.match(workbenchSrc, /data-testid="toggle-3d-edge-tags"/);
  assert.match(workbenchSrc, /mavis\.studio\.show-node-tags/);
  assert.match(workbenchSrc, /mavis\.studio\.show-edge-tags/);
  assert.match(threeSrc, /showNodeTags\s*=\s*true/);
  assert.match(threeSrc, /showEdgeTags\s*=\s*true/);
  assert.match(threeSrc, /if \(!hit\.object\.visible\) continue;/);
  assert.match(threeSrc, /data-show-node-tags=\{String\(showNodeTags\)\}/);
  assert.match(obsSrc, /showEdgeTags && wireLabel/);

  // Task 2: Cluster Overview (Stats tab) keeps KPIs + Resource Capacity + RED charts cleanly without duplicating Telemetry table
  assert.doesNotMatch(workbenchSrc, /Service Health & Topology/);
  assert.doesNotMatch(workbenchSrc, /Lab Scope & Dependency Paths/);
  assert.match(workbenchSrc, /Throughput/);

  // Task 3: EN/VI toggle right beside ? (ScreenHelpTrigger) + natural SE Vietnamese without translating service identifiers
  assert.match(workbenchSrc, /<ScreenHelpTrigger[\s\S]{0,2000}data-testid="studio-locale-toggle"/);
  assert.match(chartsSrc, /useLocale/);
  assert.match(exerciseSrc, /useLocale/);

  const { deriveExerciseFromLiveActions } = require("../src/features/runtime/studio-authoring-helpers.ts");
  const viImpact = deriveExerciseFromLiveActions(
    [{ action: "PAUSE", service: "payment-service", status: "CONFIRMED" }],
    [],
    "vi",
  );
  assert.ok(viImpact.instructions.includes("payment-service"), "VI draft must preserve service identifiers");
  assert.ok(viImpact.instructions.includes("PAUSE"), "VI draft must preserve SE action keyword");
  assert.ok(viImpact.summary.includes("Change Impact"), "VI summary must keep natural SE terminology");
});


test("Studio Live Task 4 UX polish: no bottom-drawer occlusion, author mission hidden by default, unified block controls, light/VI sidebar, crisp log badges", () => {
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const paritySrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-sandbox-parity.tsx"),
    "utf8",
  );
  const consoleSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-terminal-console.tsx"),
    "utf8",
  );

  // 1. Right floating panel reserves bottomHeight when bottom drawer is open so Expand/Close/Filters stay clickable
  assert.match(workbenchSrc, /const rightBottomReserve = !bottomCollapsed\s*\?\s*bottomHeight \+ 24/);
  assert.match(workbenchSrc, /maxHeight:\s*`calc\(100% - \$\{rightTopPx \+ rightBottomReserve\}px\)`/);

  // 2. Mission card defaults hidden in Author Mode so 3D canvas opens unobstructed (open by default for students)
  assert.match(workbenchSrc, /const \[missionHidden, setMissionHidden\] = useState\(\(\) => Boolean\(authoring\)\);/);

  // 3. Goal-specific Section 2 replaces duplicate 4+4 buttons; duplicate emerald banner removed
  assert.match(workbenchSrc, /data-testid="goal-specific-setup"/);
  assert.doesNotMatch(workbenchSrc, /Set Starts Down/);
  assert.equal(
    (workbenchSrc.match(/Use live actions as exercise/g) || []).length,
    1,
    "Use live actions as exercise CTA should appear once in top bar (no duplicate right-panel banner)",
  );

  // 4. Service List Sidebar supports light theme & Vietnamese SE localization with wrapped badges
  assert.match(paritySrc, /useLocale/);
  assert.match(paritySrc, /const isLight = studioStyle !== "control";/);
  assert.match(paritySrc, /hasAuthorBadges/);

  // 5. Log level badge (INFO/WARN/ERR/ACT) is protected from auto-translation and wrapping
  assert.match(consoleSrc, /data-no-translate[\s\S]{0,120}whitespace-nowrap/);
});


test("Studio Live Author UX & Performance: goal-specific rules, scalable service dropdown, click-to-deselect, 60fps drag/resize & optimistic goal switching", () => {
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const standaloneSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  const threeSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );

  // 1. Step 2 is strictly scoped to each Exercise Goal (no cross-goal clutter)
  assert.match(workbenchSrc, /activeGoalId === "change-impact"/);
  assert.match(workbenchSrc, /activeGoalId === "scale"/);
  assert.match(workbenchSrc, /activeGoalId === "recovery"/);
  assert.match(workbenchSrc, /activeGoalId === "cpu"/);
  assert.match(workbenchSrc, /data-testid="hard-scale-service-select"/);

  // 2. Step 1 chooses Exercise Goal, Step 2 mounts house Radix Select above Goal #2 setup
  assert.match(
    workbenchSrc,
    /Step 1 · Choose Exercise Goal[\s\S]*<SelectTrigger[\s\S]{0,240}data-testid="studio-stage-service-select"[\s\S]*data-testid="goal-specific-setup"/,
  );

  // 3. Clicking an already-selected service toggles deselection
  assert.match(workbenchSrc, /const nextSvc = svc && svc === canvasSelected \? "" : svc;/);

  // 4. Panel drag/resize use RAF + direct DOM style/transform without per-pixel React setState; WebGL skips unchanged rebuilds & pauses raycast/blur during drag
  assert.match(workbenchSrc, /card\.style\.transform = `translate3d\(/);
  assert.match(workbenchSrc, /card\.style\.backdropFilter = "none"/);
  assert.match(workbenchSrc, /graphRef\.current\.style\.pointerEvents = "none"/);
  assert.match(workbenchSrc, /const nodeNames = useMemo\(/);
  assert.match(threeSrc, /if \(sceneSignature === lastSceneSigRef\.current\) return;/);
  assert.match(threeSrc, /hoveredServiceRef/);

  // 5. Optimistic Exercise Goal save prevents 1-2s UI lock & 5-query refetch storm
  assert.match(standaloneSrc, /visualMutationSeqRef/);
  assert.match(standaloneSrc, /lastSavedTopologyJsonRef/);
  assert.match(standaloneSrc, /const optimisticExercise = buildNextExercisePayload/);
  assert.match(standaloneSrc, /busy:\s*autoStudio\.isPending/);
});


test("Studio Live serializes visual saves (zero 409), supports text/plain 3D DnD, scales cleanly to 24+ services, and ships updated homepage previews", () => {
  const standaloneSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  const threeSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  const homepageSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/homepage/public-homepage.tsx"),
    "utf8",
  );

  // 1. Serialized save queue + fresh React Query cache revision lookup prevents rapid-toggle HTTP 409 Conflict
  assert.match(standaloneSrc, /visualSaveChainRef = useRef<Promise<unknown>>\(Promise\.resolve\(\)\)/);
  assert.match(standaloneSrc, /cache\.getQueryData<Response<"runtimeConfiguration">>\(\[\s*"api",\s*"runtimeConfiguration"/);
  assert.match(standaloneSrc, /const run = visualSaveChainRef\.current\.then\(execute, execute\);/);

  // 2. 3D Stage onDrop reads text/plain fallback for cross-browser / real-mouse HTML5 chip drag-and-drop
  assert.match(threeSrc, /event\.dataTransfer\.getData\("text\/plain"\)/);

  // 3. 24-service topology scalability: Reverse BFS (with cycle), 3D zone bounds, and 3D edge anchors
  const { computeStaticBlastRadius } = require("../src/features/runtime/studio-authoring-helpers.ts");
  const { computeLiveZoneRects, compute3DEdgeAnchors } = require("../src/features/runtime/studio-three-stage.tsx");

  const edgeNodes = ["api-gateway", "web-bff", "mobile-bff"];
  const coreNodes = Array.from({ length: 17 }, (_, i) => `svc-${String(i + 1).padStart(2, "0")}`);
  const dataNodes = ["db-orders", "db-payments", "redis-cache", "kafka-broker"];
  const all24 = [...edgeNodes, ...coreNodes, ...dataNodes];
  assert.equal(all24.length, 24);

  const edges24 = [
    { from: "api-gateway", to: "svc-01" },
    { from: "web-bff", to: "svc-01" },
    { from: "mobile-bff", to: "svc-02" },
    ...coreNodes.slice(0, -1).map((svc, idx) => ({ from: svc, to: coreNodes[idx + 1] })),
    { from: "svc-06", to: "svc-05" }, // deliberate cycle
    { from: "svc-17", to: "db-payments" },
    { from: "svc-12", to: "db-orders" },
    { from: "svc-08", to: "redis-cache" },
    { from: "svc-15", to: "kafka-broker" },
  ];

  const t0 = Date.now();
  const blast = computeStaticBlastRadius("db-payments", edges24);
  assert.equal(blast.target, "db-payments");
  assert.ok(blast.upstreamImpacted.includes("svc-17"));
  assert.ok(blast.upstreamImpacted.includes("svc-01"));
  assert.ok(blast.upstreamImpacted.includes("api-gateway"));
  assert.ok(blast.upstreamImpacted.includes("web-bff"));
  assert.ok(blast.upstreamImpacted.includes("mobile-bff"));
  assert.equal(blast.upstreamImpacted.length, 20, "All 17 core + 3 edge callers upstream of db-payments");
  assert.ok(blast.impactedEdgeKeys.has("svc-17->db-payments"));

  const posById = new Map();
  const positionedNodes = [];
  edgeNodes.forEach((id, i) => {
    const pos = { wx: -420, wz: (i - 1) * 140 };
    posById.set(id, pos);
    positionedNodes.push({ id, ...pos });
  });
  coreNodes.forEach((id, i) => {
    const col = i % 5;
    const row = Math.floor(i / 5);
    const pos = { wx: -120 + col * 150, wz: (row - 1.5) * 140 };
    posById.set(id, pos);
    positionedNodes.push({ id, ...pos });
  });
  dataNodes.forEach((id, i) => {
    const pos = { wx: 680, wz: (i - 1.5) * 140 };
    posById.set(id, pos);
    positionedNodes.push({ id, ...pos });
  });

  const zones = computeLiveZoneRects(
    [
      { key: "EDGE", memberIds: edgeNodes },
      { key: "CORE", memberIds: coreNodes },
      { key: "DATA", memberIds: dataNodes },
    ],
    posById,
    -12,
    14,
    -8,
    8,
  );
  assert.equal(zones.length, 3);
  for (const z of zones) {
    assert.ok(Number.isFinite(z.cx) && Number.isFinite(z.cz));
    assert.ok(z.width >= 1.75 && z.depth >= 1.65);
  }

  const edgeZ = zones.find((z) => z.key === "EDGE");
  const coreZ = zones.find((z) => z.key === "CORE");
  assert.ok(edgeZ.cx + edgeZ.width / 2 <= coreZ.cx - coreZ.width / 2 + 0.01, "EDGE & CORE zones stay separated");

  for (const e of edges24) {
    const a = posById.get(e.from);
    const b = posById.get(e.to);
    const anchors = compute3DEdgeAnchors(
      a.wx * 0.0115,
      a.wz * 0.0115,
      b.wx * 0.0115,
      b.wz * 0.0115,
      positionedNodes,
      e.from,
      e.to,
      false,
    );
    for (const val of Object.values(anchors)) {
      if (typeof val === "number") {
        assert.ok(Number.isFinite(val), `Non-finite 3D anchor on ${e.from}->${e.to}`);
      }
    }
  }
  assert.ok(Date.now() - t0 < 500, "24-service Blast Radius + 3D layout calculation must stay sub-500ms");

  // 4. Homepage preview assets & Scale (1–3) copy parity
  assert.ok(homepageSrc.includes("Scale (1–3)"));
  assert.ok(!homepageSrc.includes("Scale (1–8)"));
  for (const file of [
    "architecture.webp",
    "architecture-dark.webp",
    "studio.webp",
    "studio-dark.webp",
    "course.webp",
    "course-dark.webp",
    "share.jpg",
  ]) {
    const p = path.join(__dirname, "../public/homepage", file);
    assert.ok(fs.existsSync(p) && fs.statSync(p).size > 5000, `Missing or empty homepage asset: ${file}`);
  }
});

test("Studio Live UI panels, rail, drawer, terminal, and 3D controls synchronize cohesively across all 4 Studio themes", () => {
  const { STUDIO_STYLES, STUDIO_STYLE_LIST } = require("../src/features/runtime/studio-styles.ts");
  assert.equal(STUDIO_STYLE_LIST.length, 4);

  const requiredTokens = [
    "panelHeaderClass",
    "subSurfaceClass",
    "tabTrackClass",
    "tabActiveClass",
    "tabIdleClass",
    "controlActiveClass",
    "controlActiveMutedClass",
    "controlIdleClass",
    "inputClass",
    "topControlClass",
    "railActiveClass",
    "railIdleClass",
    "railBadgeClass",
    "drawerTabBarClass",
    "subtleTextClass",
    "dividerClass",
    "controlRadiusClass",
    "checkboxAccentClass",
  ];
  for (const styleId of STUDIO_STYLE_LIST) {
    const cfg = STUDIO_STYLES[styleId];
    for (const token of requiredTokens) {
      assert.ok(typeof cfg[token] === "string" && cfg[token].trim().length > 0, `Missing ${token} on ${styleId}`);
    }
  }
  // All 4 themes produce distinct inner control signatures (no stuck monochrome clone across themes)
  assert.equal(new Set(STUDIO_STYLE_LIST.map((id) => STUDIO_STYLES[id].controlActiveClass)).size, 4);
  assert.equal(new Set(STUDIO_STYLE_LIST.map((id) => STUDIO_STYLES[id].railActiveClass)).size, 4);
  assert.equal(new Set(STUDIO_STYLE_LIST.map((id) => STUDIO_STYLES[id].drawerTabBarClass)).size, 4);
  assert.equal(STUDIO_STYLES.blueprint.controlRadiusClass, "rounded-sm");
  assert.ok(STUDIO_STYLES.pop.controlActiveClass.includes("border-slate-900"));
  assert.ok(STUDIO_STYLES.pop.controlActiveClass.includes("shadow-[2px_2px_0_#0F172A]"));

  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const terminalSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-terminal-console.tsx"),
    "utf8",
  );
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );

  assert.ok(workbenchSrc.includes("styleCfg.panelHeaderClass"));
  assert.ok(workbenchSrc.includes("styleCfg.subSurfaceClass"));
  assert.ok(workbenchSrc.includes("styleCfg.controlActiveClass"));
  assert.ok(workbenchSrc.includes("styleCfg.railActiveClass"));
  assert.ok(workbenchSrc.includes("styleCfg.drawerTabBarClass"));
  assert.ok(workbenchSrc.includes("studioStyle={studioStyle}"));
  assert.ok(terminalSrc.includes("STUDIO_STYLES[resolvedStyle]"));
  assert.ok(obsSrc.includes("styleCfg.controlActiveClass"));
});

test("Studio Live 3D Diorama uses studio PBR RoomEnvironment IBL, 5 distinct sculpted glass-chamber archetypes, and telemetry-driven 60fps animations", () => {
  const { resolveVisualArchetype } = require("../src/features/runtime/studio-three-stage.tsx");
  assert.equal(resolveVisualArchetype({ id: "api-gateway", archetype: "GATEWAY" }), "GATEWAY");
  assert.equal(resolveVisualArchetype({ id: "order-service", archetype: "SERVICE" }), "SERVICE");
  assert.equal(resolveVisualArchetype({ id: "notification-worker", archetype: "SERVICE" }), "WORKER");
  assert.equal(resolveVisualArchetype({ id: "email-dispatcher", archetype: "SERVICE" }), "WORKER");
  assert.equal(resolveVisualArchetype({ id: "postgres-db", archetype: "DATABASE" }), "DATABASE");
  assert.equal(resolveVisualArchetype({ id: "kafka-broker", archetype: "QUEUE" }), "QUEUE");

  const stageSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  // Studio IBL PBR lighting + clearcoat frosted crystal glass + grounded contact shadow & glow textures
  assert.ok(stageSrc.includes("RoomEnvironment"));
  assert.ok(stageSrc.includes("PMREMGenerator"));
  assert.ok(stageSrc.includes("MeshPhysicalMaterial"));
  assert.ok(stageSrc.includes("createContactShadowTexture"));
  assert.ok(stageSrc.includes("createSoftGlowTexture"));
  assert.ok(stageSrc.includes("buildTurbineRotor"));
  // Living 60fps animations & reactive fault FX (stasis dome on pause, rising smoke/embers on stop, sliding queue capsules)
  assert.ok(stageSrc.includes("rig.rotors"));
  assert.ok(stageSrc.includes("rig.hoverCores"));
  assert.ok(stageSrc.includes("rig.pulseMaterials"));
  assert.ok(stageSrc.includes("rig.streamCapsules"));
  assert.ok(stageSrc.includes("rig.smokeParticles"));
  assert.ok(stageSrc.includes("rig.stasisRing"));
  // Clean shared-texture protection & unmount disposal
  assert.ok(stageSrc.includes('!spriteMat.map.userData?.["__shared"]'));
  assert.ok(stageSrc.includes("envTargetRef.current?.dispose()"));
});

test("LabStudioSection Launchpad renders theme-synced Exercise Spec, 3-step checklist, Sync Docker tooltip, and scalable Mini Topology SVG", () => {
  const { computeMiniTopologyLayout } = require("../src/features/runtime/studio-authoring-helpers.ts");

  // 1. Standard 5-service DAG layers gateway -> core -> downstream cleanly left-to-right
  const dag = computeMiniTopologyLayout(
    ["api-gateway", "order-service", "payment-service", "catalog-service", "notification-worker"],
    [
      { from: "api-gateway", to: "order-service" },
      { from: "order-service", to: "payment-service" },
      { from: "order-service", to: "catalog-service" },
      { from: "order-service", to: "notification-worker" },
    ],
  );
  assert.equal(dag.nodes.length, 5);
  assert.equal(dag.edges.length, 4);
  assert.equal(dag.hiddenCount, 0);
  const byName = new Map(dag.nodes.map((n) => [n.service, n]));
  assert.equal(byName.get("api-gateway").col, 0);
  assert.equal(byName.get("order-service").col, 1);
  assert.equal(byName.get("payment-service").col, 2);
  assert.ok(dag.edges.every((e) => e.path.startsWith("M ")));

  // 2. Cyclic graph never infinite-loops and preserves all edges
  const cyclic = computeMiniTopologyLayout(
    ["svc-a", "svc-b", "svc-c"],
    [
      { from: "svc-a", to: "svc-b" },
      { from: "svc-b", to: "svc-c" },
      { from: "svc-c", to: "svc-a" },
    ],
  );
  assert.equal(cyclic.nodes.length, 3);
  assert.equal(cyclic.edges.length, 3);

  // 3. Large 20-service repo caps SVG to 12 nodes while always retaining priority targets
  const largeServices = Array.from({ length: 20 }, (_, i) => `svc-${i + 1}`);
  const capped = computeMiniTopologyLayout(largeServices, [], {
    priorityServices: ["svc-19", "svc-20"],
    maxNodes: 12,
  });
  assert.equal(capped.nodes.length, 12);
  assert.equal(capped.hiddenCount, 8);
  assert.ok(capped.nodes.some((n) => n.service === "svc-19"));
  assert.ok(capped.nodes.some((n) => n.service === "svc-20"));

  // 4. LabStudioSection uses compact theme-synced Launchpad resume card (no hardcoded #070b12 slab or squished Mini Topology)
  const labStudioSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/assignments/lab-studio-section.tsx"),
    "utf8",
  );
  assert.ok(labStudioSrc.includes('data-testid="lab-studio-launchpad"'));
  assert.ok(!labStudioSrc.includes('data-testid="lab-studio-mini-topology"'));
  assert.ok(labStudioSrc.includes("Continue in Studio 3D"));
  assert.ok(labStudioSrc.includes("TooltipContent"));
  assert.ok(!labStudioSrc.includes("bg-[#070b12]"));
});

test("Smart endpoint auto-picker, structured 3-step student instructions, and goal-specific Advanced Settings work across all 4 exercise types", () => {
  const {
    extractRepoEndpointOptions,
    smartPickBaselineEndpoint,
    buildStudentExerciseInstructions,
  } = require("../src/features/runtime/studio-authoring-helpers.ts");

  // 1. Live-flow REST gateway route ranks strictly above GraphQL storefront & /version
  const omniProfile = {
    detectedEndpoints: [
      { method: "GET", service: "api-gateway", path: "/api/v1/graphql/storefront" },
      { method: "GET", service: "api-gateway", path: "/api/v1/storefront/live-flow" },
      { method: "GET", service: "api-gateway", path: "/api/v1/orders" },
      { method: "GET", service: "order-service", path: "/api/orders/live-flow" },
      { method: "GET", service: "api-gateway", path: "/version" },
    ],
  };
  const opts = extractRepoEndpointOptions(omniProfile, "/api/gateway/orders");
  assert.equal(opts[0].path, "/api/v1/storefront/live-flow");
  assert.equal(opts[0].verified, true);

  // 2. Smart picker uses Reverse BFS to auto-upgrade stale /api/gateway/orders -> /api/v1/storefront/live-flow
  const edges = [
    { from: "api-gateway", to: "order-service" },
    { from: "order-service", to: "payment-service" },
    { from: "order-service", to: "catalog-service" },
  ];
  const upgraded = smartPickBaselineEndpoint({
    endpointOptions: opts,
    currentPath: "/api/gateway/orders",
    targetService: "payment-service",
    edges,
  });
  assert.equal(upgraded.path, "/api/v1/storefront/live-flow");
  assert.equal(upgraded.autoUpgraded, true);
  assert.equal(upgraded.isCurrentStale, true);
  assert.ok(upgraded.reasonVi.includes("api-gateway"));

  // Preserves intentional verified route when already selected
  const kept = smartPickBaselineEndpoint({
    endpointOptions: opts,
    currentPath: "/api/v1/orders",
    targetService: "payment-service",
    edges,
  });
  assert.equal(kept.path, "/api/v1/orders");
  assert.equal(kept.autoUpgraded, false);
  assert.equal(kept.isCurrentStale, false);

  // 3. Structured 3-step instructions cover all 4 types in VI & EN without leaking prediction answers
  const ciVi = buildStudentExerciseInstructions({
    exerciseType: "CHANGE_IMPACT",
    targetAction: { action: "PAUSE", service: "payment-service" },
    predictionRequired: true,
    minImpactF1: 0.7,
    locale: "vi",
  });
  assert.ok(ciVi.includes("1.") && ciVi.includes("2.") && ciVi.includes("3."));
  assert.ok(ciVi.includes("payment-service") && ciVi.includes("PAUSE"));
  assert.ok(!ciVi.includes("F1"), "Student instructions must not advertise auto-grading F1 thresholds");
  assert.ok(!ciVi.includes("api-gateway") && !ciVi.includes("order-service"), "Must not spoil prediction answers");

  const scaleEn = buildStudentExerciseInstructions({
    exerciseType: "SCALE_UNDER_LOAD",
    targetAction: { action: "SCALE", service: "order-service", replicas: 3 },
    minReplicas: [{ service: "order-service", count: 3 }],
    maxErrorRatePercent: 5,
    maxP95Ms: 500,
    locale: "en",
  });
  assert.ok(scaleEn.includes("1.") && scaleEn.includes("3x") && scaleEn.includes("500 ms"));

  const recVi = buildStudentExerciseInstructions({
    exerciseType: "CIRCUIT_BREAKER",
    stoppedServices: ["payment-service"],
    maxErrorRatePercent: 0,
    locale: "vi",
  });
  assert.ok(recVi.includes("1.") && recVi.includes("START") && !recVi.includes("payment-service"));

  const cpuVi = buildStudentExerciseInstructions({
    exerciseType: "CONFIG_REGRESSION",
    targetAction: { action: "THROTTLE_CPU", service: "catalog-service", cpuPercent: 15 },
    locale: "vi",
  });
  assert.ok(cpuVi.includes("1.") && cpuVi.includes("15%") && cpuVi.includes("catalog-service"));

  // 4. Workbench mounts goal-specific Advanced Settings & themed Radix endpoint Select + regenerate
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const standaloneSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  assert.ok(workbenchSrc.includes('data-testid="goal-specific-advanced"'));
  assert.ok(workbenchSrc.includes('data-testid="advanced-recovery"'));
  assert.ok(workbenchSrc.includes('data-testid="advanced-cpu"'));
  assert.ok(workbenchSrc.includes('data-testid="hard-scale-service-select"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-baseline-endpoint-select"'));
  assert.ok(workbenchSrc.includes('data-testid="apply-smart-endpoint-btn"'));
  assert.ok(workbenchSrc.includes('data-testid="regenerate-instructions-btn"'));
  assert.ok(standaloneSrc.includes("smartPickBaselineEndpoint"));
  assert.ok(standaloneSrc.includes("buildStudentExerciseInstructions"));
});

test("HyperMesh Audit P0-1..P1-9: multi-lab auto-link, receipt sealing & cache sync, SSE/LIVE shutdown, Author SET_LOAD, Launchpad checklist, WebGL recovery, CourseBuilder drawer, always-visible Finish, and 404 guards", () => {
  const standalone = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  const labStudio = fs.readFileSync(
    path.join(__dirname, "../src/features/assignments/lab-studio-section.tsx"),
    "utf8",
  );
  const sessionHook = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/use-studio-session.ts"),
    "utf8",
  );
  const courseAccess = fs.readFileSync(
    path.join(__dirname, "../src/features/workspaces/course-access.tsx"),
    "utf8",
  );
  const courseScreens = fs.readFileSync(
    path.join(__dirname, "../src/features/courses/screens.tsx"),
    "utf8",
  );
  const workbench = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const threeStage = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  const obs = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  const builder = fs.readFileSync(
    path.join(__dirname, "../src/features/courses/course-builder.tsx"),
    "utf8",
  );

  // P0-1: courseReference fallback + auto-link + fixed Step 1 Repository link (no dead ?tab=source)
  assert.ok(standalone.includes("courseReference?.projectId"));
  assert.ok(standalone.includes("autoLinkedLabRef"));
  assert.ok(!standalone.includes("&tab=source"));
  assert.ok(standalone.includes("/references?workspace="));
  assert.ok(labStudio.includes("autoLinkedRef"));

  // P0-2: fresh refetchOnMount, sealing wait in modal, and isFetching guard + auto-dismiss on /lab?step=3
  assert.ok(courseAccess.includes('refetchOnMount: "always"'));
  assert.ok(courseScreens.includes("studentContext.isFetching"));
  assert.ok(courseScreens.includes("studentStudioSessions.isFetching"));
  assert.ok(workbench.includes("isReceiptSealed"));
  assert.ok(workbench.includes('t("Studio Snapshots", "Ảnh chụp Studio")'));
  assert.ok(workbench.includes('t("Waiting for receipt…", "Đang chờ niêm phong…")'));

  // P0-3: close SSE & stop polling on finish/terminal, show FINISHING pill, suppress post-terminal error banner
  assert.ok(sessionHook.includes("!finish.isPending"));
  assert.ok(sessionHook.includes("!data?.finishRequested"));
  assert.ok(sessionHook.includes("!isTerminalCached"));
  assert.ok(workbench.includes('? "FINISHING"'));
  assert.ok(workbench.includes("!isTerminalExecution && !data.finishRequested"));

  // P1-4: Unified Student Inspector live SET_LOAD and Author boot RPS expose [1, 5, 15, 30, 50] presets
  const loadMatches = workbench.match(/\[1, 5, 15, 30, 50\](?: as const)?\)?\.map/g) || [];
  assert.ok(loadMatches.length >= 2, "Unified Student Inspector and Author boot RPS must both expose [1, 5, 15, 30, 50]");

  // P1-5: Launchpad Step 2 ignores default seeded revision-1 placeholder instructions; Step 3 polls in-flight sessions
  assert.ok(!labStudio.includes("exercise.data?.instructions?.trim(),"));
  assert.ok(labStudio.includes("(exercise.data?.revision ?? 0) > 1"));
  assert.ok(courseAccess.includes("hasInFlight ? 2500 : false"));

  // P1-6: WebGL context loss/restore recovery + single GPU readback in captureStudioImage + no height transition thrash
  assert.ok(threeStage.includes("webglcontextlost"));
  assert.ok(threeStage.includes("webglcontextrestored"));
  assert.ok(obs.includes("sourceCanvas"));
  assert.ok(!workbench.includes("transition-[height] duration-150"));

  // P1-7: CourseBuilder closes drawer cleanly after addModule/saveModule/addItem, supports Escape, never renders empty overlay
  assert.ok(builder.includes("isDrawerVisible"));
  assert.ok(builder.includes('event.key === "Escape"'));
  assert.ok(builder.includes("onSuccess: () => closeDrawer()"));

  // P1-8: Finish Studio button remains accessible in the expanded bottom drawer header bar
  assert.ok(workbench.includes('data-testid="drawer-finish-studio-btn"'));

  // P1-9: Noisy 404 guards on course/versions & unpublished quiz + initial load ErrorState on /studio-live
  assert.ok(courseAccess.includes("Boolean(query.data?.id) &&"));
  assert.ok(courseScreens.includes("studentContext.data?.quiz != null"));
  assert.ok(standalone.includes("initialLoadError"));
});

test("Follow-up polish: submission BFF timeout/fast-submit, multi-lab step-3 prev link scoping, and Add Lab CTA", () => {
  const adapter = fs.readFileSync(
    path.join(__dirname, "../src/lib/api/backend-adapter.ts"),
    "utf8",
  );
  const javaOps = fs.readFileSync(
    path.join(__dirname, "../src/lib/api/java-operations.ts"),
    "utf8",
  );
  const screens = fs.readFileSync(
    path.join(__dirname, "../src/features/courses/screens.tsx"),
    "utf8",
  );
  const labAuthoring = fs.readFileSync(
    path.join(__dirname, "../src/features/assignments/lab-authoring.tsx"),
    "utf8",
  );

  for (const op of ['"submit"', '"submissions"', '"workspaceSubmissions"', '"assignmentSubmissions"', '"submission"']) {
    assert.ok(adapter.includes(op), `BackendAdapter must grant 60s timeout tier to ${op}`);
  }
  assert.match(
    javaOps,
    /if \(Array\.isArray\(input\["theoryAnswers"\]\)\)[\s\S]*?,\s*false,\s*false,\s*\);/,
  );
  const moduleSteps = fs.readFileSync(
    path.join(__dirname, "../src/features/courses/module-steps.ts"),
    "utf8",
  );
  assert.ok(screens.includes("resolveLabModuleNeighbors("));
  assert.ok(moduleSteps.includes("!assignmentId || !item.assignmentId || item.assignmentId === assignmentId"));
  assert.ok(screens.includes("const isSameAssignment = targetAssignmentId === assignmentId;"));
  assert.ok(screens.includes("const isSameLabItem = !item.assignmentId || item.assignmentId === assignmentId;"));
  assert.ok(labAuthoring.includes('t("Add Lab", "Thêm Lab")'));
  assert.doesNotMatch(labAuthoring, /t\("New Lab", "Tạo Lab mới"\)/);
  assert.doesNotMatch(labAuthoring, /t\("Switch Lab/, "Lab authoring no longer renders the retired switcher bar");
});

test("Submission detail UX cleanup: hides raw SHA-256 digests, deduplicates notes/snapshots, and clearly labels student snapshot captions", () => {
  const studioEv = fs.readFileSync(
    path.join(__dirname, "../src/features/submissions/studio-evidence.tsx"),
    "utf8",
  );
  const frozen = fs.readFileSync(
    path.join(__dirname, "../src/features/submissions/frozen-artifacts.tsx"),
    "utf8",
  );
  const components = fs.readFileSync(
    path.join(__dirname, "../src/features/submissions/components.tsx"),
    "utf8",
  );

  assert.doesNotMatch(studioEv, /evidence\.data\.studioEvidence\.receiptDigest/);
  assert.doesNotMatch(studioEv, /\{snapshot\.digest\}/);
  assert.ok(studioEv.includes('t("Student note when capturing", "Ghi chú của sinh viên lúc chụp")'));
  assert.ok(studioEv.includes("localizeRuleLabel"));

  assert.doesNotMatch(frozen, /Evidence package SHA-256|Technical details & export|Frozen Lab v2|\(\{snap\.step\}\)/);
  assert.ok(frozen.includes("visibleStudentSnapshots"));
  assert.ok(frozen.includes('quizEv.status !== "NOT_REQUIRED"'));

  assert.doesNotMatch(components, /Technical verification IDs & digests/);
  assert.ok(components.includes("isNotesDuplicated"));
});

test("3D SE block polish + authoring & reliability fixes: distance-compensated labels with pin, CORE-DATA zone separation, front zone badge, worker stereotype, Course Builder done link, and socket-reset retry", () => {
  const { computeLiveZoneRects } = require("../src/features/runtime/studio-three-stage.tsx");
  const posById = new Map([
    ["api-gateway", { wx: -300, wz: 0 }],
    ["order-service", { wx: 0, wz: 0 }],
    ["postgres-db", { wx: 150, wz: 0 }],
  ]);
  const zones = computeLiveZoneRects(
    [
      { key: "EDGE", memberIds: ["api-gateway"] },
      { key: "CORE", memberIds: ["order-service"] },
      { key: "DATA", memberIds: ["postgres-db"] },
    ],
    posById,
    -6,
    6,
    -4,
    4,
  );
  const core = zones.find((z) => z.key === "CORE");
  const data = zones.find((z) => z.key === "DATA");
  assert.ok(core && data, "Both CORE and DATA zones must be computed");
  assert.ok(
    core.cx + core.width / 2 <= data.cx - data.width / 2 + 0.01,
    "CORE and DATA trust zones must separate horizontally without overlapping borders",
  );

  const stage = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  const obs = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  const styles = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-styles.ts"),
    "utf8",
  );
  const standalone = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  const labStudio = fs.readFileSync(
    path.join(__dirname, "../src/features/assignments/lab-studio-section.tsx"),
    "utf8",
  );
  const grading = fs.readFileSync(
    path.join(__dirname, "../src/features/submissions/grading.tsx"),
    "utf8",
  );
  const proxyRoute = fs.readFileSync(
    path.join(__dirname, "../app/api/backend/[...path]/route.ts"),
    "utf8",
  );

  assert.ok(stage.includes("labelPin"));
  assert.ok(stage.includes("depthComp"));
  assert.ok(stage.includes("badgeMesh.position.set(0, 0.018, hd)"));
  assert.ok(stage.includes("staticCurve"));
  assert.ok(obs.includes('visualRole === "WORKER"'));
  assert.ok(obs.includes("«worker»"));
  assert.ok(styles.includes('worker: { accent: "#6366f1"'));
  assert.doesNotMatch(styles, /"order"\s*\|\s*"payment"\s*\|\s*"catalog"/);
  const adapter = fs.readFileSync(
    path.join(__dirname, "../src/lib/api/backend-adapter.ts"),
    "utf8",
  );
  assert.ok(standalone.includes("view=course-authoring&flowStep=arrange"));
  assert.ok(!standalone.includes("/course-builder?workspace="));
  assert.ok(stage.includes('isLight ? "#0f172a" : "#f1f5f9"'));
  assert.ok(obs.includes('visualArchetype2D === "WORKER"'));
  assert.ok(obs.includes('"STANDBY"'));
  assert.ok(adapter.includes('"gradeSubmission"'));
  assert.ok(adapter.includes('"submissionExport"'));
  assert.ok(adapter.includes('"submissionReview"'));
  assert.ok(standalone.includes("onSelectGoal: (goalId: StudioGoalId) => {"));
  assert.ok(grading.includes("formatGradeRowTitle"));
  assert.ok(grading.includes("Snapshot scores"));
  assert.ok(proxyRoute.includes("canRetrySocketReset"));

  // WF-03/WF-04 wording consistency: Studio runtime criteria use Auto-Check (grading hint), never Auto-Grade
  for (const rel of [
    "../src/features/runtime/studio-exercise-panel.tsx",
    "../src/features/runtime/live-studio-workbench.tsx",
    "../src/features/runtime/studio-authoring-helpers.ts",
    "../src/features/assignments/studio-exercise-editor.tsx",
    "../src/features/assignments/lab-studio-section.tsx",
  ]) {
    const src = fs.readFileSync(path.join(__dirname, rel), "utf8");
    assert.doesNotMatch(src, /Auto-Grad|Chấm tự động|Tự chấm|Tiêu chí chấm|Ngưỡng chấm/i, rel);
  }
});

test("Studio crisp 3D labels, MSSV snapshot watermark, WebP encoding, and structured Lab Mission card", () => {
  const {
    extractStudentCode,
    formatSnapshotWatermark,
  } = require("../src/features/runtime/studio-observability.tsx");
  const { parseMissionInstructions } = require(
    "../src/features/runtime/studio-authoring-helpers.ts",
  );

  // MSSV extraction from full name or university email without repeating code in display name
  assert.equal(extractStudentCode("Lê Minh Triết · Sinh Viên SE181979", "sv.java@mavis.edu.vn"), "SE181979");
  assert.equal(extractStudentCode("Nguyễn Văn An", "annvhe171234@fpt.edu.vn"), "HE171234");
  assert.equal(extractStudentCode("Lecturer Studio", "gv.studio@mavis.edu.vn"), null);

  const stamped = formatSnapshotWatermark({
    studentName: "Lê Minh Triết · Sinh Viên SE181979",
    studentEmail: "sv.java@mavis.edu.vn",
    snapshotIndex: 2,
    sessionId: "28bc2cbf-7330-4da2-a514-19638a57b610",
    capturedAt: "2026-11-25T12:27:00Z",
  });
  assert.equal(stamped.left, "MSSV: SE181979 · Lê Minh Triết · Ảnh #2");
  assert.match(stamped.right, /^MAVIS VERIFIED · .+ · #28bc2cbf$/);

  const fallbackStamped = formatSnapshotWatermark({
    studentName: "Lecturer Studio",
    studentEmail: "gv.studio@mavis.edu.vn",
    snapshotIndex: 1,
  });
  assert.equal(fallbackStamped.left, "Lecturer Studio · gv.studio@mavis.edu.vn · Ảnh #1");

  // Mission parser splits both multi-line and single-paragraph collapsed instructions into Goal + Steps
  const collapsed =
    "Mục tiêu: Kiểm chứng phạm vi lan truyền sự cố khi tạm dừng (PAUSE) service payment-service. 1. Quan sát sơ đồ phụ thuộc 3D. 2. Thực hiện PAUSE trên payment-service. 3. Chụp snapshot Trước/Sau.";
  const parsed = parseMissionInstructions(collapsed);
  assert.equal(
    parsed.goal,
    "Kiểm chứng phạm vi lan truyền sự cố khi tạm dừng (PAUSE) service payment-service.",
  );
  assert.deepEqual(parsed.steps, [
    "Quan sát sơ đồ phụ thuộc 3D.",
    "Thực hiện PAUSE trên payment-service.",
    "Chụp snapshot Trước/Sau.",
  ]);

  // Verify WebGL mipmaps, zoomed-out depthComp, WebP support, and watermark call sites
  const stage = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  const obs = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  const evidence = fs.readFileSync(
    path.join(__dirname, "../src/features/submissions/studio-evidence.tsx"),
    "utf8",
  );
  assert.ok(stage.includes("LinearMipmapLinearFilter"));
  assert.ok(stage.includes("Math.min(1.75, camDepth / 11.4)"));
  assert.ok(stage.includes("Math.min(Math.max(window.devicePixelRatio || 1, 1), 1.5)"));
  assert.ok(obs.includes("stampSnapshotWatermark"));
  assert.ok(obs.includes('toDataURL("image/webp", 0.92)'));
  assert.ok(evidence.includes("data:image/webp;base64,"));
});

test("Smart Snapshot auto-detects exercise type, selects focused services & tailored KPI stats, and computes 3D focus framing", () => {
  const {
    buildSmartSnapshotPlan,
    computeFocusCameraFraming,
  } = require("../src/features/runtime/studio-smart-snapshot.ts");

  const baseData = {
    sessionId: "550e8400-e29b-41d4-a716-446655440000",
    interactive: true,
    services: ["api-gateway", "order-service", "payment-service", "catalog-service", "inventory-service"],
    finishRequested: false,
    executionStatus: "RUNNING",
    cleanupStatus: "PENDING",
    actions: [],
    telemetry: {
      observedAt: "2026-11-25T23:00:00Z",
      services: [
        { service: "api-gateway", replicas: 1, runningReplicas: 1, stats: [{ containerId: "c1", cpu: "4.2%", memory: "96MiB / 256MiB", network: null }], logs: "" },
        { service: "order-service", replicas: 2, runningReplicas: 2, stats: [{ containerId: "c2", cpu: "22.5%", memory: "128MiB / 256MiB", network: null }], logs: "" },
        { service: "payment-service", replicas: 1, runningReplicas: 0, stats: [], logs: "" },
        { service: "catalog-service", replicas: 1, runningReplicas: 1, stats: [{ containerId: "c4", cpu: "3.0%", memory: "80MiB / 256MiB", network: null }], logs: "" },
        { service: "inventory-service", replicas: 1, runningReplicas: 1, stats: [{ containerId: "c5", cpu: "3.1%", memory: "84MiB / 256MiB", network: null }], logs: "" },
      ],
      spans: [],
      interactions: [
        { traceId: "t1", fromService: "api-gateway", toService: "order-service", parentSpanId: "p1", childSpanId: "c1" },
        { traceId: "t1", fromService: "order-service", toService: "payment-service", parentSpanId: "p2", childSpanId: "c2" },
      ],
      probe: { rps: 18.4, targetRps: 20, requests: 180, errors: 36, errorRatePercent: 20, p95Ms: 245 },
      serviceGraph: [
        { client: "api-gateway", server: "order-service", rps: 18.4, errorsPerSec: 3.6, errorRatePercent: 20, p95Ms: 245 },
        { client: "order-service", server: "payment-service", rps: 18.4, errorsPerSec: 18.4, errorRatePercent: 100, p95Ms: 120 },
      ],
    },
  };

  // 1. CHANGE_IMPACT: focuses target + observed affected callers; student default hides auto-check F1 spoilers
  const ciStudentPlan = buildSmartSnapshotPlan(
    {
      ...baseData,
      exerciseCriteria: {
        exerciseType: "CHANGE_IMPACT",
        targetChangeAction: { action: "PAUSE", service: "payment-service" },
        minF1: 0.7,
      },
      exerciseEvaluation: {
        exerciseType: "CHANGE_IMPACT",
        predictionRequired: true,
        predictionLocked: true,
        predictedServices: ["order-service", "api-gateway"],
        observedAffectedServices: ["order-service", "api-gateway"],
        impact: { truePositives: ["order-service", "api-gateway"], falsePositives: [], falseNegatives: [], precision: 1, recall: 1, f1Score: 1 },
        rules: [{ id: "r1", label: "Change Impact F1 >= 70%", metric: "f1", target: "global", operator: ">=", threshold: 0.7, observedValue: 1, passed: true, reason: "OK" }],
        passedRules: 1,
        totalRules: 1,
        evaluated: true,
        autoScorePercent: 100,
        passed: true,
      },
      actions: [{ actionId: "a1", action: "PAUSE", service: "payment-service", status: "CONFIRMED", result: { metricsBefore: { errorRatePercent: 0, p95LatencyMs: 42 }, metricsAfter: { errorRatePercent: 20, p95LatencyMs: 245 }, replicasBefore: 1, replicasAfter: 0 } }],
    },
    { locale: "vi" },
  );
  assert.equal(ciStudentPlan.exerciseType, "CHANGE_IMPACT");
  assert.equal(ciStudentPlan.badge, "PHÂN TÍCH ẢNH HƯỞNG");
  assert.deepEqual(ciStudentPlan.focusServices, ["payment-service", "order-service", "api-gateway"]);
  assert.equal(ciStudentPlan.autoCheckSummary, null, "Student snapshot plan must hide auto-check badge");
  assert.ok(
    !ciStudentPlan.stats.some((s) => s.value.includes("F1")),
    "Student snapshot plan must not expose F1 auto-check score",
  );
  assert.equal(ciStudentPlan.actionLabel, "Sau: PAUSE payment-service");
  assert.equal(ciStudentPlan.imageStats.length, 3, "Snapshot image should carry only three headline KPIs");
  assert.ok(ciStudentPlan.imageStats.some((s) => s.value.includes("20%")));
  assert.ok(
    !ciStudentPlan.imageStats.some((s) => s.label === "Dự đoán" || s.label === "Prediction"),
    "Prediction belongs in the submission, not in the already-crowded evidence image",
  );
  const baselinePlan = buildSmartSnapshotPlan(
    { ...baseData, actions: [], services: ["order-service"] },
    { locale: "en" },
  );
  assert.equal(baselinePlan.actionLabel, "Baseline · no action yet");
  assert.equal(baselinePlan.imageStats.length, 3);

  // Lecturer mode explicitly opts in to auto-check summary
  const ciPlan = buildSmartSnapshotPlan(
    {
      ...baseData,
      exerciseCriteria: {
        exerciseType: "CHANGE_IMPACT",
        targetChangeAction: { action: "PAUSE", service: "payment-service" },
        minF1: 0.7,
      },
      exerciseEvaluation: {
        exerciseType: "CHANGE_IMPACT",
        predictionRequired: true,
        predictionLocked: true,
        predictedServices: ["order-service", "api-gateway"],
        observedAffectedServices: ["order-service", "api-gateway"],
        impact: { truePositives: ["order-service", "api-gateway"], falsePositives: [], falseNegatives: [], precision: 1, recall: 1, f1Score: 1 },
        rules: [{ id: "r1", label: "Change Impact F1 >= 70%", metric: "f1", target: "global", operator: ">=", threshold: 0.7, observedValue: 1, passed: true, reason: "OK" }],
        passedRules: 1,
        totalRules: 1,
        evaluated: true,
        autoScorePercent: 100,
        passed: true,
      },
      actions: [{ actionId: "a1", action: "PAUSE", service: "payment-service", status: "CONFIRMED", result: { metricsBefore: { errorRatePercent: 0, p95LatencyMs: 42 }, metricsAfter: { errorRatePercent: 20, p95LatencyMs: 245 }, replicasBefore: 1, replicasAfter: 0 } }],
    },
    { locale: "vi", includeAutoCheck: true },
  );
  assert.ok(ciPlan.stats.some((s) => s.value.includes("F1 100%")));
  assert.ok(ciPlan.autoCheckSummary?.passed === true);

  // 2. SCALE_UNDER_LOAD: focuses scaled service + upstream caller, includes replica delta & RPS
  const scalePlan = buildSmartSnapshotPlan(
    {
      ...baseData,
      exerciseCriteria: {
        exerciseType: "SCALE_UNDER_LOAD",
        targetChangeAction: { action: "SCALE", service: "order-service", replicas: 2, targetRps: 20 },
      },
      actions: [
        { actionId: "a1", action: "SET_LOAD", service: "order-service", targetRps: 20, status: "CONFIRMED", result: { metricsBefore: { p95LatencyMs: 420, errorRatePercent: 8 }, metricsAfter: { p95LatencyMs: 420, errorRatePercent: 8 } } },
        { actionId: "a2", action: "SCALE", service: "order-service", replicas: 2, status: "CONFIRMED", result: { replicasBefore: 1, replicasAfter: 2, metricsBefore: { p95LatencyMs: 420 }, metricsAfter: { p95LatencyMs: 95, errorRatePercent: 0 } } },
      ],
    },
    { locale: "vi" },
  );
  assert.equal(scalePlan.exerciseType, "SCALE_UNDER_LOAD");
  assert.deepEqual(scalePlan.focusServices, ["order-service", "api-gateway"]);
  assert.ok(scalePlan.stats.some((s) => s.value.includes("1 → 2×")));
  assert.ok(scalePlan.stats.some((s) => s.value.includes("18.4 req/s")));

  // 3. CONFIG_REGRESSION (CPU throttle): focuses throttled service + upstream, shows CPU quota & p95
  const cpuPlan = buildSmartSnapshotPlan(
    {
      ...baseData,
      exerciseCriteria: {
        exerciseType: "CONFIG_REGRESSION",
        targetChangeAction: { action: "THROTTLE_CPU", service: "order-service", cpuPercent: 25 },
      },
      actions: [{ actionId: "a1", action: "THROTTLE_CPU", service: "order-service", cpuPercent: 25, status: "CONFIRMED", result: { metricsBefore: { p95LatencyMs: 40 }, metricsAfter: { p95LatencyMs: 510, errorRatePercent: 5 } } }],
    },
    { locale: "vi" },
  );
  assert.equal(cpuPlan.exerciseType, "CONFIG_REGRESSION");
  assert.ok(cpuPlan.stats.some((s) => s.value.includes("Quota 25%")));

  // 4. 3D camera framing centers on focused cluster and zooms closer than full baseDist
  const nodes = [
    { id: "api-gateway", x: -4.2, z: 0 },
    { id: "order-service", x: -1.4, z: 0 },
    { id: "payment-service", x: 1.4, z: -1.6 },
    { id: "catalog-service", x: 1.4, z: 1.8 },
    { id: "inventory-service", x: 4.2, z: 1.8 },
  ];
  const singleFrame = computeFocusCameraFraming(nodes, ["payment-service"], {
    aspect: 1.6,
    fovDeg: 34,
    currentYaw: 0.6,
    baseDist: 16,
  });
  assert.ok(singleFrame !== null);
  assert.equal(singleFrame.lookX, 1.4);
  assert.equal(singleFrame.lookZ, -1.6);
  assert.ok(singleFrame.dist < 12, `Expected close-up dist < 12, got ${singleFrame.dist}`);
  assert.deepEqual(singleFrame.focusedIds, ["payment-service"]);

  // Focusing every node of a 5+ service graph returns null to keep normal full overview
  const fullSkip = computeFocusCameraFraming(nodes, nodes.map((n) => n.id), {
    aspect: 1.6,
    fovDeg: 34,
    currentYaw: 0.6,
    baseDist: 16,
  });
  assert.equal(fullSkip, null);

  // 5. Verify Studio preview card, HUD renderer, and instant image cache wiring
  const workbench = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const hook = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/use-studio-session.ts"),
    "utf8",
  );
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  assert.ok(workbench.includes("StudioSnapshotPreviewCard"));
  assert.ok(workbench.includes("buildSmartSnapshotPlan"));
  assert.ok(hook.includes('"studioSnapshot"'));
  assert.ok(obsSrc.includes("stampSmartSnapshotHud"));
});

test("End-to-end Studio -> Lab Review & Submit -> Simplified Lecturer Grading refactor guards", () => {
  const exercisePanel = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-exercise-panel.tsx"),
    "utf8",
  );
  const recording = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-recording.ts"),
    "utf8",
  );
  const workbench = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const stage = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  const labScreens = fs.readFileSync(
    path.join(__dirname, "../src/features/courses/screens.tsx"),
    "utf8",
  );
  const labSubmit = fs.readFileSync(
    path.join(__dirname, "../src/features/courses/lab-submission-v2.tsx"),
    "utf8",
  );
  const subEvidence = fs.readFileSync(
    path.join(__dirname, "../src/features/submissions/studio-evidence.tsx"),
    "utf8",
  );
  const grading = fs.readFileSync(
    path.join(__dirname, "../src/features/submissions/grading.tsx"),
    "utf8",
  );

  // Pillar 1: Student Studio hides auto-check scores, FP/Missed spoilers, and PASS CRITERIA
  assert.doesNotMatch(exercisePanel, /PASS CRITERIA|autoScorePercent|\(FP\)|\(Missed\)|F1\s+\$/);
  assert.match(exercisePanel, /Lock prediction|Khóa dự đoán/);

  // Pillar 2: Real 3D WebGL video recording (single player, no duplicate SVG replay) + aspect normalization
  assert.match(recording, /canvas\[data-studio-webgl-canvas\]/);
  assert.match(recording, /video\/webm;codecs=vp8/);
  assert.match(recording, /blobToDataUrl/);
  assert.match(workbench, /replayItem\.video && replayItem\.video\.size > 0 \? \([\s\S]*?<StudioVideo/);
  assert.match(stage, /captureWidth/);

  // Pillar 3: Lab Submit removes Sections 1 & 2 and previews captured images & videos
  assert.ok(!labScreens.includes("1. Tiến độ hoàn thành Module"));
  assert.ok(!labScreens.includes("2. Kết quả bài kiểm tra (Quiz)"));
  assert.match(labSubmit, /StudioSnapshotPreviewCard/);
  assert.match(labSubmit, /includeAutoCheck:\s*false/);

  // Pillar 4: Lecturer-only automated grading assistant + video/lightbox evidence + simple manual score
  assert.match(subEvidence, /const canReview = usePermission\("submission:review"\)/);
  assert.match(subEvidence, /canReview && evidence\.success/);
  assert.match(subEvidence, /explicitType === "CIRCUIT_BREAKER"/);
  assert.match(subEvidence, /explicitType === "CONFIG_REGRESSION"/);
  assert.match(subEvidence, /event\.key === "Escape"/);
  assert.match(subEvidence, /<video/);
  assert.match(subEvidence, /data:video\/webm/);
  assert.match(exercisePanel, /whitespace-nowrap/);
  assert.match(grading, /Snapshot scores/);
  assert.match(grading, /buildInitialSnapshotGrades/);
});

test("3D Sharpness Overhaul + Remaining UX Fixes: 2D vector tags, 1.5x SSAA, 1.5Mbps HD video, 409 recovery, top-center toast & CPU maxErr sync", () => {
  const stage = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  const obs = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  const recording = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-recording.ts"),
    "utf8",
  );
  const standalone = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  const sonner = fs.readFileSync(
    path.join(__dirname, "../src/components/ui/sonner.tsx"),
    "utf8",
  );
  const workbench = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );

  // Layer 1 & 2: capped DPR WebGL + 1024 shadows + calibrated contrast + pixel-exact 2D vector label overlay
  assert.ok(stage.includes("Math.min(Math.max(window.devicePixelRatio || 1, 1), 1.5)"));
  assert.ok(stage.includes("key.shadow.mapSize.width = 1024"));
  assert.ok(stage.includes("toneMapped: false"));
  assert.ok(stage.includes("data-studio-label-canvas"));
  assert.ok(stage.includes("renderSharp2DLabels"));
  assert.ok(stage.includes("__mavisDrawLabels2D"));

  // Layer 3 & 4: supersampled 1600x960 Smart Snapshot & 1.5 Mbps HD Video both composite 1:1 2D vector labels
  assert.ok(obs.includes("capturePixelRatio: 1.5"));
  assert.ok(obs.includes("__mavisDrawLabels2D"));
  assert.ok(recording.includes("videoBitsPerSecond: 1_100_000"));
  assert.ok(recording.includes("__mavisDrawLabels2D"));
  assert.ok(workbench.includes("videoData.length <= 4_900_000"));

  // UX Fixes: 409 recovery on auto-start & studio-exercise PUT, non-occluding top-center toast, CPU maxErrorRate preservation
  assert.ok(standalone.includes("startStudio.error && !activeSessionId"));
  assert.ok(standalone.includes("startStudio.reset()"));
  assert.ok(standalone.includes("putExerciseOnce(latestExercise ?? curEx)"));
  assert.ok(standalone.includes('"maxErrorRatePercent" in cur.successCriteria'));
  assert.ok(sonner.includes('position="top-center"'));
});

test("Critical Audit 26 P0/P1/P2 Overhaul: initials, watermark, waterfall peers, unified inspector, 1-click snapshot, role-safe grading & space recovery", () => {
  const { getUserInitials } = require("../src/components/shared/user-avatar.tsx");
  const { formatSnapshotWatermark } = require("../src/features/runtime/studio-observability.tsx");
  const { buildTraceWaterfall } = require("../src/features/runtime/studio-red-charts.tsx");

  // P2: Clean user initials without punctuation or numeric suffixes
  assert.equal(getUserInitials("Nguyễn Văn Audit (SE199926)"), "NA");
  assert.equal(getUserInitials("Giảng viên Audit 26"), "GA");
  assert.equal(getUserInitials("Minh"), "MI");

  // P2: Snapshot watermark strips parenthesized student code cleanly without empty ()
  const wm = formatSnapshotWatermark({
    studentName: "Nguyễn Văn Audit (SE199926)",
    studentEmail: "sv.audit26@mavis.edu.vn",
    snapshotIndex: 1,
  });
  assert.equal(wm.left, "MSSV: SE199926 · Nguyễn Văn Audit · Ảnh #1");
  assert.ok(!wm.left.includes("()"));

  // P0: Trace Waterfall resolves downstream peer service from OTel parent->child hierarchy AND unmatched failed interactions without duplicating HTTP 200 200
  const wf = buildTraceWaterfall(
    [
      {
        traceId: "tr-1",
        spanId: "sp-root",
        runtimeService: "api-gateway",
        operationName: "GET /api/v1/storefront/live-flow",
        startTimeUnixNano: "1000000000",
        durationNanoseconds: "85000000",
        httpStatusCode: 200,
      },
      {
        traceId: "tr-1",
        spanId: "sp-client",
        parentSpanId: "sp-root",
        runtimeService: "order-service",
        operationName: "HTTP 200",
        httpMethod: "GET",
        startTimeUnixNano: "1015000000",
        durationNanoseconds: "32000000",
        httpStatusCode: 200,
      },
      {
        traceId: "tr-1",
        spanId: "sp-server",
        parentSpanId: "sp-client",
        runtimeService: "pricing-service",
        operationName: "GET /api/v1/pricing",
        httpMethod: "GET",
        route: "/api/v1/pricing",
        startTimeUnixNano: "1017000000",
        durationNanoseconds: "28000000",
        httpStatusCode: 200,
      },
      {
        traceId: "tr-1",
        spanId: "sp-failed-call",
        parentSpanId: "sp-root",
        runtimeService: "order-service",
        operationName: "GET",
        httpMethod: "GET",
        spanStatus: "ERROR",
        startTimeUnixNano: "1050000000",
        durationNanoseconds: "1200000000",
      },
    ],
    "tr-1",
    [
      {
        traceId: "tr-1",
        fromService: "order-service",
        toService: "payment-service",
        parentSpanId: "",
        childSpanId: "",
      },
    ],
  );
  assert.equal(wf.rows.length, 4);
  const clientRow = wf.rows.find((r) => r.spanId === "sp-client");
  assert.ok(clientRow);
  assert.equal(clientRow.targetService, "pricing-service");
  assert.equal(clientRow.label, "GET");
  const failedRow = wf.rows.find((r) => r.spanId === "sp-failed-call");
  assert.ok(failedRow);
  assert.equal(failedRow.targetService, "payment-service");

  const readSrc = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
  const workbench = readSrc("src/features/runtime/live-studio-workbench.tsx");
  const obs = readSrc("src/features/runtime/studio-observability.tsx");
  const panel = readSrc("src/features/runtime/studio-exercise-panel.tsx");
  const subV2 = readSrc("src/features/courses/lab-submission-v2.tsx");
  const grading = readSrc("src/features/submissions/grading.tsx");
  const subScreens = readSrc("src/features/submissions/screens.tsx");
  const subComponents = readSrc("src/features/submissions/components.tsx");
  const subEvidence = readSrc("src/features/submissions/studio-evidence.tsx");
  const courseOutline = readSrc("src/features/courses/course-outline.tsx");

  // P0/P1 Studio invariants
  assert.ok(!obs.includes("cameraFormOpen"), "Separate 3D Camera collapsible card stays removed in favor of unified 2D/3D pill");
  assert.ok(workbench.includes("if (!bottomCollapsed) setMissionCollapsed(true);"));
  assert.ok(workbench.includes("window.confirm("));
  assert.ok(workbench.includes('data-testid="drawer-run-docker-btn"'));
  assert.ok(workbench.includes("explanationOverride: effectiveNote"));
  assert.ok(!workbench.includes("Screenshot PNG"));
  assert.ok(!workbench.includes("Add checkpoint"));
  assert.ok(workbench.includes("missionCard?.allowedActions"));
  assert.ok(panel.includes("prediction.rationale"));
  assert.ok(subV2.includes("Fill from Snapshot notes"));
  assert.ok(subV2.includes("NEEDS_REVISION"));
  assert.ok(subEvidence.includes("Student hypothesis:"));
  assert.ok(subScreens.includes("Back to my submissions"));
  const studentHeaderBranch = subComponents.slice(
    subComponents.indexOf("if (!canReview)"),
    subComponents.indexOf('t("Submission overview"'),
  );
  assert.ok(!studentHeaderBranch.includes("<SubmissionExport"));
  assert.ok(subComponents.includes("<SubmissionExport"));
  assert.ok(grading.includes("Return for revision"));
  assert.ok(courseOutline.includes("{isLab && ("));
});

test("Wave-2 audit fixes: timeout waterfall fallback, root-cause diagnostics tree, WARN separation, student sidebar, cancel relocation, admin/references polish", () => {
  const { buildTraceWaterfall } = require("../src/features/runtime/studio-red-charts.tsx");

  // Even when interactions[] is empty (e.g. timed-out call to a paused/stopped service),
  // buildTraceWaterfall infers the downstream target from faultedServices + staticEdges.
  const wf = buildTraceWaterfall(
    [
      {
        traceId: "tr-timeout",
        spanId: "sp-root",
        parentSpanId: "",
        runtimeService: "api-gateway",
        operationName: "POST /api/v1/orders",
        route: "/api/v1/orders",
        spanStatus: "ERROR",
        startTimeUnixNano: "1000000000000",
        durationNanoseconds: "1250000000",
      },
      {
        traceId: "tr-timeout",
        spanId: "sp-order-srv",
        parentSpanId: "sp-root",
        runtimeService: "order-service",
        operationName: "POST /orders",
        route: "/orders",
        spanStatus: "ERROR",
        startTimeUnixNano: "1000005000000",
        durationNanoseconds: "1240000000",
      },
      {
        traceId: "tr-timeout",
        spanId: "sp-timeout-leaf",
        parentSpanId: "sp-order-srv",
        runtimeService: "order-service",
        operationName: "GET",
        httpMethod: "GET",
        spanStatus: "ERROR",
        startTimeUnixNano: "1000010000000",
        durationNanoseconds: "1200700000",
      },
    ],
    "tr-timeout",
    [],
    {
      faultedServices: ["payment-service"],
      staticEdges: [
        { from: "order-service", to: "inventory-service" },
        { from: "order-service", to: "payment-service" },
      ],
    },
  );
  const timeoutRow = wf.rows.find((r) => r.spanId === "sp-timeout-leaf");
  assert.ok(timeoutRow);
  assert.equal(timeoutRow.targetService, "payment-service");

  const readSrc = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
  const workbench = readSrc("src/features/runtime/live-studio-workbench.tsx");
  const parity = readSrc("src/features/runtime/live-sandbox-parity.tsx");
  const terminal = readSrc("src/features/runtime/live-terminal-console.tsx");
  const panel = readSrc("src/features/runtime/studio-exercise-panel.tsx");
  const standalone = readSrc("src/features/runtime/standalone-studio-live.tsx");
  const adminRoute = readSrc("app/administration/[screen]/page.tsx");
  const adminScreen = readSrc("src/features/administration/screens.tsx");
  const refManage = readSrc("src/features/workspaces/reference-manage.tsx");
  const useApi = readSrc("src/hooks/use-api.ts");
  const submissionPage = readSrc("app/submissions/[submissionId]/page.tsx");

  // Studio Wave-2 invariants
  assert.ok(workbench.includes("Root Cause & Impact Tree"));
  assert.ok(workbench.includes("displayStatusLabel"));
  assert.ok(workbench.includes("snapshotCount + liveReplays.length"));
  assert.ok(workbench.includes("faultedServices={isBlindDiagnosisActive ? [] : faultedServices}"));
  assert.ok(parity.includes("Boolean(authoring) &&"));
  assert.ok(terminal.includes('entry.level !== "WARN"'));
  assert.ok(terminal.includes('t("Errors", "Lỗi")'));
  assert.ok(panel.includes("(isScaleUnderLoad || isOutageRecovery || isCpuDegradation) &&"));
  assert.ok(standalone.includes("labSessions.refetch"));

  // Admin, Submissions, and References Wave-2 invariants
  assert.ok(adminRoute.includes('screen === "accounts"'));
  assert.ok(adminRoute.includes('redirect("/administration/users")'));
  assert.ok(adminScreen.includes("createFormRef"));
  assert.ok(!refManage.includes("redirectTimer"));
  assert.ok(useApi.includes('"platformSummary"'));
  assert.ok(!submissionPage.includes('backHref="/submissions"'));
});

test("Post-Upgrade Deep Test Regressions: MULTI_CHOICE inline quiz, HyperMesh lens alias, UML guillemets, redacted Smart Snapshot HUD, and empty-code watermark", () => {
  const {
    parseInlineQuizQuestions,
    parseInlineQuizPassPercent,
  } = require("../src/features/courses/chapter-quiz-runner.tsx");
  const {
    adaptAuditLensToModel,
    resolveModuleAuditLens,
  } = require("../src/features/architecture/module-audit-lens.ts");
  const { formatPackageCellValue } = require("../src/features/architecture/uml-diagrams.ts");
  const { buildSmartSnapshotPlan } = require("../src/features/runtime/studio-smart-snapshot.ts");
  const { formatSnapshotWatermark } = require("../src/features/runtime/studio-observability.tsx");

  // 1. MULTI_CHOICE inline quiz + configured passPercent
  const content = {
    passPercent: 80,
    questions: [
      {
        id: "q-multi",
        prompt: "Which services handle auth & gateway?",
        type: "MULTI_CHOICE",
        options: ["api-gateway", "auth-service", "redis"],
        correctOptions: [0, 1],
      },
    ],
  };
  assert.equal(parseInlineQuizPassPercent(content), 80);
  const parsedQs = parseInlineQuizQuestions(content);
  assert.equal(parsedQs.length, 1);
  assert.equal(parsedQs[0].type, "MULTI_CHOICE");
  assert.deepEqual(parsedQs[0].correctOptions, [0, 1]);

  // 2. HyperMesh Java repo adapts identity-service -> auth-service in Module 1 lens
  const m1Lens = resolveModuleAuditLens("JAVA", 1);
  const hyperMeshModel = {
    id: "m-hm",
    projectId: "p-hm",
    snapshotId: "s-hm",
    revision: 1,
    label: "HyperMesh",
    elements: [
      { id: "e1", name: "api-gateway", elementType: "SERVICE_CONTAINER", parentId: null, properties: {}, evidence: [] },
      { id: "e2", name: "auth-service", elementType: "SERVICE_CONTAINER", parentId: null, properties: {}, evidence: [] },
      { id: "e3", name: "order-service", elementType: "SERVICE_CONTAINER", parentId: null, properties: {}, evidence: [] },
    ],
    edges: [],
  };
  const adapted = adaptAuditLensToModel(m1Lens, hyperMeshModel);
  const c3Chip = adapted.quickChips.find((c) => c.targetView === "COMPONENT");
  assert.ok(c3Chip);
  assert.equal(c3Chip.targetServiceName, "auth-service");
  assert.match(c3Chip.labelVi, /auth-service/);

  // 3. UML Package cell uses UTF-8 guillemets instead of raw &laquo; HTML entities
  const pkgXml = formatPackageCellValue({
    id: "pkg-1",
    qualifiedName: "com.mavis.orders",
    memberNames: ["OrderService"],
  });
  assert.ok(pkgXml.includes("«package»"));
  assert.ok(!pkgXml.includes("&laquo;"));

  // 4. Student-redacted Smart Snapshot HUD derives affected services from live failing edges
  const plan = buildSmartSnapshotPlan(
    {
      sessionId: "sess-1",
      executionStatus: "RUNNING",
      services: ["api-gateway", "order-service", "payment-service"],
      exerciseCriteria: {
        exerciseType: "CHANGE_IMPACT",
        targetChangeAction: { action: "PAUSE", service: "payment-service" },
      },
      exerciseEvaluation: null,
      actions: [
        {
          id: "act-1",
          action: "PAUSE",
          service: "payment-service",
          status: "CONFIRMED",
          requestedAt: "2026-11-26T16:00:00Z",
        },
      ],
      prediction: { predictedServices: ["order-service", "api-gateway"] },
      telemetry: {
        observedAt: "2026-11-26T16:01:00Z",
        probe: { errorRatePercent: 100, p95Ms: 2280 },
        services: [],
        spans: [],
        logs: [],
        serviceGraph: [
          { client: "api-gateway", server: "order-service", requestCount: 5, errorCount: 5, errorRatePercent: 100, p95LatencyMs: 2280 },
          { client: "order-service", server: "payment-service", requestCount: 5, errorCount: 5, errorRatePercent: 100, p95LatencyMs: 2200 },
        ],
      },
    },
    { locale: "vi" },
  );
  const impactStat = plan.stats.find((s) => s.label === "Ảnh hưởng thực tế");
  assert.ok(impactStat);
  assert.ok(!impactStat.value.includes("Chưa lan lỗi"));
  assert.match(impactStat.value, /order-service|api-gateway/);

  // 5. Watermark strips empty () even when student has no numeric MSSV code
  const wmNoCode = formatSnapshotWatermark({
    studentName: "Nguyễn Văn Audit ()",
    studentEmail: "sv.audit@mavis.edu.vn",
    snapshotIndex: 1,
  });
  assert.ok(!wmNoCode.left.includes("()"));
});

test("Studio Deep-Test Wave Fixes: anti-spoiler Outage Recovery, 120s finish timeout, per-Lab author topology, Smart Snapshot liveDownService & graph RPS, and 0 dark: bleed", () => {
  const { buildStudentExerciseInstructions, computeStudioPanelZoom, extractRepoEndpointOptions } = require("../src/features/runtime/studio-authoring-helpers.ts");
  const { buildSmartSnapshotPlan } = require("../src/features/runtime/studio-smart-snapshot.ts");

  // 1. Outage Recovery (CIRCUIT_BREAKER) generated instructions never spoil stoppedServices
  const cbVi = buildStudentExerciseInstructions({
    exerciseType: "CIRCUIT_BREAKER",
    stoppedServices: ["inventory-service"],
    targetAction: { action: "START", service: "inventory-service" },
    maxErrorRatePercent: 0,
    locale: "vi",
  });
  const cbEn = buildStudentExerciseInstructions({
    exerciseType: "CIRCUIT_BREAKER",
    stoppedServices: ["inventory-service"],
    targetAction: { action: "START", service: "inventory-service" },
    maxErrorRatePercent: 0,
    locale: "en",
  });
  assert.ok(!cbVi.includes("inventory-service"), "VI CIRCUIT_BREAKER instructions must not leak stopped service");
  assert.ok(!cbEn.includes("inventory-service"), "EN CIRCUIT_BREAKER instructions must not leak stopped service");

  // 2. Smart Snapshot detects live 0x service in student-redacted CIRCUIT_BREAKER & uses serviceGraph RPS on SCALE_UNDER_LOAD
  const cbSnap = buildSmartSnapshotPlan(
    {
      sessionId: "sess-cb",
      executionStatus: "RUNNING",
      services: ["api-gateway", "order-service", "inventory-service"],
      exerciseCriteria: { exerciseType: "CIRCUIT_BREAKER" },
      exerciseEvaluation: null,
      actions: [],
      topology: {
        version: 1,
        blocks: [
          { service: "api-gateway", label: "Gateway", canScale: false, initiallyStopped: false },
          { service: "order-service", label: "Orders", canScale: true, initiallyStopped: false },
          { service: "inventory-service", label: "Inventory", canScale: false, initiallyStopped: false },
        ],
        connections: [],
      },
      telemetry: {
        observedAt: "2026-11-26T18:00:00Z",
        probe: { rps: 1, p95Ms: 120, errorRatePercent: 100 },
        services: [
          { service: "api-gateway", replicas: 1, runningReplicas: 1 },
          { service: "order-service", replicas: 1, runningReplicas: 1 },
          { service: "inventory-service", replicas: 1, runningReplicas: 0 },
        ],
        spans: [],
        logs: [],
        serviceGraph: [{ client: "order-service", server: "inventory-service", requestCount: 5, errorCount: 5, errorRatePercent: 100, p95LatencyMs: 120 }],
      },
    },
    { locale: "vi", selectedService: "api-gateway" },
  );
  assert.equal(cbSnap.primaryService, "inventory-service");
  assert.match(cbSnap.stats[0].value, /inventory-service · DOWN \(×0\)/);

  const scaleSnap = buildSmartSnapshotPlan(
    {
      sessionId: "sess-scale",
      executionStatus: "RUNNING",
      services: ["api-gateway", "order-service"],
      exerciseCriteria: { exerciseType: "SCALE_UNDER_LOAD" },
      exerciseEvaluation: null,
      actions: [
        { id: "a1", action: "SET_LOAD", service: "api-gateway", targetRps: 30, status: "CONFIRMED", requestedAt: "2026-11-26T18:01:00Z" },
        { id: "a2", action: "SCALE", service: "order-service", replicas: 2, status: "CONFIRMED", requestedAt: "2026-11-26T18:01:10Z", result: { replicasBefore: 1, replicasAfter: 2 } },
      ],
      telemetry: {
        observedAt: "2026-11-26T18:01:20Z",
        probe: { rps: 1, targetRps: 30, p95Ms: 42, errorRatePercent: 0 },
        services: [{ service: "order-service", replicas: 2, runningReplicas: 2 }],
        spans: [],
        logs: [],
        serviceGraph: [{ client: "api-gateway", server: "order-service", rps: 28.4, requestCount: 56, errorCount: 0, errorRatePercent: 0, p95LatencyMs: 42 }],
      },
    },
    { locale: "vi" },
  );
  const rpsStat = scaleSnap.stats.find((s) => s.label === "Lưu lượng (RPS)");
  assert.ok(rpsStat && rpsStat.value.includes("28.4 req/s"));

  // 3. BackendAdapter gives studioFinish / studioAction / stopRuntime 120s timeout
  const adapterSrc = fs.readFileSync(
    path.join(__dirname, "../src/lib/api/backend-adapter.ts"),
    "utf8",
  );
  for (const op of ["studioFinish", "studioAction", "studioPrediction", "stopRuntime"]) {
    assert.ok(adapterSrc.includes(`"${op}"`), `BackendAdapter 120s timeout list missing ${op}`);
  }

  // 4. StandaloneStudioLive overlays per-Lab stoppedServices on previewTopology & removes unsolicited auto-boot
  const standaloneSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  assert.ok(standaloneSrc.includes("exercise.data.initialState.stoppedServices"));
  assert.ok(!standaloneSrc.includes("autoStartedRef"));
  assert.ok(standaloneSrc.includes("poll: false"));

  // 5. LiveStudioWorkbench exposes all 4 themes, clamps drag above bottom dock, and has zero dark: utility classes
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  assert.ok(workbenchSrc.includes("{STUDIO_STYLE_LIST.map((id) => {"));
  assert.ok(workbenchSrc.includes("bottomReserved"));
  assert.ok(!workbenchSrc.includes("dark:"), "live-studio-workbench.tsx must use isLight instead of global dark: classes");

  // 6. Submission StudioEvidence reads finalExerciseEvaluation first
  const subEvSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/submissions/studio-evidence.tsx"),
    "utf8",
  );
  assert.ok(subEvSrc.includes("evidence.data.studioEvidence.finalExerciseEvaluation"));
});


test("E2E #03 Studio HUD: shifts 3D camera controls clear of left tool rail and counts all stage services", () => {
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  assert.match(obsSrc, /data-tour="studio-3d-controls-group"\s+className="pointer-events-none absolute bottom-\[72px\] left-\[76px\] z-20/);
  assert.match(workbenchSrc, /const stageBlocks = \[/);
  assert.match(workbenchSrc, /1\. Target Service/);
});

test("Accreditation Studio guards: gates pre-prediction Docker actions, omits phantom lab quiz when Module Quiz exists, and excludes prescribed target from prediction chips", () => {
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const panelSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-exercise-panel.tsx"),
    "utf8",
  );
  const stepsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/courses/module-steps.ts"),
    "utf8",
  );
  assert.ok(workbenchSrc.includes('disabled={!canLiveAct || busy || needsPrediction || isOutsideImpactScope || selPhase !== "running" || !isAllowed("PAUSE")}'));
  assert.ok(panelSrc.includes(".filter((svc) => !prescribedTargetSet.has(svc))"));
  assert.ok(!stepsSrc.includes("lab-quiz:"));
});

test("Studio Improvement Wave IMP-01..IMP-13: preserves multi-item config, exposes 1 RPS return + static requiredTraceEdge, shows CPU bar on throttled 3D blocks, and keeps revision snapshot fill", () => {
  const standaloneSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const threeStageSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  const terminalSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-terminal-console.tsx"),
    "utf8",
  );
  const subV2Src = fs.readFileSync(
    path.join(__dirname, "../src/features/courses/lab-submission-v2.tsx"),
    "utf8",
  );
  const pickerSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/assignments/source-picker.tsx"),
    "utf8",
  );

  // IMP-01: multi-item baselineRequests preserved & minReplicas guarded against stopped 0x services
  assert.ok(standaloneSrc.includes("const trailingBaseline = cur?.baselineRequests?.slice(1) ?? [];"));
  assert.ok(standaloneSrc.includes("!stoppedSet.has(patch.replicaService)"));

  // IMP-02: HyperMesh tagged as Docker Studio Live + GitHub sourceType formatted cleanly
  assert.ok(pickerSrc.includes('stack: "Java 21 · Docker Studio Live"'));
  assert.ok(pickerSrc.includes('source.sourceType === "GITHUB_COMMIT"'));

  // IMP-03: 1 RPS default + [1, 5, 15, 30, 50] return-to-baseline controls
  assert.ok(workbenchSrc.includes("data.telemetry?.probe?.targetRps ?? 1"));

  // IMP-04: 2D static edge click remains interactive
  assert.ok(obsSrc.includes("const isInteractiveStaticEdge = Boolean(onSelectEdge || (configuredEdges && onDisconnect));"));

  // IMP-05: snapshot notes fill stays available during v2 revision (even when prior answer text is prefilled)
  assert.ok(subV2Src.includes("{studio && capturedSnapshots && capturedSnapshots.length > 0 && ("));
  assert.ok(!subV2Src.includes("capturedSnapshots.length > 0 && !answer.trim()"));

  // IMP-06: clicking trace row auto-scrolls Traces container to TraceWaterfallPanel at top
  assert.ok(terminalSrc.includes("tracesScrollRef.current?.scrollTo({ top: 0, behavior: \"smooth\" })"));

  // IMP-07 & IMP-08: 3D top-plate switches to CPU strip under cgroup throttle (surviving SET_LOAD) + header shows pod count when scaled
  assert.ok(threeStageSrc.includes('ctx.fillText(isCpuThrottled ? "CPU" : "RAM", 22, 144);'));
  assert.ok(obsSrc.includes('a.action === "THROTTLE_CPU" || a.action === "STOP" || a.action === "START"'));
  assert.ok(workbenchSrc.includes("totalRunningReplicas > services.length"));
  assert.ok(workbenchSrc.includes("step1RememberedService"));

  // IMP-11 & IMP-13: unified Run Docker label, visible Back label, non-truncated failing edges
  assert.ok(workbenchSrc.includes('{t("Run Docker", "Chạy Docker")}'));
  assert.ok(standaloneSrc.includes('{isAuthorMode ? t("Back", "Quay lại") : t("Back to course", "Quay lại khóa học")}'));
  assert.ok(workbenchSrc.includes('<span className="min-w-0 break-all font-semibold">'));
});

test("Branch 4 hardening: studio-recording stop() is idempotent with stream cleanup and SSE uses bounded exponential backoff", () => {
  const recordingSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-recording.ts"),
    "utf8",
  );
  const sessionHookSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/use-studio-session.ts"),
    "utf8",
  );

  assert.match(recordingSrc, /let stopPromise:\s*Promise<StudioVideoRecordingResult>\s*\|\s*null\s*=\s*null;/);
  assert.match(recordingSrc, /if \(stopPromise\) return stopPromise;/);
  assert.match(recordingSrc, /recorder\.start\(500\)/);
  assert.match(recordingSrc, /stream\.getTracks\(\)\.forEach\(\(track\) => track\.stop\(\)\)/);

  assert.match(sessionHookSrc, /const MAX_SSE_RETRIES = 8;/);
  assert.match(sessionHookSrc, /sseRetryAttemptRef\.current < MAX_SSE_RETRIES/);
  assert.match(sessionHookSrc, /Math\.min\(30_000,\s*3_000 \* 2 \*\* sseRetryAttemptRef\.current\)/);
  assert.match(sessionHookSrc, /document\.addEventListener\("visibilitychange",\s*onVisibilityResume\)/);
});

test("Unified Composable Level Editor (Easy -> Hard Exam): blind SRE prompt redacts culprits, exposes 3D fault painter, rules/difficulty, composable criteria, and student action budget", () => {
  const { buildStudentExerciseInstructions, computeStudioPanelZoom, extractRepoEndpointOptions } = require("../src/features/runtime/studio-authoring-helpers.ts");

  const blindVi = buildStudentExerciseInstructions({
    exerciseType: "CUSTOM",
    blindMode: true,
    predictionRequired: true,
    predictionMode: "ROOT_CAUSE",
    stoppedServices: ["fraud-service"],
    initialCpuLimits: { "pricing-service": 25 },
    initialLoadRps: 15,
    maxActions: 4,
    maxErrorRatePercent: 0,
    maxP95Ms: 1500,
    locale: "vi",
  });
  assert.ok(!blindVi.includes("fraud-service"), "Blind prompt must NEVER leak stopped culprit name");
  assert.ok(!blindVi.includes("pricing-service"), "Blind prompt must NEVER leak throttled culprit name");
  assert.ok(blindVi.includes("15 RPS") && blindVi.includes("4 lượt") && blindVi.includes("Khóa chẩn đoán"));

  const blindEn = buildStudentExerciseInstructions({
    exerciseType: "CUSTOM",
    blindMode: true,
    predictionRequired: true,
    predictionMode: "ROOT_CAUSE",
    stoppedServices: ["fraud-service"],
    initialCpuLimits: { "pricing-service": 25 },
    initialLoadRps: 20,
    maxActions: 3,
    maxErrorRatePercent: 0,
    maxP95Ms: 1200,
    locale: "en",
  });
  assert.ok(!blindEn.includes("fraud-service") && !blindEn.includes("pricing-service"));
  assert.ok(blindEn.includes("20 RPS") && blindEn.includes("3 Docker actions") && blindEn.includes("Lock Diagnosis"));

  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const panelSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-exercise-panel.tsx"),
    "utf8",
  );
  const apiErrorSrc = fs.readFileSync(
    path.join(__dirname, "../src/lib/errors/api-error.ts"),
    "utf8",
  );

  assert.ok(workbenchSrc.includes('data-testid="author-exam-preset-btn"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-3d-fault-painter"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-initial-load-rps"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-difficulty-rules"'));
  assert.ok(!workbenchSrc.includes('data-testid="studio-composable-rules"'), "Cluttered 6-rule DSL must be removed from Authoring UI");
  assert.ok(workbenchSrc.includes('data-testid="studio-action-budget-pill"'));
  assert.ok(workbenchSrc.includes("const canLiveAct = sessionLiveActive && !actionBudgetExhausted;"));
  assert.ok(panelSrc.includes('t("Root Cause Diagnosis", "Chẩn đoán nguyên nhân gốc")'));
  assert.ok(apiErrorSrc.includes("STUDIO_ACTION_BUDGET_EXCEEDED"));
});

test("STRESS-W6-02: studioState contract accepts QUEUED elastic payload with maxSlots=0 without 502 ZodError", () => {
  const { validateResponse } = require("../src/lib/api/validate-response.ts");
  const sessionId = "550e8400-e29b-41d4-a716-446655440000";
  const parsed = validateResponse("studioState", { sessionId }, {
    sessionId,
    interactive: true,
    services: ["orders", "payment"],
    finishRequested: false,
    executionStatus: "QUEUED",
    queuePosition: 1,
    activeSlots: 3,
    maxSlots: 0,
    cleanupStatus: "NOT_APPLICABLE",
    actions: [],
  });
  assert.equal(parsed.executionStatus, "QUEUED");
  assert.equal(parsed.queuePosition, 1);
  assert.equal(parsed.activeSlots, 3);
  assert.equal(parsed.maxSlots, 0);
});

test("Offline/502 recovery: resolvePollInterval keeps retrying transient errors and useStudioSession reconnects on online event", () => {
  const originalLoad = Module._load;
  let resolvePollInterval;
  let ApiError;
  try {
    Module._load = function (id, ...args) {
      if (
        id === "@tanstack/react-query" ||
        id === "sonner" ||
        id.endsWith("read-cache") ||
        id.endsWith("app-context") ||
        id.endsWith("permissions") ||
        id.endsWith("cache-policy")
      ) {
        return {};
      }
      return originalLoad.call(this, id, ...args);
    };
    ({ resolvePollInterval } = require("../src/hooks/use-api.ts"));
    ({ ApiError } = require("../src/lib/errors/api-error.ts"));
  } finally {
    Module._load = originalLoad;
  }

  // Initial boot transient 502 / offline error must NOT permanently freeze polling
  assert.equal(resolvePollInterval(undefined, new ApiError("server", 502)), 5000);
  assert.equal(resolvePollInterval(undefined, new ApiError("network")), 5000);
  // Active session mid-flight network drop keeps polling with 5s backoff
  assert.equal(resolvePollInterval({ executionStatus: "RUNNING" }, new ApiError("network")), 5000);
  assert.equal(resolvePollInterval({ executionStatus: "QUEUED" }, new ApiError("server", 502)), 5000);
  // Permanent auth/not-found errors or sealed sessions stop polling cleanly
  assert.equal(resolvePollInterval(undefined, new ApiError("unauthorized", 401)), false);
  assert.equal(resolvePollInterval(undefined, new ApiError("forbidden", 403)), false);
  assert.equal(resolvePollInterval(undefined, new ApiError("not-found", 404)), false);
  assert.equal(
    resolvePollInterval(
      { executionStatus: "COMPLETED", interactive: true, receiptDigest: "sha256:abc" },
      new ApiError("network"),
    ),
    false,
  );

  const sessionSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/use-studio-session.ts"),
    "utf8",
  );
  assert.ok(sessionSrc.includes('window.addEventListener("offline", onOffline)'));
  assert.ok(sessionSrc.includes('window.addEventListener("online", onOnline)'));
  assert.ok(sessionSrc.includes('window.addEventListener("online", onNetworkOnline)'));
  assert.ok(sessionSrc.includes("navigator.onLine === false"));
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  assert.ok(workbenchSrc.includes("(state.isError || studio.browserOffline)"));
});

test("Standardized 4 Studio exercise forms: zero duplicate fault painter or p95 rows, pre-throttled CPU & blind 3D diagnosis mask", () => {
  const { buildStudentExerciseInstructions, computeStudioPanelZoom, extractRepoEndpointOptions } = require("../src/features/runtime/studio-authoring-helpers.ts");

  // Outage Recovery with blind Root Cause asks student to inspect Logs/Traces & Lock Diagnosis without spoiling service name
  const recBlindVi = buildStudentExerciseInstructions({
    exerciseType: "CIRCUIT_BREAKER",
    stoppedServices: ["pricing-service"],
    predictionRequired: true,
    predictionMode: "ROOT_CAUSE",
    blindMode: true,
    maxErrorRatePercent: 0,
    locale: "vi",
  });
  assert.ok(!recBlindVi.includes("pricing-service"), "Blind Outage Recovery must not leak stopped service name");
  assert.ok(recBlindVi.includes("Khóa chẩn đoán"), "Blind Outage Recovery must prompt Lock Diagnosis first");

  // CPU Degradation with pre-injected cpuLimits hides throttled culprit & guides p95 remediation
  const cpuBlindEn = buildStudentExerciseInstructions({
    exerciseType: "CONFIG_REGRESSION",
    initialCpuLimits: { "pricing-service": 25 },
    initialLoadRps: 15,
    predictionRequired: true,
    predictionMode: "ROOT_CAUSE",
    blindMode: true,
    maxErrorRatePercent: 0,
    maxP95Ms: 1500,
    locale: "en",
  });
  assert.ok(!cpuBlindEn.includes("pricing-service"), "Pre-throttled CPU Degradation must not leak culprit service");
  assert.ok(cpuBlindEn.includes("Lock Diagnosis") && cpuBlindEn.includes("1500 ms"));

  // Scale-Out reflects pre-configured 15 RPS boot load
  const scaleEn = buildStudentExerciseInstructions({
    exerciseType: "SCALE_UNDER_LOAD",
    initialLoadRps: 15,
    minReplicas: [{ service: "order-service", count: 2 }],
    maxErrorRatePercent: 5,
    locale: "en",
  });
  assert.ok(scaleEn.includes("15 RPS") && scaleEn.includes("order-service"));

  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const standaloneSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  const threeStageSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );

  // Fault painter is strictly scoped to Compound/Custom (activeGoalId === null)
  assert.ok(workbenchSrc.includes("{activeGoalId === null ? ("));
  // Real student Blind 3D diagnosis mask hides 0x/CPU spoilers on canvasData and auto-opens Logs
  assert.ok(workbenchSrc.includes("const isBlindDiagnosisActive = Boolean("));
  assert.ok(workbenchSrc.includes("data={canvasData}"));
  assert.ok(!workbenchSrc.includes('"toggle-blind-mode"'), "Manual Blind Mode toggle must be removed — planted faults always hide on 3D automatically");
  assert.ok(workbenchSrc.includes('data-testid="studio-auto-rule-notice"'));
  assert.ok(workbenchSrc.includes("const autoBlindMode ="));
  assert.ok(workbenchSrc.includes("const isGatewayService ="));
  assert.ok(standaloneSrc.includes("exerciseType: \"CONFIG_REGRESSION\""));

  // Strict Docker-OFF Authoring + Zero-Contradiction State Machine + 3D Blueprint Visual Cues
  assert.ok(standaloneSrc.includes('if (isAuthorMode) return "";'), "Author mode must stay strictly Docker-OFF (never bind live session)");
  assert.ok(standaloneSrc.includes("onStartSession={isAuthorMode ? undefined : () => {"), "Author mode must not render Docker start CTA");
  assert.ok(!workbenchSrc.includes('data-testid="author-design-docker-off-pill"'), "Static read-only Docker-OFF legend bar must be omitted in Author mode");
  assert.ok(workbenchSrc.includes("{showLiveSessionControls && bottomCollapsed && ("), "Bottom command dock stays hidden in Author Design mode");
  assert.ok(!workbenchSrc.includes("Thao tác thử trực tiếp trên Docker"), "Live Docker test buttons must not mix into Authoring Step 2");
  assert.ok(!workbenchSrc.includes('data-testid="hard-impact-setup"'), "Compound mode must NOT mix Change Impact PAUSE/STOP with initial 0x faults");
  assert.ok(!workbenchSrc.includes('data-testid="studio-technical-options"'), "Technical 7-button clutter must be removed from Authoring UI");
  assert.ok(workbenchSrc.includes('data-testid="hard-scale-service-select"'));
  assert.ok(workbenchSrc.includes("disabled={isDown}"), "Stopped 0x services must be disabled inside Compound Scale dropdown");
  assert.ok(standaloneSrc.includes("currentMinReplicas.filter((item) => item.service !== service)"), "Stopping a service at 0x must clear any Scale target on that service");
  assert.ok(standaloneSrc.includes("initialStoppedServices.filter((s) => s !== service)"), "Setting a Scale target must clear any 0x Stopped fault on that service");
  assert.ok(standaloneSrc.includes("const appBlocks = previewTopology.blocks.filter((b) => !isHiddenInfra(b.service));"), "Read-only DB/cache/broker infra containers must be hidden from 3D Studio Blueprint");
  assert.ok(obsSrc.includes("authorCpuLimits?: Readonly<Record<string, number>>"));
  assert.ok(obsSrc.includes("authorScaleTarget?: { service: string; count: number } | null"));
  assert.ok(obsSrc.includes("badgeOverride"));
  assert.ok(threeStageSrc.includes("badgeOverride?: string | null | undefined"));
  assert.ok(threeStageSrc.includes('n.badgeOverride ?? ""'));

  // Strict per-goal scoping: Change Impact Reverse BFS only when activeGoalId === "change-impact"
  assert.ok(workbenchSrc.includes('const showImpactBlast = activeGoalId === "change-impact";'));
  assert.ok(workbenchSrc.includes('{(activeGoalId === "scale" || activeGoalId === "cpu" || activeGoalId === null) && ('));
  assert.ok(workbenchSrc.includes('activeGoalId !== "scale" && hasPlantedFault'));
  assert.ok(workbenchSrc.includes('{isAllowed("SCALE") && ('));
  assert.ok(workbenchSrc.includes('{isAllowed("THROTTLE_CPU") && ('));
  assert.ok(workbenchSrc.includes('{isAllowed("SET_LOAD") && ('));
  assert.ok(standaloneSrc.includes('allowedActions: ["START"],'));

  // Fault/failure routes like /failed-order must be excluded so healthy endpoints (/orders) are auto-picked
  const opts = extractRepoEndpointOptions({
    detectedEndpoints: [
      { method: "GET", path: "/failed-order", service: "orders" },
      { method: "GET", path: "/orders", service: "orders" },
      { method: "GET", path: "/pay", service: "payment" },
      { method: "GET", path: "/health", service: "orders" },
    ],
  });
  assert.ok(!opts.some((o) => o.path === "/failed-order"), "/failed-order fault endpoint must be filtered out");
  assert.equal(opts[0].path, "/orders");

  // Unified 3-step Visual Builder (1. Goal -> 2. 3D & Rules -> 3. Review & Save + Playtest as Student)
  assert.ok(workbenchSrc.includes('data-testid="studio-builder-stepper"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-step-panel-goal"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-step-panel-canvas"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-step-panel-review"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-step-back-btn"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-step-next-btn"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-mission-back-btn"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-save-exercise-btn"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-save-playtest-btn"'));
  assert.ok(standaloneSrc.includes("onPlaytestAsStudent: async (patch) => {"));
  assert.ok(standaloneSrc.includes("&playtest=fresh"));
  assert.ok(workbenchSrc.includes("missionManuallyEditedRef"));
  assert.ok(workbenchSrc.includes('t("Probe API:", "API tải nền:")'));

  // Proportional floating panel zoom scaling on resize (fits font & UI cleanly when dragged larger)
  assert.equal(computeStudioPanelZoom({ width: 440, height: null, baseWidth: 440, baseHeight: 500 }), 1);
  assert.equal(computeStudioPanelZoom({ width: 300, height: 400, baseWidth: 440, baseHeight: 500 }), 1);
  const zoomedWide = computeStudioPanelZoom({ width: 680, height: 740, baseWidth: 440, baseHeight: 500 });
  assert.ok(zoomedWide >= 1.4 && zoomedWide <= 1.6, `Expected 680x740 zoom in [1.4, 1.6], got ${zoomedWide}`);
  assert.ok(680 / zoomedWide >= 340, "Effective inner width must stay >= minContentWidth");
  const zoomedTallOnly = computeStudioPanelZoom({ width: 440, height: 760, baseWidth: 440, baseHeight: 500 });
  assert.ok(zoomedTallOnly > 1.15 && 440 / zoomedTallOnly >= 340);
  assert.ok(workbenchSrc.includes('data-testid="studio-inspector-zoom-root"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-mission-zoom-root"'));

  // Auto-apply target service on pick, single multi-select endpoint dropdown, clean Compound mode
  assert.ok(workbenchSrc.includes("const applyGoalTargetService = (nextSvc: string) => {"));
  assert.ok(workbenchSrc.includes("if (picked) applyGoalTargetService(picked);"));
  assert.ok(workbenchSrc.includes('data-testid="impact-fault-action-hint"'));
  assert.ok(!workbenchSrc.includes("Multi-endpoint mix ("), "Redundant multi-endpoint chip row must be removed");
  assert.ok(workbenchSrc.includes('data-testid="studio-endpoint-multiselect-menu"'));
  assert.ok(workbenchSrc.includes('aria-multiselectable="true"'));
  assert.ok(!workbenchSrc.includes('t("Boot load (RPS)"'), "Duplicate Boot load row in Scale-Out Step 2 must be removed");
  assert.ok(!workbenchSrc.includes('t("Require student prediction first"'), "Duplicate prediction checkbox in Change Impact Step 2 must be removed");
  assert.ok(standaloneSrc.includes("const smartDownPaths = pickCoveringPaths(nextStopped);"));
  assert.ok(workbenchSrc.includes('data-testid="hard-scale-setup"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-actions-busy-hint"'));
  assert.ok(standaloneSrc.includes('const isCustomMode = exercise.data?.successCriteria?.exerciseType === "CUSTOM";'));
  const hardVi = buildStudentExerciseInstructions({
    exerciseType: "CUSTOM",
    stoppedServices: ["payment-service"],
    initialCpuLimits: { "catalog-service": 25 },
    minReplicas: [{ service: "order-service", count: 2 }],
    targetAction: { action: "PAUSE", service: "cart-service" },
    initialLoadRps: 15,
    maxActions: 6,
    predictionRequired: true,
    predictionMode: "ROOT_CAUSE",
    blindMode: true,
    maxErrorRatePercent: 0,
    maxP95Ms: 1500,
    locale: "vi",
  });
  assert.match(hardVi, /mở rộng order-service lên >= 2x/);
  assert.match(hardVi, /tạm dừng \(PAUSE\) cart-service/);
  assert.match(hardVi, /6 lượt can thiệp Docker/);

  // Adversarial audit regression guards:
  // 1. CUSTOM with 0 faults + Scale target must NOT lie about a production outage
  const scaleOnlyCustomVi = buildStudentExerciseInstructions({
    exerciseType: "CUSTOM",
    stoppedServices: [],
    initialCpuLimits: {},
    minReplicas: [{ service: "catalog-service", count: 2 }],
    initialLoadRps: 15,
    maxActions: 6,
    predictionRequired: false,
    blindMode: false,
    maxErrorRatePercent: 0,
    maxP95Ms: 1500,
    locale: "vi",
  });
  assert.match(scaleOnlyCustomVi, /Scale-Out.*catalog-service/);
  assert.match(scaleOnlyCustomVi, /6 lượt can thiệp Docker/);
  assert.doesNotMatch(scaleOnlyCustomVi, /sự cố sản xuất|nguyên nhân gốc|Khóa chẩn đoán/);

  // 2. CUSTOM with 0 faults and 0 scale target emits honest exploratory prompt (no fake incident)
  const emptyCustomVi = buildStudentExerciseInstructions({
    exerciseType: "CUSTOM",
    stoppedServices: [],
    initialCpuLimits: {},
    minReplicas: [],
    locale: "vi",
  });
  assert.doesNotMatch(emptyCustomVi, /sự cố sản xuất|nguyên nhân gốc|gỡ giới hạn CPU/);

  // 3. CUSTOM with ONLY 0x outage does not mention fake CPU throttling; ONLY CPU trap does not mention fake stopped service
  const downOnlyCustomVi = buildStudentExerciseInstructions({
    exerciseType: "CUSTOM",
    stoppedServices: ["order-service"],
    initialCpuLimits: {},
    predictionRequired: true,
    predictionMode: "ROOT_CAUSE",
    blindMode: true,
    locale: "vi",
  });
  assert.match(downOnlyCustomVi, /Khởi động lại \(START\) service đang dừng/);
  assert.doesNotMatch(downOnlyCustomVi, /gỡ giới hạn CPU/);
  assert.doesNotMatch(downOnlyCustomVi, /order-service/, "Blind outage prompt must not leak culprit name");

  // 4. Airtight Blind Mode masking (dock, Stats tab, Top HUD, left block library)
  const exercisePanelSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-exercise-panel.tsx"),
    "utf8",
  );
  assert.ok(
    workbenchSrc.includes("{!authoring && !isBlindDiagnosisActive && faultedServices.length > 0 && ("),
    "Bottom floating dock must hide faulted service names during Blind Diagnosis",
  );
  assert.ok(
    workbenchSrc.includes("const downServicesCount = isBlindDiagnosisActive"),
    "Stats tab must mask stopped service count during Blind Diagnosis",
  );
  assert.ok(
    workbenchSrc.includes("isBlindDiagnosisActive ? services.length : totalRunningReplicas"),
    "Top HUD must mask running pod count during Blind Diagnosis",
  );
  assert.ok(
    workbenchSrc.includes("<LiveSandboxParity\n                data={canvasData}") ||
      workbenchSrc.includes("<LiveSandboxParity\r\n                data={canvasData}"),
    "Left block library must receive masked canvasData during Blind Diagnosis",
  );
  assert.ok(
    exercisePanelSrc.includes("isOutageRecovery && !(predictionRequired && !predictionLocked)"),
    "StudioExercisePanel must hide remediation cue until diagnosis is locked",
  );

  // 5. No-op action budget guards (Student cannot waste actions on current CPU quota / current RPS)
  assert.ok(
    workbenchSrc.includes('!isAllowed("THROTTLE_CPU") || isCurrentQuota'),
    "Student CPU buttons must disable current quota to protect action budget",
  );
  assert.ok(
    workbenchSrc.includes('!isAllowed("SET_LOAD") || activeTargetRps === rps'),
    "Student RPS buttons must disable active targetRps to protect action budget",
  );

  // 6. Authoring unsolvable action budget guard, empty exam warning, gateway guard in chips, responsive Student POV return button
  assert.ok(workbenchSrc.includes("const minRequiredActions ="));
  assert.ok(workbenchSrc.includes("const tooLow = cap !== null && cap < minRequiredActions;"));
  assert.ok(workbenchSrc.includes('data-testid="studio-empty-exam-warning"'));
  assert.ok(standaloneSrc.includes("if (!isDown && /(?:^|-)gateway|edge|proxy/i.test(service)) return;"));
  assert.ok(
    standaloneSrc.includes("isCustomMode || isCpuMode ? { ...initialCpuLimits } : {}"),
    "CPU Degradation & Custom modes must support multi-target CPU traps with explicit removable chips",
  );
  assert.ok(standaloneSrc.includes('<span className="2xl:hidden">{t("Author", "Soạn bài")}</span>'));
  assert.ok(
    standaloneSrc.includes("const primaryEntrySvc = endpointOptions.find((ep) => ep.verified && ep.service)?.service;"),
    "Exam preset must scope verifiedPaths to primary entry service to prevent 404 error-rate contamination",
  );
  assert.ok(
    obsSrc.includes('typeof live?.cpuQuotaPercent === "number"'),
    "Live 3D nodes must reflect telemetry cpuQuotaPercent (amber glow + CPU XX% badge) after diagnosis unlock",
  );

  // 7. Smart context-aware auto-mission generation (route/domain, dynamic fault counts, budget across modes) + live Step 2->3 auto-sync
  const oneDownVi = buildStudentExerciseInstructions({
    exerciseType: "CUSTOM",
    stoppedServices: ["order-service"],
    baselinePaths: ["/api/v1/checkout/live-flow"],
    initialLoadRps: 15,
    predictionRequired: true,
    predictionMode: "ROOT_CAUSE",
    blindMode: true,
    maxActions: 4,
    maxErrorRatePercent: 0,
    locale: "vi",
  });
  const twoDownOneCpuVi = buildStudentExerciseInstructions({
    exerciseType: "CUSTOM",
    stoppedServices: ["order-service", "payment-service"],
    initialCpuLimits: { "pricing-service": 25 },
    minReplicas: [{ service: "catalog-service", count: 2 }],
    baselinePaths: ["/api/v1/checkout/live-flow", "/api/v1/storefront/live-flow"],
    initialLoadRps: 30,
    predictionRequired: true,
    predictionMode: "ROOT_CAUSE",
    blindMode: true,
    maxActions: 6,
    maxErrorRatePercent: 0,
    maxP95Ms: 1500,
    locale: "vi",
  });
  assert.match(oneDownVi, /1 service đang ngừng hoạt động/);
  assert.match(oneDownVi, /GET \/api\/v1\/checkout\/live-flow \(luồng đặt hàng & thanh toán\)/);
  assert.doesNotMatch(oneDownVi, /order-service/);

  assert.match(twoDownOneCpuVi, /3 sự cố \(2 service đang dừng 0x.*1 service bị nghẽn CPU/);
  assert.match(twoDownOneCpuVi, /đủ 3 service nguyên nhân gốc/);
  assert.match(twoDownOneCpuVi, /đầy đủ 2 service đang dừng/);
  assert.match(twoDownOneCpuVi, /mở rộng catalog-service lên >= 2x/);
  assert.match(twoDownOneCpuVi, /GET \/api\/v1\/checkout\/live-flow, GET \/api\/v1\/storefront\/live-flow/);
  assert.match(twoDownOneCpuVi, /30 RPS/);
  assert.match(twoDownOneCpuVi, /6 lượt can thiệp Docker \(chỉnh tải RPS miễn phí\)/);
  assert.doesNotMatch(twoDownOneCpuVi, /order-service|payment-service|pricing-service/, "Must never leak culprit names");

  const multiRecoveryVi = buildStudentExerciseInstructions({
    exerciseType: "CIRCUIT_BREAKER",
    stoppedServices: ["payment-service", "fraud-service"],
    baselinePaths: ["/orders"],
    predictionRequired: true,
    predictionMode: "ROOT_CAUSE",
    blindMode: true,
    maxActions: 3,
    maxErrorRatePercent: 0,
    locale: "vi",
  });
  assert.match(multiRecoveryVi, /2 service dừng 0x/);
  assert.match(multiRecoveryVi, /GET \/orders/);
  assert.match(multiRecoveryVi, /3 lượt can thiệp Docker/);
  assert.doesNotMatch(multiRecoveryVi, /payment-service|fraud-service/);

  // Cluster Scale Quota (maxExtraReplicas) + Free SET_LOAD regression checks
  const quotaScaleVi = buildStudentExerciseInstructions({
    exerciseType: "SCALE_UNDER_LOAD",
    minReplicas: [{ service: "catalog-service", count: 2 }],
    initialLoadRps: 15,
    maxActions: 4,
    maxExtraReplicas: 2,
    maxErrorRatePercent: 5,
    locale: "vi",
  });
  assert.match(quotaScaleVi, /kho mở rộng tối đa \+2 pod/i);
  const quotaZeroEn = buildStudentExerciseInstructions({
    exerciseType: "CONFIG_REGRESSION",
    initialCpuLimits: { "pricing-service": 25 },
    maxActions: 3,
    maxExtraReplicas: 0,
    locale: "en",
  });
  assert.match(quotaZeroEn, /\+0 extra pod quota/);

  const { validateResponse } = require("../src/lib/api/validate-response.ts");
  const { backendErrorCode } = require("../src/lib/errors/api-error.ts");
  assert.equal(
    backendErrorCode(
      "runtime-sessions/550e8400-e29b-41d4-a716-446655440001/studio/actions",
      409,
      "Cluster resource quota exceeded (+2/+1 extra pods). Scale another service down to 1x first.",
    ),
    "STUDIO_RESOURCE_QUOTA_EXCEEDED",
  );
  const quotaSessionId = "550e8400-e29b-41d4-a716-446655440001";
  const parsedQuotaState = validateResponse("studioState", { sessionId: quotaSessionId }, {
    sessionId: quotaSessionId,
    interactive: true,
    services: ["orders", "payment"],
    finishRequested: false,
    executionStatus: "RUNNING",
    cleanupStatus: "PENDING",
    actions: [],
    actionsUsed: 1,
    maxActions: 4,
    extraPodsUsed: 1,
    maxExtraReplicas: 2,
  });
  assert.equal(parsedQuotaState.extraPodsUsed, 1);
  assert.equal(parsedQuotaState.maxExtraReplicas, 2);
  assert.ok(workbenchSrc.includes('data-testid="studio-max-extra-replicas"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-scale-quota-resources"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-sync-recommended-rps-btn"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-custom-max-actions-input"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-custom-quota-input"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-resource-quota-pill"'));
  const {
    computeRecommendedScaleLoadRps,
    formatScaleQuotaResources,
  } = require("../src/features/runtime/studio-authoring-helpers.ts");
  assert.equal(computeRecommendedScaleLoadRps([{ service: "payment", count: 2 }]), 15);
  assert.equal(
    computeRecommendedScaleLoadRps([
      { service: "payment", count: 2 },
      { service: "auth", count: 2 },
    ]),
    30,
  );
  assert.equal(computeRecommendedScaleLoadRps([{ service: "payment", count: 3 }]), 30);
  assert.equal(
    computeRecommendedScaleLoadRps([
      { service: "payment", count: 3 },
      { service: "auth", count: 2 },
    ]),
    50,
  );
  assert.equal(formatScaleQuotaResources(2, 0.5, 512), "1.0 vCPU · 1 GB RAM");
  assert.equal(formatScaleQuotaResources(1, 0.5, 512), "0.5 vCPU · 512 MB RAM");
  assert.equal(formatScaleQuotaResources(2, 0.5), "1.0 vCPU");
  assert.ok(workbenchSrc.includes('a.action !== "SET_LOAD"'));
  assert.ok(workbenchSrc.includes('disabled={!sessionLiveActive || busy || needsPrediction || !isAllowed("SET_LOAD")'));

  assert.ok(workbenchSrc.includes("const setupSyncFingerprint ="));
  assert.ok(workbenchSrc.includes('data-testid="studio-mission-sync-badge"'));
  assert.ok(workbenchSrc.includes('data-testid="undo-auto-mission-btn"'));
  assert.ok(standaloneSrc.includes("const setupChanged ="));
  assert.ok(standaloneSrc.includes("baselinePaths: nextBaseline.map((item) => item.path)"));
  // Compound Exam (Custom) starts clean with zero pre-forced faults/scale/budget so lecturers build freely
  const examPresetStart = standaloneSrc.indexOf("onApplyExamPreset: () => {");
  const examPresetEnd = standaloneSrc.indexOf("onToggleInitialStopped:", examPresetStart);
  const examPresetSlice = standaloneSrc.slice(examPresetStart, examPresetEnd);
  assert.ok(
    examPresetSlice.includes("stoppedServices: []") &&
      examPresetSlice.includes("cpuLimits: {}") &&
      examPresetSlice.includes("minReplicas: []") &&
      examPresetSlice.includes("maxActions: null"),
    "Compound Exam (Custom) must start clean with zero pre-planted faults or forced scale/budget",
  );
  // All 4 single-goal modes in onSelectGoal must also start clean with zero auto-selected services
  const selectGoalStart = standaloneSrc.indexOf("onSelectGoal: (goalId: StudioGoalId) => {");
  const selectGoalEnd = standaloneSrc.indexOf("onApplyBlockChip:", selectGoalStart);
  assert.ok(selectGoalStart > 0 && selectGoalEnd > selectGoalStart, "onSelectGoal block must exist");
  const selectGoalSlice = standaloneSrc.slice(selectGoalStart, selectGoalEnd);
  assert.ok(
    selectGoalSlice.includes("targetChangeActions: []") &&
      !selectGoalSlice.includes("faultTarget") &&
      !selectGoalSlice.includes("primaryScale"),
    "onSelectGoal must not auto-select default services for any goal mode",
  );
  assert.ok(workbenchSrc.includes('data-testid="studio-custom-cpu-input"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-custom-cpu-apply-btn"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-fault-service-status"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-scale-targets-chips"'));
  assert.ok(workbenchSrc.includes("authorScaleTargets"));
  const multiScaleVi = buildStudentExerciseInstructions({
    exerciseType: "SCALE_UNDER_LOAD",
    minReplicas: [
      { service: "auth-service", count: 2 },
      { service: "catalog-service", count: 3 },
    ],
    initialLoadRps: 30,
    maxExtraReplicas: 4,
    maxErrorRatePercent: 5,
    locale: "vi",
  });
  assert.match(multiScaleVi, /2 service: auth-service \(>= 2x\), catalog-service \(>= 3x\)/);
  // Multi-target Change Impact: Hop 1 Direct vs Hop 2+ Cascading Reverse BFS + hides Change Budget
  const { computeMultiTargetBlastRadius } = require("../src/features/runtime/studio-authoring-helpers.ts");
  const multiBlast = computeMultiTargetBlastRadius(
    ["catalog-service", "payment-service"],
    [
      { from: "api-gateway", to: "order-service" },
      { from: "order-service", to: "cart-service" },
      { from: "order-service", to: "payment-service" },
      { from: "cart-service", to: "catalog-service" },
    ],
  );
  assert.deepEqual(multiBlast.directImpacted, ["cart-service", "order-service"]);
  assert.deepEqual(multiBlast.indirectImpacted, ["api-gateway"]);
  assert.equal(multiBlast.hopByService["order-service"], 1);
  assert.equal(multiBlast.hopByService["api-gateway"], 2);
  const multiImpactVi = buildStudentExerciseInstructions({
    exerciseType: "CHANGE_IMPACT",
    targetActions: [
      { action: "STOP", service: "catalog-service" },
      { action: "PAUSE", service: "payment-service" },
    ],
    baselinePaths: ["/api/v1/checkout/live-flow"],
    predictionRequired: true,
    locale: "vi",
  });
  assert.match(multiImpactVi, /dừng \(STOP\) catalog-service và tạm dừng \(PAUSE\) payment-service/);
  assert.match(multiImpactVi, /Tầng 1.*Tầng 2\+/);
  assert.ok(workbenchSrc.includes('data-testid="studio-impact-targets-chips"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-impact-hop-preview"'));
  assert.ok(workbenchSrc.includes('activeGoalId !== "change-impact"'));
  const panelSrcCheck = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-exercise-panel.tsx"),
    "utf8",
  );
  assert.ok(panelSrcCheck.includes('data-testid="studio-prediction-tier-toggle"'));
  assert.ok(!panelSrcCheck.includes("hopCount < 5"), "Step A Choose Hop must not cap added hops at 5");
  assert.ok(
    panelSrcCheck.includes("data-testid={`studio-remove-hop-${hop}`}") &&
      panelSrcCheck.includes("const removeHop = (hopToRemove: number) => {"),
    "Added hops (Hop 3+) must render a remove × button that cleans up/shifts assigned services",
  );
  assert.ok(workbenchSrc.includes("[10, 25, 50, 100].map((pct) => {"));

  // RPS-proportional traffic packet density & speed (1 RPS vs 5 vs 15 vs 30 vs 50 must differ visibly)
  const { computeTrafficPacketDynamics } = require("../src/features/runtime/studio-three-stage.tsx");
  const d1 = computeTrafficPacketDynamics(1);
  const d5 = computeTrafficPacketDynamics(5);
  const d15 = computeTrafficPacketDynamics(15);
  const d30 = computeTrafficPacketDynamics(30);
  const d50 = computeTrafficPacketDynamics(50);
  assert.ok(d1.packetCount < d5.packetCount && d5.packetCount < d15.packetCount && d15.packetCount < d30.packetCount && d30.packetCount < d50.packetCount);
  assert.ok(d1.speedSec > d5.speedSec && d5.speedSec > d15.speedSec && d15.speedSec > d30.speedSec && d30.speedSec > d50.speedSec);
  // Real Docker only: ZERO fake traffic dots while Docker is OFF in Lecturer Blueprint mode
  assert.ok(!workbenchSrc.includes("authorLoadRps"), "Must never synthesize fake RPS traffic while Docker is OFF");
  assert.ok(
    threeStageSrc.includes("if (edge.rps != null && edge.rps > 0)"),
    "3D traffic orbs must animate ONLY on live Docker-observed edges with real RPS",
  );
  assert.ok(
    threeStageSrc.includes("const prevPhaseByEdge = new Map<string, number>();") &&
      threeStageSrc.includes("prevPhaseByEdge.get(edgeKey)"),
    "3D traffic orbs must preserve live phase per edge across genuine scene rebuilds",
  );
  const terminalConsoleSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-terminal-console.tsx"),
    "utf8",
  );
  assert.ok(
    terminalConsoleSrc.includes('data-testid="studio-logs-bottom-guard"') &&
      terminalConsoleSrc.includes('data-testid="studio-logs-jump-latest"') &&
      !terminalConsoleSrc.includes('data-testid="studio-logs-noise-toggle"') &&
      !terminalConsoleSrc.includes("copyVisibleOutput"),
    "Logs console must omit cluttered wrap/copy/noise buttons and render a fixed bottom guard bar with live-tail",
  );
  const observabilitySrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  assert.ok(
    observabilitySrc.includes("replicasFor(edge.toService) === 0") &&
      observabilitySrc.includes("replicasFor(sg.server) === 0") &&
      observabilitySrc.includes('t("TARGET DOWN (0x)", "ĐÍCH TẮT (0x)")') &&
      observabilitySrc.includes("liveImpactedUpstream.has(name)"),
    "Observed & serviceGraph edges must reconcile live Docker 0x/PAUSED target state and keep impacted upstream nodes highlighted regardless of selection",
  );

  // Change Impact live-E2E bug fixes:
  // 1. Selecting a 2nd service in Change Impact must NOT overwrite existing targetChangeActions
  assert.ok(
    !workbenchSrc.includes('authoring.onApplyBlockChip?.("author-impact-target", nextSvc)'),
    "Picking a service in Change Impact dropdown/3D must only focus it, never overwrite existing targets",
  );
  assert.ok(
    standaloneSrc.includes("targetChangeActions: nextTargets,"),
    "author-impact-target chip must toggle/accumulate inside targetChangeActions instead of replacing",
  );
  // 2. Pin Change Impact exercise panel at top even after prediction lock + unify prescribed action handler
  assert.ok(
    workbenchSrc.includes("const pinExercisePanelTop =") &&
      workbenchSrc.includes("isChangeImpactExercise") &&
      workbenchSrc.includes("isOutageRecoveryExercise") &&
      workbenchSrc.includes("isCpuDegradationExercise"),
    "Change Impact, Outage Recovery, and CPU Degradation panels must stay pinned at top after prediction/diagnosis lock",
  );
  assert.ok(
    workbenchSrc.includes("const handleRunPrescribedChange =") &&
      !workbenchSrc.includes("studio.send(kind, svc, rep, cpu, rps)"),
    "Both StudioExercisePanel mounts must share dispatchCommand-backed handleRunPrescribedChange",
  );
  // 3. EN i18n label must not leak Vietnamese 'Playtest SV'
  assert.ok(
    !workbenchSrc.includes('t("Playtest SV",'),
    "Step 3 EN footer button must not read 'Playtest SV'",
  );

  // Change Impact P0/P1/P2 audit hardening:
  // 1. Paused containers stay amber PAUSED on 3D & 2D (never masked as red 0x STOPPED)
  assert.ok(
    obsSrc.includes('const isPaused = !authorStartsDown && lastLifecycleAction?.action === "PAUSE";') &&
      obsSrc.includes("const isStopped = !isPaused && ((live !== undefined && live.runningReplicas === 0) || authorStartsDown);"),
    "3D node state must evaluate PAUSE before STOPPED so paused containers do not turn red 0x",
  );
  assert.ok(
    obsSrc.includes('const isPaused2D = last2DLifecycle?.action === "PAUSE";'),
    "2D node state must evaluate PAUSE before STOPPED",
  );
  // 2. Finish Studio enforces all required target actions + observation window; out-of-scope manual faults disabled; 0-target Playtest guarded
  assert.ok(
    workbenchSrc.includes("missingImpactTargets.length > 0") &&
      workbenchSrc.includes("remainingObserveSec > 0") &&
      workbenchSrc.includes("const isOutsideImpactScope =") &&
      workbenchSrc.includes('data-testid="studio-impact-empty-warning"'),
    "Workbench must enforce complete Change Impact targets, observation window, target scoping, and non-empty targets on Playtest",
  );
  // 3. Applied prescribed buttons lock after completion and lockPrediction sends structured Hop 1 / Hop 2+ tiers
  assert.ok(
    panelSrcCheck.includes("disabled={done || busy || (predictionRequired && !predictionLocked)}") &&
      panelSrcCheck.includes("directServices: direct") &&
      panelSrcCheck.includes("cascadingServices: indirect"),
    "StudioExercisePanel must disable completed Apply buttons and pass structured Hop 1/2+ tiers",
  );
  // 4. Smart Snapshot multi-target sync excludes ALL target services from liveDerivedAffected
  const { buildSmartSnapshotPlan } = require("../src/features/runtime/studio-smart-snapshot.ts");
  const multiPlan = buildSmartSnapshotPlan(
    {
      executionStatus: "RUNNING",
      services: ["api-gateway", "order-service", "catalog-service", "payment-service"],
      actions: [
        { actionId: "a1", action: "STOP", service: "catalog-service", status: "CONFIRMED" },
        { actionId: "a2", action: "PAUSE", service: "payment-service", status: "CONFIRMED" },
      ],
      exerciseCriteria: {
        exerciseType: "CHANGE_IMPACT",
        targetChangeActions: [
          { action: "STOP", service: "catalog-service" },
          { action: "PAUSE", service: "payment-service" },
        ],
      },
      telemetry: {
        observedAt: "2026-12-05T08:00:00Z",
        services: [
          { service: "catalog-service", replicas: 1, runningReplicas: 0, stats: [], logs: "" },
          { service: "payment-service", replicas: 1, runningReplicas: 0, stats: [], logs: "" },
        ],
        serviceGraph: [
          { client: "order-service", server: "payment-service", rps: 4, errorRatePercent: 100, p95Ms: 2200 },
        ],
        spans: [],
        interactions: [],
      },
    },
    { locale: "en", includeAutoCheck: false },
  );
  const targetStat = multiPlan.stats.find((s) => s.label === "Targets");
  assert.ok(targetStat && targetStat.value.includes("catalog-service (STOPPED)") && targetStat.value.includes("payment-service (PAUSED)"));
  const impactedStat = multiPlan.stats.find((s) => s.label === "Observed Impact");
  assert.ok(impactedStat && impactedStat.value.includes("order-service") && !impactedStat.value.includes("payment-service"));
  // 5. Launchpad & SpeedGrader multi-target + integrity surfaces
  const labStudioSrcCheck = fs.readFileSync(
    path.join(__dirname, "../src/features/assignments/lab-studio-section.tsx"),
    "utf8",
  );
  const evidenceSrcCheck = fs.readFileSync(
    path.join(__dirname, "../src/features/submissions/studio-evidence.tsx"),
    "utf8",
  );
  assert.ok(labStudioSrcCheck.includes("computeMultiTargetBlastRadius(impactTargets, topologyEdges)"));
  assert.ok(
    evidenceSrcCheck.includes('data-testid="studio-attempt-integrity-banner"') &&
      evidenceSrcCheck.includes('data-testid="studio-required-targets-checklist"') &&
      evidenceSrcCheck.includes('data-testid="studio-tier-priority-breakdown"') &&
      evidenceSrcCheck.includes("latestEval.impactDetails"),
    "SpeedGrader StudioSubmissionEvidence must surface attempt integrity, required targets checklist, tier priority, and impactDetails",
  );
});

test("Scale-Out P0+P1 hardening: load floor guard, no 1-click SCALE shortcut, multi-target authoring/snapshot, sky-blue Launchpad, real per-pod CPU, and SpeedGrader summary", () => {
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const standaloneSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  const panelSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-exercise-panel.tsx"),
    "utf8",
  );
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  const labStudioSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/assignments/lab-studio-section.tsx"),
    "utf8",
  );
  const evidenceSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/submissions/studio-evidence.tsx"),
    "utf8",
  );

  // 1. Load floor guard + 0-target Playtest block + multi-scale focus without overwrite
  assert.ok(workbenchSrc.includes('data-testid="studio-load-floor-pill"'));
  assert.ok(workbenchSrc.includes("belowLoadFloor"));
  assert.ok(workbenchSrc.includes('data-testid="studio-scale-empty-warning"'));
  assert.ok(workbenchSrc.includes('(activeGoalId === "scale" && activeScaleTargets.length === 0)'));
  assert.ok(standaloneSrc.includes("initialLoadRps: 30"));
  assert.ok(standaloneSrc.includes("alreadyScaled"));

  // 2. StudioExercisePanel removes 1-click SCALE shortcut & omits duplicate static Scale guide (Mission Card + Probe floor pill already cover it)
  assert.ok(panelSrc.includes("isOutageRecovery || isCpuDegradation || isScaleUnderLoad"));
  assert.ok(panelSrc.includes("(isScaleUnderLoad || isOutageRecovery || isCpuDegradation) &&"));

  // 3. Deployment table shows real per-pod CPU readings instead of hardcoded 50%/pod formula
  assert.ok(obsSrc.includes('t("Per-pod CPU", "CPU từng pod")'));
  assert.ok(!obsSrc.includes("Math.round(100 / row.replicasNow)"));

  // 4. Launchpad separates Scale targets from Impact targets
  assert.ok(
    labStudioSrc.includes('if (exType === "SCALE_UNDER_LOAD" || exType === "CIRCUIT_BREAKER" || exType === "CONFIG_REGRESSION") return []'),
  );

  // 5. SpeedGrader surfaces Scale-Out runtime verification summary & LOAD_RPS i18n
  assert.ok(evidenceSrc.includes('data-testid="studio-scale-runtime-summary"'));
  assert.ok(evidenceSrc.includes("Active load"));

  // 6. Smart Snapshot handles multi-target Scale-Out, multi-pod CPU/RAM aggregation, and anchors pre-scale p95 after SET_LOAD
  const { buildSmartSnapshotPlan } = require("../src/features/runtime/studio-smart-snapshot.ts");
  const multiScaleSnap = buildSmartSnapshotPlan(
    {
      executionStatus: "RUNNING",
      minLoadRps: 30,
      services: ["api-gateway", "order-service", "payment-service"],
      actions: [
        {
          actionId: "a1",
          action: "SET_LOAD",
          service: "api-gateway",
          targetRps: 30,
          status: "CONFIRMED",
          result: { metricsBefore: { p95LatencyMs: 90, errorRatePercent: 0 }, metricsAfter: { p95LatencyMs: 650, errorRatePercent: 10 } },
        },
        {
          actionId: "a2",
          action: "SCALE",
          service: "order-service",
          replicas: 2,
          status: "CONFIRMED",
          result: { replicasBefore: 1, replicasAfter: 2, metricsBefore: { p95LatencyMs: 650 }, metricsAfter: { p95LatencyMs: 240, errorRatePercent: 0 } },
        },
        {
          actionId: "a3",
          action: "SCALE",
          service: "payment-service",
          replicas: 2,
          status: "CONFIRMED",
          result: { replicasBefore: 1, replicasAfter: 2, metricsBefore: { p95LatencyMs: 240 }, metricsAfter: { p95LatencyMs: 140, errorRatePercent: 0 } },
        },
      ],
      exerciseCriteria: {
        exerciseType: "SCALE_UNDER_LOAD",
        minReplicas: [
          { service: "order-service", count: 2 },
          { service: "payment-service", count: 2 },
        ],
      },
      telemetry: {
        observedAt: "2026-12-05T08:10:00Z",
        services: [
          {
            service: "order-service",
            replicas: 2,
            runningReplicas: 2,
            stats: [
              { containerId: "c1", cpu: "32.0%", memory: "120 MiB / 512 MiB", network: "1 MB" },
              { containerId: "c2", cpu: "28.0%", memory: "110 MiB / 512 MiB", network: "1 MB" },
            ],
            logs: "",
          },
          {
            service: "payment-service",
            replicas: 2,
            runningReplicas: 2,
            stats: [
              { containerId: "c3", cpu: "20.0%", memory: "100 MiB / 512 MiB", network: "1 MB" },
              { containerId: "c4", cpu: "18.0%", memory: "95 MiB / 512 MiB", network: "1 MB" },
            ],
            logs: "",
          },
        ],
        probe: { targetRps: 30, rps: 29.4, requests: 30, errors: 0, errorRatePercent: 0, p95Ms: 140 },
        serviceGraph: [],
        spans: [],
        interactions: [],
      },
    },
    { locale: "en", includeAutoCheck: false },
  );
  assert.ok(multiScaleSnap.focusServices.includes("order-service") && multiScaleSnap.focusServices.includes("payment-service"));
  const repStat = multiScaleSnap.stats.find((s) => s.label === "Scaled Targets");
  assert.ok(repStat && repStat.value.includes("order-service: 1 → 2×") && repStat.value.includes("payment-service: 1 → 2×"));
  const p95Stat = multiScaleSnap.stats.find((s) => s.label === "p95 Latency");
  assert.ok(p95Stat && p95Stat.value.includes("650 → 140 ms"), `Expected 650 → 140 ms, got ${p95Stat?.value}`);
  const resStat = multiScaleSnap.stats.find((s) => s.label === "Error / Resources");
  assert.ok(resStat && resStat.value.includes("60.0% (2p)") && resStat.value.includes("230 MiB"), `Got ${resStat?.value}`);
});

test("Outage Recovery P0+P1 hardening: Blind Mode masking, multi-target authoring, 0-target guard, SpeedGrader label & outageSummary, and multi-target Smart Snapshot", () => {
  const { buildSmartSnapshotPlan } = require("../src/features/runtime/studio-smart-snapshot.ts");
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const standaloneSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  const panelSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-exercise-panel.tsx"),
    "utf8",
  );
  const evidenceSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/submissions/studio-evidence.tsx"),
    "utf8",
  );
  const launchpadSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/assignments/lab-studio-section.tsx"),
    "utf8",
  );

  // 1. Multi-target Outage Recovery authoring never overwrites earlier stopped services, guards 0-target Playtest, and restricts actions to START
  assert.ok(!standaloneSrc.includes("const isSingleRecovery ="));
  assert.ok(workbenchSrc.includes('data-testid="studio-recovery-empty-warning"'));
  assert.ok(workbenchSrc.includes('(activeGoalId === "recovery" && plantedStoppedCount === 0)'));
  assert.match(workbenchSrc, /activeGoalId === "recovery"\s+\?\s+\["START"\]/);
  assert.ok(workbenchSrc.includes("faultedServices={isBlindDiagnosisActive ? [] : faultedServices}"));
  assert.ok(workbenchSrc.includes("lastRecoveryCompletedMs"));
  assert.ok(workbenchSrc.includes("isOutageRecoveryExercise"));

  // 2. StudioExercisePanel shows Blind Mode badge and Phase 2 recovery guide
  assert.ok(panelSrc.includes('data-testid="studio-blind-mode-badge"'));
  assert.ok(panelSrc.includes('data-testid="studio-outage-exercise-guide"'));

  // 3. Launchpad removes duplicate START chip on CIRCUIT_BREAKER
  assert.ok(launchpadSrc.includes('exType === "SCALE_UNDER_LOAD" || exType === "CIRCUIT_BREAKER"'));

  // 4. SpeedGrader checks explicit CIRCUIT_BREAKER before impact/predictionLocked fallback and renders outageSummary card
  const cbIdx = evidenceSrc.indexOf('explicitType === "CIRCUIT_BREAKER"');
  const impactFallbackIdx = evidenceSrc.indexOf("latestEval?.impact || latestEval?.predictionLocked");
  assert.ok(cbIdx > 0 && impactFallbackIdx > cbIdx, "CIRCUIT_BREAKER label check must precede generic impact/predictionLocked fallback");
  assert.ok(evidenceSrc.includes('data-testid="studio-outage-runtime-summary"'));

  // 5. Smart Snapshot does not spoil or fabricate UP/CLOSED in Blind Mode, and supports multi-target recovery after unlock
  const blindSnap = buildSmartSnapshotPlan(
    {
      sessionId: "sess-blind-outage",
      executionStatus: "RUNNING",
      services: ["api-gateway", "order-service", "payment-service", "inventory-service"],
      actions: [],
      exerciseCriteria: { exerciseType: "CIRCUIT_BREAKER", blindMode: true, predictionRequired: true, predictionMode: "ROOT_CAUSE" },
      telemetry: {
        observedAt: "2026-12-05T10:00:00Z",
        services: [
          { service: "api-gateway", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
          { service: "payment-service", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
        ],
        probe: { targetRps: 5, rps: 5, requests: 10, errors: 10, errorRatePercent: 100, p95Ms: 850 },
        serviceGraph: [],
        spans: [],
        interactions: [],
      },
    },
    { locale: "en", includeAutoCheck: false, blindActive: true, selectedService: "api-gateway" },
  );
  assert.equal(blindSnap.focusServices.length, 0);
  assert.ok(blindSnap.stats[0].value.includes("Blind Mode"));
  assert.ok(!blindSnap.stats[0].value.includes("api-gateway"));

  const multiRecSnap = buildSmartSnapshotPlan(
    {
      sessionId: "sess-multi-outage",
      executionStatus: "RUNNING",
      services: ["api-gateway", "order-service", "payment-service", "inventory-service"],
      actions: [
        {
          actionId: "a1",
          action: "START",
          service: "payment-service",
          status: "CONFIRMED",
          result: { replicasBefore: 0, replicasAfter: 1, metricsBefore: { errorRatePercent: 100 }, metricsAfter: { errorRatePercent: 50 } },
        },
        {
          actionId: "a2",
          action: "START",
          service: "inventory-service",
          status: "CONFIRMED",
          result: { replicasBefore: 0, replicasAfter: 1, metricsBefore: { errorRatePercent: 50 }, metricsAfter: { errorRatePercent: 0 } },
        },
      ],
      exerciseCriteria: { exerciseType: "CIRCUIT_BREAKER" },
      telemetry: {
        observedAt: "2026-12-05T10:02:00Z",
        services: [
          { service: "payment-service", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
          { service: "inventory-service", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
        ],
        probe: { targetRps: 5, rps: 5, requests: 10, errors: 0, errorRatePercent: 0, p95Ms: 42 },
        serviceGraph: [],
        spans: [],
        interactions: [],
      },
    },
    { locale: "en", includeAutoCheck: false, blindActive: false },
  );
  assert.ok(multiRecSnap.focusServices.includes("payment-service") && multiRecSnap.focusServices.includes("inventory-service"));
  assert.ok(multiRecSnap.stats[0].value.includes("payment-service: UP (×1)") && multiRecSnap.stats[0].value.includes("inventory-service: UP (×1)"));
  assert.ok(multiRecSnap.stats[1].value.includes("RECOVERED"));
  assert.ok(multiRecSnap.stats[2].value.includes("100 → 0%"), `Expected 100 → 0%, got ${multiRecSnap.stats[2].value}`);
});

test("CPU Degradation (CONFIG_REGRESSION) P0+P1 hardening: multi-target authoring, 0-target guard, Launchpad violet CPU badges, Blind Mode UX, Smart Snapshot HUD, and SpeedGrader cpuSummary", () => {
  const { buildSmartSnapshotPlan } = require("../src/features/runtime/studio-smart-snapshot.ts");
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const standaloneSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  const panelSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-exercise-panel.tsx"),
    "utf8",
  );
  const launchpadSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/assignments/lab-studio-section.tsx"),
    "utf8",
  );
  const evidenceSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/submissions/studio-evidence.tsx"),
    "utf8",
  );

  // 1. Multi-target CPU authoring preserves existing limits, guards 0-target Playtest, and focuses allowedActions on THROTTLE_CPU + SET_LOAD
  assert.ok(standaloneSrc.includes("isCustomMode || isCpuMode ? { ...initialCpuLimits } : {}"));
  assert.ok(standaloneSrc.includes('allowedActions: ["THROTTLE_CPU", "SET_LOAD"]'));
  assert.ok(workbenchSrc.includes('data-testid="studio-cpu-empty-warning"'));
  assert.ok(workbenchSrc.includes('(activeGoalId === "cpu" && plantedCpuCount === 0)'));
  assert.ok(workbenchSrc.includes("lastCpuRemediationCompletedMs"));

  // 2. Blind Mode opens Telemetry (p95) tab, pins panel at top, and Phase 2 shows CPU-specific guide (not Outage Recovery copy)
  assert.ok(workbenchSrc.includes('setTab(liveExerciseType === "CONFIG_REGRESSION" ? "telemetry" : "logs")'));
  assert.ok(workbenchSrc.includes("isCpuDegradationExercise"));
  assert.ok(panelSrc.includes('data-testid="studio-cpu-exercise-guide"'));

  // 3. Launchpad tracks initialCpuLimits badges
  assert.ok(launchpadSrc.includes("initialCpuMap"));

  // 4. SpeedGrader checks cpuSummary before generic impact fallback and renders studio-cpu-runtime-summary
  assert.ok(evidenceSrc.includes('data-testid="studio-cpu-runtime-summary"'));
  const cpuSummaryIdx = evidenceSrc.indexOf("latestEval?.cpuSummary");
  const impactFallbackIdx = evidenceSrc.indexOf("latestEval?.impact || latestEval?.predictionLocked");
  assert.ok(cpuSummaryIdx > 0 && impactFallbackIdx > cpuSummaryIdx, "cpuSummary label check must precede generic impact fallback");

  // 5. Smart Snapshot masks targets in Blind Mode, reads telemetry cpuQuotaPercent Before restore, and shows multi-target RESTORED After
  const blindCpuSnap = buildSmartSnapshotPlan(
    {
      sessionId: "sess-blind-cpu",
      executionStatus: "RUNNING",
      services: ["api-gateway", "order-service", "payment-service", "inventory-service"],
      actions: [],
      exerciseCriteria: { exerciseType: "CONFIG_REGRESSION", blindMode: true, predictionRequired: true, predictionMode: "ROOT_CAUSE", maxP95Ms: 500 },
      telemetry: {
        observedAt: "2026-12-05T11:00:00Z",
        services: [
          { service: "api-gateway", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
          { service: "payment-service", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
        ],
        probe: { targetRps: 15, rps: 14.8, requests: 30, errors: 0, errorRatePercent: 0, p95Ms: 890 },
        serviceGraph: [],
        spans: [],
        interactions: [],
      },
    },
    { locale: "en", includeAutoCheck: false, blindActive: true, selectedService: "api-gateway" },
  );
  assert.equal(blindCpuSnap.focusServices.length, 0);
  assert.ok(blindCpuSnap.stats[0].value.includes("Blind Mode"));
  assert.ok(!blindCpuSnap.stats[0].value.includes("api-gateway"));

  const beforeRestoreSnap = buildSmartSnapshotPlan(
    {
      sessionId: "sess-cpu-before",
      executionStatus: "RUNNING",
      services: ["api-gateway", "order-service", "payment-service", "inventory-service"],
      actions: [],
      prediction: { predictedServices: ["payment-service", "inventory-service"] },
      exerciseCriteria: { exerciseType: "CONFIG_REGRESSION", maxP95Ms: 500 },
      telemetry: {
        observedAt: "2026-12-05T11:01:00Z",
        services: [
          { service: "payment-service", replicas: 1, runningReplicas: 1, cpuQuotaPercent: 10, stats: [], logs: "" },
          { service: "inventory-service", replicas: 1, runningReplicas: 1, cpuQuotaPercent: 10, stats: [], logs: "" },
        ],
        probe: { targetRps: 15, rps: 14.5, requests: 30, errors: 0, errorRatePercent: 0, p95Ms: 920 },
        serviceGraph: [],
        spans: [],
        interactions: [],
      },
    },
    { locale: "en", includeAutoCheck: false, blindActive: false },
  );
  assert.ok(beforeRestoreSnap.stats[0].value.includes("payment-service: 10%") && beforeRestoreSnap.stats[0].value.includes("inventory-service: 10%"));
  assert.ok(beforeRestoreSnap.stats[1].value.includes("THROTTLED (2 capped)"));

  const afterRestoreSnap = buildSmartSnapshotPlan(
    {
      sessionId: "sess-cpu-after",
      executionStatus: "RUNNING",
      services: ["api-gateway", "order-service", "payment-service", "inventory-service"],
      actions: [
        {
          actionId: "c1",
          action: "THROTTLE_CPU",
          service: "payment-service",
          cpuPercent: 100,
          status: "CONFIRMED",
          result: { replicasBefore: 1, replicasAfter: 1, metricsBefore: { p95LatencyMs: 920, errorRatePercent: 0 }, metricsAfter: { p95LatencyMs: 410, errorRatePercent: 0 } },
        },
        {
          actionId: "c2",
          action: "THROTTLE_CPU",
          service: "inventory-service",
          cpuPercent: 100,
          status: "CONFIRMED",
          result: { replicasBefore: 1, replicasAfter: 1, metricsBefore: { p95LatencyMs: 410, errorRatePercent: 0 }, metricsAfter: { p95LatencyMs: 95, errorRatePercent: 0 } },
        },
      ],
      prediction: { predictedServices: ["payment-service", "inventory-service"] },
      exerciseCriteria: { exerciseType: "CONFIG_REGRESSION", maxP95Ms: 500 },
      telemetry: {
        observedAt: "2026-12-05T11:02:00Z",
        services: [
          { service: "payment-service", replicas: 1, runningReplicas: 1, cpuQuotaPercent: 100, stats: [], logs: "" },
          { service: "inventory-service", replicas: 1, runningReplicas: 1, cpuQuotaPercent: 100, stats: [], logs: "" },
        ],
        probe: { targetRps: 15, rps: 15, requests: 30, errors: 0, errorRatePercent: 0, p95Ms: 95 },
        serviceGraph: [],
        spans: [],
        interactions: [],
      },
    },
    { locale: "en", includeAutoCheck: false, blindActive: false },
  );
  assert.ok(afterRestoreSnap.stats[0].value.includes("payment-service: 100%") && afterRestoreSnap.stats[0].value.includes("inventory-service: 100%"));
  assert.ok(afterRestoreSnap.stats[1].value.includes("RESTORED (100%)"));
  assert.ok(afterRestoreSnap.stats[2].value.includes("920 → 95 ms"), `Expected 920 → 95 ms, got ${afterRestoreSnap.stats[2].value}`);
});

test("Compound Exam (CUSTOM) P0+P1: empty guard, dedicated guide, settle countdown, anti-spoiler Smart Snapshot, Launchpad label", () => {
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const panelSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-exercise-panel.tsx"),
    "utf8",
  );
  const labStudioSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/assignments/lab-studio-section.tsx"),
    "utf8",
  );
  const standaloneSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );

  // 1. Authoring 0-config guard + Scale targets summary in Step 3 + calibrated default p95=500ms
  assert.ok(workbenchSrc.includes('data-testid="studio-compound-empty-warning"'));
  assert.ok(
    workbenchSrc.includes("activeGoalId === null &&") &&
      workbenchSrc.includes("plantedStoppedCount === 0 &&") &&
      workbenchSrc.includes("plantedCpuCount === 0 &&") &&
      workbenchSrc.includes("activeScaleTargets.length === 0"),
    "Compound Exam Playtest must be disabled when 0 faults and 0 scale targets are configured",
  );
  assert.ok(workbenchSrc.includes('(activeGoalId === "scale" || activeGoalId === null) && activeScaleTargets.length > 0'));
  assert.ok(workbenchSrc.includes("lastCompoundRemediationCompletedMs"));
  assert.ok(workbenchSrc.includes("isCompoundExamExercise"));
  assert.ok(workbenchSrc.includes('(exType === "CUSTOM" && (isBlindMode || isRootCauseDiagnosis))'));

  // 2. Student Exercise Panel dedicated Compound guide + Launchpad label
  assert.ok(panelSrc.includes('data-testid="studio-compound-exercise-guide"'));
  assert.ok(labStudioSrc.includes('if (kind === "CUSTOM") return t("Compound Exam", "Đề thi tổng hợp");'));
  assert.ok(standaloneSrc.includes('maxP95Ms: "500"'));

  // 3. Smart Snapshot recognizes CUSTOM natively (never misclassifies as CHANGE_IMPACT after diagnosis lock)
  const { buildSmartSnapshotPlan } = require("../src/features/runtime/studio-smart-snapshot.ts");
  const blindCompound = buildSmartSnapshotPlan(
    {
      sessionId: "sess-compound-blind",
      executionStatus: "RUNNING",
      services: ["api-gateway", "order-service", "cart-service", "payment-service"],
      actions: [],
      exerciseCriteria: { exerciseType: "CUSTOM", blindMode: true, predictionRequired: true, predictionMode: "ROOT_CAUSE", maxP95Ms: 500 },
      telemetry: {
        observedAt: "2026-12-06T02:20:00Z",
        services: [
          { service: "cart-service", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
          { service: "payment-service", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
        ],
        probe: { targetRps: 15, rps: 13.0, requests: 26, errors: 26, errorRatePercent: 100, p95Ms: 2250 },
        serviceGraph: [],
        spans: [],
        interactions: [],
      },
    },
    { locale: "en", includeAutoCheck: false, blindActive: true },
  );
  assert.equal(blindCompound.exerciseType, "CUSTOM");
  assert.equal(blindCompound.badge, "COMPOUND EXAM");
  assert.equal(blindCompound.primaryService, null);
  assert.deepEqual(blindCompound.focusServices, []);
  assert.ok(!blindCompound.suggestedNote.includes("cart-service") && !blindCompound.suggestedNote.includes("payment-service"));

  const unlockedCompound = buildSmartSnapshotPlan(
    {
      sessionId: "sess-compound-after",
      executionStatus: "RUNNING",
      services: ["api-gateway", "order-service", "cart-service", "payment-service"],
      actions: [
        {
          actionId: "a1",
          action: "START",
          service: "cart-service",
          status: "CONFIRMED",
          result: { replicasBefore: 0, replicasAfter: 1, metricsBefore: { p95LatencyMs: 2250, errorRatePercent: 100 } },
        },
        {
          actionId: "a2",
          action: "THROTTLE_CPU",
          service: "payment-service",
          cpuPercent: 100,
          status: "CONFIRMED",
          result: { replicasBefore: 1, replicasAfter: 1 },
        },
        {
          actionId: "a3",
          action: "SCALE",
          service: "order-service",
          replicas: 2,
          status: "CONFIRMED",
          result: { replicasBefore: 1, replicasAfter: 2 },
        },
      ],
      prediction: { predictedServices: ["cart-service", "payment-service"] },
      exerciseCriteria: { exerciseType: "CUSTOM", maxP95Ms: 500 },
      telemetry: {
        observedAt: "2026-12-06T02:21:00Z",
        services: [
          { service: "order-service", replicas: 2, runningReplicas: 2, cpuQuotaPercent: 100, stats: [], logs: "" },
          { service: "cart-service", replicas: 1, runningReplicas: 1, cpuQuotaPercent: 100, stats: [], logs: "" },
          { service: "payment-service", replicas: 1, runningReplicas: 1, cpuQuotaPercent: 100, stats: [], logs: "" },
        ],
        probe: { targetRps: 15, rps: 15, requests: 30, errors: 0, errorRatePercent: 0, p95Ms: 210 },
        serviceGraph: [],
        spans: [],
        interactions: [],
      },
    },
    { locale: "en", includeAutoCheck: false, blindActive: false },
  );
  assert.equal(unlockedCompound.exerciseType, "CUSTOM", "Locked diagnosis on CUSTOM must NEVER misclassify as CHANGE_IMPACT");
  assert.equal(unlockedCompound.badge, "COMPOUND EXAM");
  assert.ok(unlockedCompound.stats[0].value.includes("cart-service: UP ×1"));
  assert.ok(unlockedCompound.stats[0].value.includes("payment-service: 100% CPU"));
  assert.ok(unlockedCompound.stats[1].value.includes("order-service ×2"));
  assert.ok(unlockedCompound.stats[2].value.includes("2250 → 210 ms"));
  assert.ok(unlockedCompound.stats[3].value.includes("100 → 0%"));
});

test("Minimalist Studio Authoring: removes redundant Prepare Visual Studio 3D gate and hides dead read-only Docker chrome when Docker is OFF", () => {
  const standaloneSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );

  // 1. Standalone Studio never shows the redundant "Prepare Visual Studio 3D" interstitial gate
  assert.ok(!standaloneSrc.includes("Prepare Visual Studio 3D"));
  assert.ok(standaloneSrc.includes("runtimeConfig.isPending || readiness.isPending"));
  assert.ok(standaloneSrc.includes("isAuthorPreparing"));

  // 2. Dead read-only live-Docker widgets stay hidden in Author Design Mode (!showLiveSessionControls)
  assert.match(workbenchSrc, /\{showLiveSessionControls && \(\s*<div data-tour="studio-telemetry-hud"/);
  assert.ok(workbenchSrc.includes("{authoring && !isPreviewMode && ("));
  assert.ok(workbenchSrc.includes("{showLiveSessionControls && !bottomCollapsed && ("));
  assert.ok(workbenchSrc.includes("{showLiveSessionControls && !missionHidden && ("));

  // 3. Probe APIs collapsed behind Customize toggle, Traffic & Rules hidden on Change Impact, dynamic per-hop pills
  assert.ok(workbenchSrc.includes('data-testid="studio-probe-apis-toggle"'));
  assert.match(workbenchSrc, /activeGoalId !== "change-impact" && \(\s*<div\s+data-testid="studio-difficulty-rules"/);
  assert.ok(workbenchSrc.includes("hop${hop}-${svcName}") && workbenchSrc.includes("impact-hop-${hop}"));
  const exercisePanelSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-exercise-panel.tsx"),
    "utf8",
  );
  assert.ok(exercisePanelSrc.includes('data-testid="studio-add-hop-btn"') && exercisePanelSrc.includes("hopByService"));

  // 4. Step 3 Mission textarea auto-scales to content & Review Summary renders structured pill chips
  assert.ok(workbenchSrc.includes('data-testid="studio-mission-textarea"') && workbenchSrc.includes("missionTextareaRef"));
  assert.ok(workbenchSrc.includes('data-testid="studio-review-summary"') && workbenchSrc.includes("summary-act-${a.service}"));

  // 5. Top bar omits duplicate "Playtest as Student" button & BOOTING status pill spins visibly
  assert.ok(!standaloneSrc.includes('t("Playtest as Student"'));
  assert.match(workbenchSrc, /isBooting \|\| isQueued \|\| isCancelling \?\s*\(\s*<RefreshCw[^>]*animate-spin/);

  // 6. Student Inspector hides redundant Live Docker Actions on Change Impact, omits All Services grid & duplicate Logs button
  assert.match(workbenchSrc, /\{!isChangeImpactExercise && \(\s*<div className="space-y-2\.5">/);
  assert.ok(!workbenchSrc.includes('{t("All Services", "Tất cả Service")}'));
  assert.ok(!workbenchSrc.includes("/* Bottom Quick Shortcuts */"));

  // 7. Lecturers can Playtest (?mode=student) on a paused (INACTIVE) course without hitting the student pause lock
  assert.ok(standaloneSrc.includes('const courseIsPaused = !canManage && workspace?.status === "INACTIVE";'));

  // 8. Auto-generated Lab Mission instructions dynamically follow EN/VI locale toggle
  assert.ok(standaloneSrc.includes("localizedInstructions") && standaloneSrc.includes("/^Goal:/i.test(rawInstructions)"));

  // 9. Snapshots & Replay tab omits Auto-focus/Stats HUD/Suggest note/Before->After clutter (auto-focus & HUD stay ON by default)
  assert.ok(!workbenchSrc.includes('t("Auto-focus: ON"') && !workbenchSrc.includes('t("Stats HUD: ON"') && !workbenchSrc.includes('t("Suggest note"'));

  // 10. Anti-spam guards: require post-fault Snapshot on Change Impact & genuine manual observation note (>= 15 chars, >= 3 words)
  assert.ok(workbenchSrc.includes("const needsPostImpactSnapshot =") && workbenchSrc.includes("const snapshotNoteValid ="));
});

test("Smart scenario endpoint auto-picker uses greedy set cover to cover all reachable services", () => {
  const {
    smartPickCoveringEndpoints,
    evaluateEndpointCoverage,
  } = require("../src/features/runtime/studio-authoring-helpers.ts");

  const services = [
    "api-gateway",
    "order-service",
    "payment-service",
    "fraud-service",
    "inventory-service",
    "notification-worker",
    "catalog-service",
    "pricing-service",
    "cart-service",
    "auth-service",
  ];
  // Multi-branch topology where checkout covers order/payment/fraud/inventory/notification
  // and storefront covers catalog/pricing/cart/auth.
  const edges = [
    { from: "api-gateway", to: "order-service" },
    { from: "api-gateway", to: "catalog-service" },
    { from: "api-gateway", to: "auth-service" },
    { from: "order-service", to: "payment-service" },
    { from: "order-service", to: "inventory-service" },
    { from: "payment-service", to: "fraud-service" },
    { from: "payment-service", to: "notification-worker" },
    { from: "catalog-service", to: "pricing-service" },
    { from: "catalog-service", to: "cart-service" },
  ];
  const endpointOptions = [
    { path: "/api/v1/checkout/live-flow", label: "GET /api/v1/checkout/live-flow (api-gateway)", service: "api-gateway", verified: true },
    { path: "/api/v1/storefront/live-flow", label: "GET /api/v1/storefront/live-flow (api-gateway)", service: "api-gateway", verified: true },
    { path: "/api/v1/orders/overview", label: "GET /api/v1/orders/overview (api-gateway)", service: "api-gateway", verified: true },
    { path: "/api/v1/catalog/browse", label: "GET /api/v1/catalog/browse (api-gateway)", service: "api-gateway", verified: true },
  ];

  // Single checkout route only covers 6/10 services
  const single = evaluateEndpointCoverage({
    selectedPaths: ["/api/v1/checkout/live-flow"],
    endpointOptions,
    services,
    edges,
  });
  assert.equal(single.coveredServices.length, 6);
  assert.equal(single.uncoveredServices.length, 4);

  // Greedy set cover automatically selects BOTH checkout/live-flow and storefront/live-flow -> 10/10 covered, stops without redundant 3rd route
  const covered = smartPickCoveringEndpoints({
    endpointOptions,
    services,
    edges,
    maxEndpoints: 4,
  });
  assert.equal(covered.coveredServices.length, 10);
  assert.equal(covered.uncoveredServices.length, 0);
  assert.equal(covered.paths.length, 2);
  assert.ok(covered.paths.includes("/api/v1/checkout/live-flow"));
  assert.ok(covered.paths.includes("/api/v1/storefront/live-flow"));

  // Authoring UI exposes live coverage badge and 1-click Auto-cover button
  const workbenchSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  assert.ok(workbenchSrc.includes('data-testid="studio-probe-coverage-badge"'));
  assert.ok(workbenchSrc.includes('data-testid="studio-auto-cover-apis-btn"'));
});

test("Studio 3D perf invariants: click selection never triggers shader rebuild, hidden tab skips render, and debug probe is gone", () => {
  const threeSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  // Extract sceneSignature block
  const sigMatch = threeSrc.match(/const sceneSignature = \[([\s\S]*?)\]\.join\("#"\);/);
  assert.ok(sigMatch, "sceneSignature array must exist");
  const sigBlock = sigMatch[1];
  assert.ok(!sigBlock.includes("isSelected"), "sceneSignature must not include isSelected (prevents full rebuild/shader recompile on click)");
  assert.ok(!sigBlock.includes("isDropTarget"), "sceneSignature must not include isDropTarget");
  assert.ok(!sigBlock.includes("dropHoverService"), "sceneSignature must not include dropHoverService");
  assert.ok(!sigBlock.includes("palette.accent"), "sceneSignature must not include palette.accent");

  // Disable synchronous GLSL log readbacks in production
  assert.ok(threeSrc.includes('renderer.debug.checkShaderErrors = process.env.NODE_ENV !== "production";'));
  // Pause WebGL/2D work when tab is hidden
  assert.ok(threeSrc.includes("if (typeof document !== \"undefined\" && document.hidden) return;"));
  // In-place halo update without full disposal
  assert.ok(threeSrc.includes("rig.halo.visible = visible;"));
  // Debug probe removed & teammate panel-inset fitScale/effDist preserved
  assert.ok(!threeSrc.includes("INSET:{rightPanelInsetPx}"));
  assert.ok(threeSrc.includes("const fitScale =") && threeSrc.includes("effDist = dist * fitScale;"));
});

test("StudioObservability memoizes stage, caches model/impact queries, and skips hidden SVG tree in WebGL mode", () => {
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  assert.ok(obsSrc.includes("export const StudioObservability = memo("));
  assert.ok(obsSrc.includes("staleTime: 120_000"));
  assert.ok(obsSrc.includes("{!webglActive && ("));
  assert.ok(obsSrc.includes("onMoveNode={handleThreeMoveNode}"));
  assert.ok(obsSrc.includes("onSelect={handleThreeSelect}"));
  assert.ok(obsSrc.includes("onDropTool={handleThreeDropTool}"));
  assert.ok(obsSrc.includes("data-no-translate"));
});

test("Lab Mission height resize uses pointer capture, dynamic maxHeight, dblclick style reset, and stable callbacks", () => {
  const wbSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  assert.ok(wbSrc.includes('data-testid="studio-mission-resize-height"'));
  assert.ok(wbSrc.includes('aria-label="Resize mission height"'));
  assert.ok(wbSrc.includes("captureTarget.setPointerCapture?.(pointerId);"));
  assert.ok(wbSrc.includes("captureTarget.releasePointerCapture?.(pointerId);"));
  assert.ok(!wbSrc.includes("16 + missionOffset.y) + 172"), "Must not use hardcoded + 172 maxHeight clearance");
  assert.ok(wbSrc.includes("bottomCollapsed ? 76 : 16"), "Must not double-subtract bottomHeight from flex stage offsetParent");
  assert.ok(wbSrc.includes('missionCardRef.current.style.height = "";'));
  assert.ok(wbSrc.includes("const handleObservabilitySelect = useCallback("));
  assert.ok(wbSrc.includes("onSelect={handleObservabilitySelect}"));
  assert.match(wbSrc, /\{!bottomCollapsed && tab === "logs" && \(/);
});

test("buildStudentExerciseInstructions never outputs raw target-service placeholder when service is omitted", () => {
  const { buildStudentExerciseInstructions } = require("../src/features/runtime/studio-authoring-helpers.ts");
  for (const locale of ["vi", "en"]) {
    const changeImpact = buildStudentExerciseInstructions({
      exerciseType: "CHANGE_IMPACT",
      locale,
      targetAction: { action: "PAUSE", service: "" },
    });
    assert.ok(!/\btarget-service\b/i.test(changeImpact), `CHANGE_IMPACT (${locale}) leaked target-service: ${changeImpact}`);

    const cpuThrottle = buildStudentExerciseInstructions({
      exerciseType: "CONFIG_REGRESSION",
      locale,
      targetAction: { action: "THROTTLE_CPU", service: "", cpuPercent: 25 },
    });
    assert.ok(!/\btarget-service\b/i.test(cpuThrottle), `CONFIG_REGRESSION (${locale}) leaked target-service: ${cpuThrottle}`);
  }
});

test("Before/After p95 discloses it averages per-frame p95 samples (not a merged 30s percentile)", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const src = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-red-charts.tsx"),
    "utf8",
  );
  assert.match(src, /p95Aggregation: "mean-of-frame-p95s"/);
  assert.match(src, /p95 avg\/1s/);
  const { computeBeforeAfterWindow } = require("../src/features/runtime/studio-red-charts.tsx");
  const t0 = Date.parse("2026-11-20T20:00:00Z");
  // 29 frames @100ms + 1 spike @1500ms: the mean of per-frame p95s is 146.67ms, even though a true
  // merged p95 over the same 30s window would be ~100ms. The UI label must disclose this aggregation.
  const history = Array.from({ length: 30 }, (_, i) => ({
    observedAt: new Date(t0 + i * 1000).toISOString(),
    probe: { rps: 1, p95Ms: i === 29 ? 1500 : 100, errorRatePercent: 0 },
  }));
  const actions = [{
    actionId: "a",
    action: "START",
    service: "payment",
    status: "CONFIRMED",
    requestedAt: new Date(t0 + 30_000).toISOString(),
    completedAt: new Date(t0 + 30_000).toISOString(),
  }];
  const diff = computeBeforeAfterWindow(history, actions);
  assert.ok(diff);
  assert.equal(diff.beforeSamples, 30);
  assert.equal(Math.round(diff.p95BeforeMs * 100) / 100, 146.67);
  assert.equal(diff.p95Aggregation, "mean-of-frame-p95s");
});

test("P2-1: numeric telemetry stats survive zod and drive CPU/RAM/NetIO aggregation", () => {
  const { contracts } = require("../src/lib/api/contracts.ts");
  const svcSchema = contracts.studioState.output.shape.telemetry.unwrap().shape.services.element;
  const parsed = svcSchema.parse({
    service: "orders",
    replicas: 2,
    runningReplicas: 2,
    stats: [
      { containerId: "a", cpu: "99.00%", memory: "99MiB / 512MiB", network: "9kB / 9kB", cpuPercent: 12.5, memoryUsedMiB: 100, memoryLimitMiB: 512, netRxBytes: 2048, netTxBytes: 1024 },
      { containerId: "b", cpu: "99.00%", memory: "99MiB / 512MiB", network: "9kB / 9kB", cpuPercent: 7.5, memoryUsedMiB: 50, memoryLimitMiB: 512, netRxBytes: 1024, netTxBytes: 0 },
    ],
    logs: "",
  });
  assert.equal(parsed.stats[0].cpuPercent, 12.5);
  assert.equal(parsed.stats[0].memoryUsedMiB, 100);
  assert.equal(parsed.stats[0].memoryLimitMiB, 512);
  assert.equal(parsed.stats[0].netRxBytes, 2048);
  assert.equal(parsed.stats[1].netTxBytes, 0);
  const { summarizeServiceStats } = require("../src/features/runtime/live-sandbox-parity.tsx");
  const agg = summarizeServiceStats(parsed.stats);
  // Strings deliberately disagree with the numeric fields: numeric wins, no CLI text parsing.
  assert.equal(agg.cpu, "20%");
  assert.equal(agg.memory, "150MiB");
  assert.equal(agg.netRxBytes, 3072);
  assert.equal(agg.netTxBytes, 1024);
  const wb = fs.readFileSync(path.join(root, "src/features/runtime/live-studio-workbench.tsx"), "utf8");
  assert.match(wb, /"NetIO",/);
  assert.match(wb, /formatNetBytes\(row\.agg\.netRxBytes\)/);
  assert.match(wb, /colSpan=\{7\}/);
});

test("P2-2/P2-3: SSE-healthy RUNNING uses the 30s heartbeat only; history keeps 300 frames", () => {
  const sess = fs.readFileSync(path.join(root, "src/features/runtime/use-studio-session.ts"), "utf8");
  assert.match(sess, /const sseHealthyRunning = sseConnected && cachedStatus === "RUNNING" && !fastFinishPoll;/);
  assert.match(sess, /poll: Boolean\(sessionId\) && !isTerminalCached && !sseHealthyRunning/);
  assert.ok(!sess.includes("refreshMs: 8000"), "8s poll must be gone when SSE is healthy");
  assert.match(sess, /slice\(-300\)/);
  const charts = fs.readFileSync(path.join(root, "src/features/runtime/studio-red-charts.tsx"), "utf8");
  assert.match(charts, /const recent = \(history \?\? \[\]\)\.slice\(-300\);/);
});

test("P2-6/P2-7: live KPI rounding is unified and VI action labels/plural/badge spacing are fixed", () => {
  const wb = fs.readFileSync(path.join(root, "src/features/runtime/live-studio-workbench.tsx"), "utf8");
  assert.match(wb, /Number\(liveProbeMetrics\.p95Ms\.toFixed\(1\)\)/);
  assert.match(wb, /metric1\(data\.telemetry\.probe\.sentRps \?\? data\.telemetry\.probe\.rps\)/);
  assert.match(wb, /metric1\(data\.telemetry\.probe\.p95Ms\)/);
  const panel = fs.readFileSync(path.join(root, "src/features/runtime/studio-exercise-panel.tsx"), "utf8");
  assert.match(panel, /case "PAUSE":/);
  assert.match(panel, /return t\("PAUSE", "TẠM DỪNG"\);/);
  assert.match(panel, /prescribedActionLabel\(item\.action, t\)/);
  assert.match(panel, /predictedServices\.length === 1/);
  assert.match(panel, /t\("service", "dịch vụ"\)/);
  const badgeAt = wb.indexOf('data-testid="studio-probe-coverage-badge"');
  assert.ok(badgeAt > 0, "probe coverage badge should exist");
  assert.ok(wb.slice(badgeAt - 260, badgeAt).includes('{" "}'), "Step 2 badges need a text gap for innerText");
});

test("P2-5: Mission card clears the viewport pill, 2D reserves the Inspector width and 3D clears the left rail", () => {
  const wb = fs.readFileSync(path.join(root, "src/features/runtime/live-studio-workbench.tsx"), "utf8");
  const obs = fs.readFileSync(path.join(root, "src/features/runtime/studio-observability.tsx"), "utf8");
  const three = fs.readFileSync(path.join(root, "src/features/runtime/studio-three-stage.tsx"), "utf8");
  assert.match(wb, /Math\.max\(bottomCollapsed \? 76 : 16, 112\)/);
  assert.match(obs, /view === "2D" && rightPanelInsetPx > 0 \? \{ paddingRight: rightPanelInsetPx \+ 24 \} : \{\}/);
  assert.match(obs, /svg\.current\.clientWidth - \(view === "2D" \? rightPanelInsetPx \+ 24 : 0\)/);
  assert.match(obs, /leftRailInsetPx=\{canvasOnly \? 64 : 0\}/);
  assert.match(three, /leftRailInsetPx\?: number;/);
  assert.match(three, /smoothedLeftInsetRef/);
  assert.match(three, /computeInsetCameraFraming\(\s*viewW,\s*smoothedInsetRef\.current,\s*smoothedLeftInsetRef\.current/);
  assert.match(three, /const shift = \(\(\(r - l\) \/ 2\) \/ safeViewW\) \* visibleW;/);
});

test("Stage 2+3 regression invariants: clean sceneSignature, pooled materials, healthy highlight, rAF drag, centered framing and async centered Snapshot", () => {
  const wbSrc = fs.readFileSync(
    path.join(root, "src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const obsSrc = fs.readFileSync(
    path.join(root, "src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  const threeSrc = fs.readFileSync(
    path.join(root, "src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );

  // 1. Topology-only sceneSignature (no position, bounds, CPU/RAM/quota, or packetCount churn)
  const sigMatch = threeSrc.match(/const sceneSignature = \[([\s\S]*?)\]\.join\("#"\);/);
  assert.ok(sigMatch, "sceneSignature block must exist");
  const sigBlock = sigMatch[1];
  for (const forbidden of [
    "deckBounds",
    "n.wx",
    "n.wz",
    "cpuPct",
    "ramPct",
    "cpuQuotaUtilPct",
    "packetCount",
    "computeTrafficPacketDynamics",
  ]) {
    assert.ok(!sigBlock.includes(forbidden), `sceneSignature must not include ${forbidden}`);
  }

  // 2. Persistent material pool + healthy 3D body highlight in-place
  assert.ok(threeSrc.includes('if (m.userData?.["__pooled"]) return;'));
  assert.ok(threeSrc.includes("nodeMaterialPoolRef"));
  assert.ok(threeSrc.includes("applyNodeVisualStateInPlace"));
  assert.ok(threeSrc.includes("mats.coreMat.color.set"));
  assert.ok(threeSrc.includes("mats.accentMat.color.set"));
  assert.ok(threeSrc.includes("mats.edgeMat.color.set"));
  assert.ok(threeSrc.includes("mats.chassisMat.emissive.set"));

  // 3. rAF-throttled 3D drag + in-place tube/line buffers + conditional shadowMap update
  assert.ok(threeSrc.includes("pendingNodeDragRef.current = { serviceId: drag.serviceId, wx: nextWx, wz: nextWz };"));
  assert.ok(threeSrc.includes("updateTubeGeometryInPlace("));
  assert.ok(threeSrc.includes("updateCurveLineGeometryInPlace("));
  assert.ok(threeSrc.includes("if (options?.updateShadows && rendererRef.current)"));

  // 4. On-demand SVG overlay export while keeping WebGL DOM lean
  assert.ok(obsSrc.includes("{!webglActive && ("));
  assert.ok(obsSrc.includes("__mavisPopulateSvgOverlay"));

  // 5. computeRightPanelInsetPx never inflates when panel is dragged leftward
  const { computeRightPanelInsetPx } = require("../src/features/runtime/live-studio-workbench.tsx");
  assert.equal(computeRightPanelInsetPx(false, "service", 360, 0), 0);
  assert.equal(computeRightPanelInsetPx(true, "actions", 360, 0), 0);
  assert.equal(computeRightPanelInsetPx(true, "service", 360, 0), 384);
  assert.equal(computeRightPanelInsetPx(true, "service", 360, -20), 384);
  assert.equal(computeRightPanelInsetPx(true, "service", 360, -180), 0);
  assert.equal(computeRightPanelInsetPx(true, "service", 360, 40), 344);

  // 6. computeInsetCameraFraming uses true half-delta shift and gentle fitScale
  const { computeInsetCameraFraming } = require("../src/features/runtime/studio-three-stage.tsx");
  const base = computeInsetCameraFraming(1440, 384, 64, 15, 34, 1440 / 588, 1);
  const visibleW = 2 * base.effDist * Math.tan((34 * Math.PI) / 360) * (1440 / 588);
  const expectedShift = ((384 - 64) / 2 / 1440) * visibleW;
  assert.ok(Math.abs(base.shift - expectedShift) < 1e-6, `Expected half-delta shift ${expectedShift}, got ${base.shift}`);
  assert.ok(base.fitScale <= 1.25, `fitScale should stay gentle, got ${base.fitScale}`);
  const leftOnly = computeInsetCameraFraming(1440, 0, 64, 15, 34, 1440 / 588, 1);
  assert.equal(leftOnly.fitScale, 1);
  const zoomed = computeInsetCameraFraming(1440, 384, 64, 15, 34, 1440 / 588, 1.4);
  assert.equal(zoomed.fitScale, 1);
  assert.ok(wbSrc.includes("computeRightPanelInsetPx("));

  // 7. Centered __mavisRenderNow snapshot camera + async toBlob encoding with restore-before-encode
  assert.ok(threeSrc.includes("const captureDist = computeStudioBaseDistance(stageSpan, perspCam.aspect);"));
  assert.ok(threeSrc.includes("captureZoomOverride = 1;"));
  assert.ok(obsSrc.includes("async function encodeSnapshotCanvasAsync("));
  assert.ok(obsSrc.includes("canvas.toBlob("));
  const restorePos = obsSrc.indexOf("restoreCapture();");
  const encodePos = obsSrc.indexOf("await encodeSnapshotCanvasAsync(outCanvas);");
  assert.ok(restorePos > 0 && encodePos > restorePos, "restoreCapture() must run before async snapshot encoding");
});

test("Snapshot evidence integrity: exact frame fallback, frozen state, required image, fresh telemetry and quiet HUD", () => {
  const workbench = fs.readFileSync(path.join(__dirname, "../src/features/runtime/live-studio-workbench.tsx"), "utf8");
  const hook = fs.readFileSync(path.join(__dirname, "../src/features/runtime/use-studio-session.ts"), "utf8");
  const obs = fs.readFileSync(path.join(__dirname, "../src/features/runtime/studio-observability.tsx"), "utf8");

  // A pending 200ms telemetry batch may not mutate the rendered frame while capture is freezing it.
  assert.ok(hook.includes("if (captureFreezeRef.current) return;"));
  assert.ok(hook.includes("pendingTelemetryPayload && telemetryFlushTimer === null"));
  // A failed/empty still capture must surface an error, never create an image-less "verified" snapshot.
  assert.ok(hook.includes("let imageData = options?.posterImageData;"));
  assert.ok(hook.includes("if (!imageData && !options?.videoData)"));
  assert.ok(hook.includes('STUDIO_SNAPSHOT_CAPTURE_FAILED'));
  assert.ok(hook.includes("const pinnedObservedAt = latestObservedAtRef.current"));

  // ACK can precede the next probe frame; capture/finish wait for telemetry that includes the action.
  assert.ok(workbench.includes("const telemetryBehindLastAction ="));
  assert.match(workbench, /telemetryBehindLastAction \|\|\s+data\.finishRequested/);
  assert.match(workbench, /telemetryBehindLastAction \|\|\s+\(data\.snapshots\?\.length \?\? 0\) >= 8/);
  assert.ok(workbench.includes("Waiting for fresh telemetry from the last action"));

  // Each image has one caption and at most three KPIs; long values ellipsize instead of being horizontally squeezed.
  assert.ok(obs.includes("(overlay.imageStats ?? overlay.stats).slice(0, 3)"));
  assert.ok(obs.includes("function fitCanvasText("));
  assert.ok(obs.includes("overlay.actionLabel ??"));
  assert.ok(obs.includes("fitCanvasText(ctx, stat.value, cardW - 18)"));
});

test("Snapshot context focus follows selectedService, reserves HUD safe zone, and lightbox never clips top banner", () => {
  const { buildSmartSnapshotPlan } = require("../src/features/runtime/studio-smart-snapshot.ts");
  const obsSrc = fs.readFileSync(path.join(__dirname, "../src/features/runtime/studio-observability.tsx"), "utf8");
  const threeSrc = fs.readFileSync(path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"), "utf8");
  const runtimeEvidence = fs.readFileSync(path.join(__dirname, "../src/features/runtime/studio-evidence.tsx"), "utf8");
  const subEvidence = fs.readFileSync(path.join(__dirname, "../src/features/submissions/studio-evidence.tsx"), "utf8");

  const baseData = {
    executionStatus: "RUNNING",
    services: ["api-gateway", "order-service", "pricing-service", "inventory-service", "cart-service"],
    actions: [],
    exerciseCriteria: {
      exerciseType: "CHANGE_IMPACT",
      targetChangeAction: { action: "PAUSE", service: "pricing-service" },
    },
    topology: {
      version: 1,
      blocks: [
        { service: "api-gateway", label: "gateway", initiallyStopped: false },
        { service: "order-service", label: "order", initiallyStopped: false },
        { service: "pricing-service", label: "pricing", initiallyStopped: false },
        { service: "inventory-service", label: "inventory", initiallyStopped: false },
      ],
      connections: [
        { from: "api-gateway", to: "order-service", protocol: "HTTP" },
        { from: "order-service", to: "pricing-service", protocol: "HTTP" },
        { from: "order-service", to: "inventory-service", protocol: "HTTP" },
      ],
    },
    telemetry: {
      observedAt: "2026-12-22T00:00:00Z",
      services: [
        { service: "api-gateway", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
        { service: "order-service", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
        { service: "pricing-service", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
        { service: "inventory-service", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
      ],
      spans: [],
      interactions: [],
      serviceGraph: [],
      probe: { rps: 2, errorRatePercent: 0, p95Ms: 95, routes: [] },
    },
  };

  // Baseline CHANGE_IMPACT follows the user's selected service instead of locking onto pricing-service.
  const invPlan = buildSmartSnapshotPlan(baseData, { locale: "vi", selectedService: "inventory-service" });
  const gwPlan = buildSmartSnapshotPlan(baseData, { locale: "vi", selectedService: "api-gateway" });
  assert.equal(invPlan.primaryService, "inventory-service");
  assert.equal(gwPlan.primaryService, "api-gateway");
  assert.notDeepEqual(invPlan.focusServices, gwPlan.focusServices);
  assert.ok(invPlan.focusServices.includes("inventory-service"));
  assert.ok(gwPlan.focusServices.includes("api-gateway"));
  assert.match(invPlan.actionLabel, /inventory-service/);
  assert.match(gwPlan.actionLabel, /api-gateway/);

  // During a real fault, selectedService is included alongside target + observed affected nodes.
  const faultPlan = buildSmartSnapshotPlan(
    {
      ...baseData,
      actions: [{ actionId: "a1", action: "PAUSE", service: "pricing-service", status: "CONFIRMED" }],
      telemetry: {
        ...baseData.telemetry,
        serviceGraph: [{ client: "order-service", server: "pricing-service", rps: 2, errorsPerSec: 2, errorRatePercent: 100, p95Ms: 250 }],
      },
    },
    { locale: "vi", selectedService: "inventory-service" },
  );
  assert.ok(faultPlan.focusServices.includes("pricing-service"));
  assert.ok(faultPlan.focusServices.includes("order-service"));
  assert.ok(faultPlan.focusServices.includes("inventory-service"));

  // Snapshot HUD safe-zone helper + Three.js viewOffset + restore cleanup.
  assert.ok(obsSrc.includes("export function computeSnapshotSafeZone("));
  assert.ok(obsSrc.includes("safeTop: captureSafeZone.safeTop"));
  assert.ok(obsSrc.includes("clipY: outSafeZone.hudTotalH + 6"));
  assert.ok(threeSrc.includes("perspCam.setViewOffset(capW, capH, 0, verticalOffsetPx, capW, capH)"));
  assert.ok(threeSrc.includes("perspCam.clearViewOffset()"));
  assert.ok(threeSrc.includes("fitCaptureCameraToSafeZone("));
  assert.ok(threeSrc.includes("if (options?.clipY !== undefined && options.clipY > 0 && anchorY < boundsY - 6)"));

  // Lightbox modals constrain images with explicit viewport-safe calc height + overflow-hidden so flex items-center never clips top HUD.
  assert.ok(runtimeEvidence.includes('className="flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#070b14] p-3"'));
  assert.ok(runtimeEvidence.includes('className="block max-h-[calc(94vh-116px)] w-auto max-w-full rounded-lg object-contain"'));
  assert.ok(!runtimeEvidence.includes("max-h-[84vh]"));
  assert.ok(subEvidence.includes('className="block max-h-[calc(92vh-148px)] w-auto max-w-full rounded-lg border object-contain"'));
});

test("Live edge badges keep one metric vocabulary across serviceGraph scrape gaps", () => {
  const {
    STUDIO_EDGE_GRAPH_HOLD_MS,
    createStudioEdgeGraphHold,
    formatStudioEdgeLatencyLabel,
    holdStudioServiceGraph,
  } = require("../src/features/runtime/studio-live-edge-labels.ts");

  const t0 = Date.parse("2026-12-22T00:00:00Z");
  const hold = createStudioEdgeGraphHold();
  const pair = "api-gateway->order-service";
  const row = { client: "api-gateway", server: "order-service", rps: 0.5, p95Ms: 10, errorRatePercent: 0 };

  // Frame 1: serviceGraph has the edge -> rps + p95 badge.
  let byPair = holdStudioServiceGraph(hold, "session-a", [row], t0);
  assert.equal(formatStudioEdgeLatencyLabel(byPair.get(pair), "51000000"), "0.5 rps · 10ms");

  // Frame 2/3: the connector drops the series for a scrape -> the badge must not flip to the span ms.
  byPair = holdStudioServiceGraph(hold, "session-a", [], t0 + 2000);
  assert.equal(byPair.get(pair)?.rps, 0.5);
  assert.equal(formatStudioEdgeLatencyLabel(byPair.get(pair), "51000000"), "0.5 rps · 10ms");
  byPair = holdStudioServiceGraph(hold, "session-a", [], t0 + STUDIO_EDGE_GRAPH_HOLD_MS);
  assert.equal(formatStudioEdgeLatencyLabel(byPair.get(pair), "51000000"), "0.5 rps · 10ms");

  // A fresh graph sample replaces the held row immediately (including a p95-less reading).
  byPair = holdStudioServiceGraph(hold, "session-a", [{ ...row, rps: 2, p95Ms: 50 }], t0 + STUDIO_EDGE_GRAPH_HOLD_MS + 1);
  assert.equal(formatStudioEdgeLatencyLabel(byPair.get(pair), "51000000"), "2 rps · 50ms");
  byPair = holdStudioServiceGraph(hold, "session-a", [{ ...row, rps: 3, p95Ms: null }], t0 + STUDIO_EDGE_GRAPH_HOLD_MS + 2001);
  assert.equal(formatStudioEdgeLatencyLabel(byPair.get(pair), "51000000"), "3 rps");

  // After the grace window with no sample the ms-only fallback is allowed again (never mid-gap).
  byPair = holdStudioServiceGraph(hold, "session-a", [], t0 + 2 * STUDIO_EDGE_GRAPH_HOLD_MS + 2002);
  assert.equal(byPair.get(pair), undefined);
  assert.equal(formatStudioEdgeLatencyLabel(undefined, "51000000"), "51 ms");
  assert.equal(formatStudioEdgeLatencyLabel(undefined, "6400000"), "6.4 ms");
  assert.equal(formatStudioEdgeLatencyLabel(undefined, "50000"), "<0.1 ms");
  assert.equal(formatStudioEdgeLatencyLabel(undefined, "51000000", true), "≈ 51 ms");
  assert.equal(formatStudioEdgeLatencyLabel(undefined, ""), null);

  // A different session must never inherit the previous session's stale row.
  byPair = holdStudioServiceGraph(hold, "session-b", [], t0 + 2 * STUDIO_EDGE_GRAPH_HOLD_MS + 4000);
  assert.equal(byPair.get(pair), undefined);

  // The live canvas path must actually use the hold + shared formatter, and stop the idle 6-7Hz repaint.
  const obsSrc = fs.readFileSync(path.join(__dirname, "../src/features/runtime/studio-observability.tsx"), "utf8");
  assert.ok(obsSrc.includes("holdStudioServiceGraph(") && obsSrc.includes("formatStudioEdgeLatencyLabel("));
  assert.ok(obsSrc.includes("const liveEdgeGraphHoldRef = useRef(createStudioEdgeGraphHold())"));
  const threeSrc = fs.readFileSync(path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"), "utf8");
  assert.ok(!threeSrc.includes("lastLabelPaintMsRef"), "idle label canvas heartbeat must be gone");
  assert.match(threeSrc, /const shouldPaintLabels =\s+labelsDirtyRef\.current \|\|\s+isCameraSettling \|\|/);
});

test("Live wire health uses hysteresis and ignores stale noisy windows", () => {
  const {
    createStudioEdgeHealthTracker,
    resolveStudioEdgeHealth,
  } = require("../src/features/runtime/studio-live-edge-labels.ts");
  const tracker = createStudioEdgeHealthTracker();
  const pair = "api-gateway->order-service";
  const t0 = Date.parse("2026-12-22T00:00:00Z");
  const row = (patch) => ({ client: "api-gateway", server: "order-service", rps: 5, p95Ms: 235, errorRatePercent: 0, stale: false, ...patch });
  const at = (offsetSec, patch) => resolveStudioEdgeHealth(tracker, "session-a", pair, row(patch), t0 + offsetSec * 1000);

  assert.equal(at(0, {}), "healthy");
  assert.equal(at(1, { p95Ms: 242 }), "healthy");
  // Three-window average (235+242+375)/3 > 250 enters degraded; one lower window does not flip it back.
  assert.equal(at(2, { p95Ms: 375 }), "degraded");
  assert.equal(at(3, { p95Ms: 239 }), "degraded");
  // Stale replay carrying a huge p95/error value must not change the decided state.
  assert.equal(at(4, { stale: true, p95Ms: 2000, errorRatePercent: 100 }), "degraded");
  // A single hard error (>=50%) goes red immediately and cannot clear on one calm window.
  assert.equal(at(5, { p95Ms: 375, errorRatePercent: 100 }), "down");
  assert.equal(at(6, { p95Ms: 235, errorRatePercent: 0 }), "down");
  // Two calm windows clear red, but smoothed latency remains amber until the 3-window mean < 220ms.
  assert.equal(at(7, { p95Ms: 235, errorRatePercent: 0 }), "degraded");
  assert.equal(at(8, { p95Ms: 150, errorRatePercent: 0 }), "healthy");

  // A moderate isolated error at 5 RPS (20%) never triggers red; it recovers smoothly after 3 calm windows.
  const t2 = createStudioEdgeHealthTracker();
  const at2 = (offsetSec, errorRatePercent) =>
    resolveStudioEdgeHealth(t2, "session-b", pair, row({ p95Ms: 100, errorRatePercent }), t0 + offsetSec * 1000);
  assert.equal(at2(0, 0), "healthy");
  assert.equal(at2(1, 20), "degraded");
  assert.equal(at2(2, 0), "degraded");
  assert.equal(at2(3, 0), "degraded");
  assert.equal(at2(4, 0), "healthy");
  // Session changes reset history instead of leaking the previous lab's colors.
  assert.equal(resolveStudioEdgeHealth(t2, "session-c", pair, row({ p95Ms: 100, errorRatePercent: 0 }), t0 + 9000), "healthy");

  // Regression E2E Live: healthy baseline p95 is ~235-243ms. After a transient spike turns amber, three
  // fresh baseline windows must clear it; a sub-220ms recovery band left the healthy edge amber forever.
  const e2e = createStudioEdgeHealthTracker();
  const at3 = (offsetSec, p95Ms) =>
    resolveStudioEdgeHealth(e2e, "session-e2e", pair, row({ p95Ms, errorRatePercent: 0 }), t0 + offsetSec * 1000);
  assert.equal(at3(0, 242), "healthy");
  assert.equal(at3(1, 242), "healthy");
  assert.equal(at3(2, 242), "healthy");
  assert.equal(at3(3, 2200), "degraded");
  assert.equal(at3(4, 242), "degraded");
  assert.equal(at3(5, 242), "degraded");
  assert.equal(at3(6, 242), "healthy");

  const obsSrc = fs.readFileSync(path.join(__dirname, "../src/features/runtime/studio-observability.tsx"), "utf8");
  assert.ok(obsSrc.includes("createStudioEdgeHealthTracker()") && obsSrc.includes("resolveStudioEdgeHealth("));
  assert.ok(obsSrc.includes("freshSgByPair.get(pairKey)"));
});
