#!/usr/bin/env bash
# Run on the VPS as the greyline user: bash /opt/greyos/deploy/deploy.sh
set -euo pipefail
cd /opt/greyos
set -a; source /etc/greyos/env; set +a
# skip pull on detached HEAD (rollback via RUNBOOK §Rollback checks out a SHA)
if git symbolic-ref -q HEAD >/dev/null; then
  git pull --ff-only
fi
npm ci
npx prisma generate
npx prisma migrate deploy
# `migrate deploy` (unlike `migrate dev`) does NOT run prisma/seed.ts, so without this the
# first deploy has no admin user, no repo SystemTargets, and no default agents. The seed's
# upserts are idempotent (admin user's `update: {}` never resets an existing password/role),
# so it's safe to run on every deploy.
npx prisma db seed
npm run build
rm -rf .next/standalone/public .next/standalone/.next/static
cp -r public .next/standalone/public
cp -r .next/static .next/standalone/.next/static
# Restart BOTH the app and the worker (GREYOS has a persistent worker; CRM did not).
sudo systemctl restart greyos greyos-worker
# Status readout (no root needed; must not fail the deploy on SIGPIPE from head).
systemctl --no-pager status greyos greyos-worker 2>/dev/null | head -20 || true
