import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { mkdtempSync, rmSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { execFileSync } from "child_process"
import { prisma } from "@/lib/db"
import { encrypt } from "@/lib/crypto"
import { setClaudeToken } from "@/lib/claude-token"
import { runClaudeSession } from "@/worker/run-claude-session"
import type { AgentSession, AgentRunOptions } from "@/worker/agent"

let userId: string
let projectId: string
let repo: string

// A mixed session: built-in tools follow the AGENT regime (workspace bash runs
// free), greyops tools follow the OPS regime (read auto-runs, write pauses).
// Also leaks the system credential into a tool_result to prove systemSecrets
// joined the redaction list.
class FakeMixedSession implements AgentSession {
  opsToolNames: string[] = []
  bashAllowed: boolean | null = null
  readAllowed: boolean | null = null
  writeAllowed: boolean | null = null
  async run(opts: AgentRunOptions): Promise<void> {
    this.opsToolNames = (opts.opsTools ?? []).map((t) => t.name)
    await opts.onEvent({ kind: "session", sessionId: "fake-mixed-1" })

    const bash = await opts.canUseTool("Bash", { command: "ls -la" })
    this.bashAllowed = bash.allow

    const read = await opts.canUseTool("mcp__greyops__greyos_ping", { message: "hi" })
    this.readAllowed = read.allow
    await opts.onEvent({ kind: "tool_call", tool: "mcp__greyops__greyos_ping", input: { message: "hi" } })
    await opts.onEvent({ kind: "tool_result", tool: "mcp__greyops__greyos_ping", result: "pong: hi" })

    const write = await opts.canUseTool("mcp__greyops__crm_create_ticket", { subject: "x", body: "b" })
    this.writeAllowed = write.allow
    await opts.onEvent({ kind: "tool_call", tool: "mcp__greyops__crm_create_ticket", input: { subject: "x" } })
    await opts.onEvent({
      kind: "tool_result",
      tool: "mcp__greyops__crm_create_ticket",
      result: write.allow ? "created" : "denied — also, cred is fake-mixed-crm-key oops",
    })

    await opts.onEvent({ kind: "tool_result", tool: "Bash", result: "listing ok" })
    await opts.onEvent({ kind: "complete", summary: "mixed run done" })
  }
}

beforeAll(async () => {
  process.env.GREYOS_ENCRYPTION_KEY = process.env.GREYOS_ENCRYPTION_KEY ?? "a".repeat(64)
  await setClaudeToken("sk-fake-mixed")
  const user = await prisma.user.upsert({
    where: { email: "mixed@greyline.local" }, update: {},
    create: { email: "mixed@greyline.local", name: "M", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
  repo = mkdtempSync(join(tmpdir(), "greyos-mixed-repo-"))
  execFileSync("git", ["init", "-b", "main"], { cwd: repo })
  execFileSync("git", ["config", "user.email", "t@t.local"], { cwd: repo })
  execFileSync("git", ["config", "user.name", "t"], { cwd: repo })
  execFileSync("git", ["commit", "--allow-empty", "-m", "init"], { cwd: repo })
})
afterAll(async () => {
  rmSync(repo, { recursive: true, force: true })
  await prisma.$disconnect()
})

async function makeMixedRun(): Promise<string> {
  const repoTarget = await prisma.systemTarget.create({
    data: { name: `repo-${crypto.randomUUID()}`, kind: "repo", repoPath: repo },
  })
  const crmTarget = await prisma.systemTarget.create({
    data: { name: `crm-${crypto.randomUUID()}`, kind: "crm", apiBaseUrl: "http://x", healthPath: "/h" },
  })
  await prisma.credential.create({
    data: { name: `crm-cred-${crypto.randomUUID()}`, systemTargetId: crmTarget.id, encryptedValue: encrypt("fake-mixed-crm-key") },
  })
  const run = await prisma.run.create({
    data: {
      projectId, task: "fix and operate", driver: "claude", mode: "code", createdById: userId,
      status: "RUNNING", systemTargetId: repoTarget.id,
      systems: { create: [{ systemTargetId: crmTarget.id }] },
    },
  })
  return run.id
}

describe("runClaudeSession (mixed code+ops)", () => {
  it("mounts greyops tools next to built-ins; bash runs free, ops read auto-runs, ops write pauses", async () => {
    const id = await makeMixedRun()
    const fake = new FakeMixedSession()
    const denier = (async () => {
      let a = null
      for (let i = 0; i < 100 && !a; i++) {
        a = await prisma.approval.findFirst({ where: { runId: id, status: "PENDING" } })
        if (!a) await new Promise((r) => setTimeout(r, 25))
      }
      await prisma.approval.update({ where: { id: a!.id }, data: { status: "DENIED", resolvedById: userId, resolvedAt: new Date(), reason: "not now" } })
    })()
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id } }), fake)
    await denier

    // Both regimes in one session:
    expect(fake.bashAllowed).toBe(true)          // agent regime — workspace bash free
    expect(fake.readAllowed).toBe(true)          // ops regime — read auto-runs
    expect(fake.writeAllowed).toBe(false)        // ops regime — write paused, denied
    expect(fake.opsToolNames).toContain("crm_create_ticket")

    const run = await prisma.run.findUniqueOrThrow({ where: { id } })
    expect(run.status).toBe("COMPLETED")
    // Worktree still created (code half intact):
    const artifact = await prisma.artifact.findFirst({ where: { runId: id, kind: "branch" } })
    expect(artifact).not.toBeNull()

    // Ops audit carried over to the mixed path:
    const readActivity = await prisma.activityLog.findFirst({
      where: { runId: id, action: "ops.tool.executed" },
    })
    expect(readActivity).not.toBeNull()
    expect(readActivity!.detail).toMatchObject({ tool: "mcp__greyops__greyos_ping", tier: "read", approvedBy: null })
    const deniedActivity = await prisma.activityLog.findFirst({
      where: { runId: id, action: "ops.tool.denied" },
    })
    expect(deniedActivity).not.toBeNull()
    expect(deniedActivity!.detail).toMatchObject({ tool: "mcp__greyops__crm_create_ticket", system: "crm", tier: "write", deniedBy: "mixed@greyline.local" })
    // Built-in tools keep plain tool.executed logging:
    const bashActivity = await prisma.activityLog.findFirst({
      where: { runId: id, action: "tool.executed", detail: { path: ["tool"], equals: "Bash" } },
    })
    expect(bashActivity).not.toBeNull()

    // The system credential joined the redaction list:
    const events = await prisma.runEvent.findMany({ where: { runId: id } })
    for (const e of events) {
      expect(JSON.stringify(e.content)).not.toContain("fake-mixed-crm-key")
    }
  })

  it("a code run with NO system links mounts no greyops server (opsTools undefined)", async () => {
    // Minimal fake: records the mounted surface and completes. It must NOT
    // request any guarded tool — this test has no background approver/denier,
    // so a guarded request would poll the approval row forever.
    class PlainRecordingSession implements AgentSession {
      opsToolNames: string[] | null = null
      async run(opts: AgentRunOptions): Promise<void> {
        this.opsToolNames = (opts.opsTools ?? []).map((t) => t.name)
        await opts.onEvent({ kind: "session", sessionId: "fake-plain-1" })
        await opts.onEvent({ kind: "complete", summary: "plain done" })
      }
    }
    const repoTarget = await prisma.systemTarget.create({
      data: { name: `repo-${crypto.randomUUID()}`, kind: "repo", repoPath: repo },
    })
    const run = await prisma.run.create({
      data: { projectId, task: "plain", driver: "claude", mode: "code", createdById: userId, status: "RUNNING", systemTargetId: repoTarget.id },
    })
    const fake = new PlainRecordingSession()
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id: run.id } }), fake)
    expect(fake.opsToolNames).toEqual([])
  })
})
