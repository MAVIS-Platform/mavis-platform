# MAVIS QA findings — 2026-11-28

## MAVIS-QA-001 — P1 — Scaling bottleneck warning is unreachable under supported replica limits

- Evidence level: reproduced from the exact production source and passing unit-test environment; production UI confirmation pending authenticated Studio access.
- Version: `61611f11d8c43d4e7d10d5711ea9017ba5179243`.
- Role/exercise: Student or Lecturer, Studio Scale-Out, Project Deployment & Scaling Impact Matrix.
- Setup: a service scaled out while a downstream service remains at one replica.
- Steps:
  1. Inspect the supported Studio SCALE range: UI and backend constrain replicas to `1..3`.
  2. Inspect `studio-observability.tsx` deployment matrix logic.
  3. The downstream bottleneck warning requires `replicasNow >= 4 && dsReplicas <= 1`.
- Expected: when a service is scaled to the supported maximum and its downstream remains one replica, the learning UI can flag the downstream bottleneck risk.
- Actual: the warning threshold requires 4 replicas, a state the same product rejects; therefore the warning can never appear in a valid live session.
- Evidence:
  - `MAVIS-Frontend/src/features/runtime/live-studio-workbench.tsx`: SCALE validation accepts only 1–3.
  - `MAVIS-Frontend/src/features/runtime/studio-observability.tsx`: warning requires `replicasNow >= 4`.
  - Existing test explicitly asserts “Scale capped at 1..3”.
- Impact: students can complete the scale experiment without receiving the intended architectural lesson that scaling one tier may merely move the bottleneck downstream. This weakens the stated learning value of the matrix.
- Reproduction: deterministic source condition; 1/1 inspection.
- Scope verified: all sessions using this matrix and replica cap 1–3.
- Suggested improvement: derive the warning from an imbalance ratio or use `replicasNow >= 2 && dsReplicas <= 1`; add a test with 3→1 topology.
- Retest: scale an upstream service 1→3 with downstream fixed at 1 and verify warning, then scale downstream and verify warning clears.

## MAVIS-QA-002 — P1 — Deployment matrix presents inferred instances as live totals before telemetry exists

- Evidence level: reproduced from the exact production source; production UI confirmation pending authenticated Studio access.
- Version: `61611f11d8c43d4e7d10d5711ea9017ba5179243`.
- Role/exercise: Student or Lecturer, Studio Stats/observability before Runner telemetry.
- Setup: topology/services loaded but `telemetry` is absent and no confirmed action exists.
- Steps:
  1. Open the Stats/observability surface before a Runner frame arrives.
  2. `deploymentRows` falls back to `replicasNow = 1` for every service.
  3. The matrix renders unconditionally and sums these fallbacks as “Total running instances”.
  4. Only below the matrix does the UI say “Waiting for observed telemetry from Runner.”
- Expected: live totals should show unavailable/unknown until observed telemetry exists, or be explicitly labeled planned/assumed.
- Actual: static service count is presented as a live total of running instances; CPU and RAM similarly render numeric zero values despite no observation.
- Evidence: unconditional matrix rendering and fallback values in `studio-observability.tsx` around the deployment row calculation and matrix section.
- Impact: a student can record a false baseline before the runtime starts; a lecturer could mistake inferred zero CPU/RAM and one replica per service for measured evidence.
- Reproduction: deterministic source condition; 1/1 inspection.
- Scope verified: non-canvas observability view whenever topology exists without telemetry.
- Suggested improvement: represent each metric as `unknown` until telemetry/action evidence exists; separate “planned replicas” from “observed running replicas”.
- Retest: open before Runner telemetry, during telemetry, after stale/ended telemetry, and after reconnect; verify provenance labels and values at each state.

## MAVIS-QA-003 — P2 — “Total CPU load” is an unweighted mean of per-service averages

- Evidence level: reproduced from the exact production source; semantic UX/data issue.
- Version: `61611f11d8c43d4e7d10d5711ea9017ba5179243`.
- Role/exercise: Student/Lecturer interpreting Studio Stats during scale or fault experiments.
- Setup: services have different replica counts or some services have no telemetry.
- Steps:
  1. Observe per-container CPU data for services with unequal numbers of replicas.
  2. Matrix computes one average CPU per service.
  3. Header computes the arithmetic mean of those service averages and labels it “Total CPU load”.
- Expected: label and aggregation should disclose whether this is cluster sum, per-container mean, weighted mean, or CPU utilization against configured capacity.
- Actual: an unweighted mean is labeled as a total; a single-replica and three-replica service receive equal weight, and missing/stopped services contribute zero.
- Impact: students may draw the wrong conclusion about whether scale-out increased total CPU cost or reduced per-pod utilization; the metric is not reliable grading evidence without context.
- Reproduction: deterministic source condition; 1/1 inspection.
- Scope verified: Project Deployment & Scaling Impact Matrix header.
- Suggested improvement: show “Average observed CPU per container” with sample count, or calculate and label aggregate CPU consumption and capacity utilization separately.
- Retest: controlled 1→3 scale experiment with known per-container CPU values and verify header math and label.

## MAVIS-QA-004 — P1 — Action metrics can mix request count from workload with latency/error from probe traffic

- Evidence level: reproduced from exact production Worker source; live confirmation pending authenticated Studio access.
- Version: `61611f11d8c43d4e7d10d5711ea9017ba5179243`.
- Role/exercise: Student running scale/fault action; Lecturer reviewing before/after evidence.
- Setup: an action has both an HTTP scenario outcome and a steady-state live probe snapshot.
- Steps:
  1. Worker `Metrics(...)` writes `requestCount`, p95, and error rate from `workload.Steps`.
  2. When a valid `liveProbe` exists, it overwrites only p95 and error rate.
  3. It does not replace `requestCount` with the probe’s `requests` count and does not record metric provenance/window.
- Expected: request count, p95 and error rate in one metric set should describe the same traffic population/window, or each source should be separated and labeled.
- Actual: a result can report workload request count beside probe-derived p95/error rate. The displayed set appears internally coherent but uses different denominators and potentially different windows.
- Evidence: `MAVIS.Worker/src/MAVIS.Runner/DockerComposeSession.cs`, local `Metrics` function used for action before/after evidence.
- Impact: students may explain a p95/error result using the wrong request count; lecturers cannot reliably use the tuple as grading evidence without inspecting implementation details.
- Reproduction: deterministic code path; 1/1 inspection.
- Scope verified: infrastructure action results whenever both workload and warm probe data are present.
- Suggested improvement: store separate `workloadMetrics` and `probeMetrics`, including sample count, time window, endpoint and traffic source; choose one coherent set for rubric evaluation.
- Retest: controlled probe traffic and workload traffic with deliberately different sample counts/error distributions; verify UI, snapshot and submission preserve both provenances correctly.

## MAVIS-QA-005 — P1 — Service-graph metrics replay an old active frame without a stale indicator

- Evidence level: reproduced from exact production Runner source and its passing regression test; live UI confirmation pending authenticated Studio access.
- Version: `61611f11d8c43d4e7d10d5711ea9017ba5179243`.
- Role/exercise: Student observing service-to-service RPS/error/p95 immediately after pause, stop, fault recovery or traffic removal; Lecturer reviewing captured evidence.
- Setup: OTel service-graph produced a non-empty frame, followed by scrapes with unchanged counters.
- Steps:
  1. Produce traffic so `PrometheusServiceGraphScraper.Update` stores a non-empty edge frame.
  2. Stop producing new edge traffic or pause/stop a service.
  3. Submit the same cumulative counters on the next two scraper updates.
  4. Observe that `Update` returns `_lastNonEmpty` unchanged for both updates.
- Expected: unchanged retained data should be marked cached/stale with its original observation time, or live RPS/error should transition to zero/unknown while waiting for the collector flush.
- Actual: the previous non-zero RPS/error/p95 values are emitted again inside fresh `LiveProbeFrame` envelopes for up to two unchanged ticks, with no stale/age field on `ServiceGraphEdgeMetrics`.
- Evidence:
  - `MAVIS.Worker/src/MAVIS.Runner/LiveProbe.cs:384-389` deliberately returns `_lastNonEmpty` for two unchanged scrapes.
  - `TraceTelemetryV2Tests.ServiceGraphScraperHandlesCounterAndHistogramResetsAndIdleExpiry` asserts two retained frames, then expiry on the third tick.
  - Frontend service-graph consumers display edge values and the outer telemetry observation time; the edge contract carries no source observation timestamp or stale flag.
- Impact: after a student stops or pauses a dependency, the topology can briefly continue to look active. This weakens cause/effect learning and can place stale values into snapshots or grading evidence.
- Reproduction: deterministic; 1/1 source/test inspection, and the relevant targeted test group passed `24/24`.
- Scope verified: every Studio session using OTel service-graph frames when collector counters remain unchanged between flushes.
- Suggested improvement: retain the edge only as explicitly cached data (`sampledAt`, `ageMs`, `stale=true`) or emit zero/unknown live rates until a new delta arrives; preserve the last known frame separately for continuity.
- Retest: Baseline traffic → stop traffic/service → observe each 1-second frame → resume traffic; verify live rate, stale label, chart, topology and submission snapshot all preserve correct provenance.

## MAVIS-QA-006 — P1 — Grouped Lecturer notifications can become permanently unread from the grouped UI

- Evidence level: reproduced deterministically from exact production frontend logic with a two-item data fixture; authenticated production confirmation pending credential approval.
- Version: `61611f11d8c43d4e7d10d5711ea9017ba5179243`.
- Role: Lecturer grading two or more student submissions for the same assignment.
- Setup: two unread `SUBMISSION` notifications have `actionRequired=true` and the same `assignmentId`.
- Steps:
  1. `groupDuplicateNotifications` combines both records under one row and retains the first record's `id`.
  2. Click the grouped row. `NotificationList` calls `readNotification` only for that retained first ID.
  3. Optimistic cache marks the first raw item read; the second remains unread.
  4. Grouping runs again. Because one member remains unread, the composite row has `readAt=null`, but its retained ID is still the already-read first ID.
  5. Click the row again. The UI sends the first ID again; the unread second ID remains unreachable from this grouped row.
- Expected: each click should address an unread member, or one grouped click should mark all members represented by the group; badge/count and row state should converge.
- Actual: the row stays unread and repeated clicks target an already-read ID. The remaining unread count cannot be cleared through that grouped item.
- Evidence:
  - `MAVIS-Frontend/src/features/notifications/inbox.tsx`: action-required grouping key is category + assignment + resolved state; the first item ID is retained.
  - `NotificationList` mutates only `{ notificationId: item.id }`.
  - `read-cache.ts` marks only that one ID.
  - Independent fixture result: after marking `A` read while `B` remains unread, grouped output still has `id=A`, `readAt=null`; the next click targets `A` while the unread underlying ID is `B`.
- Impact: a Lecturer may see a persistent badge and repeated “submissions to review” notice even after following it, reducing trust in the grading queue and potentially hiding which item remains unread.
- Reproduction: deterministic; 1/1 fixture execution.
- Scope verified: any grouped action-required notifications sharing an assignment where at least two underlying records are unread.
- Suggested improvement: retain all member IDs in the grouped view and add a batch-read endpoint/action, or choose the first unread member ID on every grouping pass. Keep `actionCount` separate from presentation read state.
- Retest: 2 and 5 notifications for one assignment, mixed read/unread members, graded/resolved transition, pagination boundary, two browser tabs and delayed mutation responses.

## MAVIS-QA-007 — P1 — Active courses are placed in Archived based on a QA name/code prefix

- Evidence level: reproduced from exact production frontend source; backend lifecycle tests passed and confirm status is authoritative.
- Version: `61611f11d8c43d4e7d10d5711ea9017ba5179243`.
- Role: Student or Lecturer browsing course lists.
- Setup: an otherwise valid workspace with `status=ACTIVE` and either name beginning `[QA]`/`[QA-AUTO]` or code beginning `QA-`.
- Steps:
  1. Load `MavisHomePage` or `MavisCoursesPage` with that workspace.
  2. `isArchivedOrQaCourse` returns true when the status is ARCHIVED **or** the name/code matches a QA prefix.
  3. Both course pages use this predicate for active/archived counts and filtering.
- Expected: Archived should mean the persisted lifecycle state `ARCHIVED`; test-data cleanup or visibility should be a separate flag/filter.
- Actual: a backend-ACTIVE course can disappear from Active and be counted/displayed as Archived solely because of its user-editable name/code.
- Evidence: `MAVIS-Frontend/src/features/courses/mavis-pages.tsx:116-124, 197-204, 377-390`.
- Impact: an active class can appear unavailable/misclassified, counts become false, and a Lecturer or student may think the class lifecycle changed. A legitimate course about QA/testing is particularly exposed.
- Reproduction: deterministic source condition; 1/1 inspection. No unit test covers `isArchivedOrQaCourse`.
- Scope verified: Home and My Courses screens for every role receiving the affected workspace.
- Suggested improvement: filter only on `workspace.status`; if internal fixtures must be hidden, add an explicit server-controlled `testFixture`/visibility field or an admin-only filter.
- Retest: ACTIVE/INACTIVE/ARCHIVED crossed with normal, `[QA]`, `[QA-AUTO]`, and `QA-` names/codes; verify counts, tab placement and direct navigation.

## MAVIS-QA-008 — P2 — Archived course cards still invite the user to “Continue learning”

- Evidence level: reproduced from exact production frontend source; visual production confirmation pending authenticated course data.
- Version: `61611f11d8c43d4e7d10d5711ea9017ba5179243`.
- Role: Student viewing the Archived tab.
- Setup: any workspace with `status=ARCHIVED`.
- Steps:
  1. Open Home/My Courses and select Archived.
  2. Observe that `CourseCard` displays the Archived badge.
  3. The same card always renders the primary CTA “Continue learning” linking to the roadmap.
  4. Downstream syllabus logic marks archived Labs read-only/unavailable (`COURSE_ARCHIVED`).
- Expected: CTA should describe the available action, for example “View archived course” or “View read-only content”, and should not imply learning progress can continue.
- Actual: a primary “Continue learning” action contradicts the archived/read-only state.
- Impact: students enter a dead-end or unexpectedly locked flow and may believe access is broken rather than intentionally archived.
- Reproduction: deterministic; 1/1 source inspection.
- Scope verified: both card and list variants reuse `CourseCard`.
- Suggested improvement: branch label, style and destination by status; include a concise read-only explanation before navigation.
- Retest: archived course with theory, quiz and Studio Lab; verify card language, destination and disabled/preview behavior are consistent.

## MAVIS-QA-009 — P1 — Standalone Quiz gate is device-local and can be lost or bypassed

- Evidence level: reproduced from exact production frontend/backend source; authenticated live runtime start pending credential approval.
- Version: `61611f11d8c43d4e7d10d5711ea9017ba5179243`.
- Roles/exercise: Student taking a required standalone module Quiz before a Studio Runtime Lab; Lecturer relying on that prerequisite.
- Setup: a published module contains a required `QUIZ` item without `assignmentId` and a later Studio Runtime item.
- Steps (lost progress):
  1. Submit correct answers to `/course/items/{itemId}/quiz-check`; backend returns `PASSED`.
  2. Frontend writes `mavis:inline-quiz-pass:{user}:{workspace}:{item}=1` to browser `localStorage`.
  3. Open the same account on another browser/device or clear site storage.
  4. `hasPassedInlineQuiz` returns false and the Studio gate is locked again.
- Steps (bypass):
  1. Before passing, set the same localStorage key to `1` (or restore a crafted browser profile entry).
  2. The syllabus and standalone Studio both call `hasPassedInlineQuiz`, which trusts that string and removes the client-side gate.
  3. Backend `checkInlineQuiz` is read-only and returns a result without persisting an attempt/progress record; runtime services do not reference the standalone course-item pass state.
- Expected: a required prerequisite that controls Studio access must be persisted per user/item/version and enforced by the backend when runtime is started.
- Actual: the authoritative pass state exists only in mutable device-local storage. Legitimate progress is not portable, and the gate can be forged client-side.
- Evidence:
  - `MAVIS-Frontend/src/features/courses/chapter-quiz-runner.tsx:147-180, 238-263` reads/writes the pass key in localStorage.
  - `student-course-syllabus.tsx:413` and `standalone-studio-live.tsx:440` use that local value to decide the gate.
  - `CourseAuthoringService.checkInlineQuiz` is `@Transactional(readOnly = true)` and only returns `InlineQuizResult`; it performs no attempt/progress write.
  - Runtime/analyzer source contains no standalone `course_items` Quiz-pass enforcement.
- Impact: prerequisite integrity and learning progression cannot be trusted; students may be wrongly blocked after changing device or may access Studio without completing the required Quiz. Lecturers cannot audit a durable attempt history.
- Reproduction: deterministic source condition; 1/1 inspection. Existing tests validate grading math/answer stripping but not persistence or runtime authorization.
- Scope verified: required standalone inline Quizzes (no `assignmentId`) used as a gate for Studio Labs. Assignment-linked course Quiz attempts use backend persistence and are not covered by this finding.
- Suggested improvement: persist attempts keyed by student, course item and published version; expose pass state in the published learner/progress API; enforce the prerequisite server-side in Studio start/bootstrap and submission paths. Use localStorage only as a draft/cache.
- Retest: pass/fail, reload, logout/login, another device, cleared storage, crafted localStorage, direct Studio URL/API, republished Quiz version, and two-tab stale state.

## MAVIS-QA-010 — P1 — Concurrent Passkey regeneration can leave more than one code active

- Evidence level: confirmed cross-layer race from exact production service and schema; live concurrency execution is blocked by the unavailable local PostgreSQL and pending authenticated production access.
- Version: `61611f11d8c43d4e7d10d5711ea9017ba5179243`.
- Role: Lecturer regenerating a class Passkey from two tabs, or double-clicking while the first request is still running.
- Setup: one workspace has an active Passkey; two transactions generate different new codes concurrently under the default Spring transaction isolation.
- Interleaving:
  1. Both calls pass `manage(workspaceId)` without acquiring the existing `findLockedById` workspace lock.
  2. Each checks only whether its new digest conflicts; the two randomly generated codes do not conflict.
  3. Both revoke the previously committed active key.
  4. Each inserts its own row with `is_active=TRUE` and `revoked_at=NULL`.
  5. Both transactions can commit because the database has no unique constraint limiting a workspace to one active, unrevoked key.
- Expected: regeneration is atomic per workspace; exactly one latest code remains active and every previous code is invalid.
- Actual: the implementation permits two active codes after a concurrent interleaving, violating the product rule that a new code invalidates the old one.
- Evidence:
  - `CourseAccessService.createPasskey` and legacy `issue` perform separate revoke and insert statements without locking the workspace row.
  - `redeem` does use `findLockedById`, showing a lock primitive already exists, but generation does not use it.
  - `V42__Passkey_Crud_And_Essay_Submissions.sql` replaces the original workspace primary key with an ID primary key and adds only a non-unique `(workspace_id, created_at DESC)` index.
  - Digest remains unique, but different generated codes have different digests; there is no partial unique index on `workspace_id WHERE is_active AND revoked_at IS NULL`.
  - `CourseAccessServiceTest` covers one sequential create/revoke path but contains no concurrent, double-click, or two-tab case.
- Impact: students may successfully enroll with two supposedly mutually exclusive codes; the Lecturer UI can show whichever response/list ordering wins, and audit/history no longer proves which code was authoritative.
- Reproduction confidence: deterministic transaction interleaving; source/schema inspection 1/1. Database-backed execution remains to be completed in an environment with PostgreSQL.
- Scope verified: custom Passkey creation and automatic `issue` regeneration for a single workspace.
- Suggested improvement: acquire a pessimistic workspace lock before conflict check/revoke/insert and add a database invariant such as a partial unique index for one active, unrevoked key per workspace. Make regenerate idempotent for a client request key and disable the control while pending.
- Retest: two simultaneous requests, double-click, two tabs, delayed first response, transaction rollback after revoke, and concurrent student redemption; assert exactly one active row and one authoritative UI code.

## MAVIS-QA-011 — P1 — Legacy graded submissions can report conflicting pass outcomes across APIs

- Evidence level: confirmed from exact production backend paths and nullable migration; targeted submission/review tests passed but do not cover this cross-endpoint legacy row.
- Version: `61611f11d8c43d4e7d10d5711ea9017ba5179243`.
- Roles: Lecturer reviewing an older submission and Student viewing the same released grade/progression.
- Setup: a pre-V30 `submission_reviews` row, or any migrated row, has `status=GRADED`, a score at or below 50, and `lab_outcome=NULL`. V30 adds `lab_outcome` as nullable and does not backfill existing reviews.
- Steps:
  1. Read the review endpoint implemented by `SubmissionReviewService.get/view`.
  2. Because `labOutcome` is blank and status is GRADED, it unconditionally falls back to `PASSED` without considering score.
  3. Read the submission list/detail representation built by `SubmissionResponseDTO.from` or the SQL list mapper.
  4. Those paths derive `PASSED` only when score is strictly greater than 50; otherwise they return `NEEDS_REVISION`.
- Expected: one durable, versioned outcome is returned consistently by review, submission detail/list, gradebook and progression APIs.
- Actual: the same legacy graded review can be `PASSED` in the review API but `NEEDS_REVISION` in submission APIs. The first representation can incorrectly imply the next Lab should unlock.
- Evidence:
  - `V30__Submission_Snapshot_Grades_And_Explanations.sql` adds nullable `lab_outcome` with no data backfill.
  - `SubmissionReviewService.view` fallback: every GRADED review with missing outcome becomes PASSED.
  - `SubmissionResponseDTO.from` and `SubmissionServiceImpl` list mapper fallback: GRADED becomes PASSED only when `score > 50.0`.
  - Existing tests cover strict score rules for newly saved reviews, but no test constructs a released legacy review with null outcome and score 0/50 across both representations.
- Impact: course progression, status badges and Lecturer/Student views can disagree; a learner may see a false pass in one screen or conflicting instructions about revising versus continuing.
- Reproduction confidence: deterministic for the stated database row; 1/1 source/schema inspection.
- Scope verified: migrated submission reviews created before `lab_outcome`, and any row where the outcome is null due to import/manual repair.
- Suggested improvement: backfill `lab_outcome` in a migration using the agreed historical rule, make the column non-null for released reviews, and centralize fallback derivation in one function. Do not infer PASSED solely from `status=GRADED`.
- Retest: legacy rows at scores 0, 50, 50.01 and 100 plus RETURNED/DRAFT; compare review detail, submission list/detail, gradebook, roadmap and next-Lab unlock.

## MAVIS-QA-012 — P1 — Delayed telemetry frames can move Studio's “latest” evidence backward in time

- Evidence level: confirmed from exact production ingestion, in-memory hub and frontend cache paths; the focused analyzer suite passed but contains no monotonic-order test.
- Version: `61611f11d8c43d4e7d10d5711ea9017ba5179243`.
- Roles/exercise: Student observing or capturing evidence during any Studio exercise; Lecturer later grading that frozen evidence.
- Setup: two valid Runner telemetry requests for the same RUNNING session are produced in order T1 then T2, but T1 is delayed and reaches the analyzer after T2 (retry, slow network or overlapping Runner send).
- Steps:
  1. Analyzer accepts T2 and `StudioTelemetryHub.publish` stores it as `latestTelemetry`.
  2. Delayed T1 arrives. The service validates session/project/status and size, but never compares `telemetry.observedAt` with the current frame.
  3. The hub unconditionally replaces `latestTelemetry` with T1 and appends T1 after T2 in history.
  4. SSE sends T1; `useStudioSession.onTelemetry` also unconditionally overwrites the React Query cache. A `latestObservedAtRef` exists but is not used to reject older frames.
  5. Capture and final exercise evaluation prefer the hub's `latestTelemetry`, so they can freeze/evaluate an older system state as if it were current.
- Expected: telemetry ordering is monotonic per session; older/duplicate frames are rejected or retained only as explicitly historical data, never promoted to latest.
- Actual: request arrival order is treated as observation order. HUD, topology, charts and captured evidence can regress after an action has already taken effect.
- Evidence:
  - `RuntimeStudioService.telemetry` verifies Runner identity/allocation and budget but performs no parse/order check on `observedAt` before publishing or persisting.
  - `StudioTelemetryHub.publish` always assigns `stream.latestTelemetry = redactedTelemetry` and appends the compact frame.
  - `use-studio-session.ts` updates cached telemetry for every valid SSE frame without comparing timestamps; `latestObservedAtRef` is only used later for capture.
  - `RuntimeStudioService.capture` and final evaluation prefer `telemetryHub.latest()` over the durable DB snapshot.
  - `StudioTelemetryHubTest` covers persistence throttling, buffer bounds and subscriber concurrency, but not old/duplicate frame arrival.
- Impact: a student may see scale/recovery apparently reverse, capture evidence that does not match the displayed action sequence, or receive the wrong exercise evaluation. A Lecturer cannot reliably infer causality from the frozen frame.
- Reproduction confidence: deterministic for the delayed-frame interleaving; 1/1 cross-layer inspection.
- Scope verified: all Studio telemetry delivered through the Runner ingestion endpoint and live SSE hub.
- Suggested improvement: give every frame a server-validated monotonic sequence (preferred) or parse and compare source observation time plus a tie-breaker; reject/quarantine older frames in both hub and client. Preserve `receivedAt` separately from `observedAt` and expose lateness.
- Retest: T2→delayed T1, duplicate T2, equal timestamps, clock skew, reconnect, retry after timeout and two Runner senders; verify latest state, history order, charts, capture and final evaluation.
