# Studio capacity — manual live-force procedure (VPS)

Purpose: prove, on a real deployment, that Studio capacity limits surface in the UI
(capacity panel/indicator), without load tests and without code changes.
This is a manual ops drill. Run it off-peak with a lecturer watching.

## What the limits actually do (verified in code)

| Setting (env) | Spring property | Effect |
| --- | --- | --- |
| `MAVIS_RUNTIME_MAX_ACTIVE_STUDIO_SESSIONS` | `mavis.runtime.max-active-studio-sessions` | Global concurrent slot cap. Gates dispatch in `RuntimeQueueCoordinator`; excess starts are **queued**, not rejected. Also drives the read-only snapshot. `0` (default) = uncapped (`ELASTIC_UNCAPPED`). |
| `MAVIS_RUNTIME_MAX_QUEUED_STUDIO_SESSIONS` | `mavis.runtime.max-queued-studio-sessions` | Queue cap. A start while `queued >= max` is rejected `409 STUDIO_QUEUE_FULL`. `0` = uncapped queue. |
| (per-user, not configurable) | — | A user with an active session starting another Lab is rejected `409 USER_ACTIVE_SESSION_LIMIT`; immediately after a session ends, `RUN_COOLDOWN_ACTIVE` may fire. |

`STUDIO_CAPACITY_FULL` is a frontend forward-compatible code only — the backend never
emits it today. Do not expect to observe it live.

Both env vars are read by the `backend` service from `/opt/mavis/.env.production`
via `deploy/compose.production.yml` (`MAVIS_RUNTIME_MAX_ACTIVE_STUDIO_SESSIONS`,
`MAVIS_RUNTIME_MAX_QUEUED_STUDIO_SESSIONS`). Changing them requires a backend restart.

## Safety rules

- Work off-peak. A backend restart interrupts dispatch for in-flight sessions;
  finish or stop running Studio sessions before restarting.
- Use only the authorized test student/lecturer accounts. No production credentials
  in shell history, tickets, or this file.
- Take the backup in step 1 before editing; rollback is restoring that file.
- Keep `MAX_ACTIVE=1` only for the drill window (minutes, not hours).

## Procedure

### 1. Backup current env (VPS)

```bash
cp /opt/mavis/.env.production /opt/mavis/.env.production.bak-capacity-$(date +%Y%m%d%H%M)
grep -E '^MAVIS_RUNTIME_MAX_(ACTIVE|QUEUED)_STUDIO_SESSIONS=' /opt/mavis/.env.production || echo "(unset = defaults 0/0)"
```

Record the previous values — they are your rollback target.

### 2. Force global slots = 1

```bash
cd /opt/mavis
sed -i 's/^MAVIS_RUNTIME_MAX_ACTIVE_STUDIO_SESSIONS=.*/MAVIS_RUNTIME_MAX_ACTIVE_STUDIO_SESSIONS=1/' /opt/mavis/.env.production
grep -q '^MAVIS_RUNTIME_MAX_ACTIVE_STUDIO_SESSIONS=' /opt/mavis/.env.production || echo 'MAVIS_RUNTIME_MAX_ACTIVE_STUDIO_SESSIONS=1' >> /opt/mavis/.env.production
docker compose --project-name mavis --env-file /opt/mavis/.env.production -f deploy/compose.production.yml up -d --no-build backend
```

Wait until the backend is healthy again (web loads; no restart loop in
`docker compose ... logs --tail 100 backend`). Note: if your release layout keeps
the compose file elsewhere, use that path — the flags above mirror `deploy/deploy-vps.sh`.

### 3. Observe the snapshot before any error

1. Student A opens a Studio Lab and starts a session (real Runner session, RUNNING).
2. In the Studio header, the capacity indicator (`studio-capacity-indicator`) should
   appear showing `Slots 1/1`; its popover (`studio-capacity-popover`) shows
   allocation mode `CAPPED` and `0 free`.
   This comes from `studioState.capacity` (`activeSessions=1`, `maxActiveSessions=1`,
   `availableSlots=0`, `atCapacity=true`) built by `RuntimeStudioService` from
   `RuntimeQueueCoordinator.capacitySnapshot()`.

### 4. Prove the rejection path (same user, second Lab)

1. Student A (same account) opens a **different** Lab and tries to start Studio Live.
2. Expected: HTTP 409 `USER_ACTIVE_SESSION_LIMIT`. The capacity panel
   (`studio-capacity-notice`, `data-capacity-kind="USER_ACTIVE"`) shows
   "You already have an active Studio Live session", a `1/1` slots metric, and a
   "Stop old session" action. No session is created in Lab B.
3. Optional queue-full variant: also set
   `MAVIS_RUNTIME_MAX_QUEUED_STUDIO_SESSIONS=1`, restart backend, let a second user
   queue (session QUEUED), then a third start should be rejected
   `409 STUDIO_QUEUE_FULL` with the queue-full panel.

### 5. Rollback (always, same session)

```bash
cp /opt/mavis/.env.production.bak-capacity-<timestamp-from-step-1> /opt/mavis/.env.production
cd /opt/mavis
docker compose --project-name mavis --env-file /opt/mavis/.env.production -f deploy/compose.production.yml up -d --no-build backend
grep -E '^MAVIS_RUNTIME_MAX_(ACTIVE|QUEUED)_STUDIO_SESSIONS=' /opt/mavis/.env.production || echo "(unset = defaults 0/0)"
```

Then confirm: a normal Studio start works again and the indicator returns to its
previous state. Delete the backup only after the next successful deploy.

## Automated evidence (no VPS needed)

- Backend: `RuntimePlanningServiceTest.startReturnsGlobalCapacitySnapshotWhenMaxActiveIsOneAndSlotTaken`
  (max=1, one active → second start rejected, details carry `activeSessions=1/maxActiveSessions=1/availableSlots=0/atCapacity=true/CAPPED`).
- Frontend mapping: `MAVIS-Frontend/tests/studio-live-trust.test.cjs`
  (backend-shaped 409 payload → `USER_ACTIVE` notice with `1/1` metric; snapshot reader).

## Troubleshooting

- Indicator absent: `studioState.capacity` missing/empty — check backend logs for
  queue-coordinator errors and confirm the restart picked up the env
  (`docker compose ... config` shows the resolved value).
- Second start queued instead of rejected: different user + queue not full — expected
  for the global cap (see table). Use step 4 (same user) for the rejection proof.
- `RUN_COOLDOWN_ACTIVE` instead of `USER_ACTIVE_SESSION_LIMIT`: the first session
  had just ended; retry while it is still RUNNING.