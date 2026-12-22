# Static wiring, API scanner, trace benchmark and AI scenario grounding

Date: 2026-12-22 (Asia/Saigon)

This document records the original audit follow-up and the second-round improvements for scanner recall, real-repository benchmarking and static-graph-versus-trace measurement.

## 1. Scanner recall improvements

Changes in `ComposePreflightValidator`:

- Two-pass source fact collection (`SourceMappingFacts`) over all Java/C# source files before endpoint extraction:
  - Java string constants (`static final String ... = "literal"` and concatenations) across files, including `Class.CONSTANT` references.
  - Composed Spring annotations: custom `@interface` declarations meta-annotated with `@GetMapping/@PostMapping/@PutMapping/@DeleteMapping/@PatchMapping/@RequestMapping`, including usage arguments or default value.
  - Interface method mappings inherited by Spring controllers via `implements` (literal annotations on the interface method combined with controller/interface base path).
  - C# `const string` attribute expressions and `MapControllerRoute` conventional routes for controllers without `[Route]`.
- Multiple class-level `@RequestMapping({"/a", "/b"})` base paths are now expanded for every method.
- Spring annotation argument parsing handles named/positional `value`/`path`, arrays of paths and constant concatenation.
- Unresolvable/dynamic expressions (for example `@Get(process.env.PATH)`, unknown constants, property placeholders) are still skipped instead of guessed; unknown paths never become fabricated endpoints.
- Java controller scan still requires `@RestController`/`@Controller` to avoid turning annotation declarations/interfaces into endpoints.

## 2. Fixture scanner benchmark

Test: `StaticEndpointScannerAuditBenchmarkTest`

| Repository shape | Ground truth captured | Found | False positives | Recall |
|---|---:|---:|---:|---:|
| order-service (Spring: direct, composed, inherited, constant concat, multi-path) | 11 | 11 | 0 | 100% |
| inventory-service (ASP.NET Core: attributes, const concat, conventional routes) | 6 | 6 | 0 | 100% |
| checkout-service (NestJS: direct routes) | 2 | 2 | 0 | 100% |
| **Aggregate** | **19** | **19** | **0** | **100%** |

- Precision = **1.000**; supported-scope recall = **1.000**.
- Full ground truth adds one intentionally unresolved Nest runtime-env route: `@Get(process.env.PATH)` → **19/20 = 0.950**.
- Negative check: an unknown constant expression `@GetMapping(UnknownPaths.BASE + "/ghost")` produces **no** fabricated route.

## 3. Large real-repository scanner benchmark

Test (optional, skipped in CI unless property is supplied): `RealRepositoryScannerBenchmarkTest`

Command:

```
./mvnw.cmd -B -ntp -pl mavis-analyzer -am -Dtest=RealRepositoryScannerBenchmarkTest \
  -Dsurefire.failIfNoSpecifiedTests=false \
  "-Dmavis.audit.repos=C:/.../Moc-Huong-Shop;C:/.../mavis-hypermesh-enterprise;C:/.../mavis-commerce-seed" test
```

Ground truth: independent JavaParser AST extraction (language level JAVA_17) using `SpringHttpMappings`, excluding binary multipart-only upload routes because the scanner intentionally excludes them from JSON scenario candidates; query strings are normalized for route comparison.

| Real repository | AST routes | Scanner routes | TP | FP | FN | Precision | Recall |
|---|---:|---:|---:|---:|---:|---:|---:|
| `Moc-Huong-Shop` (237 Java files, 17 controllers) | 100 | 100 | 100 | 0 | 0 | 1.000 | 1.000 |
| `mavis-hypermesh-enterprise` (10 Spring controllers) | 23 | 23 | 23 | 0 | 0 | 1.000 | 1.000 |
| `mavis-commerce-seed` (4 controllers) | 15 | 15 | 15 | 0 | 0 | 1.000 | 1.000 |
| **Aggregate** | **138** | **138** | **138** | **0** | **0** | **1.000** | **1.000** |

During this real-repo run the first pass surfaced and fixed two real gaps: multiple class-level `@RequestMapping` base paths and correct Spring multipart/constant handling; the final run is 138/138.

## 4. Static graph versus real trace benchmark

Test (optional, skipped in CI unless property is supplied): `StaticGraphTraceBenchmarkTest`
Fixture: `src/test/resources/audit/hypermesh-observed-trace-pairs.json`

Provenance of trace ground truth: recorded production Studio telemetry from `state-before-capture.json` (project `34853db3-df3a-4186-84df-a5494269cd41`, session `a1d7a023-b0ac-473c-abb0-9581ff8fbb94`, 10 services). The fixture contains the **13 observed service-to-service pairs** from `serviceGraph` + `interactions`, excluding external `user -> *` callers and the unresolved `order-service -> unknown` target.

Command:

```
./mvnw.cmd -B -ntp -pl mavis-analyzer -am -Dtest=StaticGraphTraceBenchmarkTest \
  -Dsurefire.failIfNoSpecifiedTests=false \
  "-Dmavis.audit.hypermeshRepo=C:/.../mavis-hypermesh-enterprise" test
```

Measured result on the real HyperMesh source versus recorded production trace:

| Lens | Edges | Recall of observed trace pairs | Trace coverage of declared edges |
|---|---:|---:|---:|
| Declared static/config dependencies (Compose service URLs + `MeshRuntime.DownstreamCall`) | 18 | **13/13 = 1.000** | **13/18 = 0.722** |
| Gateway `GATEWAY_ROUTE` / HTTP-proof-like layer only | 4 | **4/13 = 0.308** | — |

- All 13 observed trace pairs are represented in declared config/dependency edges: **no observed runtime call was missing from declared static dependencies**.
- Five declared edges were not exercised in that recorded trace: `cart-service->catalog-service`, `payment-service->auth-service`, `payment-service->fraud-service`, `payment-service->notification-worker`, `order-service->cart-service`. The payment service was stopped during part of that scenario, so unobserved is not equivalent to false.
- Only 4 of the 13 observed pairs are in the HTTP-proof-like gateway route layer. The remaining 9 are `CONFIGURED_ENDPOINT` declarations (Compose env URLs) or custom `MeshRuntime.DownstreamCall` calls that GraphBuilder does not treat as Feign/RestTemplate proof. This quantifies the earlier audit finding: static gray/config edges must not be presented as proven HTTP calls.

## 5. AI grounding and manual scenarios

- `RuntimePlanningService` rejects AI-generated steps that do not match the full repository endpoint pool; summary records rejected count. Existing AI/static test coverage passes.
- Manual scenario steps remain user-authored and syntactically validated; in Studio endpoint options a scenario step is marked repo-verified only when its canonical route matches a scanned `detectedEndpoints` entry. Legacy profiles without any detected endpoint list keep the compatibility fallback.

## 6. Verification performed

- Analyzer focused suite: `StaticEndpointScannerAuditBenchmarkTest`, `ComposePreflightValidatorAutoConfigTest`, `RuntimePlanningServiceTest`, `RealRepositoryScannerBenchmarkTest`, `StaticGraphTraceBenchmarkTest` — **62 tests, 0 failures** when audit properties point to the local real repos (39 planning + 20 preflight auto-config + 1 fixture benchmark + 1 real-repo benchmark + 1 trace benchmark).
- Frontend: unchanged since 187b0778; prior round full suite 743/743 and typecheck/build passed. This round only changes backend scanner/tests/docs.
- CI skips the two optional real-repo/trace tests when their audit system properties are absent (verified: 2 tests skipped, build success); the fixture benchmark always runs.

## 7. Remaining boundaries

- NestJS runtime environment routes (`@Get(process.env.PATH)`) cannot be known statically and stay a deliberate recall gap; unknown constants never produce fabricated routes.
- Real-repo ground truth is Java Spring AST only; C#/Nest real repos were not available beyond fixture coverage.
- Trace benchmark covers one recorded 10-service trace; declared static/config dependencies capture all observed pairs, but the HTTP-proof layer alone covers only gateway routes (4/13). A multi-trace corpus would be needed for broad precision claims.
- Multipart-only binary uploads are intentionally outside JSON scenario endpoint candidates and excluded from both sides of the real-repo benchmark.
