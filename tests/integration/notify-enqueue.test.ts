import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { mkdtempSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { execFileSync } from "child_process"
import { prisma } from "@/lib/db"
import { setClaudeToken } from "@/lib/claude-token"
import { runClaudeSession } from "@/worker/run-claude-session"
import { startQueuedTasks, advanceFinishedStages } from "@/worker/pipeline"
import { resolveToolPermission } from "@/worker/approval-gate"
import type { AgentSession, AgentRunOptions } from "@/worker/agent"

let userId: string, projectId: string, targetId: string, agentId: string
const suffix = crypto.randomUUID()

// A fake session that records what it was given and submits a verdict via the tool.
class FakeStageSession implements AgentSession {
  verdictToSubmit: Record<string, unknown>
  constructor(verdict: Record<string, unknown>) { this.verdictToSubmit = verdict }
  async run(opts: AgentRunOptions): Promise<void> {
    await opts.onEvent({ kind: "session", sessionId: `fake-${suffix}` })
    const verdictTool = opts.pipelineTools?.find((t) => t.name === "submit_verdict")
    if (verdictTool) await verdictTool.handler(this.verdictToSubmit)
    await opts.onEvent({ kind: "complete", summary: "stage done" })
  }
}

// Plain (non-pipeline) code run session: completes immediately.
class FakePlainSession implements AgentSession {
  async run(opts: AgentRunOptions): Promise<void> {
    await opts.onEvent({ kind: "session", sessionId: `fake-plain-${suffix}` })
    await opts.onEvent({ kind: "complete", summary: "done" })
  }
}

beforeAll(async () => {
  process.env.GREYOS_ENCRYPTION_KEY = process.env.GREYOS_ENCRYPTION_KEY ?? "a".repeat(64)
  await setClaudeToken("sk-fake-notify-token")
  const user = await prisma.user.upsert({
    where: { email: "notify@greyline.local" }, update: {},
    create: { email: "notify@greyline.local", name: "Notify", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
  const repo = mkdtempSync(join(tmpdir(), "greyos-notify-"))
  execFileSync("git", ["-C", repo, "init"])
  execFileSync("git", ["-C", repo, "commit", "--allow-empty", "-m", "root"], {
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
  })
  const target = await prisma.systemTarget.create({
    data: { name: `notify-repo-${suffix}`, kind: "repo", repoPath: repo, deployCommand: "npm run ship" },
  })
  targetId = target.id
  const agent = await prisma.agent.create({
    data: { name: `Notify Agent ${suffix}`, persona: "You are the test persona.", stages: ["IMPLEMENT"], model: "haiku" },
  })
  agentId = agent.id
})
afterAll(async () => { await prisma.$disconnect() })

describe("notification outbox wiring", () => {
  it("an escalating pipeline task enqueues exactly one escalation notification; a repeat pass does not duplicate it", async () => {
    const task = await prisma.pipelineTask.create({
      data: {
        title: `escalate task ${suffix}`,
        projectId, systemTargetId: targetId, createdById: userId,
        enabledStages: ["IMPLEMENT"],
      },
    })
    await startQueuedTasks()
    const stageRun = await prisma.run.findFirstOrThrow({ where: { pipelineTaskId: task.id, stage: "IMPLEMENT" } })
    await prisma.run.update({
      where: { id: stageRun.id },
      data: { status: "COMPLETED", verdict: { verdict: "escalate", summary: "s", findings: "needs a human" } },
    })
    await advanceFinishedStages()
    const dedupeKey = `escalate:${task.id}:${stageRun.id}`
    const rows = await prisma.notification.findMany({ where: { dedupeKey } })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: "escalation", status: "PENDING" })

    // A second advance pass over the same (already AWAITING_HUMAN) task must not duplicate.
    await advanceFinishedStages()
    const rows2 = await prisma.notification.findMany({ where: { dedupeKey } })
    expect(rows2).toHaveLength(1)
  })

  it("a guarded approval in a run enqueues exactly one approval notification", async () => {
    const run = await prisma.run.create({
      data: { projectId, task: "approval-notify task", driver: "claude", createdById: userId, status: "RUNNING" },
    })
    const gate = resolveToolPermission(run.id, "Bash", { command: "git push" }, { pollMs: 50 })
    let approval = null
    for (let i = 0; i < 40 && !approval; i++) {
      approval = await prisma.approval.findFirst({ where: { runId: run.id, status: "PENDING" } })
      if (!approval) await new Promise((r) => setTimeout(r, 25))
    }
    expect(approval).not.toBeNull()
    const dedupeKey = `approval:${approval!.id}`
    // poll briefly for the async enqueue to land
    let rows: unknown[] = []
    for (let i = 0; i < 40; i++) {
      rows = await prisma.notification.findMany({ where: { dedupeKey } })
      if (rows.length > 0) break
      await new Promise((r) => setTimeout(r, 25))
    }
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: "approval", status: "PENDING" })
    await prisma.approval.update({ where: { id: approval!.id }, data: { status: "APPROVED", resolvedById: userId, resolvedAt: new Date() } })
    await gate
  })

  it("a plain code run completing enqueues a run_completed row; a pipeline stage run completing does not", async () => {
    const target = await prisma.systemTarget.create({
      data: { name: `notify-plain-repo-${crypto.randomUUID()}`, kind: "repo", repoPath: process.cwd() },
    })
    const plainRun = await prisma.run.create({
      data: { projectId, task: "plain run completes", driver: "claude", createdById: userId, status: "RUNNING", systemTargetId: target.id },
    })
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id: plainRun.id } }), new FakePlainSession())
    const plainKey = `run:${plainRun.id}:COMPLETED`
    const plainRows = await prisma.notification.findMany({ where: { dedupeKey: plainKey } })
    expect(plainRows).toHaveLength(1)
    expect(plainRows[0]).toMatchObject({ kind: "run_completed", status: "PENDING" })

    // Pipeline stage run: completing must NOT create a run_completed row.
    const task = await prisma.pipelineTask.create({
      data: {
        title: "stage no run-level notif",
        projectId, systemTargetId: targetId, createdById: userId,
        enabledStages: ["IMPLEMENT"], status: "RUNNING", currentStage: "IMPLEMENT",
      },
    })
    const stageRun = await prisma.run.create({
      data: {
        projectId, task: task.title, driver: "claude", mode: "code", createdById: userId,
        status: "RUNNING", pipelineTaskId: task.id, stage: "IMPLEMENT", agentId,
      },
    })
    await runClaudeSession(
      await prisma.run.findUniqueOrThrow({ where: { id: stageRun.id } }),
      new FakeStageSession({ verdict: "pass", summary: "implemented" }),
    )
    const stageKey = `run:${stageRun.id}:COMPLETED`
    const stageRows = await prisma.notification.findMany({ where: { dedupeKey: stageKey } })
    expect(stageRows).toHaveLength(0)
  })
})

describe("notification outbox: task terminal states", () => {
  it("a QUEUED task with no enabled stages fails and enqueues exactly one task_failed notification", async () => {
    const task = await prisma.pipelineTask.create({
      data: {
        title: `no-stages task ${suffix}`,
        projectId, systemTargetId: targetId, createdById: userId,
        enabledStages: [],
      },
    })
    await startQueuedTasks()
    const after = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: task.id } })
    expect(after.status).toBe("FAILED")
    expect(after.findings).toBe("no stages enabled")

    const dedupeKey = `task:${task.id}:FAILED`
    const rows = await prisma.notification.findMany({ where: { dedupeKey } })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: "task_failed", status: "PENDING" })

    // A repeat pass over the (already FAILED) task must not duplicate.
    await startQueuedTasks()
    const rows2 = await prisma.notification.findMany({ where: { dedupeKey } })
    expect(rows2).toHaveLength(1)
  })

  it("a pipeline task reaching COMPLETED enqueues exactly one task_completed notification", async () => {
    const task = await prisma.pipelineTask.create({
      data: {
        title: `completes task ${suffix}`,
        projectId, systemTargetId: targetId, createdById: userId,
        enabledStages: ["IMPLEMENT"],
      },
    })
    await startQueuedTasks()
    const stageRun = await prisma.run.findFirstOrThrow({ where: { pipelineTaskId: task.id, stage: "IMPLEMENT" } })
    await prisma.run.update({
      where: { id: stageRun.id },
      data: { status: "COMPLETED", verdict: { verdict: "pass", summary: "did it" } },
    })
    await advanceFinishedStages()
    const after = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: task.id } })
    expect(after.status).toBe("COMPLETED")

    const dedupeKey = `task:${task.id}:COMPLETED`
    const rows = await prisma.notification.findMany({ where: { dedupeKey } })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: "task_completed", status: "PENDING" })
  })

  it("a stage-driven no-agent failure enqueues exactly one task_failed notification", async () => {
    // Temporarily strip PUSH coverage so createStageRun's fail-closed no-agent
    // path fires (this drives task FAILED via a stage, not the no-stages branch).
    await prisma.agent.updateMany({ where: { stages: { has: "PUSH" } }, data: { enabled: false } })
    try {
      const task = await prisma.pipelineTask.create({
        data: {
          title: `no-agent task ${suffix}`,
          projectId, systemTargetId: targetId, createdById: userId,
          enabledStages: ["PUSH"],
        },
      })
      await startQueuedTasks()
      const after = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: task.id } })
      expect(after.status).toBe("FAILED")
      expect(after.findings).toContain("no-agent")

      const dedupeKey = `task:${task.id}:FAILED`
      const rows = await prisma.notification.findMany({ where: { dedupeKey } })
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ kind: "task_failed", status: "PENDING" })
    } finally {
      await prisma.agent.updateMany({ where: { stages: { has: "PUSH" } }, data: { enabled: true } })
    }
  })
})
