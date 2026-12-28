const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
require.extensions[".ts"] = (module, file) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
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

const { buildSmartSnapshotPlan } = require("../src/features/runtime/studio-smart-snapshot.ts");
const {
  STUDIO_CAPACITY_ERROR_CODES,
  classifyStudioCapacityError,
  describeStudioTraceCoverage,
  getStudioCapacityCopy,
  getStudioCapacitySnapshotCopy,
  getStudioTraceCoverageCopy,
  normalizeStudioTraceStatus,
  readStudioCapacitySnapshot,
  studioEvidenceProvenanceCaveat,
  studioProvenanceCaveat,
} = require("../src/features/runtime/studio-live-status.ts");
const { publicErrorCode } = require("../src/lib/errors/api-error.ts");

function circuitData(overrides = {}) {
  return {
    sessionId: "sess-circuit",
    executionStatus: "RUNNING",
    services: ["api-gateway", "order-service", "payment-service"],
    exerciseCriteria: {
      exerciseType: "CIRCUIT_BREAKER",
      requiredTraceEdge: { from: "order-service", to: "payment-service" },
    },
    exerciseEvaluation: null,
    actions: [],
    topology: {
      version: 1,
      blocks: [
        { service: "api-gateway", label: "Gateway", canScale: false, initiallyStopped: false },
        { service: "order-service", label: "Orders", canScale: true, initiallyStopped: true },
        { service: "payment-service", label: "Payment", canScale: false, initiallyStopped: false },
      ],
      connections: [{ from: "order-service", to: "payment-service", protocol: "HTTP", controllerService: "order-service", initiallyStopped: false }],
    },
    telemetry: {
      observedAt: "2026-12-22T12:00:00Z",
      services: [
        { service: "api-gateway", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
        { service: "order-service", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
        { service: "payment-service", replicas: 1, runningReplicas: 1, stats: [], logs: "" },
      ],
      spans: [],
      interactions: [],
      serviceGraph: [],
      probe: { rps: 1, errorRatePercent: 0, p95Ms: 42 },
    },
    ...overrides,
  };
}

test("Smart Snapshot never calls config-only topology or unobserved required trace edges proven/LIVE", () => {
  const plan = buildSmartSnapshotPlan(circuitData(), { locale: "en" });
  const tracePath = plan.stats.find((s) => s.label === "Trace Path / p95");
  assert.ok(tracePath, "Trace Path stat must exist");
  assert.match(tracePath.value, /order-service → payment-service \(config only · not trace-observed\)/);
  assert.doesNotMatch(tracePath.value, /\bLIVE\b|\bOK\b|\bDOWN\b/);
  assert.equal(tracePath.tone, "warn");
  assert.equal(plan.focusEvidence, "config-only");
  assert.deepEqual(plan.focusServices, ["order-service", "payment-service"]);
  assert.match(plan.focusSummary, /config link only · not trace-proven/);
  assert.equal(plan.provenanceCaveat, studioProvenanceCaveat("en"));
  assert.ok(plan.suggestedNote.includes(studioProvenanceCaveat("en")));
  assert.match(plan.suggestedNote, /Only pairs observed in the actual runtime trace count as proven relationships/);

  const viPlan = buildSmartSnapshotPlan(circuitData(), { locale: "vi" });
  const viTracePath = viPlan.stats.find((s) => s.label === "Đường gọi / p95");
  assert.ok(viTracePath);
  assert.match(viTracePath.value, /chỉ cấu hình · chưa thấy trace/);
  assert.doesNotMatch(viTracePath.value, /\bLIVE\b|\bOK\b|\bDOWN\b/);
  assert.ok(viPlan.suggestedNote.includes(studioProvenanceCaveat("vi")));
  assert.match(viPlan.suggestedNote, /quan hệ đã được chứng minh/);
});

test("Smart Snapshot labels an observed trace edge by its real telemetry, not by topology", () => {
  const data = circuitData();
  data.telemetry = {
    ...data.telemetry,
    serviceGraph: [{ client: "order-service", server: "payment-service", rps: 2, errorsPerSec: 0, errorRatePercent: 0, p95Ms: 40 }],
    interactions: [{ traceId: "t1", fromService: "order-service", toService: "payment-service", parentSpanId: "p", childSpanId: "c" }],
  };
  const plan = buildSmartSnapshotPlan(data, { locale: "en" });
  const tracePath = plan.stats.find((s) => s.label === "Trace Path / p95");
  assert.ok(tracePath);
  assert.match(tracePath.value, /order-service → payment-service \(OK\)/);
  assert.doesNotMatch(tracePath.value, /config only|LIVE|DOWN/);
  assert.equal(tracePath.tone, "neutral");
  assert.equal(plan.focusEvidence, "observed");
  assert.doesNotMatch(plan.focusSummary, /config link only/);
  assert.ok(plan.provenanceCaveat.length > 20, "stem: provenance caveat stays attached even when edge is observed");
  assert.ok(plan.suggestedNote.includes(plan.provenanceCaveat));

  const failing = circuitData();
  failing.telemetry = {
    ...failing.telemetry,
    serviceGraph: [{ client: "order-service", server: "payment-service", rps: 2, errorsPerSec: 2, errorRatePercent: 100, p95Ms: 900 }],
  };
  const failingPlan = buildSmartSnapshotPlan(failing, { locale: "en" });
  const failingPath = failingPlan.stats.find((s) => s.label === "Trace Path / p95");
  assert.ok(failingPath);
  assert.match(failingPath.value, /100% err/);
  assert.equal(failingPath.tone, "bad");
});

test("Smart Snapshot baseline focus flags topology-only neighbors as config, not proven", () => {
  const plan = buildSmartSnapshotPlan(
    {
      executionStatus: "RUNNING",
      services: ["api-gateway", "order-service", "pricing-service", "inventory-service"],
      actions: [],
      exerciseCriteria: { exerciseType: "CHANGE_IMPACT", targetChangeAction: { action: "PAUSE", service: "pricing-service" } },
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
        spans: [], interactions: [], serviceGraph: [], probe: { rps: 2, errorRatePercent: 0, p95Ms: 95, routes: [] },
      },
    },
    { locale: "vi", selectedService: "inventory-service" },
  );
  assert.equal(plan.focusEvidence, "config-only");
  assert.ok(plan.focusServices.includes("order-service"));
  assert.match(plan.focusSummary, /chỉ liên kết cấu hình · chưa có trace/);
  assert.ok(plan.suggestedNote.includes(studioProvenanceCaveat("vi")));
});

test("Smart Snapshot auto-check is qualified as runtime-observed and carries the caveat", () => {
  const base = circuitData();
  const plan = buildSmartSnapshotPlan(
    {
      ...base,
      exerciseCriteria: {
        ...base.exerciseCriteria,
        exerciseType: "CHANGE_IMPACT",
        targetChangeAction: { action: "PAUSE", service: "payment-service" },
      },
      exerciseEvaluation: {
        exerciseType: "CHANGE_IMPACT",
        predictionRequired: true,
        predictionLocked: true,
        predictedServices: ["order-service"],
        observedAffectedServices: ["order-service"],
        impact: { truePositives: ["order-service"], falsePositives: [], falseNegatives: [], precision: 1, recall: 1, f1Score: 1 },
        rules: [{ id: "r1", label: "Observed trace order-service -> payment-service", metric: "TRACE_EDGE", target: "order-service->payment-service", operator: "GTE", threshold: 1, observedValue: 1, passed: true, reason: "OK" }],
        passedRules: 1, totalRules: 1, evaluated: true, autoScorePercent: 100, passed: true,
      },
      actions: [{ actionId: "a1", action: "PAUSE", service: "payment-service", status: "CONFIRMED", result: { metricsBefore: { errorRatePercent: 0 }, metricsAfter: { errorRatePercent: 20 }, replicasBefore: 1, replicasAfter: 0 } }],
    },
    { locale: "en", includeAutoCheck: true },
  );
  assert.ok(plan.autoCheckSummary);
  assert.match(plan.autoCheckSummary.text, /Auto-check \(runtime-observed\)/);
  assert.ok(plan.suggestedNote.includes("Auto-check (runtime-observed)"));
  assert.ok(plan.suggestedNote.includes(studioProvenanceCaveat("en")));
  assert.ok(plan.autoCheckSummary.text.includes("F1 100%"), "existing auto-check metrics remain intact");
});

test("Capacity classifier recognizes real Studio limit codes and optional metadata; unrelated errors stay null", () => {
  assert.deepEqual([...STUDIO_CAPACITY_ERROR_CODES], ["USER_ACTIVE_SESSION_LIMIT", "RUN_COOLDOWN_ACTIVE", "STUDIO_QUEUE_FULL", "STUDIO_CAPACITY_FULL"]);
  const queue = classifyStudioCapacityError({ status: 409, code: "STUDIO_QUEUE_FULL", details: { queuedSessions: 3 } });
  assert.equal(queue && queue.kind, "QUEUE_FULL");
  assert.equal(queue.queuedSessions, 3);
  const queueEn = getStudioCapacityCopy(queue, "en");
  const queueVi = getStudioCapacityCopy(queue, "vi");
  assert.match(queueEn.title, /Studio practice slots are full/);
  assert.match(queueEn.body, /All Studio practice slots are busy/);
  assert.match(queueVi.title, /Studio đang đầy slot thực hành/);
  assert.match(queueVi.body, /Tất cả slot thực hành đang bận/);
  assert.ok(queueEn.metrics.some((m) => m.value === "3"));
  assert.equal(queueEn.retryDisabled, false);
  assert.match(queueEn.retryLabel, /Try again/);

  const capacity = classifyStudioCapacityError({ status: 429, code: "STUDIO_CAPACITY_FULL", details: { active: 1, limit: 1, queued: 4, retryAfterSeconds: 20 } });
  assert.equal(capacity && capacity.kind, "CAPACITY_FULL");
  assert.equal(capacity.activeSlots, 1);
  assert.equal(capacity.maxSlots, 1);
  assert.equal(capacity.queuedSessions, 4);
  assert.equal(capacity.retryAfterSeconds, 20);
  const capVi = getStudioCapacityCopy(capacity, "vi");
  assert.match(capVi.title, /Studio đang đầy slot thực hành/);
  assert.ok(capVi.metrics.some((m) => m.value === "1/1"));
  assert.ok(capVi.hint && /không cần tải lại trang/.test(capVi.hint));

  const active = classifyStudioCapacityError({ status: 409, code: "USER_ACTIVE_SESSION_LIMIT", details: { activeSessionId: "11111111-2222-3333-4444-555555555555" } });
  assert.equal(active && active.kind, "USER_ACTIVE");
  assert.equal(active.activeSessionId, "11111111-2222-3333-4444-555555555555");
  const activeEn = getStudioCapacityCopy(active, "en");
  assert.match(activeEn.title, /already have an active Studio Live session/);
  assert.match(activeEn.stopOldLabel || "", /Stop old session/);

  // Backend-shaped payload: RuntimeQueueCoordinator.capacityDetails() merged into the 409
  // (maxActive=1, one active session) must surface as slots 1/1 in the panel copy.
  const backendShaped = classifyStudioCapacityError({
    status: 409, code: "USER_ACTIVE_SESSION_LIMIT",
    details: {
      activeSessionId: "11111111-2222-3333-4444-555555555555", activeUserSessions: 1, maxActiveUserSessions: 1,
      activeSessions: 1, maxActiveSessions: 1, availableSlots: 0, queuedSessions: 0, maxQueuedSessions: 5,
      oldestWaitSeconds: 0, allocationMode: "CAPPED", atCapacity: true, queueFull: false,
    },
  });
  assert.equal(backendShaped && backendShaped.kind, "USER_ACTIVE");
  assert.equal(backendShaped && backendShaped.activeSlots, 1);
  assert.equal(backendShaped && backendShaped.maxSlots, 1);
  assert.equal(backendShaped && backendShaped.atCapacity, true);
  const backendCopy = getStudioCapacityCopy(backendShaped, "en");
  assert.ok(backendCopy.metrics.some((m) => m.value === "1/1"), "USER_ACTIVE panel shows global slots 1/1 from backend details");

  const cooldown = classifyStudioCapacityError({ status: 409, code: "RUN_COOLDOWN_ACTIVE", retryAfter: 12, details: { retryAfterSeconds: 12 } });
  assert.equal(cooldown && cooldown.kind, "COOLDOWN");
  assert.equal(cooldown.retryAfterSeconds, 12);
  const coldCopy = getStudioCapacityCopy(cooldown, "en", { cooldownRemainingSec: 5 });
  assert.equal(coldCopy.retryDisabled, true);
  assert.match(coldCopy.retryLabel, /Try again in 5s/);
  assert.match(coldCopy.body, /5 seconds/);
  const readyCopy = getStudioCapacityCopy(cooldown, "vi", { cooldownRemainingSec: 0 });
  assert.equal(readyCopy.retryDisabled, false);
  assert.match(readyCopy.retryLabel, /^Thử lại$/);

  const messageOnly = classifyStudioCapacityError({ status: 409, message: "The Studio Live queue is full (2 sessions waiting). Please retry in a few moments." });
  assert.equal(messageOnly && messageOnly.kind, "QUEUE_FULL");
  assert.equal(classifyStudioCapacityError({ status: 409, code: "STUDIO_SESSION_NOT_RUNNING", message: "Studio session is not running." }), null);
  assert.equal(classifyStudioCapacityError({ status: 409, message: "The model version has changed; simultaneous edit." }), null);
  assert.equal(classifyStudioCapacityError(new Error("network down")), null);
  assert.equal(getStudioCapacityCopy(null, "en"), null);
});

test("Trace coverage distinguishes NONE/UNAVAILABLE/PARTIAL/COMPLETE and never invents percentages", () => {
  assert.equal(normalizeStudioTraceStatus("partial"), "PARTIAL");
  assert.equal(normalizeStudioTraceStatus("COMPLETED"), "COMPLETE");
  assert.equal(normalizeStudioTraceStatus("no_trace"), "NONE");
  assert.equal(normalizeStudioTraceStatus("NOT_AVAILABLE"), "UNAVAILABLE");
  assert.equal(normalizeStudioTraceStatus("something-else"), null);

  const partial = describeStudioTraceCoverage({
    traceStatus: "PARTIAL",
    evidenceStatus: "AVAILABLE",
    traceQuality: "PartialForCapturedData",
    capturedSpanCount: 17,
    services: ["api-gateway", "order-service", "payment-service"],
    telemetry: {
      spans: [
        { runtimeService: "api-gateway" },
        { runtimeService: "order-service" },
        { runtimeService: "order-service" },
      ],
      interactions: [{ fromService: "api-gateway", toService: "order-service" }],
      serviceGraph: [{ client: "api-gateway", server: "order-service" }, { client: "order-service", server: "payment-service" }],
      warnings: ["collector timed out"],
    },
  });
  assert.equal(partial.status, "PARTIAL");
  assert.equal(partial.telemetryDerived, false, "receipt PARTIAL always wins over telemetry derivation");
  assert.equal(partial.capturedSpanCount, 17);
  assert.equal(partial.telemetrySpanCount, 3);
  assert.equal(partial.observedPairCount, 2);
  assert.equal(partial.servicesWithSpansCount, 2);
  assert.equal(partial.totalServiceCount, 3);
  assert.deepEqual(partial.warnings, ["collector timed out"]);
  const partialEn = getStudioTraceCoverageCopy(partial, "en");
  const partialVi = getStudioTraceCoverageCopy(partial, "vi");
  assert.match(partialEn.label, /PARTIAL/);
  assert.match(partialEn.explanation, /not all services or call paths were captured/);
  assert.match(partialEn.explanation, /NO proof/);
  assert.match(partialVi.explanation, /KHÔNG có bằng chứng/);
  assert.match(partialEn.countsText || "", /17 captured spans/);
  assert.match(partialEn.countsText || "", /2 observed service pairs/);
  assert.doesNotMatch(partialEn.explanation, /%/);
  assert.equal(partialEn.tone, "warn");

  const complete = describeStudioTraceCoverage({ traceStatus: "COMPLETE", capturedSpanCount: 5, services: ["a", "b"] });
  assert.equal(complete.status, "COMPLETE");
  assert.equal(complete.telemetryDerived, false, "receipt COMPLETE always wins over telemetry derivation");
  const completeCopy = getStudioTraceCoverageCopy(complete, "en");
  assert.match(completeCopy.label, /COMPLETE/);
  assert.match(completeCopy.explanation, /Only pairs actually observed in the trace are proven/);
  assert.equal(completeCopy.tone, "good");

  const none = describeStudioTraceCoverage({ traceStatus: "NONE", services: ["a"], telemetry: { spans: [], interactions: [], serviceGraph: [] } });
  assert.equal(none.status, "NONE");
  assert.equal(none.telemetryDerived, false, "NONE with no telemetry stays plain NONE");
  assert.match(getStudioTraceCoverageCopy(none, "vi").explanation, /Chưa có quan hệ runtime nào được chứng minh/);

  const unavailable = describeStudioTraceCoverage({ traceStatus: "UNAVAILABLE", evidenceStatus: "UNAVAILABLE" });
  assert.equal(unavailable.status, "UNAVAILABLE");
  assert.match(getStudioTraceCoverageCopy(unavailable, "en").explanation, /UNAVAILABLE/);

  const evidenceUnavailable = describeStudioTraceCoverage({ evidenceStatus: "UNAVAILABLE", services: ["a"] });
  assert.equal(evidenceUnavailable.status, "UNAVAILABLE");

  const unknown = describeStudioTraceCoverage({ services: ["a", "b"], telemetry: { spans: [{ runtimeService: "a" }], interactions: [], serviceGraph: [] } });
  assert.equal(unknown.status, "UNKNOWN", "missing traceStatus must not be guessed as PARTIAL/COMPLETE");
  assert.equal(unknown.telemetryDerived, true, "live telemetry spans derive a live-observed display state");
  assert.equal(unknown.rawStatus, null);
  const unknownCopy = getStudioTraceCoverageCopy(unknown, "en");
  assert.match(unknownCopy.label, /LIVE-OBSERVED \(telemetry\)/);
  assert.equal(unknownCopy.shortLabel, "Trace live-observed");
  assert.match(unknownCopy.explanation, /live telemetry already shows observed spans\/calls/);
  assert.match(unknownCopy.countsText || "", /1 captured span/);
  assert.doesNotMatch(unknownCopy.explanation, /100%|0%/);
  assert.match(getStudioTraceCoverageCopy(unknown, "vi").label, /ĐANG QUAN SÁT TRỰC TIẾP/);

  const noneWithTelemetry = describeStudioTraceCoverage({
    traceStatus: "NONE",
    services: ["api-gateway", "order-service"],
    telemetry: {
      spans: [{ runtimeService: "api-gateway" }, { runtimeService: "order-service" }],
      interactions: [{ fromService: "api-gateway", toService: "order-service" }],
      serviceGraph: [],
    },
  });
  assert.equal(noneWithTelemetry.status, "NONE", "raw receipt token preserved");
  assert.equal(noneWithTelemetry.rawStatus, "NONE", "popover keeps receipt rawStatus");
  assert.equal(noneWithTelemetry.telemetryDerived, true, "NONE receipt + live telemetry shows live-observed instead of plain NONE");
  const liveCopy = getStudioTraceCoverageCopy(noneWithTelemetry, "en");
  assert.match(liveCopy.label, /LIVE-OBSERVED/);
  assert.match(liveCopy.explanation, /not reported a final trace status yet/);
  assert.match(liveCopy.countsText || "", /2 captured spans/);
  assert.equal(liveCopy.tone, "warn");
  assert.doesNotMatch(liveCopy.explanation, /%/, "telemetry derivation never invents a coverage percentage");

  const interactionsOnly = describeStudioTraceCoverage({
    services: ["a", "b"],
    telemetry: { spans: [], interactions: [{ fromService: "a", toService: "b" }], serviceGraph: [] },
  });
  assert.equal(interactionsOnly.telemetryDerived, true, "interactions without spans still derive live-observed");
});

test("Studio Live UI surfaces capacity and trace trust states and evidence cards carry caveats", () => {
  const standalone = fs.readFileSync(path.join(root, "src/features/runtime/standalone-studio-live.tsx"), "utf8");
  assert.ok(standalone.includes("classifyStudioCapacityError"));
  assert.ok(standalone.includes("getStudioCapacityCopy"));
  assert.ok(standalone.includes("data-testid=\"studio-capacity-notice\""));
  assert.ok(standalone.includes("data-capacity-kind={capacityNotice.kind}"));
  assert.ok(standalone.includes("onClick={retryStudioStart}"));
  assert.ok(standalone.includes("stopOldStudioSession"));
  assert.ok(standalone.includes("handleStartStudioError"), "start errors route through the capacity handler");
  assert.ok(standalone.includes("stopOldStudioSession(conflictTargetSessionId)"));
  assert.ok(standalone.includes("studio-capacity-indicator"));
  assert.ok(standalone.includes("studio-capacity-popover"));
  assert.ok(standalone.includes("readStudioCapacitySnapshot(studioStateQuery.data)"));
  assert.ok(standalone.includes("studio-trace-coverage-indicator"));
  assert.ok(standalone.includes("studio-trace-coverage-popover"));
  assert.ok(!standalone.includes("studio-trace-coverage-banner"));
  assert.ok(standalone.includes("describeStudioTraceCoverage(studioStateQuery.data)"));
  assert.ok(standalone.includes("traceStatus: {traceCoverage.rawStatus"));
  assert.ok(!standalone.includes("STUDIO_CAPACITY_FULL\": \"\""), "no placeholder backend code");
  assert.ok(!standalone.includes("coveragePercent"), "no fabricated coverage percentage");

  const backend = fs.readFileSync(path.join(root, "src/features/runtime/backend.tsx"), "utf8");
  assert.ok(backend.includes("describeStudioTraceCoverage(session.data)"));
  assert.ok(backend.includes("runtime-trace-coverage-detail"));
  assert.ok(backend.includes("traceStatus: {traceCoverage.rawStatus"));
  assert.ok(/observed && session\.data\?\.traceStatus\?\.toUpperCase\(\) === "PARTIAL"/.test(backend), "legacy partial notice predicate must remain");

  const runtimeEvidence = fs.readFileSync(path.join(root, "src/features/runtime/studio-evidence.tsx"), "utf8");
  assert.ok(runtimeEvidence.includes("studioProvenanceCaveat"));
  assert.ok(runtimeEvidence.includes("studio-snapshot-provenance-caveat"));
  assert.ok(runtimeEvidence.includes("studio-replay-provenance-caveat"));
  assert.ok(runtimeEvidence.includes("studio-snapshot-lightbox-provenance-caveat"));
  assert.ok(runtimeEvidence.includes("studioProvenanceCaveat(\"en\")"), "exported HTML report includes caveat");

  const submissionEvidence = fs.readFileSync(path.join(root, "src/features/submissions/studio-evidence.tsx"), "utf8");
  assert.ok(submissionEvidence.includes("studioEvidenceProvenanceCaveat"));
  assert.ok(submissionEvidence.includes("submission-snapshot-provenance-caveat"));
  assert.ok(submissionEvidence.includes("submission-snapshot-lightbox-provenance-caveat"));
  assert.ok(submissionEvidence.includes("Snapshot integrity verified by MAVIS"));
  assert.ok(submissionEvidence.includes("Đã xác thực toàn vẹn ảnh chụp bởi MAVIS"));
  assert.ok(!submissionEvidence.includes("\"Verified by MAVIS\", \"Đã xác thực bởi MAVIS\""));
  assert.ok(submissionEvidence.includes("Luồng gọi đã quan sát"));

  const contracts = fs.readFileSync(path.join(root, "src/lib/api/contracts.ts"), "utf8");
  assert.ok(contracts.includes("traceStatus: z.string().nullish(),"));
  assert.ok(contracts.includes("capturedSpanCount: z.number().int().nonnegative().nullable().optional(),"));
  assert.ok(contracts.includes("mappingStatus: z.string().nullish(),"));
  assert.ok(contracts.includes("allocationMode: z.string().nullable().optional(),"));
  assert.ok(contracts.includes("oldestWaitSeconds: z.number().int().nonnegative().nullable().optional(),"));
});

test("Capacity backend codes are recognized as public error codes (incl. forward-compatible STUDIO_CAPACITY_FULL)", () => {
  assert.equal(publicErrorCode("USER_ACTIVE_SESSION_LIMIT"), "USER_ACTIVE_SESSION_LIMIT");
  assert.equal(publicErrorCode("STUDIO_QUEUE_FULL"), "STUDIO_QUEUE_FULL");
  assert.equal(publicErrorCode("STUDIO_CAPACITY_FULL"), "STUDIO_CAPACITY_FULL");
});

test("Studio capacity snapshot exposes active/max/queue/wait data before errors and merges defensively", () => {
  const snapshot = readStudioCapacitySnapshot({
    services: ["api-gateway", "order-service"],
    capacity: {
      activeSessions: 1, maxActiveSessions: 1, availableSlots: 0, queuedSessions: 2, maxQueuedSessions: 5,
      oldestWaitSeconds: 65, allocationMode: "CAPPED", atCapacity: true, queueFull: false, queuePosition: 3,
    },
  });
  assert.ok(snapshot);
  assert.equal(snapshot.activeSessions, 1);
  assert.equal(snapshot.maxActiveSessions, 1);
  assert.equal(snapshot.availableSlots, 0);
  assert.equal(snapshot.queuedSessions, 2);
  assert.equal(snapshot.maxQueuedSessions, 5);
  assert.equal(snapshot.oldestWaitSeconds, 65);
  assert.equal(snapshot.atCapacity, true);
  assert.equal(snapshot.queuePosition, 3);
  const queuedVi = getStudioCapacitySnapshotCopy(snapshot, "vi");
  assert.ok(queuedVi);
  assert.equal(queuedVi.label, "Hàng đợi #3");
  assert.match(queuedVi.detail, /Slot 1\/1/);
  assert.match(queuedVi.detail, /Chờ 2\/5/);
  assert.match(queuedVi.detail, /Chờ lâu nhất 1m 5s/);
  assert.equal(queuedVi.tone, "warn");
  const full = readStudioCapacitySnapshot({ capacity: { ...snapshot, queueFull: true, queuePosition: null } });
  assert.equal(getStudioCapacitySnapshotCopy(full, "en").label, "Queue full");

  const notice = classifyStudioCapacityError({
    status: 409, code: "STUDIO_QUEUE_FULL",
    details: { activeSessions: 1, maxActiveSessions: 1, availableSlots: 0, queuedSessions: 2, maxQueuedSessions: 5, oldestWaitSeconds: 65 },
  });
  assert.ok(notice);
  assert.equal(notice.activeSlots, 1);
  assert.equal(notice.maxSlots, 1);
  assert.equal(notice.availableSlots, 0);
  assert.equal(notice.maxQueuedSessions, 5);
  assert.equal(notice.oldestWaitSeconds, 65);
  const detailCopy = getStudioCapacityCopy(notice, "vi");
  assert.ok(detailCopy.metrics.some((m) => m.value === "1/1"));
  assert.ok(detailCopy.metrics.some((m) => m.value === "2/5"));
  assert.ok(detailCopy.metrics.some((m) => m.value === "1m 5s"));
  const merged = getStudioCapacityCopy(
    { ...notice, activeSlots: null, maxSlots: null, availableSlots: null, queuedSessions: null, maxQueuedSessions: null, oldestWaitSeconds: null },
    "vi",
    { snapshot },
  );
  assert.ok(merged.metrics.some((m) => m.value === "1/1"));
  assert.ok(merged.metrics.some((m) => m.value === "2/5"));
});

test("Smart Snapshot HUD carries the provenance caveat footer", () => {
  const smart = fs.readFileSync(path.join(root, "src/features/runtime/studio-smart-snapshot.ts"), "utf8");
  assert.ok(smart.includes('| "provenanceCaveat"'), "overlay Pick carries provenanceCaveat");
  const workbench = fs.readFileSync(path.join(root, "src/features/runtime/live-studio-workbench.tsx"), "utf8");
  assert.ok(workbench.includes("provenanceCaveat: smartSnapshotPlan.provenanceCaveat"));
  const controls = fs.readFileSync(path.join(root, "src/features/runtime/studio-controls.tsx"), "utf8");
  assert.ok(controls.includes("provenanceCaveat: plan.provenanceCaveat"));
  const obs = fs.readFileSync(path.join(root, "src/features/runtime/studio-observability.tsx"), "utf8");
  assert.ok(obs.includes("caveatRowH"), "safe zone reserves a caveat row");
  assert.ok(obs.includes("Provenance caveat footer"), "HUD stamps the caveat footer line");
  assert.ok(obs.includes("Boolean(overlay.provenanceCaveat?.trim())"), "HUD enables the caveat row only when a caveat exists");
  assert.ok(obs.includes("fitCanvasText(ctx, overlay.provenanceCaveat.trim()"), "caveat text is fitted to the HUD width");
});
