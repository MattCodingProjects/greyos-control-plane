#!/usr/bin/env bash
# Nightly DB backup to Cloudflare R2 via restic.
# Requires in /etc/greyos/env: DATABASE_URL, RESTIC_REPOSITORY (s3:https://<account>.r2.cloudflarestorage.com/greyos-backups,
# tagged --tag greyos), RESTIC_PASSWORD, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY
set -euo pipefail
set -a; source /etc/greyos/env; set +a
# The repo is GREYOS-specific and new; create it on first run (idempotent — no-op once it exists).
restic snapshots >/dev/null 2>&1 || restic init
pg_dump "$DATABASE_URL" | restic backup --tag greyos --stdin --stdin-filename greyos.sql
restic forget --tag greyos --keep-daily 14 --keep-weekly 8 --prune
