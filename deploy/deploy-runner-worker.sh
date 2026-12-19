#!/usr/bin/env bash
set -euo pipefail
umask 077
tag="${1:?Missing image tag (commit SHA or latest)}"
prefix="${2:-ghcr.io/mavis-platform/mavis-platform}"
registry_user="${3:-}"
if [ "$tag" != "latest" ] && [[ ! "$tag" =~ ^[a-f0-9]{40}$ ]]; then
  echo "Invalid image tag: $tag" >&2
  exit 2
fi
[[ "$prefix" == "ghcr.io/mavis-platform/mavis-platform" ]] || { echo "Unexpected registry: $prefix" >&2; exit 2; }
work_dir="${MAVIS_RUNNER_DIR:-/opt/mavis-runner}"
env_file="${MAVIS_RUNNER_ENV_FILE:-$work_dir/.env}"
compose_file="${MAVIS_RUNNER_COMPOSE_FILE:-$work_dir/compose.runner-worker.yml}"
mkdir -p "$work_dir"
cd "$work_dir"
exec 9>.deploy.lock
flock -w 300 9
test -f "$compose_file"
test -f "$env_file"
old_prefix="$prefix"
old_tag="latest"
if [ -f .release.env ]; then
  old_prefix=$(sed -n 's/^IMAGE_PREFIX=//p' .release.env)
  old_tag=$(sed -n 's/^IMAGE_TAG=//p' .release.env)
fi
ENV_FILE="$env_file" python3 - <<'PY'
import os
from pathlib import Path
p = Path(os.environ['ENV_FILE'])
lines = p.read_text().splitlines()
keys = {l.split('=', 1)[0]: l.split('=', 1)[1] for l in lines if '=' in l and not l.startswith('#')}
if Path('/var/run/docker.sock').exists():
    lines = [l for l in lines if not l.startswith('DOCKER_GID=')]
    lines.append('DOCKER_GID=' + str(Path('/var/run/docker.sock').stat().st_gid))
# Compute safe host-RAM worker concurrency ONLY when unset or 0; preserve explicit positive operator overrides.
mem_kb = 0
meminfo = Path('/proc/meminfo')
if meminfo.exists():
    for mline in meminfo.read_text().splitlines():
        if mline.startswith('MemTotal:'):
            parts = mline.split()
            if len(parts) >= 2 and parts[1].isdigit():
                mem_kb = int(parts[1])
            break
host_ram_mib = mem_kb // 1024 if mem_kb > 0 else 8192
safe_concurrency = max(2, min(12, (host_ram_mib - 4500) // 1536))
existing_conc = keys.get('MAVIS_WORKER_CONCURRENCY', '').strip()
if existing_conc in ('', '0'):
    lines = [l for l in lines if not l.startswith('MAVIS_WORKER_CONCURRENCY=')]
    lines.append(f'MAVIS_WORKER_CONCURRENCY={safe_concurrency}')
p.write_text('\n'.join(lines) + '\n')
p.chmod(0o600)
PY
mkdir -p /tmp/mavis-runner-state
chown -R 1654:1654 /tmp/mavis-runner-state 2>/dev/null || true
chmod 0755 /tmp/mavis-runner-state 2>/dev/null || true
export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d "$work_dir/.registry.XXXXXX")
cleanup() { rm -rf "$DOCKER_CONFIG"; }
trap cleanup EXIT
if [ -n "$registry_user" ]; then
  IFS= read -r registry_token || true
  if [ -n "${registry_token:-}" ]; then
    printf '%s' "$registry_token" | docker login ghcr.io --username "$registry_user" --password-stdin
  fi
  unset registry_token
fi
compose() {
  local image_prefix="$1" image_tag="$2"
  shift 2
  IMAGE_PREFIX="$image_prefix" IMAGE_TAG="$image_tag" docker compose --project-name mavis-runner-worker --env-file "$env_file" -f "$compose_file" "$@"
}
compose "$prefix" "$tag" config --quiet
for attempt in 1 2 3 4; do
  if compose "$prefix" "$tag" pull; then break; fi
  if [ "$attempt" -eq 4 ]; then echo "Failed to pull runner-worker image after $attempt attempts" >&2; exit 1; fi
  sleep $((attempt * 10))
done
drain_deadline=$((SECONDS + 360))
while docker ps --format '{{.Label "com.docker.compose.project"}}' 2>/dev/null | grep -Eq '^mavisrun-[0-9a-f]{32}$'; do
  if [ "$SECONDS" -ge "$drain_deadline" ]; then echo "Studio drain timeout; restarting runner-worker anyway."; break; fi
  echo "Waiting for active Studio sessions to finish..."
  sleep 10
done
healthy() {
  for _ in $(seq 1 15); do
    if [ "$(docker inspect -f '{{.State.Running}}' mavis-runner-worker-sandbox-runner-1 2>/dev/null || true)" = "true" ]; then
      return 0
    fi
    sleep 2
  done
  return 1
}
if ! compose "$prefix" "$tag" up -d --no-build --remove-orphans || ! healthy; then
  echo "Runner worker deployment failed; restoring previous tag $old_tag." >&2
  compose "$old_prefix" "$old_tag" up -d --no-build --remove-orphans || true
  exit 1
fi
printf 'IMAGE_PREFIX=%s\nIMAGE_TAG=%s\n' "$prefix" "$tag" > .release.env
ENV_FILE="$env_file" python3 - "$prefix" "$tag" <<'PY'
import os, sys
from pathlib import Path
p = Path(os.environ['ENV_FILE'])
lines = [l for l in p.read_text().splitlines() if not l.startswith(('IMAGE_PREFIX=', 'IMAGE_TAG='))]
lines.extend(['IMAGE_PREFIX=' + sys.argv[1], 'IMAGE_TAG=' + sys.argv[2]])
p.write_text('\n'.join(lines) + '\n')
p.chmod(0o600)
PY
echo "Runner worker deployment healthy: $tag"
