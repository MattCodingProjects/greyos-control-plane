import { mkdirSync } from "fs"
import { join } from "path"
import { tmpdir } from "os"
import { prisma } from "@/lib/db"
import { logActivity } from "@/lib/activity"
import { getClaudeToken } from "@/lib/claude-token"
import { resolveToolPermission } from "./approval-gate"
import { denyIfReadOnlyWrite } from "./ops-readonly"
import { loadOpsToolset, recordOpsToolResult } from "./ops-toolset"
import type { AgentSession, AgentEvent } from "./agent"
import { addEvent, redactSecrets, redactJson } from "./events"
import { runKey } from "@/lib/notify/keys"
import { runLink } from "@/lib/notify/links"
import { renderNotification } from "@/lib/notify/render"
import { enqueueNotification } from "@/lib/notify/outbox"

function opsScratchDir(runId: string): string {
  const dir = join(process.env.GREYOS_WORKTREE_ROOT ?? join(tmpdir(), "greyos-ops"), `ops-${runId}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

// Read lazily (not cached at module scope): the module is imported well before
// any test's beforeAll can override GREYOS_APPROVAL_TIMEOUT_MS, and a module-level
// constant would freeze in the default forever in that case. Validated: a
// non-numeric env value (NaN) would make the deadline never fire (worker blocked
// forever); an empty string (Number("")===0) would fire on the first poll
// (every scheduled write auto-cancels instantly). Any non-positive / non-finite
// value falls back to the 30-min default. Exported for unit testing.
export function approvalTimeoutMs(): number {
  const DEFAULT = 30 * 60 * 1000
  const n = Number(process.env.GREYOS_APPROVAL_TIMEOUT_MS)
  return Number.isFinite(n) && n > 0 ? n : DEFAULT
}

export type OpsRunRow = { id: string; task: string; projectId: string; claudeSessionId: string | null; pipelineTaskId?: string | null; readOnly?: boolean; scheduleId?: string | null }

export async function runOpsSession(run: OpsRunRow, session: AgentSession): Promise<void> {
  const unattended = run.scheduleId != null
  const abortController = new AbortController()
  try {
    const token = await getClaudeToken()
    if (!token) throw new Error("claude-auth: no Claude OAuth token configured")

    // Load enabled systems + their decrypted credentials.
    const { opsTools, kinds, systemSecrets } = await loadOpsToolset(run.id)

    const secrets = [
      token,
      process.env.GREYOS_ENCRYPTION_KEY,
      process.env.AUTH_SECRET,
      process.env.DATABASE_URL,
      ...systemSecrets,
    ].filter((s): s is string => typeof s === "string" && s.length >= 8)

    await addEvent(run.id, "status", { text: `Operations session over ${kinds.length} system(s)` })

    await session.run({
      prompt: run.task,
      cwd: opsScratchDir(run.id),
      env: { CLAUDE_CODE_OAUTH_TOKEN: token },
      resumeSessionId: run.claudeSessionId ?? undefined,
      opsTools,
      noBuiltinTools: true,
      abortController,
      canUseTool: (toolName, input) => {
        if (!toolName.startsWith("mcp__greyops__")) {
          return Promise.resolve({ allow: false, reason: `ops runs may only use greyops tools (blocked: ${toolName})` })
        }
        const ro = denyIfReadOnlyWrite(run.readOnly ?? false, toolName)
        if (ro) return Promise.resolve(ro)
        return resolveToolPermission(run.id, toolName, input, {
          secrets,
          deadlineMs: unattended ? approvalTimeoutMs() : undefined,
          abort: () => abortController.abort(),
          signal: abortController.signal,
        })
      },
      onEvent: async (e: AgentEvent) => {
        if (e.kind === "session") {
          await prisma.run.update({ where: { id: run.id }, data: { claudeSessionId: e.sessionId } })
        } else if (e.kind === "message") {
          await addEvent(run.id, "message", { text: redactSecrets(e.text, secrets) })
        } else if (e.kind === "tool_call") {
          await addEvent(run.id, "tool_call", { tool: e.tool, payload: redactJson(e.input, secrets) })
        } else if (e.kind === "tool_result") {
          await addEvent(run.id, "tool_result", { tool: e.tool, result: redactSecrets(e.result, secrets) })
          await recordOpsToolResult(run.id, e.tool)
        } else {
          await addEvent(run.id, "status", { text: e.summary })
          await prisma.run.update({ where: { id: run.id }, data: { status: "COMPLETED", endedAt: new Date() } })
          await logActivity({ actorType: "AGENT", runId: run.id, action: "run.completed", detail: { summary: e.summary } })
          // Scheduled (unattended, recurring) runs stay quiet on success: no
          // project REVIEW flip and no completion email — only failures and
          // approval-timeouts notify. Manual ops runs keep the original behavior.
          if (!run.scheduleId) {
            await prisma.project.update({ where: { id: run.projectId }, data: { status: "REVIEW" } })
            if (!run.pipelineTaskId) {
              const { subject, body } = renderNotification({ kind: "run_completed", title: run.task, detail: e.summary, link: runLink(run.id) })
              await enqueueNotification({ dedupeKey: runKey(run.id, "COMPLETED"), kind: "run_completed", subject, body, link: runLink(run.id) })
            }
          }
        }
      },
    })
    if (abortController.signal.aborted) {
      await failApprovalTimeout(run)
    }
  } catch (err) {
    if (abortController.signal.aborted) {
      await failApprovalTimeout(run)
      return
    }
    await prisma.run.update({ where: { id: run.id }, data: { status: "FAILED", endedAt: new Date(), error: String(err) } })
    await addEvent(run.id, "status", { text: `Run failed: ${String(err)}` })
    await logActivity({ actorType: "SYSTEM", runId: run.id, action: "run.failed", detail: { error: String(err) } })
    if (!run.pipelineTaskId) {
      const { subject, body } = renderNotification({ kind: "run_failed", title: run.task, detail: String(err), link: runLink(run.id) })
      await enqueueNotification({ dedupeKey: runKey(run.id, "FAILED"), kind: "run_failed", subject, body, link: runLink(run.id) })
    }
  }
}

// A scheduled (unattended) run whose approval lapsed past the deadline. The gate
// already marked the approval DENIED and aborted the session; here we terminate
// the run and notify. Guarded so a COMPLETED/FAILED run is never overwritten.
async function failApprovalTimeout(run: OpsRunRow): Promise<void> {
  const updated = await prisma.run.updateMany({
    where: { id: run.id, status: { notIn: ["COMPLETED", "FAILED"] } },
    data: { status: "FAILED", endedAt: new Date(), error: "approval-timeout" },
  })
  if (updated.count !== 1) return
  await addEvent(run.id, "status", { text: "Run cancelled: approval timed out (unattended)" })
  await logActivity({ actorType: "SYSTEM", runId: run.id, action: "run.failed", detail: { error: "approval-timeout" } })
  if (!run.pipelineTaskId) {
    const { subject, body } = renderNotification({ kind: "run_failed", title: run.task, detail: "Approval timed out — the scheduled run was cancelled.", link: runLink(run.id) })
    await enqueueNotification({ dedupeKey: runKey(run.id, "FAILED"), kind: "run_failed", subject, body, link: runLink(run.id) })
  }
}
