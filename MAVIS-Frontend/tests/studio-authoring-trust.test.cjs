const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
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
  ENDPOINT_ORIGIN_LABELS,
  classifyScenarioStepTrust,
  classifyStaticStudioEdge,
  computeMultiTargetBlastRadius,
  computeStaticBlastRadius,
  endpointOriginOf,
  endpointPathMatches,
  evaluateEndpointCoverage,
  extractRepoEndpointOptions,
  findMatchingDetectedEndpoint,
  getBaselineFailureGuidance,
  isVerifiedStaticStudioEdge,
  mergeStaticStudioEdgeProvenance,
  normalizeRejectedStepRoutes,
  normalizedAdjustedStepCount,
  parseScenarioGroundingSummary,
  resolveScenarioGroundingRejection,
  partitionStaticStudioEdges,
  resolveModelServiceEdges,
  smartPickBaselineEndpoint,
  smartPickCoveringEndpoints,
  summarizeScenarioTrust,
} = require("../src/features/runtime/studio-authoring-helpers.ts");

test("Only provenance kind === verified expands static/multi-target blast radius", () => {
  const edges = [
    { from: "api-gateway", to: "order-service", originLayer: "STATIC", resolutionStatus: "RESOLVED" },
    { from: "order-service", to: "payment-service", originLayer: "STATIC", resolutionStatus: "RESOLVED" },
    { from: "ai-caller", to: "payment-service", originLayer: "STATIC", resolutionStatus: "RESOLVED", evidenceBasis: "AI_C4_SKILL" },
    { from: "config-caller", to: "payment-service", originLayer: "DEPLOYMENT", resolutionStatus: "RESOLVED", protocol: "DECLARED_COMPOSE" },
    { from: "ambiguous-caller", to: "payment-service", originLayer: "STATIC", resolutionStatus: "AMBIGUOUS" },
    { from: "runtime-caller", to: "payment-service", originLayer: "STATIC_AND_RUNTIME", resolutionStatus: "RESOLVED" },
    { from: "config-order", to: "order-service", originLayer: "CONFIG", resolutionStatus: "RESOLVED", protocol: "CONFIGURED_ENDPOINT" },
  ];
  assert.equal(isVerifiedStaticStudioEdge(edges[0]), true);
  assert.equal(isVerifiedStaticStudioEdge(edges[2]), false);
  assert.equal(classifyStaticStudioEdge(edges[3]), "config");
  const partition = partitionStaticStudioEdges(edges);
  assert.equal(partition.verified.length, 2);
  assert.equal(partition.excludedCount, 5);

  const blast = computeStaticBlastRadius("payment-service", edges);
  assert.deepEqual([...blast.upstreamImpacted].sort(), ["api-gateway", "order-service"]);
  assert.deepEqual([...blast.impactedEdgeKeys].sort(), [
    "api-gateway->order-service",
    "order-service->payment-service",
  ]);
  assert.equal(blast.excludedEdgeCount, 5, "non-verified edges must be counted as excluded");
  assert.ok(!blast.upstreamImpacted.includes("ai-caller"));
  assert.ok(!blast.upstreamImpacted.includes("config-caller"));
  assert.ok(!blast.upstreamImpacted.includes("ambiguous-caller"));
  assert.ok(!blast.upstreamImpacted.includes("runtime-caller"));

  const multi = computeMultiTargetBlastRadius(["payment-service"], edges);
  assert.deepEqual(multi.directImpacted, ["order-service"]);
  assert.deepEqual(multi.indirectImpacted, ["api-gateway"]);
  assert.equal(multi.excludedEdgeCount, 5);
  assert.deepEqual([...multi.impactedEdgeKeys].sort(), [
    "api-gateway->order-service",
    "order-service->payment-service",
  ]);

  // Legacy plain {from,to} edges keep prior verified behavior.
  const legacy = computeStaticBlastRadius("payment-service", [
    { from: "gateway", to: "order-service" },
    { from: "order-service", to: "payment-service" },
  ]);
  assert.deepEqual([...legacy.upstreamImpacted].sort(), ["gateway", "order-service"]);
  assert.equal(legacy.excludedEdgeCount, 0);
});

test("Duplicate AI/unverified provenance cannot be masked by a verified pair observation", () => {
  const elements = [
    { id: "api-gateway", name: "api-gateway" },
    { id: "order-service", name: "order-service" },
    { id: "payment-service", name: "payment-service" },
  ];
  const resolved = resolveModelServiceEdges(
    {
      elements,
      edges: [
        { from: "api-gateway", to: "order-service", originLayer: "STATIC", resolutionStatus: "RESOLVED" },
        { from: "order-service", to: "payment-service", originLayer: "STATIC", resolutionStatus: "RESOLVED" },
        {
          from: "order-service",
          to: "payment-service",
          originLayer: "STATIC",
          resolutionStatus: "RESOLVED",
          properties: { evidenceBasis: "AI_C4_SKILL" },
        },
      ],
    },
    { "api-gateway": "api-gateway", "order-service": "order-service", "payment-service": "payment-service" },
    ["api-gateway", "order-service", "payment-service"],
  );
  assert.equal(resolved.length, 2);
  const orderToPayment = resolved.find((edge) => edge.from === "order-service" && edge.to === "payment-service");
  assert.ok(orderToPayment, "pair must still be returned for full display");
  assert.notEqual(classifyStaticStudioEdge(orderToPayment), "verified");
  const blast = computeStaticBlastRadius("payment-service", resolved);
  assert.deepEqual(blast.upstreamImpacted, []);
  assert.equal(blast.excludedEdgeCount, 1);

  const merged = mergeStaticStudioEdgeProvenance(
    { from: "order-service", to: "payment-service", originLayer: "STATIC", resolutionStatus: "RESOLVED" },
    { originLayer: "DEPLOYMENT", resolutionStatus: "RESOLVED", protocol: "DECLARED_COMPOSE" },
  );
  assert.notEqual(classifyStaticStudioEdge(merged), "verified");
});

test("Auto-cover and reachability ignore AI/config/runtime/unverified edges; verified edges still cover", () => {
  const services = [
    "api-gateway",
    "order-service",
    "payment-service",
    "ai-leaf-service",
    "config-leaf-service",
    "runtime-leaf-service",
    "ambiguous-leaf-service",
  ];
  const edges = [
    { from: "api-gateway", to: "order-service", originLayer: "STATIC", resolutionStatus: "RESOLVED" },
    { from: "order-service", to: "payment-service", originLayer: "STATIC", resolutionStatus: "RESOLVED" },
    { from: "payment-service", to: "ai-leaf-service", originLayer: "STATIC", resolutionStatus: "RESOLVED", evidenceBasis: "AI_C4_SKILL" },
    { from: "payment-service", to: "config-leaf-service", originLayer: "DEPLOYMENT", resolutionStatus: "RESOLVED", protocol: "DECLARED_COMPOSE" },
    { from: "payment-service", to: "runtime-leaf-service", originLayer: "STATIC_AND_RUNTIME", resolutionStatus: "RESOLVED" },
    { from: "payment-service", to: "ambiguous-leaf-service", originLayer: "STATIC", resolutionStatus: "AMBIGUOUS" },
  ];
  const endpointOptions = [
    { path: "/api/v1/checkout/live-flow", label: "GET /api/v1/checkout/live-flow (api-gateway)", service: "api-gateway", verified: true, origin: "repo" },
    { path: "/api/v1/ai-ghost", label: "GET /api/v1/ai-ghost (api-gateway)", service: "api-gateway", verified: false, origin: "ai" },
    { path: "/api/v1/manual-ghost", label: "GET /api/v1/manual-ghost (api-gateway)", service: "api-gateway", verified: false, origin: "manual" },
  ];

  const cover = smartPickCoveringEndpoints({ endpointOptions, services, edges, maxEndpoints: 4 });
  assert.deepEqual(cover.paths, ["/api/v1/checkout/live-flow"], "only repo-verified options may be picked");
  assert.deepEqual(cover.coveredServices, ["api-gateway", "order-service", "payment-service"]);
  assert.deepEqual(cover.uncoveredServices, [
    "ai-leaf-service",
    "config-leaf-service",
    "runtime-leaf-service",
    "ambiguous-leaf-service",
  ]);
  assert.equal(cover.excludedEdgeCount, 4);

  const coverage = evaluateEndpointCoverage({
    selectedPaths: ["/api/v1/checkout/live-flow"],
    endpointOptions,
    services,
    edges,
  });
  assert.deepEqual(coverage.coveredServices, ["api-gateway", "order-service", "payment-service"]);
  assert.equal(coverage.excludedEdgeCount, 4);

  // Adding a verified edge really does expand coverage (filter is not over-broad).
  const coverWithVerifiedLeaf = smartPickCoveringEndpoints({
    endpointOptions,
    services,
    edges: [...edges, { from: "payment-service", to: "ai-leaf-service", originLayer: "STATIC", resolutionStatus: "RESOLVED" }],
    maxEndpoints: 4,
  });
  assert.ok(coverWithVerifiedLeaf.coveredServices.includes("ai-leaf-service"));

  // Unverified options are never recommended when no verified GET route exists.
  const onlyUnverified = [{ path: "/api/ghost", label: "GET /api/ghost", verified: false, origin: "ai" }];
  const fallback = smartPickBaselineEndpoint({
    endpointOptions: onlyUnverified,
    currentPath: "/health",
    targetService: "payment-service",
    edges,
  });
  assert.equal(fallback.path, "/health");
  assert.equal(fallback.recommendedPath, "/health");
  const custom = smartPickBaselineEndpoint({
    endpointOptions: onlyUnverified,
    currentPath: "/custom/path",
    targetService: "payment-service",
    edges,
  });
  assert.equal(custom.path, "/custom/path");
  assert.equal(custom.autoUpgraded, false);
});

test("Endpoint options expose origin labels: repo, AI, manual and fallback; only detected matches are verified", () => {
  const options = extractRepoEndpointOptions(
    {
      detectedEndpoints: [
        { method: "GET", service: "orders-api", path: "/api/orders/{id}" },
        { method: "GET", service: "orders-api", path: "/api/orders" },
      ],
      scenario: {
        steps: [
          { method: "GET", service: "orders-api", path: "/api/orders/42", source: "AI + Static Analysis" },
          { method: "GET", service: "orders-api", path: "/api/unknown/ghost", source: "AI + Static Analysis" },
          { method: "GET", service: "orders-api", path: "/api/manual/probe", source: "User defined" },
        ],
      },
    },
    "/custom/current",
  );
  const byPath = (p) => options.find((option) => option.path === p);
  assert.equal(byPath("/api/orders")?.origin, "repo");
  assert.equal(byPath("/api/orders")?.verified, true);
  assert.equal(byPath("/api/orders/42")?.verified, true, "concrete path value matching {id} route is repo-verified");
  assert.equal(byPath("/api/orders/42")?.origin, "repo");
  assert.equal(byPath("/api/unknown/ghost")?.verified, undefined);
  assert.equal(byPath("/api/unknown/ghost")?.origin, "ai");
  assert.equal(byPath("/api/manual/probe")?.origin, "manual");
  assert.notEqual(byPath("/api/manual/probe")?.verified, true);
  assert.equal(byPath("/custom/current")?.origin, "manual");
  assert.equal(byPath("/health")?.origin, "fallback");
  assert.notEqual(byPath("/health")?.verified, true);

  // A saved current path earns repo-verified only when it matches a detected route shape.
  const currentMatched = extractRepoEndpointOptions(
    { detectedEndpoints: [{ method: "GET", service: "orders-api", path: "/api/orders/{id}" }] },
    "/api/orders/42",
  ).find((option) => option.path === "/api/orders/42");
  assert.equal(currentMatched?.origin, "repo");
  assert.equal(currentMatched?.verified, true);

  // Legacy profile with no detectedEndpoints must not bless AI scenario paths as repo-verified.
  const legacy = extractRepoEndpointOptions({
    scenario: { steps: [{ method: "GET", service: "orders-api", path: "/api/scenario-only", source: "AI + Static Analysis" }] },
  });
  assert.equal(legacy.find((o) => o.path === "/api/scenario-only")?.origin, "ai");
  assert.notEqual(legacy.find((o) => o.path === "/api/scenario-only")?.verified, true);

  assert.equal(endpointOriginOf({ path: "/x", verified: true }), "repo");
  assert.equal(endpointOriginOf({ path: "/custom" }), "manual");
  assert.equal(endpointOriginOf({ path: "/health" }), "fallback");
  assert.equal(ENDPOINT_ORIGIN_LABELS.repo.en, "Repo-scanned");
  assert.equal(ENDPOINT_ORIGIN_LABELS.repo.vi, "Đã quét repo");
  assert.equal(ENDPOINT_ORIGIN_LABELS.ai.vi, "AI gợi ý");
  assert.equal(ENDPOINT_ORIGIN_LABELS.manual.vi, "Người dùng nhập");
  assert.equal(ENDPOINT_ORIGIN_LABELS.fallback.vi, "Mặc định");

  assert.equal(endpointPathMatches("/api/orders/42", "/api/orders/{id}"), true);
  assert.equal(endpointPathMatches("/api/orders/{{V0}}", "/api/orders/{id}"), true);
  assert.equal(endpointPathMatches("/api/orders/42/items", "/api/orders/{id}"), false);
  assert.ok(findMatchingDetectedEndpoint({ method: "get", path: "/api/orders/42" }, [{ method: "GET", path: "/api/orders/{id}" }]));
});

test("Scenario step trust flags AI/manual paths not matching scanned endpoints and summarizes counts", () => {
  const detected = [
    { method: "GET", path: "/api/orders/{id}" },
    { method: "POST", path: "/api/orders" },
  ];
  const matched = classifyScenarioStepTrust(
    { method: "GET", path: "/api/orders/42", source: "AI + Static Analysis" },
    detected,
  );
  assert.equal(matched.verified, true);
  assert.equal(matched.origin, "repo");
  assert.equal(matched.reason, "matched_repo");

  const ghost = classifyScenarioStepTrust(
    { method: "GET", path: "/api/unknown", source: "AI + Static Analysis" },
    detected,
  );
  assert.equal(ghost.verified, false);
  assert.equal(ghost.origin, "ai");
  assert.equal(ghost.reason, "not_in_repo");
  assert.match(ghost.messageEn, /No scanned repository endpoint/i);
  assert.match(ghost.messageVi, /chưa|không có endpoint/i);

  const methodMismatch = classifyScenarioStepTrust(
    { method: "DELETE", path: "/api/orders/42", source: "User edited" },
    detected,
  );
  assert.equal(methodMismatch.verified, false);
  assert.equal(methodMismatch.origin, "manual");
  assert.equal(methodMismatch.reason, "method_mismatch");

  const noScan = classifyScenarioStepTrust(
    { method: "GET", path: "/api/orders", source: "User defined" },
    [],
  );
  assert.equal(noScan.reason, "no_repo_endpoints");
  assert.equal(noScan.verified, false);

  const summary = summarizeScenarioTrust(
    [
      { method: "GET", path: "/api/orders/42", source: "AI + Static Analysis" },
      { method: "GET", path: "/api/unknown", source: "AI + Static Analysis" },
      { method: "GET", path: "/api/manual", source: "User defined" },
    ],
    detected,
  );
  assert.equal(summary.total, 3);
  assert.equal(summary.verifiedCount, 1);
  assert.equal(summary.unverifiedCount, 2);
  assert.equal(summary.items[1].origin, "ai");
  assert.equal(summary.items[2].origin, "manual");
});

test("Grounding summary parser extracts only backend's factual rejected count", () => {
  const parsed = parseScenarioGroundingSummary(
    "End-to-end checkout flow. [Grounding check rejected 2 unverified AI step(s) with routes not found in repository endpoints.]",
  );
  assert.equal(parsed.rejectedStepCount, 2);
  assert.equal(parsed.hadGroundingNotice, true);
  assert.equal(parsed.summary, "End-to-end checkout flow.");
  const clean = parseScenarioGroundingSummary("All steps grounded.");
  assert.equal(clean.rejectedStepCount, 0);
  assert.equal(clean.hadGroundingNotice, false);
  assert.equal(clean.summary, "All steps grounded.");
  assert.equal(parseScenarioGroundingSummary(null).rejectedStepCount, 0);
});

test("Structured grounding fields win over summary parsing; fallback stays factual", () => {
  assert.deepEqual(
    normalizeRejectedStepRoutes([
      { method: "get", path: "/api/v1/ghost", service: "order-service" },
      "/api/v1/phantom",
      { method: "GET", path: "/api/v1/ghost", service: "order-service" },
      { nope: true },
      "",
    ]),
    ["GET /api/v1/ghost [order-service]", "/api/v1/phantom"],
  );
  const structured = resolveScenarioGroundingRejection({
    rejectedStepCount: 2,
    rejectedSteps: [
      { method: "GET", path: "/api/v1/ghost", service: "order-service" },
      { method: "POST", path: "/api/v1/phantom" },
    ],
    summary: "Flow. [Grounding check rejected 9 unverified AI step(s) with routes not found in repository endpoints.]",
  });
  assert.equal(structured.structured, true);
  assert.equal(structured.rejectedStepCount, 2, "structured count wins over summary suffix");
  assert.equal(structured.summary, "Flow.", "summary suffix still cleaned");
  assert.deepEqual(structured.rejectedRoutes, ["GET /api/v1/ghost [order-service]", "POST /api/v1/phantom"]);

  const countOnly = resolveScenarioGroundingRejection({ rejectedStepCount: 3, summary: "Flow." });
  assert.equal(countOnly.structured, true);
  assert.equal(countOnly.rejectedStepCount, 3);
  assert.deepEqual(countOnly.rejectedRoutes, []);

  const fallback = resolveScenarioGroundingRejection({
    summary: "Flow. [Grounding check rejected 1 unverified AI step(s) with routes not found in repository endpoints.]",
  });
  assert.equal(fallback.structured, false);
  assert.equal(fallback.rejectedStepCount, 1);
  assert.deepEqual(fallback.rejectedRoutes, []);

  const empty = resolveScenarioGroundingRejection({ rejectedStepCount: 0, rejectedSteps: [], summary: "All steps grounded." });
  assert.equal(empty.structured, true);
  assert.equal(empty.rejectedStepCount, 0);
});

test("adjustedStepCount surfaces only when backend reports it; absent/invalid/equal renders unchanged", () => {
  const withAdjusted = resolveScenarioGroundingRejection({
    rejectedStepCount: 1,
    rejectedSteps: [{ method: "GET", path: "/api/v1/ghost" }],
    adjustedStepCount: 3,
    summary: "Flow.",
  });
  assert.equal(withAdjusted.adjustedStepCount, 3);
  assert.equal(withAdjusted.rejectedStepCount, 1);

  // Absent on the structured path and on the summary-fallback path -> 0 (UI shows nothing).
  assert.equal(resolveScenarioGroundingRejection({ rejectedStepCount: 0, summary: "Flow." }).adjustedStepCount, 0);
  assert.equal(
    resolveScenarioGroundingRejection({
      summary: "Flow. [Grounding check rejected 1 unverified AI step(s) with routes not found in repository endpoints.]",
    }).adjustedStepCount,
    0,
  );
  // Invalid values never invent a count.
  for (const bad of [-1, "3", Number.NaN, null, undefined]) {
    assert.equal(resolveScenarioGroundingRejection({ adjustedStepCount: bad, summary: "Flow." }).adjustedStepCount, 0);
  }
  assert.equal(resolveScenarioGroundingRejection({ adjustedStepCount: 2.9, summary: "Flow." }).adjustedStepCount, 2);

  // Display normalization: adjusted vs retained preview total; hidden when absent/0 or no steps.
  assert.deepEqual(normalizedAdjustedStepCount(3, 10), { adjusted: 3, total: 10 });
  assert.deepEqual(normalizedAdjustedStepCount(12, 10), { adjusted: 10, total: 10 }, "clamped to retained steps");
  assert.equal(normalizedAdjustedStepCount(0, 10), null);
  assert.equal(normalizedAdjustedStepCount(undefined, 10), null);
  assert.equal(normalizedAdjustedStepCount(3, 0), null);
  assert.equal(normalizedAdjustedStepCount("3", 10), null);

  // Wiring: screens thread the count into the preview, which renders it only when > 0.
  const screens = fs.readFileSync(path.join(root, "src/features/runtime/screens.tsx"), "utf8");
  assert.ok(screens.includes("groundingAdjustedCount={groundingAdjustedCount}"));
  assert.ok(screens.includes("adjustedStepCount?: unknown"));
  const preview = fs.readFileSync(path.join(root, "src/features/runtime/studio-scenario-preview.tsx"), "utf8");
  assert.ok(preview.includes('data-testid="studio-grounding-adjusted-notice"'));
  assert.ok(preview.includes("normalizedAdjustedStepCount(groundingAdjustedCount, steps.length)"));
});

test("Baseline failure guidance separates unverified route 404/405/501 from service/infrastructure errors", () => {
  const unverifiedOptions = [
    { path: "/api/ghost", label: "GET /api/ghost", verified: false, origin: "manual" },
  ];
  for (const status of [404, 405, 501]) {
    const guidance = getBaselineFailureGuidance({
      statusCode: status,
      path: "/api/ghost",
      method: "GET",
      endpointOptions: unverifiedOptions,
    });
    assert.equal(guidance?.category, "unverified_endpoint", "HTTP " + status + " on unverified path is endpoint mismatch");
    assert.equal(guidance?.endpointVerified, false);
    assert.match(guidance?.titleVi ?? "", /chưa được xác nhận/i);
    assert.match(guidance?.detailEn ?? "", new RegExp(String(status)));
    assert.match(guidance?.detailVi ?? "", /kiểm tra/i);
  }

  const unavailable = getBaselineFailureGuidance({
    statusCode: 503,
    path: "/api/ghost",
    method: "GET",
    endpointOptions: unverifiedOptions,
  });
  assert.equal(unavailable?.category, "service_error");
  assert.match(unavailable?.titleVi ?? "", /Service lỗi|hạ tầng/i);

  const connection = getBaselineFailureGuidance({
    statusCode: null,
    failureReason: "dial tcp 10.0.0.5:8080: connect: connection refused",
    path: "/api/ghost",
    method: "GET",
    endpointOptions: unverifiedOptions,
  });
  assert.equal(connection?.category, "service_error");
  assert.equal(connection?.statusCode, null);

  const verifiedOptions = [
    { path: "/api/orders/{id}", label: "GET /api/orders/{id}", verified: true, origin: "repo" },
  ];
  const verified404 = getBaselineFailureGuidance({
    statusCode: 404,
    path: "/api/orders/42",
    method: "GET",
    endpointOptions: verifiedOptions,
  });
  assert.equal(verified404?.category, "service_error");
  assert.equal(verified404?.endpointVerified, true);
  assert.match(verified404?.titleEn ?? "", /Scanned endpoint returned HTTP 404/i);

  const detected404 = getBaselineFailureGuidance({
    statusCode: 404,
    path: "/api/orders/42",
    method: "GET",
    detectedEndpoints: [{ method: "GET", path: "/api/orders/{id}" }],
  });
  assert.equal(detected404?.category, "service_error");
  assert.equal(detected404?.endpointVerified, true);

  assert.equal(getBaselineFailureGuidance({ statusCode: 400, path: "/api/orders", method: "GET" }), null);
});

test("Studio UI exposes visible origin badges, verified-only note, preview/grounding warnings and failure guidance", () => {
  const workbench = fs.readFileSync(
    path.join(root, "src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  const helper = fs.readFileSync(
    path.join(root, "src/features/runtime/studio-authoring-helpers.ts"),
    "utf8",
  );
  const screens = fs.readFileSync(
    path.join(root, "src/features/runtime/screens.tsx"),
    "utf8",
  );
  const preview = fs.readFileSync(
    path.join(root, "src/features/runtime/studio-scenario-preview.tsx"),
    "utf8",
  );
  const originBadge = fs.readFileSync(
    path.join(root, "src/features/runtime/studio-endpoint-origin-badge.tsx"),
    "utf8",
  );

  assert.ok(helper.includes("ENDPOINT_ORIGIN_LABELS"), "origin labels live in the helper");
  for (const token of ["Repo-scanned", "Đã quét repo", "AI-assisted", "AI gợi ý", "Manual", "Người dùng nhập", "Fallback", "Mặc định"]) {
    assert.ok(helper.includes(token), "Missing endpoint origin copy: " + token);
  }
  assert.ok(originBadge.includes("useLocale") && originBadge.includes("t(label.en, label.vi)"));
  assert.ok(originBadge.includes('data-testid="studio-endpoint-origin-badge"'));
  assert.ok(originBadge.includes('data-testid="studio-endpoint-verification-badge"'));
  assert.ok(originBadge.includes("Verified") && originBadge.includes("Unverified"));

  const blastBlockStart = workbench.indexOf("const staticEdgesForBlast = useMemo");
  const blastBlockEnd = workbench.indexOf("const blastEdgePartition", blastBlockStart);
  const blastBlock = workbench.slice(blastBlockStart, blastBlockEnd);
  assert.ok(blastBlock.includes("protocol: c.protocol"), "topology protocol/provenance is preserved");
  assert.ok(blastBlock.includes("add(m)"), "resolved model provenance is preserved");
  assert.ok(blastBlock.includes('includes("RUNTIME")'));
  assert.ok(!blastBlock.includes("telemetry?.interactions"));
  assert.ok(workbench.includes("const blastEdgePartition = useMemo"));
  assert.ok(workbench.includes("const verifiedStaticEdgesForBlast = blastEdgePartition.verified"));
  assert.ok(workbench.includes("edges: verifiedStaticEdgesForBlast"));
  assert.ok(workbench.includes('data-testid="studio-verified-edges-note"'));
  assert.ok(workbench.includes('data-testid="studio-unverified-probe-warning"'));
  assert.ok(workbench.includes("<StudioEndpointOriginBadge option={primaryEpOption} />"));
  assert.ok(workbench.includes("<StudioEndpointOriginBadge option={ep} />"));
  assert.ok(workbench.includes("getBaselineFailureGuidance("));
  assert.ok(workbench.includes("Some selected probe paths are not repo-confirmed"));
  assert.ok(workbench.includes("Một số API kiểm thử chưa được xác nhận từ repo"));

  assert.ok(screens.includes("resolveScenarioGroundingRejection("));
  assert.ok(screens.includes("rejectedStepCount?: unknown; rejectedSteps?: unknown"), "screens consumes structured grounding fields defensively");
  assert.ok(screens.includes("setGroundingRejectedRoutes(grounding.rejectedRoutes)"));
  assert.ok(screens.includes("groundingRejectedRoutes={groundingRejectedRoutes}"));
  assert.ok(screens.includes("setGroundingRejectedCount(grounding.rejectedStepCount)"));
  assert.ok(screens.includes("<StudioScenarioPreview"));
  assert.ok(screens.includes("groundingRejectedCount={groundingRejectedCount}"));
  assert.ok(screens.includes("classifyScenarioStepTrust(st, discoveredEndpoints)"));
  assert.ok(screens.includes("<ScenarioStepTrustBadge trust={stepTrust} />"));
  assert.ok(screens.includes('source: "User edited"'), "editing method/path marks a step manual");
  assert.ok(screens.includes("...(step.source ? { source: step.source } : {})"), "saved scenario steps retain their source");
  assert.ok(screens.includes("studio-step-unverified-warning-"));

  assert.ok(preview.includes('data-testid="studio-scenario-preview"'));
  assert.ok(preview.includes('data-testid="studio-grounding-rejected-banner"'));
  assert.ok(preview.includes('data-testid="studio-scenario-unverified-banner"'));
  assert.ok(preview.includes("Request body preview"));
  assert.ok(preview.includes("prettyBodyPreview"));
  assert.ok(preview.includes("<ScenarioStepTrustBadge trust={trust} />"));
  assert.ok(preview.includes("HTTP 404/405/501"));
  assert.ok(preview.includes("Repository grounding rejected"));
  assert.ok(preview.includes('data-testid="studio-grounding-rejected-routes"'));
  assert.ok(preview.includes("groundingRejectedRoutes"));
  assert.ok(preview.includes("Đã khớp repo"));
  assert.ok(!preview.includes("JSON.stringify(steps"), "preview must be human-readable, not raw scenario JSON");
});
