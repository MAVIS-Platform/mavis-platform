# Mavis Studio — provenance, authoring trust and Live evidence UX

Date: 2026-12-22 (Asia/Saigon)
Scope: Mavis Studio only (authoring, Live graph, Smart Snapshot/evidence, capacity/trace status and Studio Runner lifecycle).

## 1. Studio edge provenance UI (2D + 3D)

- Added `studio-provenance.ts` / `studio-provenance-legend.tsx`:
  - Shared meta for all five kinds: **Static verified** (gray), **AI inferred** (purple), **Unverified edge** (amber), **Config/deploy** (sky), **Runtime verified** (emerald), with EN/VI labels, short meanings and evidence explanations.
  - `StudioProvenanceLegend` is visible in 2D & 3D and light/dark: in normal Studio views it sits in-flow above the graph (all five items visible, never covering nodes or clipping); in `canvasOnly` Studio Live it is a compact five-color key in the shared wrapper that expands on demand; keyboard-focusable summary.
  - Shared `StudioEdgeEvidenceTooltip` shows provenance kind, route, protocol, why it was flagged, evidence basis/origin layer/resolution/server match, and observed metrics when available.
- `studio-observability.tsx`:
  - 2D static and observed edges now expose multi-line native `<title>`, `aria-label`, focus/pointer/click HTML tooltip, Escape dismissal and wide hit target.
  - 2D provenance badges (including Vietnamese labels such as `Cấu hình/triển khai`) are sized using measured text width + conservative width guard; observed metric badges also measured.
  - 3D edge data carries provenance/evidence metadata.
- `studio-three-stage.tsx`:
  - Pointer hover on 3D edges uses existing edge raycast only when not dragging; tooltip is clamped inside the stage and clears on drag/leave/cancel. Edge click selection, pan and orbit remain unchanged.
  - 3D edge badge sprites and 2D overlay labels use measured text widths for Vietnamese labels.
- Browser fixture test `tests/studio-provenance.browser.cjs` (`npm run test:studio-provenance`):
  - Fixture renders all five edge kinds through `StudioControls`.
  - Checks legend items/labels in 2D and 3D, each 2D edge's focused tooltip reason, 3D raycast hover tooltip attachment, VI locale labels in both views, student-role legend/tooltip coverage, zero page errors.
  - Visual inspection of the generated 2D full-page screenshot found the original expanded overlay covering right-side nodes and clipping the last legend items behind an internal scroll; fixed by moving the full legend in-flow above the graph for normal Studio, widening it to 320px and keeping canvas-only Live collapsed as a compact key. Browser test now asserts the legend reports no internal clip and does not overlap the 2D graph.
  - Result: **PASS**; output artifacts under `.artifacts/studio-provenance-browser/`.
- `tests/studio-provenance-ui.test.cjs`: **8 tests pass** (metadata, evidence builder, badge width, tooltip clamping, SSR legend/tooltip, 2D/3D mount).
  - 3D tooltip is pointer-hover only; 2D edges and legend are keyboard-accessible.

## 2. Authoring trust in Studio

- `studio-authoring-helpers.ts`:
  - `classifyStaticStudioEdge` + new `isVerifiedStaticStudioEdge`, `partitionStaticStudioEdges`, conservative `mergeStaticStudioEdgeProvenance`.
  - Blast radius (single/multi-target), reachability/coverage evaluation and greedy auto-cover (`smartPickCoveringEndpoints`) now traverse **only provenance kind `verified`**. AI-inferred, unverified/ambiguous, config/deploy and runtime edges never expand blast, add endpoint requirements or receive auto-cover picks; duplicate observations merge conservatively (non-verified wins).
  - Legacy plain `{from,to}` edges without provenance retain verified behavior for backward compatibility.
  - `EndpointOption.origin` (`repo` / `ai` / `manual` / `fallback`) with EN/VI labels; template-aware concrete path matching; only repo detected matches are `verified`.
  - `getBaselineFailureGuidance`: 404/405/501 on an unverified/not-in-repo route is explained as an unconfirmed route / likely path mismatch; 5xx, connection/timeout and 404 on repo-verified route are service/infrastructure failures.
  - Scenario trust classification (`classifyScenarioStepTrust`), summary parser for backend grounding rejected count, and scenario preview metadata.
- `live-studio-workbench.tsx`:
  - Full provenance preserved for graph display; verified-only partition used for blast, impact inference, recommended baseline and auto-cover. Shows localized note when non-verified edges are excluded.
  - Probe selector displays visible origin badge (Repo-scanned/verified, AI-assisted, Manual/custom, Fallback) on primary selector and every option; show unverified-probe warning. Failed-session diagnostics include baseline route-vs-service guidance and unverified probe warning.
- `screens.tsx` + `studio-scenario-preview.tsx`:
  - AI scenario draft keeps AI/manual/static trust per step; displays grounding-rejected warning parsed from the backend's factual summary suffix, unverified-step warning, and a readable preview (method/path/service/status/origin/trust/body) alongside editable step cards.
  - Persisted step origin (save/load) and manual path/method edits marked `User edited`. Custom routes are warned, not hard-blocked.
- `tests/studio-authoring-trust.test.cjs`: **8 tests pass**.
- Limitation: backend `GeneratedScenarioDraftView` still exposes grounding rejection only through the summary suffix (`[Grounding check rejected N unverified AI step(s)...]`); no structured rejected-step list yet. UI parser follows that exact wording.

## 3. Studio Live trust, trace coverage and capacity

- `studio-live-status.ts`:
  - Capacity classifier for real backend codes `USER_ACTIVE_SESSION_LIMIT`, `RUN_COOLDOWN_ACTIVE`, `STUDIO_QUEUE_FULL` (plus forward-compatible `STUDIO_CAPACITY_FULL`); tolerant optional metadata (`activeSlots/maxSlots/activeSessions/maxActiveSessions/availableSlots/queuedSessions/oldestWaitSeconds/retryAfterSeconds/activeSessionId`).
  - Read-only capacity snapshot copy and `describeStudioTraceCoverage` / status normalization; never invents percentages. When `traceStatus` missing, shows explicit unknown + real span/edge counts.
- `standalone-studio-live.tsx`:
  - Friendly localized capacity panel (slot/queue/active-session/cooldown) with retry, cooldown countdown, and stop-old-session action; capacity pill/popover from `studioState.capacity`; not raw toast-only errors.
  - Trace status pill/popover + explicit PARTIAL/NONE/UNAVAILABLE banner explaining missing proof; capacity notice applies to both lecturer and student.
- `studio-smart-snapshot.ts`, `studio-evidence.tsx`, `features/submissions/studio-evidence.tsx`:
  - Smart Snapshot focus/auto-check never claims config-only or unobserved topology edges are proven/LIVE/observed; labels topology-only neighbors as config-only/not trace-proven and qualifies auto-check as runtime-observed.
  - Plan carries `provenanceCaveat` appended to suggested note and evidence card/replay/lightbox/export HTML; snapshot cards in student submission add caveat; integrity badge reads "Snapshot integrity verified by MAVIS" (integrity, not link proof).
- `backend.tsx`: detailed trace coverage box (status, counts, PARTIAL meaning) while preserving legacy PARTIAL predicate.
- `lib/api/contracts.ts`: optional `studioState` fields `traceStatus/traceQuality/evidenceStatus/mappingStatus/capturedSpanCount` and `capacity` snapshot object.
- `tests/studio-live-trust.test.cjs`: **8 tests pass**.
- Note: Smart Snapshot image HUD still renders focus/auto-check summaries/stats; provenance caveat is in suggested note and evidence views/exports, not rasterized into the HUD strip.

## 4. Studio Live Runner/backend

- **WIP settled**: removed readiness-time `PublishFastStudioBaselineSafeAsync` call (same change as uncommitted WIP) so telemetry is not published before the initial baseline scenario; `ExecuteInfrastructureActionsAsync` still publishes the fast first frame after baseline.
- **Capacity contract**: `studioState.capacity` always exposed with `activeSessions,maxActiveSessions,availableSlots,queuedSessions,maxQueuedSessions,oldestWaitSeconds,allocationMode,atCapacity,queueFull` (+ `queuePosition` when QUEUED); availableSlots=-1 when uncapped. Existing HTTP status/error codes preserved; capacity errors include structured details (`USER_ACTIVE_SESSION_LIMIT` adds activeUserSessions/maxActiveUserSessions and activeSessionId in bootstrap; `STUDIO_QUEUE_FULL` adds active/limit/queue/wait). No retryAfter invented for queue.
- **Stale/orphan cleanup**: orphan cleanup now finds all Compose-project-labelled networks (including custom networks, not only `*_default`) and removes them with other labelled session resources; active/unknown sessions remain untouched.
- **Trace coverage**: fixed false-PARTIAL for baseline replay spans in receipt ingest by deriving scenario trace IDs from `scenarioStepId` and exempting only the external parent of each scenario trace's top-level SERVER root; internal missing parents, truncation, unmapped spans and malformed batches still report PARTIAL. No OTel sampler change required.
- **Worker test limitation**: local Worker compile/tests blocked by `global.json` SDK 10.0.403 pin (installed 9.0.312/10.0.101/10.0.204); CI validates the C# change.

## 5. Verification performed

- Frontend `npm test`: **767 tests, 0 failures** (includes 3 new suites: 8 provenance UI + 8 authoring trust + 8 Live trust; existing 743 all pass).
- `npm run typecheck`: pass.
- `npm run build`: Next.js production build pass.
- `npm run test:studio-provenance`: browser fixture PASS (2D/3D, EN/VI, all 5 kinds, 3D hover tooltip, 0 page errors).
- Backend focused Maven: `RuntimeQueueCoordinatorTest, RunnerReceiptIngestServiceImplTest, RuntimeStudioServiceTest, RuntimePlanningServiceTest, RuntimeSessionServiceImplTest, CourseLabStudentServiceTest`: **226 tests, 0 failures**, BUILD SUCCESS (209 analyzer + 17 bootstrap).
- New tests wired into `package.json` `npm test`; browser fixture wired to `npm run test:studio-provenance`.

## 6. Production deployment and acceptance (2026-12-23)

- The Aiven PostgreSQL outage that blocked the first deploy was resolved by provisioning a new Aiven service; the VPS `.env.production` now points at the new host and the backend restarted healthy.
- Release `2d8fa72b` deployed to production via workflow `51296309910`: **success** (verify 5m49s, runtime-docker/studio 8m4s, all images, deploy 2m49s). `/opt/mavis/.release.env` = `2d8fa72b4725e827e3f7fa8771c7b0cfab5cb64c`; frontend/backend/worker healthy.
- Real production acceptance (student test account, HyperMesh Studio Live exercise `b8f82421`):
  - Lab quiz completed via API (2/2 correct, `runtimeUnlocked=true`) after the restored DB had lost the earlier pass.
  - AI scenario generation (`deepseek-flash`, AI_ASSISTED): grounding rejected **1** hallucinated step (`GET /api/v1/definitely-not-a-real-route` absent from draft); occasional `SYSTEM_STATIC` fallback drafts contain no hallucinated route either.
  - Live session `b4f63e64-d11f-48a9-a765-3b1478cc6347` reached RUNNING (10 services); provenance legend rendered in production UI (2D: 18 static edges, focused evidence tooltip explains unverified edges; 3D: legend visible, raycast hover works in fixture test).
  - Real actions CONFIRMED: START payment-service (0->1), SCALE order-service (->2, ×2 pods), live flow 0% err.
  - Smart Snapshot captured via UI (`a57eb392`); session finished **COMPLETED**, cleanup CONFIRMED, receipt present, final `traceStatus=COMPLETE`, `evidenceStatus=AVAILABLE`, `capturedSpanCount=20110`.
  - Trace coverage banner shows receipt status plus real telemetry counts (spans/observed pairs/services with spans) and never presents AI/config/unverified links as proof.
  - Capacity snapshot from `studioState.capacity` verified live (active/max/available/queue); the friendly capacity panel triggers on limit errors by classifier/unit tests (a live limit error was not forced during acceptance; the running session was reused instead).
- Golden baseline `tests/visual-baselines/studio-live/baseline-3d.png` refreshed with `node tests/studio-live-e2e-visual.cjs --update` (new legend in 3D); immediate re-run PASS with 0.857% mismatch (within tolerance) plus weak-client benchmark PASS.

## Remaining boundaries / follow-ups

- Production acceptance for this round requires valid test-account sign-in and an active Studio session; existing local Claude test-account memory had lecturer login rejected on production, while admin/student still authenticated. Production acceptance must be done with an authorized valid lecturer/student session (never bypass or create production users outside approval).
- Backend scenario generation still has no structured rejected-step payload; parser tied to summary wording.
- Multipart/binary upload routes remain outside Studio JSON scenarios by design.

## 7. Plan 1–5 follow-up (2026-12-23)

### 7.1 Full lecturer→student→grading loop on the restored database
- Lecturer (admin test account; local lecturer test login remains invalid) playtest session `7375a9eb`: START payment-service + SCALE order-service CONFIRMED, API capture, finish COMPLETED with receipt.
- Freeze topology (HTTP 200) and Publish (HTTP 200) succeeded for HyperMesh lab `b8f82421`.
- Student completed the lab quiz via API (2/2, `runtimeUnlocked=true`), ran a fresh Live session `018f5da5`: START + SCALE CONFIRMED, UI Smart Snapshot captured, finish COMPLETED/cleanup CONFIRMED, `traceStatus=COMPLETE`.
- Student submitted (`67720dcb`, PENDING); grading required per-snapshot grades for the frozen rows (`THEORY_THEORY`, `STUDIO_<snapshotId>`) — with those, `gradeSubmission` returned GRADED, score **95**, `labOutcome=PASSED`.
- Capacity note: a second start by the same student while RUNNING returned HTTP 200 (global capacity allows 2 concurrent; the per-user limit lives on the planning path). Capacity snapshot fields were verified live; the friendly capacity panel is covered by classifier/unit tests rather than a forced live limit error.

### 7.2 Structured grounding rejection
- `GeneratedScenarioDraftView` now returns `rejectedStepCount`, `rejectedSteps[{method,path,service}]`, `adjustedStepCount` (old constructor delegates 0/[]/0; summary suffix preserved). Frontend contract adds the same optional fields; scenario UI prefers structured data and falls back to summary parsing.

### 7.3 Trace/HUD UX leftovers
- Trace coverage derives a telemetry-observed state when receipt `traceStatus` is NONE/absent but spans/interactions exist (receipt COMPLETE/PARTIAL always wins; percentages are never invented).
- Smart Snapshot HUD now rasterizes the provenance caveat as a fitted footer line when present.

### 7.4 Studio Live hardening (ops packages 1A/1B/2A)
- Audit found ACK pinning, durable action journal (EXECUTING→ACK_PENDING→ACKED with fingerprint + conflict rejection), and CPU quota verify largely already implemented at `7106a543`.
- Remaining gaps fixed: THROTTLE_CPU verify failure now records a FAILED result with quota annotations instead of throwing before journaling; `RebalanceCpuAsync` checks `docker update` exit codes and records unverified observations on failure; ACK error codes use the real quota error.
- Worker tests: `TraceTelemetryV2Tests` 35/35; studio-filtered suite 108 pass / 3 skipped (true-Docker tests). Java focused suite 154 pass. Local Worker build needs SDK 10.0.403 pin workaround; CI is authoritative.

### 7.5 CI, health, Dependabot, restore drill
- New `nightly.yml`: pinned NorthwindTraders + nestjs-realworld scanner benchmarks and the Studio provenance browser fixture. New `health.yml`: production probe every 30 minutes (200/401 healthy; 5xx/DNS/timeout fails).
- Dependabot: all 8 open alerts addressed — npm overrides (minimatch, cross-spawn, dompurify, es-toolkit; `npm audit` = 0) and YamlDotNet 16.3.0 → 18.1.2 (Runner + Worker.Tests build clean in a temp SDK-pinned copy).
- `deploy/restore-drill.sh` executed for real against `daily-20261221T201501Z.dump`: TOC 424 entries, restore exit 0, 54 public tables (~1.46M rows; users=96, workspaces=219, assignments=399, runtime_sessions=657). VPS backups were read-only during the drill.

### 7.6 Verification (integration in worktree)
- Frontend `npm test`: **769/769 pass**; `npm run typecheck`: pass; `npm run test:studio-provenance`: PASS.
- Backend focused Maven (`RuntimePlanningServiceTest, RuntimeStudioServiceTest, RuntimeSessionServiceImplTest`): **154 pass**, BUILD SUCCESS.
