import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { mkdtempSync, rmSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { execFileSync } from "child_process"
import { prisma } from "@/lib/db"
import { setClaudeToken } from "@/lib/claude-token"
import { runClaudeSession } from "@/worker/run-claude-session"
import type { AgentSession, AgentRunOptions } from "@/worker/agent"

let userId: string
let projectId: string
let repo: string

// Emits: a message, a SAFE tool, a GUARDED bash tool (respecting canUseTool),
// then completes. Records the guarded decision.
class FakeAgentSession implements AgentSession {
  guardedAllowed: boolean | null = null
  async run(opts: AgentRunOptions): Promise<void> {
    await opts.onEvent({ kind: "session", sessionId: "fake-session-1" })
    await opts.onEvent({ kind: "message", text: `working on: ${opts.prompt}` })
    await opts.onEvent({ kind: "tool_call", tool: "Read", input: { file_path: "README.md" } })
    const decision = await opts.canUseTool("Bash", { command: "git push origin main" })
    this.guardedAllowed = decision.allow
    if (decision.allow) {
      await opts.onEvent({ kind: "tool_result", tool: "Bash", result: "pushed" })
      await opts.onEvent({ kind: "complete", summary: "done, pushed" })
    } else {
      await opts.onEvent({ kind: "message", text: `push denied (${(decision as { reason: string }).reason}); leaving branch for review` })
      await opts.onEvent({ kind: "complete", summary: "done, left on branch" })
    }
  }
}

// Emits a session id, then a tool_result whose output contains the raw
// Claude OAuth token (simulating a command that leaked a secret into its
// output), then completes. Used to prove redaction happens before the
// RunEvent is persisted.
class SecretLeakingAgentSession implements AgentSession {
  constructor(private readonly leakedSecret: string) {}
  async run(opts: AgentRunOptions): Promise<void> {
    await opts.onEvent({ kind: "session", sessionId: "fake-session-leak" })
    await opts.onEvent({
      kind: "tool_result",
      tool: "Bash",
      result: `token is ${this.leakedSecret} — do not print this`,
    })
    await opts.onEvent({ kind: "complete", summary: "done" })
  }
}

beforeAll(async () => {
  process.env.GREYOS_ENCRYPTION_KEY = process.env.GREYOS_ENCRYPTION_KEY ?? "a".repeat(64)
  await setClaudeToken("sk-fake")
  const user = await prisma.user.upsert({
    where: { email: "session@greyline.local" }, update: {},
    create: { email: "session@greyline.local", name: "S", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
  repo = mkdtempSync(join(tmpdir(), "greyos-sess-repo-"))
  execFileSync("git", ["init", "-b", "main"], { cwd: repo })
  execFileSync("git", ["config", "user.email", "t@t.local"], { cwd: repo })
  execFileSync("git", ["config", "user.name", "t"], { cwd: repo })
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], { cwd: repo })
})

afterAll(async () => {
  rmSync(repo, { recursive: true, force: true })
  await prisma.$disconnect()
})

async function makeRun(): Promise<{ id: string; targetId: string }> {
  const target = await prisma.systemTarget.create({
    data: { name: `repo-${crypto.randomUUID()}`, kind: "repo", repoPath: repo },
  })
  const run = await prisma.run.create({
    data: { projectId, task: "do the thing", driver: "claude", createdById: userId, status: "RUNNING", systemTargetId: target.id },
  })
  return { id: run.id, targetId: target.id }
}

describe("runClaudeSession", () => {
  it("streams events, persists the session id, and gates the guarded push (deny path)", async () => {
    const { id } = await makeRun()
    const fake = new FakeAgentSession()
    // Deny in the background once the approval appears.
    const denier = (async () => {
      let a = null
      for (let i = 0; i < 100 && !a; i++) {
        a = await prisma.approval.findFirst({ where: { runId: id, status: "PENDING" } })
        if (!a) await new Promise((r) => setTimeout(r, 25))
      }
      await prisma.approval.update({ where: { id: a!.id }, data: { status: "DENIED", resolvedById: userId, resolvedAt: new Date(), reason: "hold" } })
    })()
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id } }), fake)
    await denier
    expect(fake.guardedAllowed).toBe(false)
    const run = await prisma.run.findUniqueOrThrow({ where: { id } })
    expect(run.status).toBe("COMPLETED")
    expect(run.claudeSessionId).toBe("fake-session-1")
    const artifact = await prisma.artifact.findFirst({ where: { runId: id, kind: "branch" } })
    expect(artifact).not.toBeNull()
    expect(artifact!.label).toContain("greyos/run-")
    const events = await prisma.runEvent.findMany({ where: { runId: id }, orderBy: { seq: "asc" } })
    expect(events.some((e) => e.type === "approval_requested")).toBe(true)
    expect(events.some((e) => e.type === "message")).toBe(true)
  })

  it("fails with claude-auth when the token is missing", async () => {
    await prisma.credential.deleteMany({ where: { name: "claude-oauth" } })
    const { id } = await makeRun()
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id } }), new FakeAgentSession())
    const run = await prisma.run.findUniqueOrThrow({ where: { id } })
    expect(run.status).toBe("FAILED")
    expect(run.error).toContain("claude-auth")
    await setClaudeToken("sk-fake") // restore for other tests
  })

  it("redacts the Claude OAuth token from persisted RunEvent content", async () => {
    const secretToken = "sk-fake-token-1234"
    await setClaudeToken(secretToken)
    const { id } = await makeRun()
    await runClaudeSession(
      await prisma.run.findUniqueOrThrow({ where: { id } }),
      new SecretLeakingAgentSession(secretToken),
    )
    const run = await prisma.run.findUniqueOrThrow({ where: { id } })
    expect(run.status).toBe("COMPLETED")
    const events = await prisma.runEvent.findMany({ where: { runId: id }, orderBy: { seq: "asc" } })
    const toolResultEvent = events.find((e) => e.type === "tool_result")
    expect(toolResultEvent).toBeDefined()
    const content = toolResultEvent!.content as { result?: string }
    expect(content.result).not.toContain(secretToken)
    expect(content.result).toContain("[redacted]")
    await setClaudeToken("sk-fake") // restore for other tests
  })
})
