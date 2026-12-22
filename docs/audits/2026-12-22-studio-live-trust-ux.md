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

## 6. Production deployment status (blocked by external database DNS)

- Release `87619919` was pushed to `main`; CI `verify` (6m5s), `runtime-docker / studio` (8m48s) and all four image builds passed.
- The production deploy job failed twice at pre-replacement course schema backup because Aiven PostgreSQL hostnames no longer resolve:
  - current VPS host `pg-mavis79-trietleminh3939.j.aivencloud.com` → NXDOMAIN (Google DNS, Cloudflare DNS, VPS and container);
  - alternate backup host `pg-3979-trietleminh7979-se181979.c.aivencloud.com` → NXDOMAIN.
- Production therefore remains on `dddad3ee`; containers stay Docker-healthy but the backend returns 500 with `UnknownHostException: pg-mavis79-trietleminh3939.j.aivencloud.com` because the database endpoint is gone. Production Studio acceptance (live session, Smart Snapshot, trace/capacity badge verification, golden screenshot refresh) cannot run until Aiven PostgreSQL is restored or `/opt/mavis/.env.production` receives a reachable `MAVIS_DB_URL`.
- Once DB access is restored: rerun `gh run rerun 51108745878 --failed`, verify `/opt/mavis/.release.env`, then run the prepared production acceptance script (AI draft grounding rejection + student Live session + screenshots) and refresh the Studio visual baseline.

## Remaining boundaries / follow-ups

- Production acceptance for this round requires valid test-account sign-in and an active Studio session; existing local Claude test-account memory had lecturer login rejected on production, while admin/student still authenticated. Production acceptance must be done with an authorized valid lecturer/student session (never bypass or create production users outside approval).
- Backend scenario generation still has no structured rejected-step payload; parser tied to summary wording.
- Multipart/binary upload routes remain outside Studio JSON scenarios by design.
