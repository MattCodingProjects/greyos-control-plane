import { prisma } from "@/lib/db"
import { logActivity } from "@/lib/activity"
import { nextEnabledStage } from "./pipeline-stages"
import type { PipelineTask, Prisma } from "@prisma/client"
import { escalateKey, taskKey } from "@/lib/notify/keys"
import { skippedStagesNote } from "@/lib/humanize"
import { taskLink } from "@/lib/notify/links"
import { renderNotification } from "@/lib/notify/render"
import { enqueueNotification } from "@/lib/notify/outbox"

type Verdict = { verdict?: string; summary?: string; findings?: string }

export async function agentForStage(stage: string) {
  return prisma.agent.findFirst({
    where: { enabled: true, stages: { has: stage } },
    orderBy: { createdAt: "asc" },
    select: { id: true, persona: true, model: true, name: true },
  })
}

export async function createStageRun(task: PipelineTask, stage: string, clearContext = false): Promise<boolean> {
  const attempts = (task.stageAttempts as Record<string, number>) ?? {}
  const attempt = (attempts[stage] ?? 0) + 1
  const created = await prisma.$transaction(async (tx) => {
    // Optimistic claim (same pattern as claim.ts): only the process that wins
    // the status CAS creates the stage run.
    const claimed = await tx.pipelineTask.updateMany({
      where: { id: task.id, status: task.status, updatedAt: task.updatedAt },
      data: {
        status: "RUNNING",
        currentStage: stage,
        stageAttempts: { ...attempts, [stage]: attempt } as Prisma.InputJsonValue,
        // Only pass-advance progression clears the human-authored retry context; retryStageCore
        // relies on createStageRun NOT clearing it (it just set retryContext moments earlier).
        ...(clearContext ? { findings: null, retryContext: null } : {}),
      },
    })
    if (claimed.count !== 1) return null
    // Re-validate the agent INSIDE the claim so a concurrent disable can't
    // produce a stage run pointing at a disabled agent (fail-closed).
    const agent = await tx.agent.findFirst({
      where: { enabled: true, stages: { has: stage } },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true },
    })
    if (!agent) {
      await tx.pipelineTask.update({
        where: { id: task.id },
        data: { status: "FAILED", findings: `no-agent: no enabled agent for stage ${stage}` },
      })
      return { failed: true as const, agentName: null }
    }
    // Mixed code+ops: every stage run inherits the task's live-system links —
    // loadOpsToolset answers "which systems" by RunSystem rows on the run itself.
    const systemLinks = await tx.pipelineTaskSystem.findMany({ where: { taskId: task.id } })
    await tx.run.create({
      data: {
        projectId: task.projectId,
        task: task.title,
        driver: "claude",
        mode: "code",
        createdById: task.createdById,
        pipelineTaskId: task.id,
        stage,
        agentId: agent.id,
        ...(systemLinks.length > 0
          ? { systems: { create: systemLinks.map((l) => ({ systemTargetId: l.systemTargetId })) } }
          : {}),
      },
    })
    return { failed: false as const, agentName: agent.name }
  })
  if (created === null) return false // lost the race — another process advanced this task
  if (created.failed) {
    await logActivity({ actorType: "SYSTEM", action: "pipeline.task.failed", detail: { taskId: task.id, stage, reason: "no-agent" } })
    const detail = `no-agent: no enabled agent for stage ${stage}`
    const { subject, body } = renderNotification({ kind: "task_failed", title: task.title, detail, link: taskLink(task.id) })
    await enqueueNotification({ dedupeKey: taskKey(task.id, "FAILED"), kind: "task_failed", subject, body, link: taskLink(task.id) })
    return false
  }
  await logActivity({ actorType: "SYSTEM", action: "pipeline.stage.started", detail: { taskId: task.id, stage, agent: created.agentName, attempt } })
  return true
}

export async function startQueuedTasks(): Promise<void> {
  const queued = await prisma.pipelineTask.findMany({ where: { status: "QUEUED" } })
  for (const task of queued) {
    const first = nextEnabledStage(task.enabledStages, null)
    if (!first) {
      const advanced = await prisma.pipelineTask.updateMany({
        where: { id: task.id, status: "QUEUED" },
        data: { status: "FAILED", findings: "no stages enabled" },
      })
      if (advanced.count === 1) {
        const { subject, body } = renderNotification({ kind: "task_failed", title: task.title, detail: "no stages enabled", link: taskLink(task.id) })
        await enqueueNotification({ dedupeKey: taskKey(task.id, "FAILED"), kind: "task_failed", subject, body, link: taskLink(task.id) })
      }
      continue
    }
    await createStageRun(task, first)
  }
}

export async function advanceFinishedStages(): Promise<void> {
  const running = await prisma.pipelineTask.findMany({ where: { status: "RUNNING", currentStage: { not: null } } })
  for (const task of running) {
    const run = await prisma.run.findFirst({
      where: { pipelineTaskId: task.id, stage: task.currentStage! },
      orderBy: { createdAt: "desc" },
    })
    if (!run || (run.status !== "COMPLETED" && run.status !== "FAILED")) continue

    const verdict = (run.verdict ?? null) as Verdict | null
    const passed = run.status === "COMPLETED" && verdict?.verdict === "pass"
    if (passed) {
      const next = nextEnabledStage(task.enabledStages, task.currentStage)
      if (next === null) {
        // A completion after human-skipped stages is not a clean one — carry the warning.
        const note = skippedStagesNote(task.skippedStages)
        const advanced = await prisma.pipelineTask.updateMany({
          where: { id: task.id, status: "RUNNING", currentStage: task.currentStage },
          data: { status: "COMPLETED", currentStage: null, findings: note, retryContext: null },
        })
        if (advanced.count === 1) {
          await logActivity({ actorType: "SYSTEM", action: "pipeline.task.completed", detail: { taskId: task.id } })
          const { subject, body } = renderNotification({ kind: "task_completed", title: task.title, detail: note, link: taskLink(task.id) })
          await enqueueNotification({ dedupeKey: taskKey(task.id, "COMPLETED"), kind: "task_completed", subject, body, link: taskLink(task.id) })
        }
      } else {
        await createStageRun(task, next, true)
      }
    } else {
      // Fail-closed: escalate verdicts, missing verdicts, and failed runs all pause for the human.
      const findings =
        verdict?.findings ?? verdict?.summary ?? run.error ?? "stage ended without a verdict"
      const advanced = await prisma.pipelineTask.updateMany({
        where: { id: task.id, status: "RUNNING", currentStage: task.currentStage },
        data: { status: "AWAITING_HUMAN", findings },
      })
      if (advanced.count === 1) {
        await logActivity({ actorType: "SYSTEM", action: "pipeline.task.escalated", detail: { taskId: task.id, stage: task.currentStage } })
        const { subject, body } = renderNotification({ kind: "escalation", taskTitle: task.title, stage: task.currentStage, findings, link: taskLink(task.id) })
        await enqueueNotification({ dedupeKey: escalateKey(task.id, run.id), kind: "escalation", subject, body, link: taskLink(task.id) })
      }
    }
  }
}
