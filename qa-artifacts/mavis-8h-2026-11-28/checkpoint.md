# MAVIS 8-hour QA checkpoint

## Session clock

- Timezone: Asia/Saigon (UTC+07:00)
- Started: 2026-11-28 05:10:10
- Deadline: 2026-11-28 13:10:10
- Finalization window begins: 2026-11-28 12:50:10
- Current interruption time: approximately 4 hours 30 minutes (05:44-10:14 Asia/Saigon; agent environment did not execute during the queued heartbeat interval)
- Last durable checkpoint: 2026-11-28 12:18:00

## Versions and environment

- Production URL: https://maviss.site/
- Production commit: `61611f11d8c43d4e7d10d5711ea9017ba5179243`
- Production workflow: `46073340883` (successful)
- Local checkout: `cce3addf6e646aabc2eb3423f84bf0492b57d1e4`
- Local branch: `main`
- Pre-existing local modification preserved: `MAVIS-Frontend/src/features/courses/course-outline.tsx`

## Completed observations

1. Production landing page loaded successfully in the real browser.
2. Production login page loaded successfully; no authenticated browser session existed.
3. Landing page exposes Studio value propositions, lifecycle narrative, telemetry claims, and student/lecturer entry links.
4. Login page exposes email/password controls; Google and GitHub controls are disabled.
5. Source contains dedicated seeded Lecturer, Student and System Admin test identities. Password entry into production is pending action-time confirmation because credentials are sensitive data.
6. Unauthenticated direct access to `/studio-live`, `/courses`, and `/administration/health` settles at `/login?next=...`; `/workspaces` renders the login screen without changing the address. No protected content was exposed.
7. Landing Studio simulation baseline showed `200 · 184ms · 0% err`; pausing Payments changed it to `503 · 100% err · PAUSED`; Reset restored the exact baseline.
8. Login page at 1024×768 dark mode retained visible Email, Password, password visibility, recovery, sign-in, OAuth and registration controls without observed overlap.
9. Clean detached worktree at the exact production commit passed TypeScript and all `653/653` frontend tests.
10. Production workflow evidence confirms `verify`, `runtime-docker / studio`, all three image builds, and deploy succeeded for the same commit.
11. Targeted Studio/runtime unit group passed `207/207` tests across telemetry concurrency, queue/reaper cleanup, runtime lifecycle ordering, receipt idempotency, action limits, evidence freezing, redaction, action budgets and exercise evaluation.
12. Three database-backed integration test methods could not run locally because PostgreSQL is not listening and Docker Desktop is unavailable; this is an environment blocker, not a product failure. The production CI `runtime-docker / studio` job passed on the same commit.
13. Landing EN→VI switch and all three product tabs worked; C1–C3 became the selected tab and localized content rendered.
14. Four deterministic Studio metric/learning-value findings recorded in `findings.md` (unreachable bottleneck warning, inferred live totals before telemetry, ambiguous CPU aggregation, mixed workload/probe metric provenance).
15. After restoring NuGet dependencies in the isolated production worktree, the targeted Worker telemetry and Studio infrastructure action group passed `24/24` tests on .NET 10. This covers trace telemetry V2 behavior and infrastructure action handling without modifying product source.
16. A second Java 21 risk group passed `20/20` tests: `RuntimeFullPipelineAdversarialTest` (polyglot pipeline, security/failure matrix, transport recovery and concurrency stress) plus `CourseAccessServiceTest` (publish/freeze invariants, Studio topology validation, ownership, passkey CRUD/redemption and guided-course activation).
17. Production API edge checks without credentials passed: session returns `200 {user:null}` with no-store, notification listing rejects with 401, a mutation without same-origin header rejects with 403, and the same mutation with correct Origin but no session rejects with 401.
18. Notification grouping/cache audit reproduced `MAVIS-QA-006`: a grouped Lecturer row with multiple unread submissions keeps the first ID after it is read, so repeated clicks cannot reach the remaining unread member.
19. Notification backend controller unit group passed `13/13` cases covering owner scoping, idempotent read, snapshot cutoff, Lecturer-only actionable submissions, safe target paths, invalid categories/bounds, and blocked users. The frontend grouping bug remains outside this backend coverage and has no dedicated frontend test.
20. Course lifecycle/workspace unit group passed `24/24` cases covering archive authorization, restore/activation sequencing, publish failure boundaries, member authorization and outsider enumeration. Frontend source audit then reproduced `MAVIS-QA-007` and `MAVIS-QA-008` (status reclassification by QA prefix and misleading Archived CTA).
21. Course authoring unit group passed `20/20` cases including immutable publish digest, prerequisite order, standalone Quiz scoring/answer stripping, update scope and runtime-Lab requirements. Cross-layer audit reproduced `MAVIS-QA-009`: standalone Quiz pass state is not persisted and the Studio gate trusts mutable localStorage.
22. Passkey schema/service concurrency audit reproduced `MAVIS-QA-010`: regenerate revokes then inserts without a workspace lock, while the schema has no one-active-key-per-workspace constraint; two concurrent requests can therefore commit two active codes. Sequential tests do not cover this interleaving.
23. Additional Worker lifecycle/evidence suite passed `74/75` with one environment-dependent symlink test skipped; no failures. It covers receipt storage, lifecycle, runtime inputs/allocation, managed runtime and dependency evidence profiles.
24. Submission/review/controller suite passed `60/60` tests, covering frozen evidence, authorization, optimistic review revisions, per-snapshot grading, immutable submission artifacts and export. A cross-path migration audit reproduced `MAVIS-QA-011`: legacy GRADED rows with null outcome can be PASSED in the review API but NEEDS_REVISION in submission APIs.
25. After resuming, a focused analyzer lifecycle group passed `96/96` tests: Studio telemetry hub, Studio service, runtime environment, runtime session service/controller and queue coordinator. Covered stop-before-start, stop-while-running, terminal idempotency, lifecycle acknowledgements, restart/orphan recovery, abandoned queue/session reaping, disk pressure cleanup and subscriber telemetry fan-out.
26. SSE/telemetry ordering audit reproduced `MAVIS-QA-012`: delayed Runner frames are accepted as the newest frame by analyzer, hub and frontend without a monotonic sequence/timestamp guard, and capture/final evaluation prefer that in-memory “latest” state.
27. A focused security and authorization group passed `45/45` tests: runtime recovery/setup controller boundaries, Runner service authentication, course Lab policy, project/workspace access policy, feedback ownership and gradebook authorization. A follow-up source audit confirmed Studio read APIs first require project read access and additionally restrict Student actors to sessions they triggered, including protection from Lecturer validation sessions on shared teacher-reference projects. No direct-object access defect was reproduced in this group.
28. An additional exact-production Studio planning, topology, evaluation and OTEL correlation group passed `64/64` tests on Java 21. Coverage includes exact precision/recall/F1 from observed deltas, declarative scale/latency/error rules, prediction locking, pause/resume recovery, service-name normalization, root-cause scoring, trace causal correlation, ambiguity/clock-skew handling, empty-sequence authorization, Student session ownership, frozen topology validation, secret relocation and Student write restrictions. No new failure was reproduced; the already-recorded metric provenance and stale-ordering findings remain cross-layer gaps not contradicted by these unit tests.
29. Re-verification pass completed for all 12 recorded findings against the exact production source and existing command evidence. The P1 findings remain internally consistent and non-duplicative; no finding was promoted to a confirmed live-production defect without authenticated evidence. Repository status confirms product source was not changed by QA: the only tracked modification remains the user's pre-existing `course-outline.tsx`, alongside untracked QA artifacts.

## Active test case

- Case: QA-AUTH-001 — establish role sessions for Lecturer → Student → Lecturer E2E.
- State: blocked only at credential submission confirmation.
- Browser resource: in-app browser tab on `https://maviss.site/login`.
- Created production data: none.
- Runtime/container resources created: none.
- Local isolated QA worktree: `E:\Github-cln\mavis-platform-qa-61611f11` (dependencies installed; no product edits).
- Continuity note: work resumed at 10:14 after the execution gap above; deadline remains 13:10 and is not extended.

## Immediate next work

1. Use the remaining pre-finalization window for one last high-risk evidence audit and coverage accounting.
2. At 12:50:10, stop opening broad new cases, verify no QA-created production/runtime resources remain, and write the final report with explicit blocked/untested scope.
3. Authenticated Lecturer → Student → Lecturer remains blocked pending credential-entry confirmation and must not be represented as completed.

## Evidence captured

- Browser screenshot: production login, dark mode, 1024×768 (captured in the task transcript).
- Browser DOM evidence: unauthenticated redirects and login controls.
- Command evidence: `npm run typecheck` and `npm test` on production commit; 653 tests passed, 0 failed.
- Command evidence: targeted Java Studio/runtime unit suite; 207 tests passed, 0 failed.
- Command evidence: targeted .NET Worker `TraceTelemetryV2Tests` and `StudioInfrastructureActionTests`; 24 tests passed, 0 failed.
- Command evidence: targeted Java `RuntimeFullPipelineAdversarialTest` and `CourseAccessServiceTest`; 20 tests passed, 0 failed.
- Command evidence: targeted authorization/security suite; 45 tests passed, 0 failed across recovery/setup, Runner auth, course Lab policy, access policy, feedback and gradebook tests.
- Command evidence: exact-production Java 21 Studio evaluation/planning/topology/OTEL suite; 64 tests passed, 0 failed.
- CI evidence: https://github.com/MAVIS-Platform/mavis-platform/actions/runs/46073340883
- Finding evidence: `qa-artifacts/mavis-8h-2026-11-28/findings.md`.

## Evidence classification

- Reproduced: production landing and login availability.
- Blocked: authenticated production role flows pending credential transmission confirmation.
- Hypotheses: none recorded yet.
