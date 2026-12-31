#!/usr/bin/env bash
set -euo pipefail
umask 077
tag="${1:?Missing commit SHA}"
prefix="${2:?Missing image prefix}"
registry_user="${3:?Missing registry user}"
[[ "$tag" =~ ^[a-f0-9]{40}$ ]] || { echo "Invalid commit SHA"; exit 2; }
[[ "$prefix" == "ghcr.io/mavis-platform/mavis-platform" ]] || { echo "Unexpected registry"; exit 2; }
cd /opt/mavis
exec 9>.deploy.lock
flock -w 300 9
old_prefix=mavis
old_tag=local
if [ -f .release.env ]; then
  old_prefix=$(sed -n 's/^IMAGE_PREFIX=//p' .release.env)
  old_tag=$(sed -n 's/^IMAGE_TAG=//p' .release.env)
fi
reclaim_host_disk() {
  docker container prune -f --filter "label!=com.docker.compose.project" >/dev/null 2>&1 || true
  for st in exited dead created; do
    for cid in $(docker container ls -aq --filter "status=$st" --filter "label=com.docker.compose.project" 2>/dev/null || true); do
      proj=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$cid" 2>/dev/null || true)
      case "$proj" in mavisrun-*) docker rm -f "$cid" >/dev/null 2>&1 || true ;; esac
    done
  done
  docker network prune -f >/dev/null 2>&1 || true
  docker builder prune -af >/dev/null 2>&1 || true
  docker image prune -f >/dev/null 2>&1 || true
  for img in $(docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep "^${prefix}-" | grep -vE ":($tag|$old_tag)$" || true); do
    docker rmi "$img" >/dev/null 2>&1 || true
  done
  find /var/lib/docker/containers -maxdepth 2 -name '*-json.log' -size +50M -exec truncate -s 0 {} + 2>/dev/null || true
  journalctl --vacuum-size=200M >/dev/null 2>&1 || true
  find /opt/mavis -maxdepth 1 -type d -name 'incoming-*' ! -name "incoming-$tag" -mmin +60 -exec rm -rf {} + 2>/dev/null || true
  ls -1dt /opt/mavis/releases/* 2>/dev/null | tail -n +6 | xargs -r rm -rf 2>/dev/null || true
  find /opt/mavis/db-backups -maxdepth 1 -type f -name 'daily-*.dump' -mtime +7 -delete 2>/dev/null || true
  ls -1t /opt/mavis/db-backups/daily-*.dump 2>/dev/null | tail -n +8 | xargs -r rm -f 2>/dev/null || true
  find /opt/mavis/db-backups -maxdepth 1 -type f -name 'pre-deploy-*.dump' -mtime +7 -delete 2>/dev/null || true
  ls -1t /opt/mavis/db-backups/pre-deploy-*.dump 2>/dev/null | tail -n +6 | xargs -r rm -f 2>/dev/null || true
  find /opt/mavis/db-backups -maxdepth 1 -type f -name '*-before-v*.dump' -mtime +30 -delete 2>/dev/null || true
  find /tmp/mavis-runner-state -maxdepth 1 -type d -name 'mavisrun-*' -mmin +360 -exec rm -rf {} + 2>/dev/null || true
  local disk_target="/" free_mib=""
  if [ -d /var/lib/docker ] && [ -r /var/lib/docker ]; then
    disk_target="/var/lib/docker"
  fi
  free_mib=$(df -Pm "$disk_target" 2>/dev/null | awk 'NR==2{print $4}' || true)
  case "${free_mib:-}" in ''|*[!0-9]*) free_mib=99999 ;; esac
  if [ "$free_mib" -lt 4096 ]; then
    echo "Low disk space (${free_mib} MiB free on $disk_target); pruning unused Docker images (keeping active containers)..." >&2
    docker image prune -af >/dev/null 2>&1 || true
  fi
}
reclaim_host_disk
if [ -d /etc/cron.d ] && [ -w /etc/cron.d ]; then
  cat > /etc/cron.d/mavis-docker-gc <<'CRON'
# Weekly safe cleanup of dangling Docker images and build cache older than 7 days
15 3 * * 0 root docker image prune -f --filter "until=168h" >/dev/null 2>&1 || true; docker builder prune -af --filter "until=168h" >/dev/null 2>&1 || true
CRON
  chmod 0644 /etc/cron.d/mavis-docker-gc 2>/dev/null || true
fi
incoming="/opt/mavis/incoming-$tag"
test -f "$incoming/compose.production.yml"
test -f .env.production
python3 - <<'PY'
import base64, os, secrets
from pathlib import Path
p = Path('/opt/mavis/.env.production')
lines = p.read_text().splitlines()
keys = {l.split('=', 1)[0]: l.split('=', 1)[1] for l in lines if '=' in l and not l.startswith('#')}
if not keys.get('MAVIS_JWT_SECRET') or 'dev-only-change-me' in keys.get('MAVIS_JWT_SECRET', '') or len(keys.get('MAVIS_JWT_SECRET', '')) < 32:
    lines = [l for l in lines if not l.startswith('MAVIS_JWT_SECRET=')]
    lines.append('MAVIS_JWT_SECRET=' + secrets.token_hex(48))
if not keys.get('MAVIS_RUNTIME_ENVIRONMENT_KEY'):
    lines = [l for l in lines if not l.startswith('MAVIS_RUNTIME_ENVIRONMENT_KEY=')]
    lines.append('MAVIS_RUNTIME_ENVIRONMENT_KEY=' + base64.b64encode(os.urandom(32)).decode())
if Path('/var/run/docker.sock').exists():
    lines = [l for l in lines if not l.startswith('DOCKER_GID=')]
    lines.append('DOCKER_GID=' + str(Path('/var/run/docker.sock').stat().st_gid))
mem_kb = 0
meminfo = Path('/proc/meminfo')
if meminfo.exists():
    for mline in meminfo.read_text().splitlines():
        if mline.startswith('MemTotal:'):
            parts = mline.split()
            if len(parts) >= 2 and parts[1].isdigit():
                mem_kb = int(parts[1])
            break
# Compute safe host-RAM studio session cap ONLY when unset or 0; preserve explicit positive operator overrides.
host_ram_mib = mem_kb // 1024 if mem_kb > 0 else 8192
safe_max_active = max(2, min(12, (host_ram_mib - 4500) // 1536))
existing_active = keys.get('MAVIS_RUNTIME_MAX_ACTIVE_STUDIO_SESSIONS', '').strip()
if existing_active in ('', '0'):
    lines = [l for l in lines if not l.startswith('MAVIS_RUNTIME_MAX_ACTIVE_STUDIO_SESSIONS=')]
    lines.append(f'MAVIS_RUNTIME_MAX_ACTIVE_STUDIO_SESSIONS={safe_max_active}')
existing_queued = keys.get('MAVIS_RUNTIME_MAX_QUEUED_STUDIO_SESSIONS', '').strip()
if existing_queued in ('', '0'):
    lines = [l for l in lines if not l.startswith('MAVIS_RUNTIME_MAX_QUEUED_STUDIO_SESSIONS=')]
    lines.append('MAVIS_RUNTIME_MAX_QUEUED_STUDIO_SESSIONS=30')
p.write_text('\n'.join(lines) + '\n')
p.chmod(0o600)
PY
previous="/opt/mavis/releases/$(date -u +%Y%m%dT%H%M%SZ)-before-$tag"
mkdir -p "$previous" /tmp/mavis-runner-state
chown -R 1654:1654 /tmp/mavis-runner-state 2>/dev/null || true
chmod 0755 /tmp/mavis-runner-state 2>/dev/null || true
cp deploy/compose.production.yml "$previous/compose.production.yml"
old_prefix=mavis
old_tag=local
if [ -f .release.env ]; then
  old_prefix=$(sed -n 's/^IMAGE_PREFIX=//p' .release.env)
  old_tag=$(sed -n 's/^IMAGE_TAG=//p' .release.env)
  cp .release.env "$previous/release.env"
fi
export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d /opt/mavis/.registry.XXXXXX)
cleanup() { rm -rf "$DOCKER_CONFIG"; }
trap cleanup EXIT
IFS= read -r registry_token
IFS= read -r ai_api_key || true
printf '%s' "$registry_token" | docker login ghcr.io --username "$registry_user" --password-stdin
unset registry_token
if [ -n "${ai_api_key:-}" ]; then
  AI_KEY="$ai_api_key" python3 - <<'PY'
import os
from pathlib import Path
p = Path('/opt/mavis/.env.production')
key = os.environ['AI_KEY'].strip()
lines = [l for l in p.read_text().splitlines() if not l.startswith(('MAVIS_AI_API_KEY=', 'OPENAI_API_KEY='))]
lines.append(f'MAVIS_AI_API_KEY={key}')
lines.append(f'OPENAI_API_KEY={key}')
p.write_text('\n'.join(lines) + '\n')
p.chmod(0o600)
PY
fi
unset ai_api_key
compose() {
  local image_prefix="$1" image_tag="$2" file="$3"
  shift 3
  IMAGE_PREFIX="$image_prefix" IMAGE_TAG="$image_tag" docker compose --project-name mavis --env-file /opt/mavis/.env.production -f "$file" "$@"
}
pull_release_images() {
  local attempt delay
  for attempt in 1 2 3 4; do
    if compose "$prefix" "$tag" "$incoming/compose.production.yml" pull; then
      return 0
    fi
    if [ "$attempt" -eq 4 ]; then
      echo "Failed to pull release images after $attempt attempts" >&2
      return 1
    fi
    delay=$((attempt * 10))
    echo "Image pull attempt $attempt failed; retrying in ${delay}s" >&2
    sleep "$delay"
  done
}
healthy() {
  for attempt in $(seq 1 45); do
    if docker exec mavis-frontend-1 node -e '
      Promise.all(["http://127.0.0.1:3000/api/auth-config","http://backend:8080/api/v1/health/live"].map(async u=>{
        const r=await fetch(u,{signal:AbortSignal.timeout(10000)});if(!r.ok)throw new Error("Unhealthy upstream");
      })).catch(()=>process.exit(1));' >/dev/null 2>&1 &&
       docker exec mavis-backend-1 bash -c 'exec 3<>/dev/tcp/worker/8080 && printf "GET /api/health/ready HTTP/1.0\r\nHost: worker\r\n\r\n" >&3 && head -n 1 <&3 | grep -q "200"' >/dev/null 2>&1 &&
       curl -fsS --max-time 10 https://maviss.site/login -o /dev/null; then return 0; fi
    sleep 4
  done
  return 1
}
diagnose_unhealthy_release() {
  echo "Release health check failed; collecting container diagnostics before rollback." >&2
  echo "--- host disk & inode status ---" >&2
  df -h / /var/lib/docker /tmp >&2 2>/dev/null || df -h / >&2 || true
  df -i / /var/lib/docker >&2 2>/dev/null || df -i / >&2 || true
  docker system df >&2 2>/dev/null || true
  ls -ld /tmp /tmp/mavis-runner-state >&2 2>/dev/null || true
  docker compose --project-name mavis --env-file /opt/mavis/.env.production -f "$incoming/compose.production.yml" ps >&2 || true
  for service in backend worker frontend; do
    echo "--- $service logs (last 200 lines) ---" >&2
    docker compose --project-name mavis --env-file /opt/mavis/.env.production -f "$incoming/compose.production.yml" logs --tail 200 "$service" >&2 || true
  done
}
compose "$prefix" "$tag" "$incoming/compose.production.yml" config --quiet
pull_release_images
migration="$incoming/V26__Course_Lab_Access.sql"
schema_tool="$incoming/apply-course-schema.py"
export MAVIS_SHARED_DEPLOY_BACKUP="/opt/mavis/db-backups/pre-deploy-${tag}.dump"
if [ -e "$migration" ] || [ -e "$schema_tool" ]; then
  test -f "$migration" && test -f "$schema_tool" || { echo "Incomplete WF-01 schema package"; exit 1; }
  install -d -m 700 /opt/mavis/db-backups
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$migration" /opt/mavis/db-backups/wf01-before-v26.dump
fi
quiz_migration="$incoming/V27__Course_Quizzes.sql"
if [ -e "$quiz_migration" ]; then
  test -f "$migration" && test -f "$schema_tool" || { echo "Incomplete WF-02 schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$quiz_migration" /opt/mavis/db-backups/wf02-before-v27.dump
fi
quiz_evidence_migration="$incoming/V28__Submission_Course_Quiz_Evidence.sql"
if [ -e "$quiz_evidence_migration" ]; then
  test -f "$quiz_migration" && test -f "$schema_tool" || { echo "Incomplete WF-02 evidence schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$quiz_evidence_migration" /opt/mavis/db-backups/wf02-before-v28.dump
fi
digest_migration="$incoming/V29__Submission_Evidence_Package_Digest.sql"
if [ -e "$digest_migration" ]; then
  test -f "$quiz_evidence_migration" && test -f "$schema_tool" || { echo "Incomplete WF-04 digest schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$digest_migration" /opt/mavis/db-backups/wf04-before-v29.dump
fi
grading_migration="$incoming/V30__Submission_Snapshot_Grades_And_Explanations.sql"
if [ -e "$grading_migration" ]; then
  test -f "$digest_migration" && test -f "$schema_tool" || { echo "Incomplete WF-04 grading schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$grading_migration" /opt/mavis/db-backups/wf04-before-v30.dump
fi
identity_migration="$incoming/V31__WF01_Customer_Ready_Identity_And_Course.sql"
if [ -e "$identity_migration" ]; then
  test -f "$grading_migration" && test -f "$schema_tool" || { echo "Incomplete WF-01 identity schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$identity_migration" /opt/mavis/db-backups/wf01-before-v31.dump
fi
studio_control_migration="$incoming/V32__Runtime_Studio_Control.sql"
if [ -e "$studio_control_migration" ]; then
  test -f "$identity_migration" && test -f "$schema_tool" || { echo "Incomplete Studio control schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$studio_control_migration" /opt/mavis/db-backups/wf03-before-v32.dump
fi
studio_evidence_migration="$incoming/V33__Submission_Studio_Evidence.sql"
if [ -e "$studio_evidence_migration" ]; then
  test -f "$studio_control_migration" && test -f "$schema_tool" || { echo "Incomplete Studio evidence schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$studio_evidence_migration" /opt/mavis/db-backups/wf03-before-v33.dump
fi
topology_migration="$incoming/V34__Assignment_Studio_Topology_Snapshot.sql"
if [ -e "$topology_migration" ]; then
  test -f "$studio_evidence_migration" && test -f "$schema_tool" || { echo "Incomplete Studio topology schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$topology_migration" /opt/mavis/db-backups/wf03-before-v34.dump
fi
course_composition_migration="$incoming/V35__Course_Composition_Draft.sql"
if [ -e "$course_composition_migration" ]; then
  test -f "$topology_migration" && test -f "$schema_tool" || { echo "Incomplete Course composition schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$course_composition_migration" /opt/mavis/db-backups/course-before-v35.dump
fi
quiz_authoring_migration="$incoming/V36__Quiz_Authoring.sql"
if [ -e "$quiz_authoring_migration" ]; then
  test -f "$course_composition_migration" && test -f "$schema_tool" || { echo "Incomplete Quiz authoring schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$quiz_authoring_migration" /opt/mavis/db-backups/quiz-before-v36.dump
fi
runtime_assignment_migration="$incoming/V37__Runtime_Session_Assignment.sql"
if [ -e "$runtime_assignment_migration" ]; then
  test -f "$quiz_authoring_migration" && test -f "$schema_tool" || { echo "Incomplete Runtime assignment schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$runtime_assignment_migration" /opt/mavis/db-backups/runtime-before-v37.dump
fi
submission_v2_migration="$incoming/V38__Submission_V2_Lab_Mode.sql"
if [ -e "$submission_v2_migration" ]; then
  test -f "$runtime_assignment_migration" && test -f "$schema_tool" || { echo "Incomplete Submission v2 schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$submission_v2_migration" /opt/mavis/db-backups/submission-v2-before-v38.dump
fi
theory_library_migration="$incoming/V39__Theory_Library.sql"
if [ -e "$theory_library_migration" ]; then
  test -f "$submission_v2_migration" && test -f "$schema_tool" || { echo "Incomplete Theory library schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$theory_library_migration" /opt/mavis/db-backups/theory-before-v39.dump
fi
lab_prerequisites_migration="$incoming/V40__Lab_Prerequisites.sql"
if [ -e "$lab_prerequisites_migration" ]; then
  test -f "$theory_library_migration" && test -f "$schema_tool" || { echo "Incomplete Lab prerequisites schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$lab_prerequisites_migration" /opt/mavis/db-backups/prerequisites-before-v40.dump
fi
studio_exercise_migration="$incoming/V41__Lab_Studio_Exercise.sql"
if [ -e "$studio_exercise_migration" ]; then
  test -f "$lab_prerequisites_migration" && test -f "$schema_tool" || { echo "Incomplete Studio exercise schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$studio_exercise_migration" /opt/mavis/db-backups/studio-exercise-before-v41.dump
fi
passkey_essay_migration="$incoming/V42__Passkey_Crud_And_Essay_Submissions.sql"
if [ -e "$passkey_essay_migration" ]; then
  test -f "$studio_exercise_migration" && test -f "$schema_tool" || { echo "Incomplete Passkey & Essay schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$passkey_essay_migration" /opt/mavis/db-backups/passkey-essay-before-v42.dump
fi
java_course_seed_migration="$incoming/V43__Seed_Three_Role_Accounts_And_Java_Course.sql"
if [ -e "$java_course_seed_migration" ]; then
  test -f "$passkey_essay_migration" && test -f "$schema_tool" || { echo "Incomplete Java course seed schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$java_course_seed_migration" /opt/mavis/db-backups/java-seed-before-v43.dump
fi
announcements_migration="$incoming/V44__Mavis_Announcements.sql"
if [ -e "$announcements_migration" ]; then
  test -f "$java_course_seed_migration" && test -f "$schema_tool" || { echo "Incomplete Announcements schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$announcements_migration" /opt/mavis/db-backups/announcements-before-v44.dump
fi
nullable_quiz_model_migration="$incoming/V45__Nullable_Quiz_Reference_Model.sql"
if [ -e "$nullable_quiz_model_migration" ]; then
  test -f "$announcements_migration" && test -f "$schema_tool" || { echo "Incomplete Nullable Quiz Model schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$nullable_quiz_model_migration" /opt/mavis/db-backups/quiz-nullable-model-before-v45.dump
fi
nullable_submission_ref_migration="$incoming/V46__Nullable_Submission_Reference_Columns.sql"
if [ -e "$nullable_submission_ref_migration" ]; then
  test -f "$nullable_quiz_model_migration" && test -f "$schema_tool" || { echo "Incomplete Nullable Submission Reference schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$nullable_submission_ref_migration" /opt/mavis/db-backups/submission-nullable-ref-before-v46.dump
fi
course_quiz_assets_migration="$incoming/V47__Course_Quiz_Assets.sql"
if [ -e "$course_quiz_assets_migration" ]; then
  test -f "$nullable_submission_ref_migration" && test -f "$schema_tool" || { echo "Incomplete Course Quiz Assets schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$course_quiz_assets_migration" /opt/mavis/db-backups/course-quiz-assets-before-v47.dump
fi
inactive_workspace_status_migration="$incoming/V48__Allow_Inactive_Workspace_Status.sql"
if [ -e "$inactive_workspace_status_migration" ]; then
  test -f "$course_quiz_assets_migration" && test -f "$schema_tool" || { echo "Incomplete Workspace Status schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$inactive_workspace_status_migration" /opt/mavis/db-backups/workspace-status-before-v48.dump
fi
notifications_scope_migration="$incoming/V49__Scope_And_Deduplicate_Notifications.sql"
if [ -e "$notifications_scope_migration" ]; then
  test -f "$inactive_workspace_status_migration" && test -f "$schema_tool" || { echo "Incomplete Notifications Scope schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$notifications_scope_migration" /opt/mavis/db-backups/notifications-scope-before-v49.dump
fi
lecturer_notification_workflow_migration="$incoming/V50__Lecturer_Submission_Notification_Workflow.sql"
if [ -e "$lecturer_notification_workflow_migration" ]; then
  test -f "$notifications_scope_migration" && test -f "$schema_tool" || { echo "Incomplete Lecturer Notification Workflow schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$lecturer_notification_workflow_migration" /opt/mavis/db-backups/lecturer-notifications-before-v50.dump
fi
inline_quiz_progress_migration="$incoming/V51__Persist_Inline_Quiz_Progress.sql"
if [ -e "$inline_quiz_progress_migration" ]; then
  test -f "$lecturer_notification_workflow_migration" && test -f "$schema_tool" || { echo "Incomplete Inline Quiz Progress schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$inline_quiz_progress_migration" /opt/mavis/db-backups/inline-quiz-progress-before-v51.dump
fi
static_diagram_backfill_migration="$incoming/V52__Backfill_Curated_Static_Diagram_Items.sql"
if [ -e "$static_diagram_backfill_migration" ]; then
  test -f "$inline_quiz_progress_migration" && test -f "$schema_tool" || { echo "Incomplete Static Diagram Backfill schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$static_diagram_backfill_migration" /opt/mavis/db-backups/static-diagram-backfill-before-v52.dump
fi
quiz_pass_threshold_migration="$incoming/V53__Quiz_Pass_Threshold_Above_70.sql"
if [ -e "$quiz_pass_threshold_migration" ]; then
  test -f "$static_diagram_backfill_migration" && test -f "$schema_tool" || { echo "Incomplete Quiz Pass Threshold schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$quiz_pass_threshold_migration" /opt/mavis/db-backups/quiz-pass-threshold-before-v53.dump
fi
course_pause_migration="$incoming/V54__Course_Pause_Lifecycle.sql"
if [ -e "$course_pause_migration" ]; then
  test -f "$quiz_pass_threshold_migration" && test -f "$schema_tool" || { echo "Incomplete Course Pause Lifecycle schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$course_pause_migration" /opt/mavis/db-backups/course-pause-lifecycle-before-v54.dump
fi
course_lifecycle_trigger_fix="$incoming/V55__Fix_Course_Lifecycle_Notification_Trigger.sql"
if [ -e "$course_lifecycle_trigger_fix" ]; then
  test -f "$course_pause_migration" && test -f "$schema_tool" || { echo "Incomplete Course Lifecycle Trigger Fix schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$course_lifecycle_trigger_fix" /opt/mavis/db-backups/course-lifecycle-trigger-before-v55.dump
fi
disable_runtime_notifications_migration="$incoming/V56__Disable_Runtime_Session_Notifications.sql"
if [ -e "$disable_runtime_notifications_migration" ]; then
  test -f "$course_lifecycle_trigger_fix" && test -f "$schema_tool" || { echo "Incomplete Disable Runtime Notifications schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$disable_runtime_notifications_migration" /opt/mavis/db-backups/runtime-notif-before-v56.dump
fi
quiz_pass_gte70_migration="$incoming/V57__Quiz_Pass_Threshold_Gte_70.sql"
if [ -e "$quiz_pass_gte70_migration" ]; then
  test -f "$disable_runtime_notifications_migration" && test -f "$schema_tool" || { echo "Incomplete Quiz Pass >= 70 schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$quiz_pass_gte70_migration" /opt/mavis/db-backups/quiz-pass-gte70-before-v57.dump
fi
course_lab_list_migration="$incoming/V58__Course_Lab_List.sql"
if [ -e "$course_lab_list_migration" ]; then
  test -f "$quiz_pass_gte70_migration" && test -f "$schema_tool" || { echo "Incomplete Course Lab List schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$course_lab_list_migration" /opt/mavis/db-backups/course-lab-list-before-v58.dump
fi
perf_indexes_migration="$incoming/V59__Performance_Indexes_And_Trigger_Fix.sql"
if [ -e "$perf_indexes_migration" ]; then
  test -f "$course_lab_list_migration" && test -f "$schema_tool" || { echo "Incomplete Performance Indexes schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$perf_indexes_migration" /opt/mavis/db-backups/perf-indexes-before-v59.dump
fi
runner_ownership_migration="$incoming/V60__Runner_Ownership_Fencing.sql"
if [ -e "$runner_ownership_migration" ]; then
  test -f "$perf_indexes_migration" && test -f "$schema_tool" || { echo "Incomplete Runner Ownership schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$runner_ownership_migration" /opt/mavis/db-backups/runner-ownership-before-v60.dump
fi
refresh_session_families_migration="$incoming/V61__Refresh_Session_Families.sql"
if [ -e "$refresh_session_families_migration" ]; then
  test -f "$runner_ownership_migration" && test -f "$schema_tool" || { echo "Incomplete Refresh Session Families schema package"; exit 1; }
  compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$refresh_session_families_migration" /opt/mavis/db-backups/refresh-session-families-before-v61.dump
fi
theory_asset_source_migration="$incoming/V62__Theory_Asset_Source.sql"
if [ -e "$theory_asset_source_migration" ]; then
  test -f "$refresh_session_families_migration" && test -f "$schema_tool" || { echo "Incomplete Theory asset source schema package"; exit 1; }
  restore_previous_release() {
    echo "Restoring previous release after V62 migration failure." >&2
    compose "$old_prefix" "$old_tag" "$previous/compose.production.yml" up -d --no-build --remove-orphans || true
  }
  if ! compose "$old_prefix" "$old_tag" "$previous/compose.production.yml" stop backend worker; then
    restore_previous_release
    exit 1
  fi
  if ! compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    python3 "$schema_tool" "$theory_asset_source_migration" /opt/mavis/db-backups/theory-asset-source-before-v62.dump; then
    restore_previous_release
    exit 1
  fi
fi
quiz_asset_source_migration="$incoming/V63__Quiz_Asset_Source.sql"
if [ -e "$quiz_asset_source_migration" ]; then
  test -f "$theory_asset_source_migration" && test -f "$schema_tool" || { echo "Incomplete Quiz asset source schema package"; exit 1; }
  if ! compose "$prefix" "$tag" "$incoming/compose.production.yml" config --format json |
    MAVIS_SHARED_DEPLOY_BACKUP="/opt/mavis/db-backups/theory-asset-source-before-v62.dump" \
      python3 "$schema_tool" "$quiz_asset_source_migration" /opt/mavis/db-backups/quiz-asset-source-before-v63.dump; then
    restore_previous_release
    exit 1
  fi
fi
# Ensure persistent data volume upload and worker directories are writable by app user 1654:1654
docker run --rm --mount source=mavis_data,target=/data alpine:3.20 sh -c "mkdir -p /data/uploads /data/worker-artifacts && chown -R 1654:1654 /data/uploads /data/worker-artifacts" >/dev/null 2>&1 || true
drain_deadline=$((SECONDS + 360))
while docker ps --format '{{.Label "com.docker.compose.project"}}' 2>/dev/null | grep -Eq '^mavisrun-[0-9a-f]{32}$'; do
  if [ "$SECONDS" -ge "$drain_deadline" ]; then echo "Studio drain timeout; deploying anyway."; break; fi
  echo "Waiting for active Studio sessions to finish..."; sleep 10
done
if ! compose "$prefix" "$tag" "$incoming/compose.production.yml" up -d --no-build --remove-orphans || ! healthy; then
  diagnose_unhealthy_release
  echo "Deployment failed; restoring previous images and Compose."
  compose "$old_prefix" "$old_tag" "$previous/compose.production.yml" up -d --no-build --remove-orphans
  if [ "$tag" != "$old_tag" ]; then
    for svc in backend frontend worker; do
      docker rmi "${prefix}-${svc}:${tag}" >/dev/null 2>&1 || true
    done
    docker image prune -f >/dev/null 2>&1 || true
  fi
  if healthy; then echo "Rollback healthy."; else echo "ROLLBACK REQUIRES ATTENTION."; fi
  exit 1
fi
cp "$incoming/compose.production.yml" deploy/compose.production.yml
if [ -f "$incoming/compose.runner-worker.yml" ]; then cp "$incoming/compose.runner-worker.yml" deploy/compose.runner-worker.yml; fi
if [ -f "$incoming/install-gvisor.sh" ]; then cp "$incoming/install-gvisor.sh" deploy/install-gvisor.sh && chmod 0755 deploy/install-gvisor.sh; fi
if [ -f "$incoming/check-studio-readiness.sh" ]; then cp "$incoming/check-studio-readiness.sh" deploy/check-studio-readiness.sh && chmod 0755 deploy/check-studio-readiness.sh; fi
if [ -f "$incoming/apply-course-schema.py" ]; then cp "$incoming/apply-course-schema.py" deploy/apply-course-schema.py; fi
if [ -f "$incoming/backup-db.sh" ]; then
  cp "$incoming/backup-db.sh" deploy/backup-db.sh && chmod 0755 deploy/backup-db.sh
  if [ -d /etc/cron.d ] && [ -w /etc/cron.d ]; then
    printf '15 3 * * * root /opt/mavis/deploy/backup-db.sh >> /var/log/mavis-db-backup.log 2>&1\n' > /etc/cron.d/mavis-db-backup
    chmod 0644 /etc/cron.d/mavis-db-backup
  else
    echo "Skipping /etc/cron.d/mavis-db-backup install (requires write access to /etc/cron.d); see Runbook."
  fi
fi
printf 'IMAGE_PREFIX=%s\nIMAGE_TAG=%s\n' "$prefix" "$tag" > .release.env
python3 - "$prefix" "$tag" <<'PY'
from pathlib import Path
import sys
p=Path('/opt/mavis/.env.production')
lines=[line for line in p.read_text().splitlines() if not line.startswith(('IMAGE_PREFIX=','IMAGE_TAG='))]
lines.extend(['IMAGE_PREFIX='+sys.argv[1], 'IMAGE_TAG='+sys.argv[2]])
p.write_text('\n'.join(lines)+'\n')
p.chmod(0o600)
PY
echo "Deployment healthy: $tag"
