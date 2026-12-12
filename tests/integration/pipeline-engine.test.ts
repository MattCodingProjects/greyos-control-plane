import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { startQueuedTasks, advanceFinishedStages } from "@/worker/pipeline"

let userId: string, projectId: string, targetId: string
const suffix = crypto.randomUUID()

beforeAll(async () => {
  const user = await prisma.user.upsert({
    where: { email: "engine@greyline.local" }, update: {},
    create: { email: "engine@greyline.local", name: "Engine", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
  const target = await prisma.systemTarget.create({
    data: { name: `engine-repo-${suffix}`, kind: "repo", repoPath: "C:/tmp/none" },
  })
  targetId = target.id
  // default agents exist from db:seed (Task 1); tests rely on them
})
afterAll(async () => { await prisma.$disconnect() })

async function makeTask(stages: string[]): Promise<string> {
  const t = await prisma.pipelineTask.create({
    data: { title: `task ${crypto.randomUUID()}`, projectId, systemTargetId: targetId, enabledStages: stages, createdById: userId },
  })
  return t.id
}

describe("pipeline engine", () => {
  it("starts a queued task: creates the IMPLEMENT run and marks RUNNING", async () => {
    const id = await makeTask(["IMPLEMENT", "VERIFY"])
    await startQueuedTasks()
    const task = await prisma.pipelineTask.findUniqueOrThrow({ where: { id }, include: { runs: true } })
    expect(task.status).toBe("RUNNING")
    expect(task.currentStage).toBe("IMPLEMENT")
    expect(task.stageAttempts).toEqual({ IMPLEMENT: 1 })
    expect(task.runs).toHaveLength(1)
    expect(task.runs[0]).toMatchObject({ stage: "IMPLEMENT", driver: "claude", status: "QUEUED" })
    expect(task.runs[0].agentId).not.toBeNull()
  })

  it("advances on a pass verdict and completes after the last stage", async () => {
    const id = await makeTask(["IMPLEMENT", "VERIFY"])
    await startQueuedTasks()
    // simulate an earlier escalation having left human context behind
    await prisma.pipelineTask.update({ where: { id }, data: { findings: "stale findings", retryContext: "stale retry" } })
    // simulate the IMPLEMENT run finishing with a pass verdict
    await prisma.run.updateMany({
      where: { pipelineTaskId: id, stage: "IMPLEMENT" },
      data: { status: "COMPLETED", verdict: { verdict: "pass", summary: "did it" } },
    })
    await advanceFinishedStages()
    let task = await prisma.pipelineTask.findUniqueOrThrow({ where: { id }, include: { runs: true } })
    expect(task.currentStage).toBe("VERIFY")
    expect(task.runs.filter((r) => r.stage === "VERIFY")).toHaveLength(1)
    expect(task.findings).toBeNull()
    expect(task.retryContext).toBeNull()
    await prisma.run.updateMany({
      where: { pipelineTaskId: id, stage: "VERIFY" },
      data: { status: "COMPLETED", verdict: { verdict: "pass", summary: "green" } },
    })
    await advanceFinishedStages()
    const finalTask = await prisma.pipelineTask.findUniqueOrThrow({ where: { id } })
    expect(finalTask.status).toBe("COMPLETED")
    expect(finalTask.findings).toBeNull()
    expect(finalTask.retryContext).toBeNull()
  })

  it("escalates on an escalate verdict, on a missing verdict, and on a FAILED run", async () => {
    for (const finish of [
      { status: "COMPLETED", verdict: { verdict: "escalate", summary: "s", findings: "too complex" } },
      { status: "COMPLETED", verdict: undefined },
      { status: "FAILED", error: "boom", verdict: undefined },
    ] as const) {
      const id = await makeTask(["IMPLEMENT"])
      await startQueuedTasks()
      await prisma.run.updateMany({
        where: { pipelineTaskId: id, stage: "IMPLEMENT" },
        data: { status: finish.status, ...("error" in finish ? { error: finish.error } : {}), ...(finish.verdict ? { verdict: finish.verdict } : {}) },
      })
      await advanceFinishedStages()
      const task = await prisma.pipelineTask.findUniqueOrThrow({ where: { id } })
      expect(task.status).toBe("AWAITING_HUMAN")
      expect(task.findings).toBeTruthy()
    }
  })

  it("fails the task when no enabled agent covers a stage", async () => {
    // disable all PUSH agents for the duration of this test
    await prisma.agent.updateMany({ where: { stages: { has: "PUSH" } }, data: { enabled: false } })
    try {
      const id = await makeTask(["PUSH"])
      await startQueuedTasks()
      const task = await prisma.pipelineTask.findUniqueOrThrow({ where: { id } })
      expect(task.status).toBe("FAILED")
      expect(task.findings).toContain("no-agent")
    } finally {
      await prisma.agent.updateMany({ where: { stages: { has: "PUSH" } }, data: { enabled: true } })
    }
  })

  it("createStageRun refuses when the task status changed underneath (CAS)", async () => {
    const id = await makeTask(["IMPLEMENT"])
    const stale = await prisma.pipelineTask.findUniqueOrThrow({ where: { id } })
    // someone else abandons the task after our snapshot
    await prisma.pipelineTask.update({ where: { id }, data: { status: "ABANDONED" } })
    const { createStageRun } = await import("@/worker/pipeline")
    const started = await createStageRun(stale, "IMPLEMENT")
    expect(started).toBe(false)
    const after = await prisma.pipelineTask.findUniqueOrThrow({ where: { id }, include: { runs: true } })
    expect(after.status).toBe("ABANDONED")
    expect(after.runs).toHaveLength(0)
  })
})
