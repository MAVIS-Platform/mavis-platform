#!/usr/bin/env bash
# Disposable PostgreSQL restore drill for MAVIS production backups.
#
# Purpose: prove the newest daily pg_dump backup is restorable without touching
# production. Starts a throwaway PostgreSQL container, restores the dump into
# it, runs smoke counts inside the container, then tears everything down.
#
# Usage:
#   deploy/restore-drill.sh [dump-path] [--keep]
#
# Default dump: newest /opt/mavis/db-backups/daily-*.dump on this host.
# The backup file is only read (mounted read-only into the drill container).
# Nothing in /opt/mavis/db-backups is modified or deleted. Production
# containers and the production database are never contacted.
set -euo pipefail

KEEP=0
DUMP_PATH=""
for arg in "$@"; do
  case "$arg" in
    --keep) KEEP=1 ;;
    *) DUMP_PATH="$arg" ;;
  esac
done

if [ -z "$DUMP_PATH" ]; then
  DUMP_PATH="$(ls -t /opt/mavis/db-backups/daily-*.dump 2>/dev/null | head -n 1 || true)"
fi
if [ -z "$DUMP_PATH" ] || [ ! -f "$DUMP_PATH" ]; then
  echo "No backup dump found (looked in /opt/mavis/db-backups by default)." >&2
  exit 1
fi

PG_IMAGE="${MAVIS_DRILL_PG_IMAGE:-postgres:17-alpine}"
CONTAINER="mavis-restore-drill-$$"
DB_USER="drill"
DB_NAME="mavis_drill"
# The dump directory is mounted READ-ONLY at /backup, so read the dump in
# place by basename. Do NOT docker-cp into /backup: cp writes into the
# container filesystem at that path and fails on the read-only mount
# ("mounted volume is marked read-only" / tar closed-pipe error).
DUMP_IN_CONTAINER="/backup/$(basename "$DUMP_PATH")"

cleanup() {
  if [ "$KEEP" -ne 1 ]; then
    docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

echo "== Restore drill =="
echo "Dump:        $DUMP_PATH ($(du -h "$DUMP_PATH" | cut -f1))"
echo "Container:   $CONTAINER (image $PG_IMAGE)"

docker run -d --name "$CONTAINER" \
  -e POSTGRES_USER="$DB_USER" \
  -e POSTGRES_PASSWORD="drill-only-not-production" \
  -e POSTGRES_DB="$DB_NAME" \
  -v "$(dirname "$DUMP_PATH"):/backup:ro" \
  "$PG_IMAGE" >/dev/null

echo "Waiting for PostgreSQL readiness..."
for _ in $(seq 1 60); do
  if docker exec "$CONTAINER" pg_isready -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1; then
    break
  fi
  sleep 2
done
docker exec "$CONTAINER" pg_isready -U "$DB_USER" -d "$DB_NAME"

echo "Verifying dump TOC (pg_restore --list)..."
TOC_LINES="$(docker exec "$CONTAINER" pg_restore --list "$DUMP_IN_CONTAINER" | wc -l | tr -d ' ')"
echo "TOC entries: $TOC_LINES"
if [ "$TOC_LINES" -lt 10 ]; then
  echo "Dump TOC looks too small; refusing to continue." >&2
  exit 1
fi

echo "Restoring dump into $DB_NAME ..."
set +e
docker exec "$CONTAINER" pg_restore --no-owner --no-privileges \
  -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" "$DUMP_IN_CONTAINER" > /tmp/restore-drill.log 2>&1
RESTORE_RC=$?
set -e
echo "pg_restore exit code: $RESTORE_RC (smoke counts decide pass/fail)"
tail -n 20 /tmp/restore-drill.log || true

echo "Smoke counts:"
docker exec "$CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -Atc \
  "SELECT 'public_tables=' || count(*) FROM pg_catalog.pg_tables WHERE schemaname='public';"
docker exec "$CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -Atc \
  "SELECT 'table=' || tablename FROM pg_catalog.pg_tables WHERE schemaname='public' ORDER BY tablename LIMIT 15;"
for t in users workspaces course_labs runtime_sessions; do
  docker exec "$CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -Atc \
    "SELECT '$t exists=' || count(*) FROM information_schema.tables WHERE table_schema='public' AND table_name='$t'" || true
done

TABLE_COUNT="$(docker exec "$CONTAINER" psql -U "$DB_USER" -d "$DB_NAME" -Atc \
  "SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname='public';")"
if [ "$TABLE_COUNT" -lt 10 ]; then
  echo "Restore drill FAILED: only $TABLE_COUNT public tables after restore." >&2
  exit 1
fi

echo "Restore drill PASSED: $TABLE_COUNT public tables restored from $DUMP_PATH"
if [ "$KEEP" -eq 1 ]; then
  echo "Container kept for inspection: $CONTAINER (remove with: docker rm -f $CONTAINER)"
  trap - EXIT
fi
