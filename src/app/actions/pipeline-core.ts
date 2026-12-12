import { prisma } from "@/lib/db"
import { logActivity } from "@/lib/activity"
import { STAGE_ORDER, nextEnabledStage } from "@/worker/pipeline-stages"
import { createStageRun } from "@/worker/pipeline"
import { skippedStagesNote } from "@/lib/humanize"
import { taskKey } from "@/lib/notify/keys"
import { taskLink } from "@/lib/notify/links"
import { renderNotification } from "@/lib/notify/render"
import { enqueueNotification } from "@/lib/notify/outbox"

export const MAX_STAGE_ATTEMPTS = 3

const TERMINAL_TASK_STATUSES = ["COMPLETED", "FAILED", "ABANDONED"]

export async function buildEnabledStages(requested: string[], systemTargetId: string): Promise<string[]> {
  const target = await prisma.systemTarget.findUniqueOrThrow({ where: { id: systemTargetId } })
  const set = new Set(requested.filter((s) => (STAGE_ORDER as readonly string[]).includes(s)))
  set.add("IMPLEMENT")
  if (!target.deployCommand) set.delete("DEPLOY")
  return (STAGE_ORDER as readonly string[]).filter((s) => set.has(s))
}

export async function createPipelineTaskCore(input: {
  title: string
  projectId: string
  systemTargetId: string
  requestedStages: string[]
  userId: string
  opsSystemTargetIds?: string[]
}): Promise<{ ok: boolean; taskId?: string; enabledStages?: string[] }> {
  const title = input.title.trim()
  const projectId = input.projectId.trim()
  const systemTargetId = input.systemTargetId.trim()
  if (!title || !projectId || !systemTargetId) return { ok: false }
  const enabledStages = await buildEnabledStages(input.requestedStages, systemTargetId)
  const opsIds = (input.opsSystemTargetIds ?? []).filter(Boolean)
  const task = await prisma.pipelineTask.create({
    data: {
      title, projectId, systemTargetId, enabledStages, createdById: input.userId,
      ...(opsIds.length > 0 ? { systems: { create: opsIds.map((id) => ({ systemTargetId: id })) } } : {}),
    },
  })
  return { ok: true, taskId: task.id, enabledStages }
}

// Race-safe like the engine's own transitions (createStageRun/advanceFinishedStages): a
// preconditioned updateMany on the non-terminal statuses only, so two concurrent abandons (or an
// abandon racing the engine finishing the task) can't double-apply or clobber a terminal state.
// Cancelling the QUEUED stage run is gated on that same claim (interactive transaction) so we only
// ever cancel a run when we actually won the task's status transition.
export async function abandonTaskCore(id: string): Promise<{ ok: boolean }> {
  return prisma.$transaction(async (tx) => {
    const updated = await tx.pipelineTask.updateMany({
      where: { id, status: { notIn: TERMINAL_TASK_STATUSES } },
      data: { status: "ABANDONED" },
    })
    if (updated.count !== 1) return { ok: false }
    await tx.run.updateMany({
      where: { pipelineTaskId: id, status: "QUEUED" },
      data: { status: "FAILED", endedAt: new Date(), error: "task-abandoned" },
    })
    return { ok: true }
  })
}

export async function retryStageCore(taskId: string, context: string | null): Promise<{ ok: boolean; reason?: string }> {
  const task = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: taskId } })
  if (task.status !== "AWAITING_HUMAN" || !task.currentStage) return { ok: false, reason: "not awaiting" }
  const attempts = (task.stageAttempts as Record<string, number>) ?? {}
  if ((attempts[task.currentStage] ?? 0) >= MAX_STAGE_ATTEMPTS) return { ok: false, reason: "attempt cap reached" }
  const updated = await prisma.pipelineTask.update({
    where: { id: taskId },
    data: { retryContext: context ?? null },
  })
  const ok = await createStageRun(updated, task.currentStage)
  if (ok) {
    await logActivity({ actorType: "USER", action: "pipeline.stage.retried", detail: { taskId, stage: task.currentStage } })
  }
  return { ok }
}

export async function skipStageCore(taskId: string): Promise<void> {
  const task = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: taskId } })
  if (task.status !== "AWAITING_HUMAN" || !task.currentStage) return
  const next = nextEnabledStage(task.enabledStages, task.currentStage)
  const skippedStages = [...task.skippedStages, task.currentStage]
  await logActivity({ actorType: "USER", action: "pipeline.stage.skipped", detail: { taskId, stage: task.currentStage } })
  if (next === null) {
    const note = skippedStagesNote(skippedStages)
    await prisma.pipelineTask.update({
      where: { id: taskId },
      data: { status: "COMPLETED", currentStage: null, findings: note, retryContext: null, skippedStages },
    })
    const { subject, body } = renderNotification({ kind: "task_completed", title: task.title, detail: note, link: taskLink(taskId) })
    await enqueueNotification({ dedupeKey: taskKey(taskId, "COMPLETED"), kind: "task_completed", subject, body, link: taskLink(taskId) })
  } else {
    const updated = await prisma.pipelineTask.update({
      where: { id: taskId },
      data: { findings: null, retryContext: null, skippedStages },
    })
    await createStageRun(updated, next)
  }
}
