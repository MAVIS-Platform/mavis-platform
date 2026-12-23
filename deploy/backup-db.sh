#!/usr/bin/env bash
set -euo pipefail
cd /opt/mavis
install -d -m 700 /opt/mavis/db-backups
dest="/opt/mavis/db-backups/daily-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose --project-name mavis --env-file .env.production -f deploy/compose.production.yml config --format json \
  | python3 deploy/apply-course-schema.py --backup-only "$dest"
# Retention (see docs/ops/BACKUP_AND_ALERTING.md): keep the newest 7 daily dumps
# and nothing older than 7 days; prune pre-deploy dumps to the newest 5 (+7 days)
# and one-off pre-migration dumps (*-before-v*.dump) after 30 days.
ls -1t /opt/mavis/db-backups/daily-*.dump 2>/dev/null | tail -n +8 | xargs -r rm -f
find /opt/mavis/db-backups -maxdepth 1 -type f -name 'daily-*.dump' -mtime +7 -delete
ls -1t /opt/mavis/db-backups/pre-deploy-*.dump 2>/dev/null | tail -n +6 | xargs -r rm -f
find /opt/mavis/db-backups -maxdepth 1 -type f -name 'pre-deploy-*.dump' -mtime +7 -delete
find /opt/mavis/db-backups -maxdepth 1 -type f -name '*-before-v*.dump' -mtime +30 -delete
