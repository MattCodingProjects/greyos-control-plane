import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { setClaudeToken } from "@/lib/claude-token"
import { runClaudeSession } from "@/worker/run-claude-session"
import type { AgentSession, AgentRunOptions } from "@/worker/agent"
import { encrypt } from "@/lib/crypto"

let userId: string
let projectId: string
let systemTargetId: string
let scheduleId: string

// Attempts a write; if the gate aborts the run (timeout), the real SDK would stop
// without a completion — model that by returning early when the controller aborts.
class TimeoutWriteSession implements AgentSession {
  async run(opts: AgentRunOptions): Promise<void> {
    await opts.onEvent({ kind: "session", sessionId: "to-1" })
    await opts.canUseTool("mcp__greyops__crm_create_ticket", { subject: "x", body: "y" })
    if (opts.abortController?.signal.aborted) return // SDK torn down on abort
    await opts.onEvent({ kind: "complete", summary: "done" })
  }
}

beforeAll(async () => {
  process.env.GREYOS_ENCRYPTION_KEY = process.env.GREYOS_ENCRYPTION_KEY ?? "a".repeat(64)
  process.env.GREYOS_APPROVAL_TIMEOUT_MS = "300" // 0.3s so the test is fast
  await setClaudeToken("sk-fake-to-token")
  const user = await prisma.user.upsert({
    where: { email: "to@greyline.local" }, update: {},
    create: { email: "to@greyline.local", name: "TO", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
  const t = await prisma.systemTarget.create({ data: { name: `crm-to-${Date.now()}`, kind: "crm", apiBaseUrl: "http://x", healthPath: "/h" } })
  systemTargetId = t.id
  // adapterForKind requires a credential for non-"self" kinds (pre-existing,
  // unrelated to the approval-timeout behavior under test) — without one,
  // runOpsSession fails before canUseTool is ever invoked. Same pattern as
  // tests/integration/ops-readonly.test.ts.
  await prisma.credential.create({
    data: { name: `crm-to-cred-${Date.now()}`, systemTargetId, encryptedValue: encrypt("fake-crm-key") },
  })
  const s = await prisma.schedule.create({
    data: { name: "sch", projectId, task: "t", createdById: userId, cadence: "hourly", nextRunAt: new Date(), readOnly: false },
  })
  scheduleId = s.id
})
afterAll(async () => { await prisma.$disconnect() })

describe("unattended approval timeout", () => {
  it("fails a scheduled write-capable run whose approval is never resolved", async () => {
    const run = await prisma.run.create({
      data: {
        projectId, task: "operate", driver: "claude", mode: "ops", createdById: userId, status: "RUNNING",
        readOnly: false, scheduleId, systems: { create: [{ systemTargetId }] },
      },
    })
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id: run.id } }), new TimeoutWriteSession())
    const after = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
    expect(after.status).toBe("FAILED")
    expect(after.error).toBe("approval-timeout")
    const approval = await prisma.approval.findFirstOrThrow({ where: { runId: run.id } })
    expect(approval.status).toBe("DENIED")
    expect(approval.reason).toBe("approval-timeout")
  })

  it("does NOT time out a manual (unattended=false) run — the gate waits for a human", async () => {
    const run = await prisma.run.create({
      data: {
        projectId, task: "operate", driver: "claude", mode: "ops", createdById: userId, status: "RUNNING",
        readOnly: false, systems: { create: [{ systemTargetId }] }, // no scheduleId → attended
      },
    })
    // Approve out-of-band AFTER the scheduled deadline would have fired, proving
    // the attended run kept waiting instead of auto-cancelling.
    const approver = (async () => {
      let a = null
      for (let i = 0; i < 200 && !a; i++) {
        a = await prisma.approval.findFirst({ where: { runId: run.id, status: "PENDING" } })
        if (!a) await new Promise((r) => setTimeout(r, 25))
      }
      await new Promise((r) => setTimeout(r, 400)) // past the 300ms deadline
      await prisma.approval.update({ where: { id: a!.id }, data: { status: "APPROVED", resolvedById: userId, resolvedAt: new Date() } })
    })()
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id: run.id } }), new TimeoutWriteSession())
    await approver
    const after = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
    expect(after.status).toBe("COMPLETED") // waited for approval, then completed
    expect(after.error).toBeNull()
  })
})
