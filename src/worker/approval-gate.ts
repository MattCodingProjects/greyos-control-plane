import { prisma } from "@/lib/db"
import { logActivity } from "@/lib/activity"
import { classifyAgentTool } from "@/lib/runner/policy"
import type { Prisma, Approval } from "@prisma/client"
import { addEvent, redactJson } from "./events"
import { approvalKey } from "@/lib/notify/keys"
import { runLink } from "@/lib/notify/links"
import { renderNotification } from "@/lib/notify/render"
import { enqueueNotification } from "@/lib/notify/outbox"

export type GateDecision = { allow: true } | { allow: false; reason: string }

async function nextApprovalRow(
  runId: string,
  toolName: string,
  input: Record<string, unknown>,
): Promise<{ row: Approval; created: boolean }> {
  const existing = await prisma.approval.findFirst({
    where: { runId, status: "PENDING" },
  })
  if (existing) return { row: existing, created: false }
  const stepIndex = await prisma.approval.count({ where: { runId } })
  const row = await prisma.approval.create({
    data: { runId, stepIndex, toolName, payload: input as Prisma.InputJsonValue },
  })
  return { row, created: true }
}

export async function resolveToolPermission(
  runId: string,
  toolName: string,
  input: Record<string, unknown>,
  opts: { pollMs?: number; signal?: AbortSignal; secrets?: string[]; deployStage?: boolean; deployCommand?: string | null; pushStage?: boolean; deadlineMs?: number; abort?: () => void } = {},
): Promise<GateDecision> {
  // Classify on the ORIGINAL input — redaction must never change a risk decision.
  if (classifyAgentTool(toolName, input, { deployStage: opts.deployStage, deployCommand: opts.deployCommand, pushStage: opts.pushStage }) === "safe") return { allow: true }

  const pollMs = opts.pollMs ?? 1000
  const safePayload = redactJson(input, opts.secrets ?? [])
  const { row: approval, created } = await nextApprovalRow(runId, toolName, safePayload)
  // Announce only a freshly-created request. A reused PENDING row means this
  // gate is being re-entered for an approval already outstanding — its event,
  // activity, and AWAITING_APPROVAL status already exist, so re-emitting would
  // duplicate the audit trail. Note: in the Phase 2 architecture a worker that
  // dies mid-approval has its run failed by the Task 7 reaper (stale
  // heartbeat), not re-driven, so the reuse path is belt-and-suspenders; and
  // the opts.signal abort path below is not yet wired by any caller.
  if (created) {
    await prisma.run.update({ where: { id: runId }, data: { status: "AWAITING_APPROVAL" } })
    await addEvent(runId, "approval_requested", { tool: toolName, payload: safePayload })
    await logActivity({ actorType: "AGENT", runId, action: "approval.requested", detail: { tool: toolName } })
    const run = await prisma.run.findUnique({ where: { id: runId }, select: { task: true } })
    const { subject, body } = renderNotification({ kind: "approval", runTask: run?.task ?? "a run", toolName, link: runLink(runId) })
    await enqueueNotification({ dedupeKey: approvalKey(approval.id), kind: "approval", subject, body, link: runLink(runId) })
  }

  // Poll until the row is resolved by a human, or (for unattended runs with a
  // deadline) until the deadline lapses, at which point the run is auto-cancelled.
  const deadline = opts.deadlineMs != null ? Date.now() + opts.deadlineMs : null
  for (;;) {
    if (opts.signal?.aborted) return { allow: false, reason: "run aborted" }
    const row = await prisma.approval.findUniqueOrThrow({ where: { id: approval.id } })
    if (row.status !== "PENDING") {
      await prisma.run.update({ where: { id: runId }, data: { status: "RUNNING" } })
      await addEvent(runId, "approval_resolved", { tool: toolName, status: row.status })
      if (row.status === "APPROVED") return { allow: true }
      return { allow: false, reason: row.reason ?? "denied" }
    }
    if (deadline !== null && Date.now() > deadline) {
      const claimed = await prisma.approval.updateMany({
        where: { id: approval.id, status: "PENDING" },
        data: { status: "DENIED", reason: "approval-timeout", resolvedAt: new Date() },
      })
      if (claimed.count === 1) {
        await addEvent(runId, "approval_resolved", { tool: toolName, status: "DENIED" })
        await logActivity({ actorType: "SYSTEM", runId, action: "approval.timeout", detail: { tool: toolName } })
        opts.abort?.()
        return { allow: false, reason: "approval-timeout" }
      }
      // Lost the race to a human who resolved in the same window — loop back
      // and take the normal resolved branch on the next read; do NOT abort.
      continue
    }
    await new Promise((r) => setTimeout(r, pollMs))
  }
}
