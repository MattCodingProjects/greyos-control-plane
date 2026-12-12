import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { mkdtempSync, rmSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { execFileSync } from "child_process"
import { prisma } from "@/lib/db"
import { encrypt } from "@/lib/crypto"
import { setClaudeToken } from "@/lib/claude-token"
import { runClaudeSession } from "@/worker/run-claude-session"
import { createPipelineTaskCore } from "@/app/actions/pipeline-core"
import { createStageRun } from "@/worker/pipeline"
import type { AgentSession, AgentRunOptions } from "@/worker/agent"

let userId: string
let projectId: string
let repoTargetId: string
let crmTargetId: string
let repo: string

beforeAll(async () => {
  process.env.GREYOS_ENCRYPTION_KEY = process.env.GREYOS_ENCRYPTION_KEY ?? "a".repeat(64)
  await setClaudeToken("sk-fake-pmix")
  const user = await prisma.user.upsert({
    where: { email: "pmix@greyline.local" }, update: {},
    create: { email: "pmix@greyline.local", name: "P", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
  repo = mkdtempSync(join(tmpdir(), "greyos-pmix-repo-"))
  execFileSync("git", ["init", "-b", "main"], { cwd: repo })
  execFileSync("git", ["config", "user.email", "t@t.local"], { cwd: repo })
  execFileSync("git", ["config", "user.name", "t"], { cwd: repo })
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], { cwd: repo })
  const repoTarget = await prisma.systemTarget.create({
    data: { name: `repo-pmix-${crypto.randomUUID()}`, kind: "repo", repoPath: repo },
  })
  repoTargetId = repoTarget.id
  const crmTarget = await prisma.systemTarget.create({
    data: { name: `crm-pmix-${crypto.randomUUID()}`, kind: "crm", apiBaseUrl: "http://x", healthPath: "/h" },
  })
  crmTargetId = crmTarget.id
  await prisma.credential.create({
    data: { name: `crm-pmix-cred-${crypto.randomUUID()}`, systemTargetId: crmTargetId, encryptedValue: encrypt("fake-pmix-key") },
  })
})
afterAll(async () => {
  rmSync(repo, { recursive: true, force: true })
  await prisma.$disconnect()
})

describe("pipeline tasks with live-system access", () => {
  it("createPipelineTaskCore persists PipelineTaskSystem links", async () => {
    const res = await createPipelineTaskCore({
      title: "mixed pipeline", projectId, systemTargetId: repoTargetId,
      requestedStages: ["IMPLEMENT"], userId, opsSystemTargetIds: [crmTargetId],
    })
    expect(res.ok).toBe(true)
    const links = await prisma.pipelineTaskSystem.findMany({ where: { taskId: res.taskId! } })
    expect(links.map((l) => l.systemTargetId)).toEqual([crmTargetId])
  })

  it("createStageRun copies the task's systems into the stage run's RunSystem rows", async () => {
    const res = await createPipelineTaskCore({
      title: "mixed pipeline 2", projectId, systemTargetId: repoTargetId,
      requestedStages: ["IMPLEMENT"], userId, opsSystemTargetIds: [crmTargetId],
    })
    const task = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: res.taskId! } })
    const ok = await createStageRun(task, "IMPLEMENT")
    expect(ok).toBe(true)
    const stageRun = await prisma.run.findFirstOrThrow({ where: { pipelineTaskId: task.id, stage: "IMPLEMENT" } })
    const runLinks = await prisma.runSystem.findMany({ where: { runId: stageRun.id } })
    expect(runLinks.map((l) => l.systemTargetId)).toEqual([crmTargetId])
  })

  it("a task with no ops systems creates stage runs with no RunSystem rows", async () => {
    const res = await createPipelineTaskCore({
      title: "plain pipeline", projectId, systemTargetId: repoTargetId,
      requestedStages: ["IMPLEMENT"], userId,
    })
    const task = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: res.taskId! } })
    const ok = await createStageRun(task, "IMPLEMENT")
    expect(ok).toBe(true)
    const stageRun = await prisma.run.findFirstOrThrow({ where: { pipelineTaskId: task.id, stage: "IMPLEMENT" } })
    expect(await prisma.runSystem.count({ where: { runId: stageRun.id } })).toBe(0)
  })
})

// Records the mounted tool surfaces; runs no tools. Verdict tool must coexist
// with the greyops tools (two SDK MCP servers on one session).
class RecordingStageSession implements AgentSession {
  opsToolNames: string[] = []
  pipelineToolNames: string[] = []
  greyopsWriteAllowed: boolean | null = null
  async run(opts: AgentRunOptions): Promise<void> {
    this.opsToolNames = (opts.opsTools ?? []).map((t) => t.name)
    this.pipelineToolNames = (opts.pipelineTools ?? []).map((t) => t.name)
    await opts.onEvent({ kind: "session", sessionId: "fake-stage-mixed" })
    const write = await opts.canUseTool("mcp__greyops__crm_create_ticket", { subject: "x", body: "b" })
    this.greyopsWriteAllowed = write.allow
    await opts.onEvent({ kind: "complete", summary: "stage done" })
  }
}

describe("runPipelineStage with live-system access", () => {
  it("mounts greyops tools next to pipelineTools; ops writes still pause", async () => {
    const res = await createPipelineTaskCore({
      title: "stage mixed", projectId, systemTargetId: repoTargetId,
      requestedStages: ["IMPLEMENT"], userId, opsSystemTargetIds: [crmTargetId],
    })
    const task = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: res.taskId! } })
    expect(await createStageRun(task, "IMPLEMENT")).toBe(true)
    const stageRun = await prisma.run.findFirstOrThrow({ where: { pipelineTaskId: task.id, stage: "IMPLEMENT" } })
    await prisma.run.update({ where: { id: stageRun.id }, data: { status: "RUNNING" } })

    const fake = new RecordingStageSession()
    const denier = (async () => {
      let a = null
      for (let i = 0; i < 100 && !a; i++) {
        a = await prisma.approval.findFirst({ where: { runId: stageRun.id, status: "PENDING" } })
        if (!a) await new Promise((r) => setTimeout(r, 25))
      }
      await prisma.approval.update({ where: { id: a!.id }, data: { status: "DENIED", resolvedById: userId, resolvedAt: new Date(), reason: "no" } })
    })()
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id: stageRun.id } }), fake)
    await denier

    expect(fake.opsToolNames).toContain("crm_create_ticket")
    expect(fake.pipelineToolNames).toContain("submit_verdict")
    expect(fake.greyopsWriteAllowed).toBe(false)
  })
})
