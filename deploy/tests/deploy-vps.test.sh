#!/usr/bin/env bash
set -euo pipefail
mkdir -p /opt/mavis/deploy /tmp/stubs
cat > /tmp/stubs/docker <<'STUB'
#!/usr/bin/env bash
set -e
if [ "$1" = login ]; then cat >/dev/null; exit 0; fi
if [ "$1" = container ] && [ "$2" = prune ]; then printf '%s\n' "$*" >> /tmp/prune-calls; exit 0; fi
if [ "$1" = ps ]; then
  if [ -f /tmp/active-studio-once ]; then
    rm -f /tmp/active-studio-once
    echo "mavisrun-0123456789abcdef0123456789abcdef"
  fi
  exit 0
fi
if [ "$1" = exec ]; then
  if [ -f /tmp/fail-tag ] && [ "$(cat /tmp/current-tag)" = "$(cat /tmp/fail-tag)" ]; then exit 1; fi
  exit 0
fi
if [ "$1" = inspect ]; then
  if [ -f /tmp/runner-fail-tag ] && [ "$(cat /tmp/runner-current-tag)" = "$(cat /tmp/runner-fail-tag)" ]; then echo "false"; exit 0; fi
  echo "true"
  exit 0
fi
if [ "$1" = compose ]; then
  printf '%s %s %s\n' "${IMAGE_PREFIX:-}" "${IMAGE_TAG:-}" "$*" >> /tmp/compose-calls
  case " $* " in
    *" mavis-runner-worker "*" up "*) printf '%s' "$IMAGE_TAG" > /tmp/runner-current-tag;;
    *" up "*) printf '%s' "$IMAGE_TAG" > /tmp/current-tag;;
  esac
fi
STUB
printf '#!/bin/sh\nexit 0\n' > /tmp/stubs/curl
cp /tmp/stubs/curl /tmp/stubs/sleep
chmod +x /tmp/stubs/*
export PATH=/tmp/stubs:$PATH
printf 'INITIAL_ENV=preserved\nMAVIS_RUNTIME_MAX_ACTIVE_STUDIO_SESSIONS=0\n' > /opt/mavis/.env.production
echo 'name: mavis' > /opt/mavis/deploy/compose.production.yml
tag1=$(printf 'a%.0s' {1..40})
tag2=$(printf 'b%.0s' {1..40})
tag3=$(printf 'c%.0s' {1..40})
for tag in "$tag1" "$tag2" "$tag3"; do
  mkdir -p "/opt/mavis/incoming-$tag"
  echo 'name: mavis' > "/opt/mavis/incoming-$tag/compose.production.yml"
done
touch /tmp/active-studio-once
printf 'test-token\n' | bash /source/deploy-vps.sh "$tag1" ghcr.io/mavis-platform/mavis-platform test-user | tee /tmp/deploy-tag1.log
grep -q 'Waiting for active Studio sessions to finish...' /tmp/deploy-tag1.log
grep -q -- '--filter label!=com.docker.compose.project' /tmp/prune-calls
grep -q "IMAGE_TAG=$tag1" /opt/mavis/.release.env
grep -q 'INITIAL_ENV=preserved' /opt/mavis/.env.production
grep -q '^MAVIS_JWT_SECRET=.\+' /opt/mavis/.env.production
grep -q '^MAVIS_RUNTIME_ENVIRONMENT_KEY=.\+' /opt/mavis/.env.production
grep -Eq '^MAVIS_RUNTIME_MAX_ACTIVE_STUDIO_SESSIONS=([2-9]|1[0-2])$' /opt/mavis/.env.production
grep -q '^MAVIS_RUNTIME_MAX_QUEUED_STUDIO_SESSIONS=30$' /opt/mavis/.env.production
test "$(stat -c %a /opt/mavis/.env.production)" = 600
echo "$tag2" > /tmp/fail-tag
if printf 'test-token\n' | bash /source/deploy-vps.sh "$tag2" ghcr.io/mavis-platform/mavis-platform test-user; then
  echo 'Expected failed deployment'; exit 1
fi
test "$(cat /tmp/current-tag)" = "$tag1"
grep -q "IMAGE_TAG=$tag1" /opt/mavis/.release.env
printf 'raise SystemExit(1)\n' > "/opt/mavis/incoming-$tag3/apply-course-schema.py"
touch "/opt/mavis/incoming-$tag3/V26__Course_Lab_Access.sql"
if printf 'test-token\n' | bash /source/deploy-vps.sh "$tag3" ghcr.io/mavis-platform/mavis-platform test-user; then
  echo 'Expected failed schema preparation'; exit 1
fi
test "$(cat /tmp/current-tag)" = "$tag1"
grep -q "IMAGE_TAG=$tag1" /opt/mavis/.release.env
if grep "^.* $tag3 " /tmp/compose-calls | grep -q ' up '; then
  echo 'Stack replaced despite schema preparation failure'; exit 1
fi
test -z "$(find /opt/mavis -maxdepth 1 -name '.registry.*' -print)"
# Verify deploy-runner-worker.sh preserves explicit MAVIS_WORKER_CONCURRENCY=3 and rolls back on health failure
mkdir -p /opt/mavis-runner
printf 'MAVIS_JAVA_URL=https://maviss.site\nMAVIS_RUNNER_SERVICE_KEY=secret\nMAVIS_WORKER_CONCURRENCY=3\n' > /opt/mavis-runner/.env
echo 'name: mavis-runner-worker' > /opt/mavis-runner/compose.runner-worker.yml
touch /tmp/active-studio-once
printf 'test-token\n' | bash /source/deploy-runner-worker.sh "$tag1" ghcr.io/mavis-platform/mavis-platform test-user | tee /tmp/deploy-runner-tag1.log
grep -q 'Waiting for active Studio sessions to finish...' /tmp/deploy-runner-tag1.log
grep -q '^MAVIS_WORKER_CONCURRENCY=3$' /opt/mavis-runner/.env
grep -q '^MAVIS_RUNNER_SERVICE_KEY=secret$' /opt/mavis-runner/.env
grep -q "IMAGE_TAG=$tag1" /opt/mavis-runner/.release.env
test "$(stat -c %a /opt/mavis-runner/.env)" = 600
echo "$tag2" > /tmp/runner-fail-tag
if printf 'test-token\n' | bash /source/deploy-runner-worker.sh "$tag2" ghcr.io/mavis-platform/mavis-platform test-user; then
  echo 'Expected failed runner-worker deployment'; exit 1
fi
test "$(cat /tmp/runner-current-tag)" = "$tag1"
grep -q "IMAGE_TAG=$tag1" /opt/mavis-runner/.release.env
test -z "$(find /opt/mavis-runner -maxdepth 1 -name '.registry.*' -print)"
echo 'PASS: success, failed-health rollback, schema failure preserves running stack, env preservation, runner-worker concurrency migration, secret-directory cleanup.'
