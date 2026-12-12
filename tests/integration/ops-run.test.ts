import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { setClaudeToken } from "@/lib/claude-token"
import { runClaudeSession } from "@/worker/run-claude-session"
import type { AgentSession, AgentRunOptions } from "@/worker/agent"

let userId: string
let projectId: string

// Drives the gate directly: a safe ops read (auto-allowed) then a guarded ops
// write (suspends). Records the guarded decision. Never invokes a real handler.
class FakeOpsSession implements AgentSession {
  guardedAllowed: boolean | null = null
  builtinDenied: boolean | null = null
  async run(opts: AgentRunOptions): Promise<void> {
    await opts.onEvent({ kind: "session", sessionId: "fake-ops-1" })
    const read = await opts.canUseTool("mcp__greyops__greyos_ping", { message: "hi" })
    if (!read.allow) throw new Error("ping should be safe")
    await opts.onEvent({ kind: "tool_call", tool: "mcp__greyops__greyos_ping", input: { message: "hi" } })
    await opts.onEvent({ kind: "tool_result", tool: "mcp__greyops__greyos_ping", result: "pong: hi" })
    const write = await opts.canUseTool("mcp__greyops__crm_create_ticket", {
      subject: "x",
      body: "leaked sk-fake-ops-token here",
    })
    this.guardedAllowed = write.allow
    await opts.onEvent({ kind: "tool_call", tool: "mcp__greyops__crm_create_ticket", input: { subject: "x" } })
    await opts.onEvent({
      kind: "tool_result",
      tool: "mcp__greyops__crm_create_ticket",
      result: write.allow ? "ticket created" : "reason" in write ? write.reason : "denied",
    })
    const builtin = await opts.canUseTool("Bash", { command: "ls" })
    this.builtinDenied = !builtin.allow
    await opts.onEvent({ kind: "complete", summary: write.allow ? "did the write" : "write denied; stopped" })
  }
}

beforeAll(async () => {
  process.env.GREYOS_ENCRYPTION_KEY = process.env.GREYOS_ENCRYPTION_KEY ?? "a".repeat(64)
  await setClaudeToken("sk-fake-ops-token")
  const user = await prisma.user.upsert({
    where: { email: "ops@greyline.local" }, update: {},
    create: { email: "ops@greyline.local", name: "Ops", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
})
afterAll(async () => { await prisma.$disconnect() })

async function makeOpsRun(): Promise<string> {
  const run = await prisma.run.create({
    data: { projectId, task: "operate", driver: "claude", mode: "ops", createdById: userId, status: "RUNNING" },
  })
  return run.id
}

describe("runClaudeSession (ops mode)", () => {
  it("auto-allows a safe ops read and suspends a guarded ops write; deny adapts to completion", async () => {
    const id = await makeOpsRun()
    const fake = new FakeOpsSession()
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
    expect(fake.guardedAllowed).toBe(false)
    expect(fake.builtinDenied).toBe(true)
    const run = await prisma.run.findUniqueOrThrow({ where: { id } })
    expect(run.status).toBe("COMPLETED")
    expect(run.claudeSessionId).toBe("fake-ops-1")
    const events = await prisma.runEvent.findMany({ where: { runId: id } })
    expect(events.some((e) => e.type === "approval_requested")).toBe(true)
    expect(events.some((e) => e.type === "tool_result")).toBe(true)

    // §redaction: the token used by the session must not appear in any
    // persisted payload — approval rows, approval_requested events, tool_call events.
    const approvals = await prisma.approval.findMany({ where: { runId: id } })
    for (const a of approvals) {
      expect(JSON.stringify(a.payload)).not.toContain("sk-fake-ops-token")
      expect(JSON.stringify(a.payload)).toContain("[redacted]")
    }
    const persisted = await prisma.runEvent.findMany({ where: { runId: id } })
    for (const e of persisted) {
      expect(JSON.stringify(e.content)).not.toContain("sk-fake-ops-token")
    }

    const readActivity = await prisma.activityLog.findFirst({
      where: { runId: id, action: "ops.tool.executed" },
      orderBy: { createdAt: "asc" },
    })
    expect(readActivity).not.toBeNull()
    expect(readActivity!.detail).toMatchObject({ tool: "mcp__greyops__greyos_ping", tier: "read", approvedBy: null })

    const deniedActivity = await prisma.activityLog.findFirst({
      where: { runId: id, action: "ops.tool.denied" },
    })
    expect(deniedActivity).not.toBeNull()
    expect(deniedActivity!.detail).toMatchObject({
      tool: "mcp__greyops__crm_create_ticket",
      system: "crm",
      tier: "write",
      deniedBy: "ops@greyline.local",
    })

    const falseExecuted = await prisma.activityLog.findFirst({
      where: { runId: id, action: "ops.tool.executed", detail: { path: ["tier"], equals: "write" } },
    })
    expect(falseExecuted).toBeNull()
  })

  it("attributes an approved ops write to the approver in the activity detail", async () => {
    const id = await makeOpsRun()
    const fake = new FakeOpsSession()
    const approver = (async () => {
      let a = null
      for (let i = 0; i < 100 && !a; i++) {
        a = await prisma.approval.findFirst({ where: { runId: id, status: "PENDING" } })
        if (!a) await new Promise((r) => setTimeout(r, 25))
      }
      await prisma.approval.update({ where: { id: a!.id }, data: { status: "APPROVED", resolvedById: userId, resolvedAt: new Date() } })
    })()
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id } }), fake)
    await approver
    expect(fake.guardedAllowed).toBe(true)
    const writeActivity = await prisma.activityLog.findFirst({
      where: { runId: id, action: "ops.tool.executed", detail: { path: ["tier"], equals: "write" } },
    })
    expect(writeActivity).not.toBeNull()
    expect(writeActivity!.detail).toMatchObject({
      tool: "mcp__greyops__crm_create_ticket",
      system: "crm",
      tier: "write",
      approvedBy: "ops@greyline.local",
    })
  })
})
