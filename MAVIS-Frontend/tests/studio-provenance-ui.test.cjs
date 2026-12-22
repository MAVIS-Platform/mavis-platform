const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");

const root = path.resolve(__dirname, "..");
require.extensions[".ts"] = (module, file) =>
  module._compile(
    ts
      .transpileModule(fs.readFileSync(file, "utf8"), {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          esModuleInterop: true,
        },
      })
      .outputText.replace(
        /require\(["']@\/([^"']+)["']\)/g,
        (_, name) => `require(${JSON.stringify(path.join(root, "src", name))})`,
      ),
    file,
  );
require.extensions[".tsx"] = (module, file) =>
  module._compile(
    ts
      .transpileModule(fs.readFileSync(file, "utf8"), {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          jsx: ts.JsxEmit.ReactJSX,
          esModuleInterop: true,
        },
      })
      .outputText.replace(
        /require\(["']@\/([^"']+)["']\)/g,
        (_, name) => `require(${JSON.stringify(path.join(root, "src", name))})`,
      ),
    file,
  );

const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const {
  STUDIO_PROVENANCE_KINDS,
  STUDIO_PROVENANCE_META,
  STUDIO_PROVENANCE_COLORS,
  estimateStudioTextWidth,
  measureStudioBadgeWidth,
  buildStudioEdgeEvidence,
  clampStudioTooltipPosition,
  provenanceColor,
  provenanceCopy,
  resolveStudioProvenanceKind,
} = require("../src/features/runtime/studio-provenance.ts");
const {
  StudioProvenanceLegendView,
  StudioEdgeEvidenceTooltip,
} = require("../src/features/runtime/studio-provenance-legend.tsx");

const enT = (en, vi) => en;
const viT = (en, vi) => vi ?? en;

test("Provenance metadata covers all five kinds with distinct colors and bilingual meaning/evidence", () => {
  assert.deepEqual(STUDIO_PROVENANCE_KINDS, ["verified", "ai", "unverified", "config", "runtime"]);
  assert.equal(STUDIO_PROVENANCE_META.verified.color, "#94a3b8");
  assert.equal(STUDIO_PROVENANCE_META.ai.color, "#a855f7");
  assert.equal(STUDIO_PROVENANCE_META.unverified.color, "#d97706");
  assert.equal(STUDIO_PROVENANCE_META.config.color, "#38bdf8");
  assert.equal(STUDIO_PROVENANCE_META.runtime.color, "#10b981");
  assert.equal(
    new Set(STUDIO_PROVENANCE_META.verified === undefined ? [] : STUDIO_PROVENANCE_COLORS).size,
    5,
  );

  const expected = {
    verified: { en: "Static verified", vi: "Tĩnh đã xác minh" },
    ai: { en: "AI inferred", vi: "AI suy luận" },
    unverified: { en: "Unverified edge", vi: "Cạnh chưa xác minh" },
    config: { en: "Config/deploy", vi: "Cấu hình/triển khai" },
    runtime: { en: "Runtime verified", vi: "Runtime xác minh" },
  };
  for (const kind of STUDIO_PROVENANCE_KINDS) {
    assert.equal(provenanceCopy(kind, "en").label, expected[kind].en);
    assert.equal(provenanceCopy(kind, "vi").label, expected[kind].vi);
    const vi = provenanceCopy(kind, "vi");
    assert.ok(vi.meaning.length >= 12, kind + " VI meaning must be meaningful");
    assert.ok(vi.evidence.length >= 35, kind + " VI evidence explanation must be meaningful");
    const en = provenanceCopy(kind, "en");
    assert.ok(en.meaning.length >= 12, kind + " EN meaning must be meaningful");
    assert.ok(en.evidence.length >= 35, kind + " EN evidence explanation must be meaningful");
    assert.notEqual(vi.meaning, en.meaning);
    assert.notEqual(vi.evidence, en.evidence);
  }
  assert.match(provenanceCopy("ai", "vi").evidence, /AI_C4_SKILL/);
  assert.match(provenanceCopy("unverified", "vi").evidence, /chưa phân giải|mơ hồ/);
  assert.match(provenanceCopy("unverified", "en").evidence, /Uncertain|unresolved/i);
  assert.match(provenanceCopy("config", "vi").evidence, /Compose/);
  assert.match(provenanceCopy("runtime", "vi").evidence, /trace\/span|telemetry/);
  assert.notEqual(provenanceColor("verified", true), provenanceColor("verified", false));
  assert.equal(provenanceColor("ai", false), "#a855f7");
});

test("Evidence builder explains AI, unverified, config, verified and runtime provenance differently", () => {
  const ai = buildStudioEdgeEvidence(
    {
      from: "orders",
      to: "payments",
      fromLabel: "orders",
      toLabel: "payments",
      protocol: "SERVICE_HTTP_CALL",
      originLayer: "STATIC",
      resolutionStatus: "RESOLVED",
      evidenceBasis: "AI_C4_SKILL",
      serverMatch: "MATCHED_METHOD_PATH",
    },
    "en",
  );
  assert.equal(ai.kind, "ai");
  assert.equal(ai.label, "AI inferred");
  assert.match(ai.why, /AI_C4_SKILL/);
  assert.match(ai.why, /not resolved source proof|AI-generated/i);
  assert.match(ai.title, /orders → payments/);
  assert.match(ai.title, /Why:/);
  assert.match(ai.title, /AI_C4_SKILL/);
  assert.match(ai.ariaLabel, /AI inferred: orders → payments/);
  assert.ok(ai.details.some((d) => d.label === "Evidence basis" && d.value === "AI_C4_SKILL"));
  assert.ok(ai.details.some((d) => d.label === "Origin layer" && d.value === "STATIC"));

  const aiVi = buildStudioEdgeEvidence(
    {
      from: "orders",
      to: "payments",
      protocol: "SERVICE_HTTP_CALL",
      originLayer: "STATIC",
      resolutionStatus: "RESOLVED",
      evidenceBasis: "AI_C4_SKILL",
    },
    "vi",
  );
  assert.equal(aiVi.label, "AI suy luận");
  assert.match(aiVi.why, /AI_C4_SKILL/);
  assert.match(aiVi.title, /Lý do:/);
  assert.match(aiVi.title, /Bằng chứng:/);
  assert.equal(aiVi.whyLabel, "Lý do gắn cờ");

  const unverified = buildStudioEdgeEvidence(
    {
      from: "gateway",
      to: "orders",
      protocol: "SERVICE_HTTP_CALL",
      originLayer: "STATIC",
      resolutionStatus: "AMBIGUOUS",
      uncertain: true,
      serverMatch: "NOT_FOUND_IN_IMPORTED_SOURCE",
    },
    "en",
  );
  assert.equal(unverified.kind, "unverified");
  assert.equal(unverified.label, "Unverified edge");
  assert.match(unverified.why, /flagged uncertain/);
  assert.match(unverified.why, /AMBIGUOUS/);
  assert.match(unverified.why, /NOT_FOUND_IN_IMPORTED_SOURCE/);
  assert.match(unverified.title, /Resolution: AMBIGUOUS/);
  assert.match(unverified.title, /Server match: NOT_FOUND_IN_IMPORTED_SOURCE/);
  assert.ok(
    unverified.details.some((d) => d.label === "Confidence flag" && d.value === "uncertain=true"),
  );
  assert.ok(
    unverified.details.some(
      (d) => d.value === "Static relation metadata (no basis token supplied)",
    ),
  );
  assert.doesNotMatch(unverified.title + unverified.ariaLabel, /undefined|null/);

  const unverifiedVi = buildStudioEdgeEvidence(
    {
      from: "gateway",
      to: "orders",
      resolutionStatus: "AMBIGUOUS",
      uncertain: true,
      serverMatch: "NOT_FOUND_IN_IMPORTED_SOURCE",
    },
    "vi",
  );
  assert.equal(unverifiedVi.label, "Cạnh chưa xác minh");
  assert.match(unverifiedVi.why, /chưa chắc chắn/);
  assert.match(unverifiedVi.why, /AMBIGUOUS/);

  const config = buildStudioEdgeEvidence(
    {
      from: "api-gateway",
      to: "orders",
      protocol: "DECLARED_COMPOSE",
      originLayer: "DEPLOYMENT",
      resolutionStatus: "RESOLVED",
      evidenceBasis: "COMPOSE_ENV_URL",
    },
    "vi",
  );
  assert.equal(config.kind, "config");
  assert.equal(config.label, "Cấu hình/triển khai");
  assert.match(config.why, /DEPLOYMENT/);
  assert.match(config.why, /DECLARED_COMPOSE/);
  assert.match(config.evidence, /Compose/);
  assert.ok(config.details.some((d) => d.value === "COMPOSE_ENV_URL"));

  const verified = buildStudioEdgeEvidence(
    {
      from: "orders",
      to: "inventory",
      protocol: "SERVICE_HTTP_CALL",
      originLayer: "STATIC",
      resolutionStatus: "RESOLVED",
    },
    "en",
  );
  assert.equal(verified.kind, "verified");
  assert.equal(verified.label, "Static verified");
  assert.match(verified.why, /Resolved static source relation from STATIC/);
  assert.doesNotMatch(
    verified.why,
    /AI_C4_SKILL|Declared in config|Observed in runtime|flagged uncertain/,
  );

  const configured = buildStudioEdgeEvidence(
    {
      from: "orders",
      to: "inventory",
      protocol: "HTTP",
      originLayer: "CONFIGURED",
      resolutionStatus: "RESOLVED",
      configured: true,
    },
    "en",
  );
  assert.equal(configured.kind, "verified");
  assert.match(configured.why, /Author-configured route awaiting observed runtime traces/);
});

test("Runtime evidence falls back gracefully for observed telemetry and generic edges", () => {
  const observed = buildStudioEdgeEvidence(
    {
      kind: "runtime",
      from: "orders",
      to: "payments",
      protocol: "SERVICE_HTTP_CALL",
      originLayer: "RUNTIME_OBSERVED",
      evidenceBasis: "OTEL_SPAN_PAIR",
      label: "12 rps · 0% err",
      rps: 12,
      errorRatePercent: 0,
      httpStatus: 200,
    },
    "vi",
  );
  assert.equal(observed.kind, "runtime");
  assert.equal(observed.label, "Runtime xác minh");
  assert.match(observed.why, /RUNTIME_OBSERVED/);
  assert.match(observed.why, /OTEL_SPAN_PAIR/);
  assert.ok(observed.details.some((d) => d.label === "Nhãn cạnh" && d.value === "12 rps · 0% err"));
  assert.ok(observed.details.some((d) => d.label === "Lưu lượng quan sát" && d.value === "12 rps"));
  assert.ok(observed.details.some((d) => d.label === "Mã HTTP" && d.value === "200"));
  assert.ok(observed.details.some((d) => d.label === "Tỷ lệ lỗi" && d.value === "0%"));
  assert.doesNotMatch(observed.title + observed.ariaLabel, /undefined|null/);

  const generic = buildStudioEdgeEvidence({ kind: "runtime", from: "a", to: "b" }, "en");
  assert.equal(generic.kind, "runtime");
  assert.equal(generic.label, "Runtime verified");
  assert.match(generic.why, /Observed in runtime telemetry/);
  assert.ok(
    generic.details.some((d) => d.label === "Evidence basis" && /Runtime telemetry/.test(d.value)),
  );
  assert.doesNotMatch(generic.title + generic.ariaLabel, /undefined|null/);
  assert.match(generic.ariaLabel, /Runtime verified: a → b/);

  assert.equal(
    resolveStudioProvenanceKind({
      originLayer: "STATIC",
      resolutionStatus: "RESOLVED",
      evidenceBasis: "AI_C4_SKILL",
    }),
    "ai",
  );
  assert.equal(resolveStudioProvenanceKind({}, { observedTransport: true }), "runtime");
  assert.equal(
    resolveStudioProvenanceKind({}, { observedTransport: true, explicitKind: "config" }),
    "config",
  );
});

test("Badge width helper protects Vietnamese labels from clipping in 2D and 3D", () => {
  const longVi = "Cấu hình/triển khai";
  const longEn = "Config/deploy";
  const viText = estimateStudioTextWidth(longVi, 9.5, { bold: true });
  const enText = estimateStudioTextWidth(longEn, 9.5, { bold: true });
  assert.ok(viText > enText, "longer Vietnamese label should measure wider than English label");
  const viBadge = measureStudioBadgeWidth(longVi, {
    fontSizePx: 9.5,
    bold: true,
    horizontalPadding: 20,
  });
  assert.ok(
    viBadge >= viText + 20,
    "badge pill must include the full measured text width plus padding",
  );
  assert.ok(
    viBadge >
      measureStudioBadgeWidth("AI suy luận", {
        fontSizePx: 9.5,
        bold: true,
        horizontalPadding: 20,
      }),
  );
  assert.ok(
    viBadge >= 120,
    "Vietnamese config/deploy badge should not use the old under-sized estimate",
  );

  const stageText = estimateStudioTextWidth(longVi, 11.5, { bold: true, monospace: true });
  const stageBadge = measureStudioBadgeWidth(longVi, {
    fontSizePx: 11.5,
    bold: true,
    monospace: true,
    horizontalPadding: 22,
  });
  assert.ok(stageBadge >= stageText + 22);
  assert.ok(
    stageText > estimateStudioTextWidth("AI inferred", 11.5, { bold: true, monospace: true }),
  );
  // Combining marks should not inflate width.
  assert.ok(
    estimateStudioTextWidth("Ca\u0323nh", 10) <= estimateStudioTextWidth("Cạnh", 10) + 0.01,
  );
});

test("Tooltip clamp flips and stays inside the stage/canvas bounds", () => {
  const normal = clampStudioTooltipPosition({
    anchorX: 100,
    anchorY: 100,
    containerWidth: 600,
    containerHeight: 520,
    tooltipWidth: 292,
    tooltipHeight: 250,
    padding: 12,
    offset: 14,
  });
  assert.deepEqual(normal, { left: 114, top: 114 });

  const flipped = clampStudioTooltipPosition({
    anchorX: 560,
    anchorY: 480,
    containerWidth: 600,
    containerHeight: 520,
    tooltipWidth: 292,
    tooltipHeight: 250,
    padding: 12,
    offset: 14,
  });
  assert.ok(flipped.left < 560, "tooltip must flip left near the right edge");
  assert.ok(flipped.top < 480, "tooltip must flip above near the bottom edge");
  assert.ok(flipped.left >= 12 && flipped.left + 292 <= 600 - 12);
  assert.ok(flipped.top >= 12 && flipped.top + 250 <= 520 - 12);

  const tiny = clampStudioTooltipPosition({
    anchorX: 50,
    anchorY: 50,
    containerWidth: 180,
    containerHeight: 150,
    tooltipWidth: 292,
    tooltipHeight: 250,
    padding: 12,
    offset: 14,
  });
  assert.deepEqual(tiny, { left: 12, top: 12 });
});

test("Legend renders all five kinds with bilingual explanations and data attributes (SSR)", () => {
  const html = renderToStaticMarkup(
    React.createElement(StudioProvenanceLegendView, {
      locale: "en",
      t: enT,
      isLight: true,
      defaultOpen: true,
    }),
  );
  assert.match(html, /data-testid="studio-provenance-legend"/);
  assert.match(html, /data-testid="studio-provenance-legend-summary"/);
  assert.match(html, /<details[^>]*open/);
  assert.match(html, /Edge provenance/);
  for (const kind of STUDIO_PROVENANCE_KINDS) {
    assert.ok(html.includes(`data-provenance-kind="${kind}"`), "missing legend item " + kind);
  }
  assert.equal((html.match(/data-provenance-kind=/g) || []).length, 5);
  for (const label of [
    "Static verified",
    "AI inferred",
    "Unverified edge",
    "Config/deploy",
    "Runtime verified",
  ]) {
    assert.ok(html.includes(label), "missing EN legend label " + label);
  }
  assert.ok(html.includes("AI_C4_SKILL"));
  assert.ok(html.includes("Compose, env URLs"));
  assert.ok(html.includes("not a proven HTTP call"));
  assert.ok(html.includes("trace/span"));
  assert.ok(html.includes("Arrow: caller → callee. Hover or focus an edge for evidence."));

  const viHtml = renderToStaticMarkup(
    React.createElement(StudioProvenanceLegendView, {
      locale: "vi",
      t: viT,
      isLight: false,
      defaultOpen: true,
    }),
  );
  assert.match(viHtml, /Nguồn gốc cạnh/);
  for (const label of [
    "Tĩnh đã xác minh",
    "AI suy luận",
    "Cạnh chưa xác minh",
    "Cấu hình/triển khai",
    "Runtime xác minh",
  ]) {
    assert.ok(viHtml.includes(label), "missing VI legend label " + label);
  }
  for (const explanation of [
    "Compose, URL môi trường",
    "AI_C4_SKILL",
    "chưa phân giải",
    "trace/span",
  ]) {
    assert.ok(viHtml.includes(explanation), "missing VI evidence explanation " + explanation);
  }
  assert.ok(viHtml.includes("Rê chuột/focus cạnh để xem bằng chứng"));
  for (const kind of STUDIO_PROVENANCE_KINDS) {
    assert.ok(viHtml.includes(`data-provenance-kind="${kind}"`));
  }

  // Compact canvasOnly state: all five labels stay visible as a color key, details expand on click.
  const collapsedHtml = renderToStaticMarkup(
    React.createElement(StudioProvenanceLegendView, {
      locale: "vi",
      t: viT,
      isLight: false,
      defaultOpen: false,
    }),
  );
  assert.match(collapsedHtml, /data-testid="studio-provenance-legend"/);
  assert.ok(
    !/<details[^>]*\sopen(?:=|\s|>)/.test(collapsedHtml),
    "collapsed legend must not force open",
  );
  assert.match(collapsedHtml, /data-testid="studio-provenance-legend-key"/);
  for (const label of [
    "Tĩnh đã xác minh",
    "AI suy luận",
    "Cạnh chưa xác minh",
    "Cấu hình/triển khai",
    "Runtime xác minh",
  ]) {
    assert.ok(collapsedHtml.includes(label), "collapsed key must still show " + label);
  }
  assert.equal(
    (collapsedHtml.match(/data-provenance-kind=/g) || []).length,
    5,
    "collapsed legend keeps testable item attributes in the DOM",
  );
});

test("Evidence tooltip SSR exposes provenance, route, why and metadata rows", () => {
  const evidence = buildStudioEdgeEvidence(
    {
      from: "api-gateway",
      to: "order-service",
      fromLabel: "api-gateway",
      toLabel: "order-service",
      protocol: "GATEWAY_ROUTE",
      originLayer: "DEPLOYMENT",
      resolutionStatus: "RESOLVED",
      evidenceBasis: "COMPOSE_ENV_URL",
    },
    "en",
  );
  const html = renderToStaticMarkup(
    React.createElement(StudioEdgeEvidenceTooltip, { evidence, isLight: false }),
  );
  assert.match(html, /data-testid="studio-edge-tooltip"/);
  assert.match(html, /data-provenance-kind="config"/);
  assert.match(html, /role="tooltip"/);
  assert.match(html, /pointer-events-none/);
  assert.ok(html.includes("Config/deploy"));
  assert.ok(html.includes("api-gateway → order-service"));
  assert.ok(html.includes("GATEWAY_ROUTE"));
  assert.ok(html.includes("DEPLOYMENT"));
  assert.ok(html.includes("Resolution"));
  assert.ok(html.includes("COMPOSE_ENV_URL"));
  assert.doesNotMatch(html, /undefined/);
});

test("Studio canvas mounts the legend in 2D and 3D (canvasOnly and normal) and wires accessible edge evidence", () => {
  const obsSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-observability.tsx"),
    "utf8",
  );
  const stageSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-three-stage.tsx"),
    "utf8",
  );
  const legendSrc = fs.readFileSync(
    path.join(__dirname, "../src/features/runtime/studio-provenance-legend.tsx"),
    "utf8",
  );

  // Legend is a single overlay inside the shared 2D/3D canvas wrapper, not a conditional
  // inside the SVG-only or !canvasOnly blocks.
  const wrapStart = obsSrc.indexOf("ref={canvasWrapRef}");
  const wrapEnd = obsSrc.indexOf("Floating Direct Node Controller Bar", wrapStart);
  const wrapBlock = obsSrc.slice(wrapStart, wrapEnd);
  assert.ok(wrapStart > 0 && wrapEnd > wrapStart);
  assert.ok(
    wrapBlock.includes("<StudioProvenanceLegend"),
    "legend must be mounted in the shared canvas wrapper",
  );
  assert.ok(wrapBlock.includes("<StudioThreeStage"), "wrapper must host the 3D stage");
  assert.ok(wrapBlock.includes("<svg"), "wrapper must host the 2D SVG");
  const legendMount = wrapBlock.slice(
    wrapBlock.indexOf("<StudioProvenanceLegend") - 120,
    wrapBlock.indexOf("<StudioProvenanceLegend") + 80,
  );
  assert.ok(!legendMount.includes("!canvasOnly"), "legend must remain visible in canvasOnly mode");
  assert.ok(
    obsSrc.includes("defaultOpen={!canvasOnly}"),
    "normal mode expands the legend; canvasOnly starts as a compact labeled key",
  );
  assert.ok(
    legendSrc.includes("<details") && legendSrc.includes("<summary"),
    "legend must be a native collapsible details/summary",
  );
  assert.ok(
    legendSrc.includes("focus-visible:ring"),
    "legend summary must expose keyboard focus treatment",
  );

  // 2D static + observed edges: native multi-line title, aria-label, hover/focus/click handlers.
  assert.ok(obsSrc.includes("<title>{staticEvidence.title}</title>"));
  assert.ok(obsSrc.includes("<title>{observedEvidence.title}</title>"));
  assert.ok(obsSrc.includes("aria-label={staticEvidence.ariaLabel}"));
  assert.ok(obsSrc.includes("aria-label={observedEvidence.ariaLabel}"));
  assert.ok(
    obsSrc.includes(
      "onFocus={(event) => showEdgeTooltipForElement(staticEdgeTooltipKey, staticEvidence, event.currentTarget)}",
    ),
  );
  assert.ok(
    obsSrc.includes(
      "onFocus={(event) => showEdgeTooltipForElement(observedTooltipKey, observedEvidence, event.currentTarget)}",
    ),
  );
  assert.ok(
    obsSrc.includes(
      "onPointerEnter={(event) => showEdgeTooltipAt(staticEdgeTooltipKey, staticEvidence, event.clientX, event.clientY)}",
    ),
  );
  assert.ok(
    obsSrc.includes(
      "onPointerEnter={(event) => showEdgeTooltipAt(observedTooltipKey, observedEvidence, event.clientX, event.clientY)}",
    ),
  );
  assert.ok(obsSrc.includes("onBlur={() => hideEdgeTooltip(staticEdgeTooltipKey)}"));
  assert.ok(obsSrc.includes("onBlur={() => hideEdgeTooltip(observedTooltipKey)}"));
  assert.ok(
    obsSrc.includes('data-testid="studio-edge-tooltip"') ||
      legendSrc.includes('data-testid={testId ?? "studio-edge-tooltip"}') ||
      legendSrc.includes('testId = "studio-edge-tooltip"'),
  );
  assert.ok(obsSrc.includes("<StudioEdgeEvidenceTooltip"));
  assert.ok(obsSrc.includes("clampStudioTooltipPosition({"));
  assert.ok(obsSrc.includes("measureStudioBadgeWidth(provenanceLabel"));
  assert.ok(
    !obsSrc.includes("provenanceLabel.length * 5.4"),
    "old character-count badge estimate must be removed",
  );
  assert.ok(
    !obsSrc.includes("Static dependencies (dashed)"),
    "old one-line SVG legend must be replaced by the shared overlay",
  );

  // 3D: raycast hover without breaking drag/click, HTML tooltip, measured badge widths.
  assert.ok(stageSrc.includes("const hitEdge = raycastEdgeAt(event.clientX, event.clientY);"));
  assert.ok(stageSrc.includes("showEdgeHoverAt(hitEdge, event.clientX, event.clientY)"));
  assert.ok(stageSrc.includes("clearEdgeHover();"));
  assert.ok(stageSrc.includes('data-testid="studio-3d-webgl"'));
  assert.ok(stageSrc.includes('testId="studio-3d-edge-tooltip"'));
  assert.ok(stageSrc.includes("<StudioEdgeEvidenceTooltip"));
  assert.ok(stageSrc.includes("onPointerLeave"));
  assert.ok(stageSrc.includes("edgeHoverIdRef.current !== null"));
  assert.ok(obsSrc.includes("provenanceKind,"));
  assert.ok(obsSrc.includes("serverMatch: edge.serverMatch"));
  assert.ok(stageSrc.includes("serverMatch: hoveredEdge.serverMatch"));
  assert.ok(
    stageSrc.includes("estimateStudioTextWidth(label, 11.5, { bold: true, monospace: true })"),
  );
  assert.ok(
    stageSrc.includes(
      "estimateStudioTextWidth(bm.label, edgeFontSize, { bold: true, monospace: true })",
    ),
  );

  // Existing click-to-select behavior remains wired.
  assert.ok(obsSrc.includes("if (onSelectEdge) {"));
  assert.ok(stageSrc.includes("callbacksRef.current.onSelectEdge?.(hitEdge)"));
});
