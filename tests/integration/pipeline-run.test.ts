import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { mkdtempSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { execFileSync } from "child_process"
import { prisma } from "@/lib/db"
import { setClaudeToken } from "@/lib/claude-token"
import { runClaudeSession } from "@/worker/run-claude-session"
import type { AgentSession, AgentRunOptions } from "@/worker/agent"

let userId: string, projectId: string, targetId: string, agentId: string
const suffix = crypto.randomUUID()

// A fake session that records what it was given and submits a verdict via the tool.
class FakeStageSession implements AgentSession {
  received?: AgentRunOptions
  verdictToSubmit: Record<string, unknown>
  bashDecision: boolean | null = null
  promptReceived = false
  constructor(verdict: Record<string, unknown>) { this.verdictToSubmit = verdict }
  async run(opts: AgentRunOptions): Promise<void> {
    this.promptReceived = true
    this.received = opts
    await opts.onEvent({ kind: "session", sessionId: `fake-${suffix}` })
    const gate = await opts.canUseTool("Bash", { command: "npm test" })
    this.bashDecision = gate.allow
    const verdictTool = opts.pipelineTools?.find((t) => t.name === "submit_verdict")
    if (verdictTool) await verdictTool.handler(this.verdictToSubmit)
    await opts.onEvent({ kind: "complete", summary: "stage done" })
  }
}

beforeAll(async () => {
  process.env.GREYOS_ENCRYPTION_KEY = process.env.GREYOS_ENCRYPTION_KEY ?? "a".repeat(64)
  await setClaudeToken("sk-fake-pipeline-token")
  const user = await prisma.user.upsert({
    where: { email: "prun@greyline.local" }, update: {},
    create: { email: "prun@greyline.local", name: "PRun", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
  // a real throwaway git repo so IMPLEMENT can create a worktree
  const repo = mkdtempSync(join(tmpdir(), "greyos-pipe-"))
  execFileSync("git", ["-C", repo, "init"])
  execFileSync("git", ["-C", repo, "commit", "--allow-empty", "-m", "root"], {
    env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" },
  })
  const target = await prisma.systemTarget.create({
    data: { name: `prun-repo-${suffix}`, kind: "repo", repoPath: repo, deployCommand: "npm run ship" },
  })
  targetId = target.id
  const agent = await prisma.agent.create({
    data: { name: `PRun Agent ${suffix}`, persona: "You are the test persona.", stages: ["IMPLEMENT", "DEPLOY"], model: "haiku" },
  })
  agentId = agent.id
})
afterAll(async () => { await prisma.$disconnect() })

async function makeStageRun(stage: string, opts: { withWorktree?: boolean } = {}) {
  const task = await prisma.pipelineTask.create({
    data: {
      title: "pipeline task title",
      projectId, systemTargetId: targetId, createdById: userId,
      enabledStages: ["IMPLEMENT", "DEPLOY"],
      status: "RUNNING", currentStage: stage,
      ...(opts.withWorktree ? {} : {}),
    },
  })
  const run = await prisma.run.create({
    data: {
      projectId, task: task.title, driver: "claude", mode: "code", createdById: userId,
      status: "RUNNING", pipelineTaskId: task.id, stage, agentId,
    },
  })
  return { task, run }
}

describe("pipeline stage run", () => {
  it("IMPLEMENT: creates the worktree, persists branch/path, composes the prompt, records the verdict", async () => {
    const { task, run } = await makeStageRun("IMPLEMENT")
    const fake = new FakeStageSession({ verdict: "pass", summary: "implemented sk-fake-pipeline-token leak-test" })
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id: run.id } }), fake)
    const t = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: task.id } })
    expect(t.branch).toMatch(/^greyos\/run-/)
    expect(t.worktreePath).toBeTruthy()
    expect(fake.received!.model).toBe("haiku")
    expect(fake.received!.prompt).toContain("You are the test persona.")
    expect(fake.received!.prompt).toContain("pipeline task title")
    expect(fake.received!.prompt).toContain("mcp__pipeline__submit_verdict")
    expect(fake.bashDecision).toBe(true) // npm test auto-runs in non-deploy stages
    const r = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
    expect((r.verdict as { verdict: string }).verdict).toBe("pass")
    // token redacted from the persisted verdict
    expect(JSON.stringify(r.verdict)).not.toContain("sk-fake-pipeline-token")
    // pipeline runs must not flip the project to REVIEW
    const proj = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
    expect(proj.status).not.toBe("REVIEW")
  })

  it("DEPLOY: reuses the worktree, embeds the deploy command, and guards ALL bash", async () => {
    const { task, run } = await makeStageRun("DEPLOY")
    await prisma.pipelineTask.update({
      where: { id: task.id },
      data: { branch: "greyos/run-x", worktreePath: process.cwd() },
    })
    const fake = new FakeStageSession({ verdict: "pass", summary: "deployed" })
    // deny the pending approval that the guarded bash will create, so the test doesn't hang
    const denier = (async () => {
      let a = null
      for (let i = 0; i < 200 && !a; i++) {
        a = await prisma.approval.findFirst({ where: { runId: run.id, status: "PENDING" } })
        if (!a) await new Promise((r) => setTimeout(r, 25))
      }
      await prisma.approval.update({ where: { id: a!.id }, data: { status: "DENIED", resolvedById: userId, resolvedAt: new Date(), reason: "no" } })
    })()
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id: run.id } }), fake)
    await denier
    expect(fake.bashDecision).toBe(false) // npm test was guarded (deploy stage) and denied
    expect(fake.received!.prompt).toContain("npm run ship")
    expect(fake.received!.cwd).toBe(process.cwd())
  })

  it("a stage run against an ABANDONED task fails without ever starting a session", async () => {
    const task = await prisma.pipelineTask.create({
      data: {
        title: "pipeline task title",
        projectId, systemTargetId: targetId, createdById: userId,
        enabledStages: ["IMPLEMENT", "DEPLOY"],
        status: "ABANDONED", currentStage: "IMPLEMENT",
      },
    })
    const run = await prisma.run.create({
      data: {
        projectId, task: task.title, driver: "claude", mode: "code", createdById: userId,
        status: "RUNNING", pipelineTaskId: task.id, stage: "IMPLEMENT", agentId,
      },
    })
    const fake = new FakeStageSession({ verdict: "pass", summary: "x" })
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id: run.id } }), fake)
    const r = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
    expect(r.status).toBe("FAILED")
    expect(r.error).toContain("abandoned")
    expect(fake.promptReceived).toBe(false)
  })

  it("non-IMPLEMENT stage without a worktree fails the run (engine will escalate)", async () => {
    const { run } = await makeStageRun("DEPLOY")
    const fake = new FakeStageSession({ verdict: "pass", summary: "x" })
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id: run.id } }), fake)
    const r = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
    expect(r.status).toBe("FAILED")
    expect(r.error).toContain("worktree")
  })

  it("prior stage verdicts: only PASS summaries are included in prompt", async () => {
    // Set up: create IMPLEMENT with prior runs having different verdicts
    const { task } = await makeStageRun("IMPLEMENT")
    // Prior IMPLEMENT run with escalate verdict (should be excluded from prompt)
    await prisma.run.create({
      data: {
        projectId,
        task: task.title,
        driver: "claude",
        mode: "code",
        createdById: userId,
        status: "COMPLETED",
        pipelineTaskId: task.id,
        stage: "IMPLEMENT",
        agentId,
        verdict: { verdict: "escalate", summary: "ESCALATED-SUMMARY-MARKER" },
      },
    })
    // Prior IMPLEMENT run with pass verdict (should be included)
    await prisma.run.create({
      data: {
        projectId,
        task: task.title,
        driver: "claude",
        mode: "code",
        createdById: userId,
        status: "COMPLETED",
        pipelineTaskId: task.id,
        stage: "IMPLEMENT",
        agentId,
        verdict: { verdict: "pass", summary: "PASS-SUMMARY-MARKER" },
      },
    })
    // Now run DEPLOY stage with same task
    const deployRun = await prisma.run.create({
      data: {
        projectId,
        task: task.title,
        driver: "claude",
        mode: "code",
        createdById: userId,
        status: "RUNNING",
        pipelineTaskId: task.id,
        stage: "DEPLOY",
        agentId,
      },
    })
    // Set up the worktree so DEPLOY can run
    await prisma.pipelineTask.update({
      where: { id: task.id },
      data: { branch: "greyos/run-x", worktreePath: process.cwd() },
    })
    const fake = new FakeStageSession({ verdict: "pass", summary: "deployed" })
    // Deny the bash approval so test doesn't hang
    const denier = (async () => {
      let a = null
      for (let i = 0; i < 200 && !a; i++) {
        a = await prisma.approval.findFirst({ where: { runId: deployRun.id, status: "PENDING" } })
        if (!a) await new Promise((r) => setTimeout(r, 25))
      }
      await prisma.approval.update({ where: { id: a!.id }, data: { status: "DENIED", resolvedById: userId, resolvedAt: new Date(), reason: "no" } })
    })()
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id: deployRun.id } }), fake)
    await denier
    // Verify prompt contains PASS summary but NOT escalate summary
    expect(fake.received!.prompt).toContain("PASS-SUMMARY-MARKER")
    expect(fake.received!.prompt).not.toContain("ESCALATED-SUMMARY-MARKER")
  })

  it("agent-mode autonomy: a formerly-guarded workspace chain auto-runs; git push still suspends for approval", async () => {
    const { run } = await makeStageRun("IMPLEMENT")
    class AutonomyProofSession implements AgentSession {
      chainDecision: boolean | null = null
      pushDecision: boolean | null = null
      async run(opts: AgentRunOptions): Promise<void> {
        await opts.onEvent({ kind: "session", sessionId: `fake-autonomy-${suffix}` })
        // Under strict mode this chain (`cd` + `&&`) would have been guarded;
        // under agent mode it is not a junction, so it must auto-run.
        const chainGate = await opts.canUseTool("Bash", { command: "cd . && npm test" })
        this.chainDecision = chainGate.allow
        // A real outward junction must still suspend for human approval.
        const pushGate = await opts.canUseTool("Bash", { command: "git push origin main" })
        this.pushDecision = pushGate.allow
        const verdictTool = opts.pipelineTools?.find((t) => t.name === "submit_verdict")
        if (verdictTool) await verdictTool.handler({ verdict: "pass", summary: "autonomy proof" })
        await opts.onEvent({ kind: "complete", summary: "stage done" })
      }
    }
    const fake = new AutonomyProofSession()
    // deny the pending approval that the push call will create, so the test doesn't hang
    const denier = (async () => {
      let a = null
      for (let i = 0; i < 200 && !a; i++) {
        a = await prisma.approval.findFirst({ where: { runId: run.id, status: "PENDING" } })
        if (!a) await new Promise((r) => setTimeout(r, 25))
      }
      await prisma.approval.update({ where: { id: a!.id }, data: { status: "DENIED", resolvedById: userId, resolvedAt: new Date(), reason: "no" } })
    })()
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id: run.id } }), fake)
    await denier

    expect(fake.chainDecision).toBe(true) // safe chain auto-ran, no approval needed
    expect(fake.pushDecision).toBe(false) // guarded junction, suspended then denied

    const approvals = await prisma.approval.findMany({ where: { runId: run.id } })
    // exactly one approval row for the whole run: the push. The safe chain call
    // must never have created one.
    expect(approvals).toHaveLength(1)
    expect(approvals[0].toolName).toBe("Bash")
    expect((approvals[0].payload as { command?: string }).command).toBe("git push origin main")
  })
})
