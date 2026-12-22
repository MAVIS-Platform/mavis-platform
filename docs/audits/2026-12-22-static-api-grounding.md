# Static wiring, API scanner, trace benchmark and AI scenario grounding

Date: 2026-12-22 (Asia/Saigon)

This document records the three audit follow-up rounds: provenance/grounding, scanner recall, and finally NestJS runtime-env resolution, real C#/NestJS repo benchmarks and multi-window trace benchmarking.

## 1. Scanner recall and precision improvements

Changes in `ComposePreflightValidator`:

- Two-pass source fact collection (`SourceMappingFacts`):
  - Java string constants and concatenations across files (`Class.CONSTANT`).
  - Composed Spring annotations (`@interface` meta-annotated with `@GetMapping` etc.).
  - Interface method mappings inherited through `implements`.
  - Multiple class-level `@RequestMapping({"/a", "/b"})` base paths.
  - C# `const string` attribute expressions, inherited base-controller `[Route]` templates, and `[action]` token expansion using the action method name.
  - C# conventional routes from `MapControllerRoute` for controllers without `[Route]`; attribute-routed actions are excluded even when the route template contains braces inside attribute strings.
  - **NestJS runtime-env routes**: `process.env.NAME` is resolved when:
    - `NAME` is declared in a repo `.env` / `.env.example` file (service-scoped or root), or
    - a service's `docker-compose*.yml` `environment:` provides a literal value, or
    - the expression has an explicit fallback such as `process.env.NAME ?? '/status'`, `process.env.NAME || FALLBACK_CONST` (TS `const` values supported).
    - An undeclared external env var with no fallback is still skipped — never guessed.
- Express/FastAPI/Gin route regex now requires a word boundary before `app/router/r/group`, fixing a real false positive where Angular e2e `browser.get('/')` became `GET /`.
- Unresolvable/dynamic expressions continue to produce no endpoint; unknown constants never yield a partial fabricated route.

## 2. Fixture scanner benchmark

Test: `StaticEndpointScannerAuditBenchmarkTest`

| Repository shape | Ground truth captured | Found | FP | Recall |
|---|---:|---:|---:|---:|
| order-service (Spring: direct, composed, inherited, constants, multi-path) | 11 | 11 | 0 | 100% |
| inventory-service (ASP.NET Core: attributes, constants, conventional) | 6 | 6 | 0 | 100% |
| checkout-service (NestJS: direct, `.env`, compose env, fallback, TS const) | 5 | 5 | 0 | 100% |
| **Aggregate supported** | **22** | **22** | **0** | **100%** |

- Precision **1.000**, supported recall **1.000**.
- Full ground truth adds the intentionally unresolved `process.env.PATH` with no repo declaration/fallback: **22/23 = 0.957**.
- Negative check: `UnknownPaths.BASE + "/ghost"` produces no endpoint.

## 3. Real-repository benchmarks

### 3a. Java Spring real repositories (AST ground truth)

Test: `RealRepositoryScannerBenchmarkTest` (optional; skipped when audit properties are absent)

Command:

```
./mvnw.cmd -B -ntp -pl mavis-analyzer -am -Dtest=RealRepositoryScannerBenchmarkTest \
  -Dsurefire.failIfNoSpecifiedTests=false \
  "-Dmavis.audit.repos=C:/.../Moc-Huong-Shop;C:/.../mavis-hypermesh-enterprise;C:/.../mavis-commerce-seed" test
```

Ground truth: independent JavaParser AST extraction (JAVA_17) using `SpringHttpMappings`; binary multipart-only upload routes excluded because scanner intentionally excludes them from JSON scenarios; query strings normalized.

| Real repository | AST routes | Scanner routes | TP | FP | FN | Precision | Recall |
|---|---:|---:|---:|---:|---:|---:|---:|
| `Moc-Huong-Shop` (237 Java, 17 controllers) | 100 | 100 | 100 | 0 | 0 | 1.000 | 1.000 |
| `mavis-hypermesh-enterprise` | 23 | 23 | 23 | 0 | 0 | 1.000 | 1.000 |
| `mavis-commerce-seed` | 15 | 15 | 15 | 0 | 0 | 1.000 | 1.000 |
| **Aggregate** | **138** | **138** | **138** | **0** | **0** | **1.000** | **1.000** |

### 3b. Real C# and NestJS repositories

Public pinned repositories cloned only for the benchmark (not vendored):

- ASP.NET Core: `jasontaylordev/NorthwindTraders` @ `647fafc87c4c34bcb9fc67a08db422a3018a0cab`
- NestJS: `lujakob/nestjs-realworld-example-app` @ `c1c2cc4e448b279ff083272df1ac50d20c3304fa`

Ground truth manifests committed under `src/test/resources/audit/`:

- `northwind-traders-routes.txt` — 19 routes audited from controllers/build/Startup: inherited base route `api/[controller]/[action]`, all five controllers, OIDC route, and `[action]` expansion.
- `nestjs-realworld-routes.txt` — 21 routes generated independently with the TypeScript compiler AST (decorator extraction, colon params normalized to `{param}`).

Command:

```
./mvnw.cmd -B -ntp -pl mavis-analyzer -am -Dtest=RealRepositoryScannerBenchmarkTest \
  -Dsurefire.failIfNoSpecifiedTests=false \
  "-Dmavis.audit.csharpRepo=C:/.../NorthwindTraders" \
  "-Dmavis.audit.nestRepo=C:/.../nestjs-realworld" test
```

| Real repository | Manifest routes | Scanner routes | TP | FP | FN | Precision | Recall |
|---|---:|---:|---:|---:|---:|---:|---:|
| NorthwindTraders (ASP.NET Core, inherited `[Route]` + `[action]`) | 19 | 19 | 19 | 0 | 0 | 1.000 | 1.000 |
| nestjs-realworld (NestJS TypeScript) | 21 | 21 | 21 | 0 | 0 | 1.000 | 1.000 |
| **Aggregate C#/Nest** | **40** | **40** | **40** | **0** | **0** | **1.000** | **1.000** |

**All real repositories combined (Java + C# + Nest): 178/178 routes, precision 1.000, recall 1.000.**

During these real runs:
- Northwind exposed inherited base-controller route templates and `[action]` tokens, plus an attribute-routing false positive from the conventional route fallback; all fixed.
- Northwind also exposed `browser.get('/')` being mistaken for an Express route; the boundary lookbehind fixed it.
- NestJS exposed `process.env` route usage; static env/fallback/compose resolution implemented (see §1).

## 4. Static graph versus real trace benchmark

Test: `StaticGraphTraceBenchmarkTest`
Fixture: `src/test/resources/audit/hypermesh-observed-trace-pairs.json`

Fixture provenance: recorded production telemetry from `state-before-capture.json` (project `34853db3-df3a-4186-84df-a5494269cd41`, session `a1d7a023-b0ac-473c-abb0-9581ff8fbb94`, 10 services). Three real telemetry snapshots/phases are included:

| Trace snapshot | Phase | Observed S2S pairs | Declared recall | Trace coverage of declared | Gateway HTTP-proof layer recall |
|---|---|---:|---:|---:|---:|
| `telemetry-history-03` | early baseline | 11 | 1.000 | 0.611 | 0.273 |
| `telemetry-history-05` | restored baseline | 12 | 1.000 | 0.667 | 0.333 |
| `state-before-capture` | final snapshot | 13 | 1.000 | 0.722 | 0.308 |
| **Unique / aggregate** | all windows | **13 unique / 36 observations** | **1.000** | **0.722** | **0.308** |

Static dependency extraction: Compose service URL environment declarations + custom `MeshRuntime.DownstreamCall` literals per service. Result: **18 declared static/config dependencies**, capturing **all 13 unique observed trace pairs and all 36 pair observations** (recall 1.000). Five declared edges were not exercised in these windows: `cart->catalog`, `payment->auth`, `payment->fraud`, `payment->notification`, `order->cart`.

The HTTP-proof-like gateway layer (`GATEWAY_ROUTE`) contains only 4 of 13 unique observed pairs (0.308 recall): the remaining 9 are `CONFIGURED_ENDPOINT` declarations or custom runtime calls, not Feign/RestTemplate proof. This quantifies why static/config arrows must remain visually distinct from proven HTTP calls.

Command:

```
./mvnw.cmd -B -ntp -pl mavis-analyzer -am -Dtest=StaticGraphTraceBenchmarkTest \
  -Dsurefire.failIfNoSpecifiedTests=false \
  "-Dmavis.audit.hypermeshRepo=C:/.../mavis-hypermesh-enterprise" test
```

## 5. AI grounding and manual scenarios

- `RuntimePlanningService` rejects AI steps not matching the full repo endpoint pool; summary records rejected count.
- Manual scenario steps remain user-authored and syntactically validated; Studio endpoint options mark a scenario step repo-verified only when its canonical route matches scanned `detectedEndpoints`. Legacy profiles without a detected list keep compatibility fallback.

## 6. Verification summary

- Focused analyzer suite: fixture benchmark + preflight auto-config + RuntimePlanning + optional real-repo (Java/C#/Nest) + multi-window trace benchmark: **63 tests, 0 failures** with all audit properties supplied.
- Optional real-repo/trace tests skip cleanly without properties.
- Prior frontend round unchanged; full frontend suite 743/743 and typecheck/build passed previously.

## 7. Remaining boundaries

- An undeclared external `process.env.X` with no repo env file, compose value or fallback cannot be known statically and is intentionally skipped.
- Real-repo C#/Nest ground truth uses pinned public manifests (Nest generated via TypeScript AST; Northwind audited from routes); Java ground truth is AST-based.
- Trace corpus now has three real production windows across baseline/restored/final phases but all from one recorded HyperMesh session/repo; multi-repo trace coverage would require additional recorded sessions.
- Multipart-only upload routes are intentionally outside JSON scenario candidates and excluded from scanner recall counts.
