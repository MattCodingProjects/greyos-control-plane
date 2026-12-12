import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { deleteAgentGuarded, createAgentCore } from "@/app/actions/agents-core"
import { buildEnabledStages, retryStageCore, skipStageCore, createPipelineTaskCore, abandonTaskCore } from "@/app/actions/pipeline-core"

let userId: string, projectId: string, targetId: string, targetNoDeployId: string
const suffix = crypto.randomUUID()

beforeAll(async () => {
  const user = await prisma.user.upsert({
    where: { email: "pact@greyline.local" }, update: {},
    create: { email: "pact@greyline.local", name: "PAct", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
  targetId = (await prisma.systemTarget.create({ data: { name: `pact-a-${suffix}`, kind: "repo", repoPath: "C:/x", deployCommand: "run it" } })).id
  targetNoDeployId = (await prisma.systemTarget.create({ data: { name: `pact-b-${suffix}`, kind: "repo", repoPath: "C:/x" } })).id
})
afterAll(async () => { await prisma.$disconnect() })

describe("buildEnabledStages", () => {
  it("forces IMPLEMENT, drops DEPLOY without a deploy command, orders canonically", async () => {
    expect(await buildEnabledStages(["VERIFY", "DEPLOY"], targetNoDeployId)).toEqual(["IMPLEMENT", "VERIFY"])
    expect(await buildEnabledStages(["DEPLOY", "PUSH"], targetId)).toEqual(["IMPLEMENT", "PUSH", "DEPLOY"])
  })
})

describe("deleteAgentGuarded", () => {
  it("blocks deleting the only enabled agent for a stage a live task needs", async () => {
    const lone = await prisma.agent.create({
      data: { name: `Lone ${suffix}`, persona: "x", stages: ["VERIFY"], model: "sonnet" },
    })
    // make it the only enabled VERIFY agent
    await prisma.agent.updateMany({ where: { stages: { has: "VERIFY" }, id: { not: lone.id } }, data: { enabled: false } })
    try {
      await prisma.pipelineTask.create({
        data: { title: "t", projectId, systemTargetId: targetId, enabledStages: ["IMPLEMENT", "VERIFY"], createdById: userId },
      })
      const res = await deleteAgentGuarded(lone.id)
      expect(res.deleted).toBe(false)
      expect(await prisma.agent.findUnique({ where: { id: lone.id } })).not.toBeNull()
    } finally {
      await prisma.agent.updateMany({ where: { stages: { has: "VERIFY" } }, data: { enabled: true } })
      await prisma.agent.delete({ where: { id: lone.id } }).catch(() => {})
    }
  })
})

describe("deleteAgentGuarded - disabled agent", () => {
  it("allows deleting a disabled agent even if it's the sole record for a stage a live task needs", async () => {
    const lone = await prisma.agent.create({
      data: { name: `LoneDisabled ${suffix}`, persona: "x", stages: ["VERIFY"], model: "sonnet", enabled: false },
    })
    await prisma.agent.updateMany({ where: { stages: { has: "VERIFY" }, id: { not: lone.id } }, data: { enabled: false } })
    try {
      await prisma.pipelineTask.create({
        data: { title: "t", projectId, systemTargetId: targetId, enabledStages: ["IMPLEMENT", "VERIFY"], createdById: userId },
      })
      const res = await deleteAgentGuarded(lone.id)
      expect(res.deleted).toBe(true)
      expect(await prisma.agent.findUnique({ where: { id: lone.id } })).toBeNull()
    } finally {
      await prisma.agent.updateMany({ where: { stages: { has: "VERIFY" } }, data: { enabled: true } })
    }
  })
})

describe("createAgentCore", () => {
  it("rejects an empty name", async () => {
    const res = await createAgentCore({ name: "", persona: "p", stages: ["VERIFY"], model: "sonnet" })
    expect(res.ok).toBe(false)
  })
  it("rejects a duplicate name, leaving only one row", async () => {
    const name = `Dup ${suffix}`
    const first = await createAgentCore({ name, persona: "p", stages: ["VERIFY"], model: "sonnet" })
    expect(first.ok).toBe(true)
    const second = await createAgentCore({ name, persona: "p", stages: ["VERIFY"], model: "sonnet" })
    expect(second.ok).toBe(false)
    expect(await prisma.agent.findMany({ where: { name } })).toHaveLength(1)
  })
})

describe("abandonTaskCore", () => {
  it("refuses on an already-ABANDONED task", async () => {
    const t = await prisma.pipelineTask.create({
      data: { title: "t", projectId, systemTargetId: targetId, createdById: userId, enabledStages: ["IMPLEMENT"], status: "ABANDONED" },
    })
    const res = await abandonTaskCore(t.id)
    expect(res.ok).toBe(false)
    expect((await prisma.pipelineTask.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("ABANDONED")
  })
  it("abandons an AWAITING_HUMAN task", async () => {
    const t = await prisma.pipelineTask.create({
      data: { title: "t", projectId, systemTargetId: targetId, createdById: userId, enabledStages: ["IMPLEMENT"], status: "AWAITING_HUMAN" },
    })
    const res = await abandonTaskCore(t.id)
    expect(res.ok).toBe(true)
    expect((await prisma.pipelineTask.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("ABANDONED")
  })
  it("abandoning an AWAITING_HUMAN task with a QUEUED stage run marks that run FAILED with task-abandoned", async () => {
    const t = await prisma.pipelineTask.create({
      data: { title: "t", projectId, systemTargetId: targetId, createdById: userId, enabledStages: ["IMPLEMENT"], status: "AWAITING_HUMAN", currentStage: "IMPLEMENT" },
    })
    const run = await prisma.run.create({
      data: {
        projectId, task: t.title, driver: "claude", mode: "code", createdById: userId,
        status: "QUEUED", pipelineTaskId: t.id, stage: "IMPLEMENT",
      },
    })
    const res = await abandonTaskCore(t.id)
    expect(res.ok).toBe(true)
    expect((await prisma.pipelineTask.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("ABANDONED")
    const after = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
    expect(after.status).toBe("FAILED")
    expect(after.error).toBe("task-abandoned")
    expect(after.endedAt).not.toBeNull()
  })
})

describe("createPipelineTaskCore", () => {
  it("creates a task with canonical enabled stages", async () => {
    const res = await createPipelineTaskCore({
      title: "  New Task  ",
      projectId,
      systemTargetId: targetNoDeployId,
      requestedStages: ["DEPLOY", "VERIFY"],
      userId,
    })
    expect(res.ok).toBe(true)
    expect(res.taskId).toBeTruthy()
    const task = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: res.taskId! } })
    expect(task.enabledStages).toEqual(["IMPLEMENT", "VERIFY"])
    expect(task.title).toBe("New Task")
  })
})

describe("retry / skip", () => {
  async function escalatedTask(attempts: number) {
    return prisma.pipelineTask.create({
      data: {
        title: "t", projectId, systemTargetId: targetId, createdById: userId,
        enabledStages: ["IMPLEMENT", "VERIFY"], status: "AWAITING_HUMAN", currentStage: "VERIFY",
        findings: "old findings", stageAttempts: { IMPLEMENT: 1, VERIFY: attempts },
        worktreePath: "C:/x", branch: "b",
      },
    })
  }
  it("retry re-queues the stage and increments attempts", async () => {
    const t = await escalatedTask(1)
    const res = await retryStageCore(t.id, "try harder")
    expect(res.ok).toBe(true)
    const after = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: t.id }, include: { runs: true } })
    expect(after.status).toBe("RUNNING")
    expect((after.stageAttempts as Record<string, number>).VERIFY).toBe(2)
    expect(after.runs.filter((r) => r.stage === "VERIFY")).toHaveLength(1)
  })
  it("retry with context stores it in retryContext and leaves findings unchanged", async () => {
    const t = await escalatedTask(1)
    const res = await retryStageCore(t.id, "try harder")
    expect(res.ok).toBe(true)
    const after = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: t.id } })
    expect(after.retryContext).toBe("try harder")
    expect(after.findings).toBe("old findings")
  })
  it("retry refuses at the 3-attempt cap", async () => {
    const t = await escalatedTask(3)
    const res = await retryStageCore(t.id, null)
    expect(res.ok).toBe(false)
    expect((await prisma.pipelineTask.findUniqueOrThrow({ where: { id: t.id } })).status).toBe("AWAITING_HUMAN")
  })
  it("skip advances past the current stage (to COMPLETED when last)", async () => {
    const t = await escalatedTask(1)
    await skipStageCore(t.id)
    const after = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: t.id } })
    expect(after.status).toBe("COMPLETED")
  })
  it("skip records the skipped stage and completes with a warning, not a clean COMPLETED", async () => {
    const t = await escalatedTask(1)
    await skipStageCore(t.id)
    const after = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: t.id } })
    expect(after.skippedStages).toEqual(["VERIFY"])
    expect(after.findings).toMatch(/VERIFY/)
    expect(after.findings).toMatch(/skipped/i)
  })
  it("skip-to-completion enqueues a task_completed notification carrying the warning", async () => {
    const t = await escalatedTask(1)
    await skipStageCore(t.id)
    const note = await prisma.notification.findFirst({
      where: { dedupeKey: `task:${t.id}:COMPLETED` },
    })
    expect(note).not.toBeNull()
    expect(note!.body).toMatch(/VERIFY/)
  })
})
