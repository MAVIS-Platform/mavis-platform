# Backup retention, restore drill, and alerting runbook

Owner scope: CI/Ops. Secrets are referenced by name only — never commit values.

## 1. The 8.5 GB / 65% disk issue

Observed problem statement: /opt/mavis/db-backups reached ~8.5 GB and the
VPS disk sat at ~65% used, squeezing deploys and Studio Runner image pulls
on a small host (Ubuntu, ~3.8 GB RAM class). Root causes found in-repo:

- daily-*.dump was pruned only by age (-mtime +7) in deploy/backup-db.sh,
  deploy/deploy-vps.sh (reclaim_host_disk), and the pre-deploy step in
  .github/workflows/deploy-production.yml. Age-only pruning does not cap the
  count when deploys/backups cluster inside the window.
- pre-deploy-<sha>.dump (one full shared backup per deploy that runs
  migrations, created by deploy/apply-course-schema.py via
  MAVIS_SHARED_DEPLOY_BACKUP in deploy/deploy-vps.sh) was pruned by age in
  deploy-vps.sh only (+7), and not at all in the workflow pre-deploy step.
- One-off pre-migration dumps (wf01-before-v26.dump, *-before-v*.dump)
  were never pruned anywhere — roughly one full dump per migration
  (V26-V60), retained forever. This is the clear leak: bounded count,
  unbounded lifetime.

## 2. Retention now enforced

Enforced identically in deploy/backup-db.sh (daily cron, 03:15 UTC) and in
deploy-vps.sh reclaim_host_disk (every deploy, before migrations create
the new pre-deploy dump); deploy-production.yml pre-deploy step carries
the age-based lines:

| Class | Pattern | Rule |
|---|---|---|
| Daily backup | daily-*.dump | keep newest 7 and delete -mtime +7 |
| Pre-deploy backup | pre-deploy-*.dump | keep newest 5 and delete -mtime +7 |
| Pre-migration safety dump | *-before-v*.dump | delete -mtime +30 |

Proposal/notes: the 30-day *-before-v*.dump window keeps a rollback point
per migration for a month (image rollback does not need the dump — schema
changes are additive — so older dumps are dead weight). If disk pressure
returns, tighten the daily count 7 to 5 before touching the per-class
ages, and check du -sh /opt/mavis/db-backups/* plus df -h / first.
Off-host copies remain the operator responsibility (Aiven PITR/snapshots
and/or an off-VPS copy of the newest daily dump); retention above governs
only the VPS copy. The newest daily dump is the restore-drill input.

## 3. Restore drill automation

.github/workflows/restore-drill.yml runs weekly (Mon 04:23 UTC) and on
workflow_dispatch. It SSHes to the production host using the existing
deploy secrets (DEPLOY_HOST, DEPLOY_USER, DEPLOY_SSH_KEY,
DEPLOY_KNOWN_HOSTS — the names already used by deploy-production.yml),
copies deploy/restore-drill.sh to /opt/mavis/deploy/, and runs it with
no arguments: no --keep, no explicit dump path. Per the script own
semantics the dump is mounted read-only into a throwaway
mavis-restore-drill-$$ PostgreSQL container, restored into the disposable
container database, smoke-counted (TOC entries and public-table count),
then removed. Production containers/DB and /opt/mavis/db-backups are
never modified. The workflow fails closed (exit 1 with ::error::) when
any deploy secret is absent. deploy-production.yml now also scp-s
restore-drill.sh on every deploy so the host copy stays current.
Past manual evidence: docs/audits/2026-12-22-studio-live-trust-ux.md
(TOC 424, 54 public tables on daily-20261221T201501Z.dump).

## 4. Proactive alerting

Two layers; neither replaces the other:

1. GitHub-native: .github/workflows/health.yml probes
   https://maviss.site/api/backend/auth/me every 30 min (200/401 = OK,
   3 attempts). On probe failure a dependent alert job POSTs JSON
   (text field) to the MAVIS_ALERT_WEBHOOK_URL secret if set;
   if unset it logs ::warning:: and skips with exit 0 — it never fails
   silently into a green check. A failed webhook POST fails the alert job
   so a dead webhook is visible. Use a generic incoming-webhook URL that
   accepts a JSON POST (Slack/Discord-compatible payloads work; for other
   receivers adapt the text field). Limitation: GitHub scheduled
   workflows can be delayed/dropped under load and only run from the
   default branch.
2. External uptime (recommended, set up once by the operator — cannot be
   created from this repo): register https://maviss.site/login (or the
   /api/backend/auth/me probe URL) with an external monitor so an outage
   of GitHub, DNS, or the host itself is still detected:
   - UptimeRobot — free tier, 5-min HTTP(s) monitor + alert contacts.
   - BetterStack (formerly Better Uptime) — 1-min checks, status page.
   - Uptime Kuma — self-hosted; only useful on a different host than
     the MAVIS VPS (running it on the same VPS detects nothing about host
     loss).
   Point the external monitor at the same webhook/chat destination as
   MAVIS_ALERT_WEBHOOK_URL so both layers land in one place.

## 5. Nightly Java Spring + multi-service trace benchmark

.github/workflows/nightly.yml real-repo-benchmarks now also fetches the
pinned multi-service Java Spring repo
MAVIS-Platform/mavis-hypermesh-enterprise @
45b2a79e52239cbc5d0466116d7143b6eb840430 (pin verified via anonymous
git ls-remote HEAD on 2026-12-23; override with repo variables
HYPERMESH_BENCHMARK_REPO_URL / HYPERMESH_BENCHMARK_COMMIT) and runs:

- RealRepositoryScannerBenchmarkTest#comparesRegexScannerAgainstAstGroundTruthOnRealRepositories
  with -Dmavis.audit.repos=/tmp/hypermesh (the test loops over
  semicolon-separated repos, so multi-repo runs need no code change).
- StaticGraphTraceBenchmarkTest with
  -Dmavis.audit.hypermeshRepo=/tmp/hypermesh (static declared edges vs
  the recorded production trace fixture).

Verified locally against the pin before wiring (2026-12-23): Java scanner
23 AST routes / 23 scanner routes, precision=recall=1.000; trace declared=18,
unique observed=13, declared recall=1.000, gateway-layer recall 4/13.

Rejected candidate (verified failing, do not gate on it):
spring-projects/spring-petclinic @
3be767b4d6ebde5e331302c546d31a3e6884737c (pin verified via git ls-remote) —
the preflight scanner found 0 routes against 17 AST ground-truth routes
(recall 0.000). Petclinic has no compose/multi-service layout, unlike the
repos the scanner path is built for. Revisit only after scanner behaviour
on compose-less repos is intentionally changed and re-verified.

## 6. Secrets referenced (names only)

- Existing (deploy): DEPLOY_HOST, DEPLOY_USER, DEPLOY_SSH_KEY,
  DEPLOY_KNOWN_HOSTS — reused by restore-drill.yml; fail-closed if absent.
- New (optional): MAVIS_ALERT_WEBHOOK_URL — health-failure webhook;
  skip-with-warning if absent.
- No new secrets are required for the visual gate, retention changes, or
  nightly benchmarks.
