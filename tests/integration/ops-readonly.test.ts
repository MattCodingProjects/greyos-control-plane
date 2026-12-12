import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { setClaudeToken } from "@/lib/claude-token"
import { runClaudeSession } from "@/worker/run-claude-session"
import type { AgentSession, AgentRunOptions } from "@/worker/agent"
import { encrypt } from "@/lib/crypto"

let userId: string
let projectId: string
let systemTargetId: string

// Attempts one write; records the decision; then completes.
class WriteAttemptSession implements AgentSession {
  writeAllowed: boolean | null = null
  writeReason = ""
  async run(opts: AgentRunOptions): Promise<void> {
    await opts.onEvent({ kind: "session", sessionId: "ro-1" })
    const w = await opts.canUseTool("mcp__greyops__crm_create_ticket", { subject: "x", body: "y" })
    this.writeAllowed = w.allow
    if (!w.allow) this.writeReason = w.reason
    await opts.onEvent({ kind: "complete", summary: "done" })
  }
}

beforeAll(async () => {
  process.env.GREYOS_ENCRYPTION_KEY = process.env.GREYOS_ENCRYPTION_KEY ?? "a".repeat(64)
  await setClaudeToken("sk-fake-ro-token")
  const user = await prisma.user.upsert({
    where: { email: "ro@greyline.local" }, update: {},
    create: { email: "ro@greyline.local", name: "RO", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
  const t = await prisma.systemTarget.create({ data: { name: `crm-ro-${Date.now()}`, kind: "crm", apiBaseUrl: "http://x", healthPath: "/h" } })
  systemTargetId = t.id
  // adapterForKind requires a credential for non-"self" kinds (pre-existing,
  // unrelated to read-only enforcement) — without one, runOpsSession fails
  // before canUseTool is ever invoked.
  await prisma.credential.create({
    data: { name: `crm-ro-cred-${Date.now()}`, systemTargetId, encryptedValue: encrypt("fake-crm-key") },
  })
})
afterAll(async () => { await prisma.$disconnect() })

async function makeReadOnlyOpsRun(): Promise<string> {
  const run = await prisma.run.create({
    data: {
      projectId, task: "operate", driver: "claude", mode: "ops", createdById: userId, status: "RUNNING", readOnly: true,
      systems: { create: [{ systemTargetId }] },
    },
  })
  return run.id
}

describe("read-only ops run", () => {
  it("hard-denies a write with no approval row and still completes", async () => {
    const id = await makeReadOnlyOpsRun()
    const fake = new WriteAttemptSession()
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id } }), fake)
    expect(fake.writeAllowed).toBe(false)
    expect(fake.writeReason).toMatch(/read-only/)
    expect(await prisma.approval.count({ where: { runId: id } })).toBe(0) // never paused
    const run = await prisma.run.findUniqueOrThrow({ where: { id } })
    expect(run.status).toBe("COMPLETED")
  })
})
