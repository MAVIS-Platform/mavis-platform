# Static wiring, API scanner and AI scenario grounding — follow-up audit

Date: 2026-12-22 (Asia/Saigon)

This change implements the follow-up items from the Studio static-edge / auto-request audit. No fabricated telemetry or mock requests were introduced.

## 1. Scanner precision and recall benchmark

Test: `mavis-analyzer/src/test/java/com/mavis/analyzer/runtime/validator/StaticEndpointScannerAuditBenchmarkTest.java`

The test builds three small repository shapes (Spring Java, ASP.NET Core C#, NestJS) and calls `ComposePreflightValidator.inspectSnapshotSource`. Measured output on this commit:

| Repository shape | Supported ground truth | Found true positives | False positives | Supported recall |
|---|---:|---:|---:|---:|
| order-service (Spring) | 5 | 5 | 0 | 100% |
| inventory-service (ASP.NET Core) | 3 | 3 | 0 | 100% |
| checkout-service (NestJS) | 2 | 2 | 0 | 100% |
| **Aggregate** | **10** | **10** | **0** | **100%** |

Full-ground-truth recall is **10/16 = 62.5%** because six deliberately documented patterns are not extracted:

- composed meta-annotation (`@MyGet`) and inherited interface mapping (Spring);
- dynamic path expressions (`BasePaths.ORDERS + "/dynamic"`, `"report" + Suffix`, `@Get(process.env.PATH)`);
- C# conventional route without an HTTP attribute.

Precision fixes made in `ComposePreflightValidator`:

- Java controller scanning now requires `@RestController`/`@Controller`, so custom annotation declarations and plain interfaces cannot become fabricated endpoints.
- Spring mapping arguments containing concatenation, property placeholders, or a non-literal value/path expression are skipped instead of emitting a truncated quoted prefix.

The benchmark is fixture-based and intentionally does not claim 100% recall on arbitrary real repositories. The six known gaps remain explicit in the test.

## 2. AI-generated scenario grounding

`RuntimePlanningService.callAiScenarioGenerator` now receives two endpoint lists:

- `candidates`: the goal-filtered list shown in the prompt;
- `repoEndpoints`: the full normalized repository endpoint list used for grounding.

Every AI step must match an endpoint in the full repository list (by service, normalized method and path template, including variable chaining/GET-snap rules). Unmatched steps are rejected. The generated draft summary appends `Grounding check rejected N unverified AI step(s)...` when this happens. The prompt also states the strict grounding rule.

Regression test: `RuntimePlanningServiceTest.testGenerateScenario_SystemAndAiWithAllowlistValidation` now includes both a nonexistent service and a same-service hallucinated route; only the discovered `POST /api/orders/checkout` step survives.

## 3. Studio static-edge provenance and uncertainty

- `classifyStaticStudioEdge` in `studio-authoring-helpers.ts` classifies static/config model edges as:
  - `verified`: resolved static HTTP/code evidence (gray dashed);
  - `ai`: `evidenceBasis = AI_C4_SKILL` (purple dashed, "AI inferred / AI suy luận");
  - `unverified`: unresolved/ambiguous resolution, `serverMatch` not `MATCHED_METHOD_PATH`, or explicit uncertainty (amber dashed, "Unverified edge / Cạnh chưa xác minh");
  - `config`: deployment/config relations such as `DECLARED_COMPOSE`, `GATEWAY_ROUTE` (sky dashed, "Config/deploy");
  - `runtime`: `RUNTIME` / `STATIC_AND_RUNTIME` origin (emerald, "Runtime verified").
- `StudioObservability` now preserves `originLayer`, `resolutionStatus`, `uncertain`, `evidenceBasis`, `serverMatch` per service pair and merges duplicate-pair provenance instead of keeping only the first edge.
- 2D SVG and 3D Three.js static wires use the distinct color/dash/badge; explicit interactive configured edges keep their established behavior.
- `java-wire.ts` marks an edge uncertain when `serverMatch` is present and not `MATCHED_METHOD_PATH`, or when it is AI-inferred.
- `extractRepoEndpointOptions` no longer automatically labels every scenario GET step as repo-verified: a scenario step is `verified` only when its canonical route matches a scanned `detectedEndpoints` entry. Legacy profiles with no detected endpoint list retain the old fallback for compatibility. This prevents a legacy/AI-generated scenario step from being advertised as a scanned repository API.
- Regression test: `tests/studio-live-capabilities.test.cjs` "Static Studio wires keep provenance..." plus the endpoint-option assertions.

## 4. Pure static blast graph

`staticEdgesForBlast` in `live-studio-workbench.tsx` now combines only authored topology connections and non-RUNTIME model edges. It no longer merges `data.telemetry.interactions` and drops `RUNTIME`-only model edges. Runtime observations remain in the live overlay/telemetry, not in the static blast graph.

## Verification performed

- Analyzer focused: `./mvnw.cmd -B -ntp -pl mavis-analyzer -am -Dtest=RuntimePlanningServiceTest,StaticEndpointScannerAuditBenchmarkTest -Dsurefire.failIfNoSpecifiedTests=false test` — 40 tests, 0 failures, 0 errors (includes benchmark metrics above).
- Analyzer adversarial smoke: `RuntimeFullPipelineAdversarialTest` — Maven build success (5 tests, 4 skipped).
- Frontend focused: `node --test tests/studio-live-capabilities.test.cjs` — 90 tests, 0 failures.
- Frontend typecheck: `npm run typecheck` — clean.

## Remaining boundaries

- The regex scanner still does not resolve composed annotations, inherited mappings, constants/concatenations, OpenAPI-generated routes at runtime, or conventional C# routes; those are measured recall gaps, not silently fabricated endpoints.
- The benchmark uses three fixture repository shapes; a broad corpus benchmark over many production repositories remains future work.
- Grounding applies to newly generated AI scenarios. Manually saved scenario steps are only marked repo-verified when they match scanned endpoints.
