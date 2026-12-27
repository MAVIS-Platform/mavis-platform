const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");

if (!require.extensions[".ts"]) {
  const compileTypeScript = (module, filename) => {
    const source = fs.readFileSync(filename, "utf8");
    const compiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText;
    module._compile(
      compiled.replace(
        /require\(["']@\/([^"']+)["']\)/g,
        (_, name) => `require(${JSON.stringify(path.join(root, "src", name))})`,
      ),
      filename,
    );
  };
  require.extensions[".ts"] = compileTypeScript;
  require.extensions[".tsx"] = compileTypeScript;
}

const {
  extractRepoEndpointOptions,
  buildStudentExerciseInstructions,
} = require("../src/features/runtime/studio-authoring-helpers.ts");
const {
  buildSmartSnapshotPlan,
} = require("../src/features/runtime/studio-smart-snapshot.ts");
const {
  expandModuleFlowItems,
} = require("../src/features/courses/module-steps.ts");

test("F-17: extractRepoEndpointOptions filters internal non-gateway and -sim routes when gateway routes exist", () => {
  const options = extractRepoEndpointOptions({
    detectedEndpoints: [
      { method: "GET", service: "api-gateway", path: "/api/v1/checkout/live-flow" },
      { method: "GET", service: "api-gateway", path: "/api/v1/storefront/live-flow" },
      { method: "GET", service: "api-gateway", path: "/api/v1/orders/overview" },
      { method: "GET", service: "pricing-service", path: "/api/v1/pricing/quote" },
      { method: "GET", service: "inventory-service", path: "/api/v1/inventory/stock" },
      { method: "GET", service: "order-service", path: "/api/v1/orders/checkout-sim" },
      { method: "GET", service: "api-gateway", path: "/api/v1/chaos/fail" },
    ],
    scenario: {
      steps: [
        { method: "GET", service: "pricing-service", path: "/api/v1/pricing/scenario-internal", source: "AI + Static Analysis" },
        { method: "GET", service: "api-gateway", path: "/api/v1/checkout/scenario-gw", source: "AI + Static Analysis" },
      ],
    },
  });
  const paths = options.map((ep) => ep.path);
  assert.ok(paths.includes("/api/v1/checkout/live-flow"));
  assert.ok(paths.includes("/api/v1/orders/overview"));
  assert.ok(paths.includes("/api/v1/checkout/scenario-gw"));
  assert.ok(!paths.includes("/api/v1/pricing/quote"), "must exclude internal pricing-service route when gateway exists");
  assert.ok(!paths.includes("/api/v1/inventory/stock"), "must exclude internal inventory-service route when gateway exists");
  assert.ok(!paths.includes("/api/v1/pricing/scenario-internal"), "must exclude internal scenario route when gateway exists");
  assert.ok(!paths.includes("/api/v1/orders/checkout-sim"), "must exclude -sim and internal service routes");
  assert.ok(!paths.includes("/api/v1/chaos/fail"), "must exclude chaos/fail routes");

  // Repos without a gateway keep their non-gateway routes.
  const noGateway = extractRepoEndpointOptions({
    detectedEndpoints: [
      { method: "GET", service: "pricing-service", path: "/api/v1/pricing/quote" },
    ],
  }).map((ep) => ep.path);
  assert.ok(noGateway.includes("/api/v1/pricing/quote"));
});

test("Blind Mode masks inspector CPU quota observation/verification/error fields", () => {
  const workbenchSrc = fs.readFileSync(
    path.join(root, "src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  assert.match(workbenchSrc, /const selQuotaObservedPct =\s*!isBlindDiagnosisActive && typeof selObs\?\.cpuQuotaObservedPercent === "number"/);
  assert.match(workbenchSrc, /const selQuotaVerified =\s*!isBlindDiagnosisActive && typeof selObs\?\.cpuQuotaVerified === "boolean"/);
  assert.match(workbenchSrc, /const selQuotaError =\s*!isBlindDiagnosisActive && typeof selObs\?\.cpuQuotaError === "string"/);
});

test("F-10 & F-19: buildStudentExerciseInstructions includes RESUME recovery step and extra composable rules", () => {
  const impactVi = buildStudentExerciseInstructions({
    exerciseType: "CHANGE_IMPACT",
    targetAction: { action: "PAUSE", service: "payment-service" },
    predictionRequired: true,
    maxErrorRatePercent: 5,
    maxP95Ms: 1500,
    locale: "vi",
  });
  assert.match(impactVi, /PAUSE/);
  assert.match(impactVi, /RESUME/);
  assert.match(impactVi, /1500 ms/);

  const compoundVi = buildStudentExerciseInstructions({
    exerciseType: "CUSTOM",
    stoppedServices: ["fraud-service"],
    initialCpuLimits: { "inventory-service": 25 },
    initialLoadRps: 30,
    predictionRequired: true,
    predictionMode: "ROOT_CAUSE",
    maxActions: 4,
    maxErrorRatePercent: 0,
    maxP95Ms: 1500,
    rules: [
      { metric: "REPLICAS", target: "inventory-service", operator: "GTE", threshold: 2 },
      { metric: "P95_DELTA_PCT", target: "ALL", operator: "LTE", threshold: -20 },
    ],
    locale: "vi",
  });
  assert.match(compoundVi, /inventory-service.*>= 2x/);
  assert.match(compoundVi, /giảm độ trễ p95.*20%/i);
});

test("F-09: buildSmartSnapshotPlan hides liveDownService focus for students before first action on Outage Recovery", () => {
  const plan = buildSmartSnapshotPlan(
    {
      executionStatus: "RUNNING",
      actions: [],
      exerciseCriteria: { exerciseType: "CIRCUIT_BREAKER" },
      topology: {
        version: 1,
        blocks: [{ service: "payment-service", label: "payment", initiallyStopped: true }],
        connections: [],
      },
      telemetry: {
        observedAt: "2026-11-28T01:00:00Z",
        services: [{ service: "payment-service", replicas: 1, runningReplicas: 0, stats: [], logs: "" }],
        spans: [],
        interactions: [],
      },
    },
    { locale: "vi", includeAutoCheck: false },
  );
  assert.equal(plan.primaryService, null);
});

test("F-07 & F-08: expandModuleFlowItems keeps inline Quiz in authored position without phantom static-view synthesis", () => {
  const items = [
    { id: "lab-1", type: "RUNTIME_LAB", title: "Lab 01 Easy", position: 1, assignmentId: "a1", required: true },
    { id: "quiz-mid", type: "QUIZ", title: "Quiz Gate Lab 02", position: 2, assignmentId: null, required: true },
    { id: "lab-2", type: "RUNTIME_LAB", title: "Lab 02 Medium", position: 3, assignmentId: "a2", required: true },
  ];
  const assignments = [
    { id: "a1", title: "Lab 01 Easy", labMode: "THEORY_QUIZ_STUDIO", requireRuntimeTrace: true },
    { id: "a2", title: "Lab 02 Medium", labMode: "THEORY_QUIZ_STUDIO", requireRuntimeTrace: true },
  ];
  const expanded = expandModuleFlowItems(items, assignments, "vi", { modulePosition: 1 });
  const ids = expanded.map((item) => item.id);
  assert.deepEqual(ids, ["lab-1", "quiz-mid", "lab-2", "module-submit:a1", "module-submit:a2"]);
  assert.equal(expanded.some((item) => item.id.startsWith("static-view:")), false);
});

test("Demo-Readiness P0/P1 Fixes: infra target guard, Active->Inactive toggle, Visual Builder auto-save footer, 3E shortLocator, Quiz Q3 & Admin redirects", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");

  const workbench = read("src/features/runtime/live-studio-workbench.tsx");
  assert.ok(workbench.includes(".filter((block) => !isInfraService(block.service))"));
  assert.ok(workbench.includes('t("Auto-saved", "Đã tự động lưu")'));
  assert.ok(workbench.includes("const showImpactBlast ="));

  const standalone = read("src/features/runtime/standalone-studio-live.tsx");
  assert.ok(standalone.includes('const isFrozenActiveCourse = setup.data?.status === "ACTIVE"'));
  assert.ok(standalone.includes("assignment.labOrder != null"));

  const manage = read("src/features/workspaces/manage.tsx");
  assert.ok(manage.includes('setLifecycleAction("deactivate")'));
  assert.ok(manage.includes('t("Inactivation Reason", "Lý do chuyển sang chưa hoạt động")'));
  assert.ok(manage.includes('t("Expected Time", "Thời điểm dự kiến mở lại")'));
  assert.ok(manage.includes('t("Message for students (optional)", "Thông báo cho sinh viên (tùy chọn)")'));
  assert.ok(manage.includes("<DateTimePicker"));
  assert.ok(!manage.includes('type="datetime-local"'));

  const dateTimePicker = read("src/components/shared/date-time-picker.tsx");
  assert.ok(dateTimePicker.includes('t("Select date and time", "Chọn ngày và giờ")'));
  assert.ok(dateTimePicker.includes('<Calendar'));
  assert.ok(dateTimePicker.includes('collisionPadding={16}'));
  assert.ok(dateTimePicker.includes('sticky="always"'));
  assert.ok(dateTimePicker.includes('max-h-[calc(100dvh-2rem)]'));
  assert.ok(dateTimePicker.includes('months: "w-full"'));
  assert.ok(dateTimePicker.includes('month: "w-full"'));

  const popover = read("src/components/ui/popover.tsx");
  assert.ok(popover.includes("PopoverPrimitive.Portal"));
  assert.ok(popover.includes("z-(--z-popover)"));

  const labAuth = read("src/features/assignments/lab-authoring.tsx");
  assert.ok(labAuth.includes("LabRepositoryLink"));
  assert.ok(labAuth.includes('query.set("start", "repository")'));
  assert.ok(!labAuth.includes("onDirtyChange={setInfoDirty}"));

  const threeE = read("src/features/architecture/three-e-evidence.tsx");
  assert.ok(threeE.includes("shortLocator(item.location)"));

  const threeEContent = read("src/features/architecture/three-e-content.ts");
  assert.ok(threeEContent.includes("Source reference:"));

  const quizLib = read("src/features/courses/quiz-library.tsx");
  assert.ok(!quizLib.includes("service integrations? (Select all that apply)"));

  const adminPage = read("app/administration/[screen]/page.tsx");
  assert.ok(adminPage.includes('if (screen === "overview") redirect("/administration/health")'));
  assert.ok(adminPage.includes('if (screen === "ai-usage") redirect("/administration/profiles")'));
});

test("Pre-session stale flash guard and Logs drawer session persistence", () => {
  const standalone = fs.readFileSync(
    path.join(root, "src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  assert.ok(standalone.includes('if ((isFreshPlaytest && canManage) || startStudio.isPending) return "";'));
  assert.ok(standalone.includes("keepPreviousData: false,"));
  assert.ok(standalone.includes("startStudio.isPending || (isFreshPlaytest && canManage && !activeSessionId) || cooldownRemainingSec > 0"));
  const workbench = fs.readFileSync(
    path.join(root, "src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  assert.ok(
    workbench.includes(
      "const activeSessionId = authoring || starting ? sessionId : sessionId || sessions[0]?.id || \"\";",
    ),
  );
  const clearIdx = standalone.indexOf("const clearPlaytestParam =");
  const deleteIdx = standalone.indexOf('url.searchParams.delete("playtest");');
  const mutateIdx = standalone.indexOf("startStudio.mutate(undefined, {");
  const onSuccessIdx = standalone.indexOf("onSuccess: (created) => {");
  assert.ok(clearIdx > 0 && deleteIdx > clearIdx && mutateIdx > deleteIdx);
  assert.ok(standalone.indexOf("clearPlaytestParam();", onSuccessIdx) > onSuccessIdx);

  const terminal = fs.readFileSync(
    path.join(root, "src/features/runtime/live-terminal-console.tsx"),
    "utf8",
  );
  assert.ok(terminal.includes("const terminalSessionCache = new Map<string, PersistedTerminalState>();"));
  assert.ok(terminal.includes("MAX_TERMINAL_CACHE_SESSIONS = 6"));
  assert.ok(terminal.includes("const sessionKey = data.sessionId || \"__preview__\";"));
  assert.ok(terminal.includes("setTerminalCache(sessionKey, {"));
});

test("Studio initial load never flashes ErrorState/Retry while queries are pending", () => {
  const standalone = fs.readFileSync(
    path.join(root, "src/features/runtime/standalone-studio-live.tsx"),
    "utf8",
  );
  assert.ok(standalone.includes("Boolean(workspaceId && assignmentId && !workspaces.isPending && !isAuthorMode)"));
  assert.ok(standalone.includes("!workspaces.isFetching ? workspaces.error : null"));
  assert.ok(standalone.includes("!workspaces.isPending && !studentContext.isFetching"));

  const workbench = fs.readFileSync(
    path.join(root, "src/features/runtime/live-studio-workbench.tsx"),
    "utf8",
  );
  assert.ok(workbench.includes("{state.isError && !state.data && !state.isFetching && !starting ? ("));
});
