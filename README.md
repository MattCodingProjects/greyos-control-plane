# GREYOS Control Plane

An internal control plane for running Claude agents against real systems, built for Greyline Group's managed IT service. Operators queue work in a Next.js UI; a separate Node worker runs Claude Agent SDK sessions that either change code in isolated git worktrees or operate live business systems through typed tools, and any outward or irreversible step waits in a one-click human approval queue.

> Public snapshot of a private repository. Internal planning docs, runbooks and deployment details were removed, and personal and client details were replaced with placeholders.

## What it does

- **Work ladder:** Ideas are promoted to Goals, Goals to Projects, and Projects dispatch **Runs**. A home inbox groups runs into needs-you, working and done.
- **Code runs:** the worker creates a git worktree of a registered repo, opens an Agent SDK session with file and bash tools, and streams the transcript to the browser over Server-Sent Events.
- **Ops runs:** the agent gets an in-process MCP server (`greyops`) exposing only the selected systems' tools (CRM search and tickets, monitor alerts, metrics and action dispatch, identity lookup and fixes, audit reports and scans). It has no file or bash access. Reads run immediately; writes pause for approval.
- **Mixed runs:** a code run can also mount selected `greyops` tools under the same read/write rules.
- **Agent pipeline:** user-defined agents run a five-stage pipeline (implement, verify, review, push, deploy) as one Claude session per stage on a shared branch. Stages report through a `submit_verdict` tool; a missing verdict escalates, and deploy always needs approval.
- **Scheduled ops runs:** hourly, daily or weekly runs fired by the worker, either read-only (writes hard-denied) or write-capable (writes pause, then auto-cancel after a configurable timeout).
- **Notifications:** an outbox of email notifications for escalations, approvals, failures and completions, each linking back into the authenticated UI.
- **Systems page:** register repos and API systems, run health checks, store per-system credentials and the Claude token.

## Architecture

```
 Browser --> Next.js app (UI, NextAuth, server actions) --enqueue--> PostgreSQL
                         ^                                              |
                         |  SSE run transcript                          | claim QUEUED runs
                         +----------------------------------------------+
                                                                        v
                                          Worker (tsx, long-running Node process)
                                            - Claude Agent SDK session per run/stage
                                            - canUseTool -> policy -> Approval queue
                                            - git worktrees | greyops MCP tools
                                            - scheduler, stale-run reaper, mail outbox
```

- The app never runs an agent. It writes runs to Postgres; the worker claims them, heartbeats while driving them, and a reaper fails runs whose worker has gone quiet.
- `src/worker/claude-agent-session.ts` is the only file that touches the Agent SDK. Sessions run with `settingSources: []` so the app's `canUseTool` callback is the single permission boundary.
- `src/lib/runner/policy.ts` classifies every tool call. `src/lib/ops/registry.ts` is the single source of truth for both the MCP tool definitions and their risk tier.
- `src/lib/ops/adapters/` holds one typed HTTP adapter per live system, each with a fake for tests.

## Stack

- TypeScript, Node.js 20+, Next.js 16 (App Router), React 19, Tailwind CSS 4, shadcn/Base UI.
- PostgreSQL with Prisma 7 (`@prisma/adapter-pg`), NextAuth v5 (credentials, bcryptjs), Zod.
- `@anthropic-ai/claude-agent-sdk` for agent sessions, Nodemailer for SMTP.

## How it ran in production

From `deploy/`:

- Linux VPS shared with the other Greyline services. Two systemd units run as a non-root `greyline` user: `greyos.service` (Next.js standalone build on `127.0.0.1:3004`) and `greyos-worker.service` (the worker via `tsx`), both with `Restart=always` and env from `/etc/greyos/env`.
- Caddy reverse-proxied a dedicated hostname to the app using a Cloudflare origin certificate, with Cloudflare Access (Zero Trust) in front.
- Its own role and database in the host's PostgreSQL 16 cluster.
- Nightly restic backups to Cloudflare R2 and a nightly automated restore drill, both on systemd timers.
- `deploy/deploy.sh`: pull, `npm ci`, `prisma migrate deploy`, idempotent seed, build, restart both units.

## Security notes

- **Ops runs are fail-closed:** only allowlisted tools are safe; anything not a `greyops` tool is denied.
- **Code and pipeline bash is default-allow with a junction guard list:** commands run freely inside the worktree but pause for approval at push, publish, deploy, network egress, history rewrites, out-of-workspace deletes and the repo's configured deploy command. This is a guard, not a sandbox.
- Credentials (Claude OAuth token, per-system API keys) are encrypted at rest with AES-256-GCM and injected only server-side. Secrets are redacted from transcripts and approval payloads, and classification always runs on the unredacted input.
- Every server action calls `requireUser()`. Approvals and executed or denied ops tools are written to an activity log with the approver's identity.
- Known open item: the worker passes its full environment to agent child processes; an explicit allowlist is the planned fix.

## Testing

| Command | Framework | Test files |
|---|---|---|
| `npm run test:unit` | Vitest, no database | 24 |
| `npm run test:integration` | Vitest against an isolated `greyos_test` Postgres database | 23 |
| `npm run test:smoke` | Playwright, boots its own `next dev` | 1 spec |

The DB suites truncate and reseed `greyos_test` before running, and the reset helper refuses to touch any database with another name. Run `npm run db:test:setup` once first.

## Run it locally

Requires Node.js 20+ and Docker.

```bash
docker run -d --name greyos-pg -e POSTGRES_PASSWORD=postgres -p 5432:5432 postgres:16-alpine
cp .env.example .env
npm install
npm run db:migrate
npm run db:seed          # admin user from ADMIN_EMAIL / ADMIN_PASSWORD, default agents
npm run dev              # http://localhost:3000
npm run worker           # second terminal: runs the agents
```

Env vars (see `.env.example`): `DATABASE_URL`, `TEST_DATABASE_URL`, `AUTH_SECRET`, `GREYOS_ENCRYPTION_KEY` (64 hex chars), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `GREYOS_APPROVAL_TIMEOUT_MS`, `TZ`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`. Production adds `AUTH_URL`, `AUTH_TRUST_HOST`, `GREYOS_WORKTREE_ROOT` and the restic/R2 variables.

Real agent runs need a Claude token: run `claude setup-token` and paste the result into the token panel on `/systems`.
