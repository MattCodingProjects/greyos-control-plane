import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { setClaudeToken } from "@/lib/claude-token"
import { runClaudeSession } from "@/worker/run-claude-session"
import type { AgentSession, AgentRunOptions } from "@/worker/agent"
import { runKey } from "@/lib/notify/keys"
import { encrypt } from "@/lib/crypto"

let userId: string
let projectId: string
let systemTargetId: string
let scheduleId: string

// Minimal successful session: emits session then complete. No tool calls needed
// (read-only run, no writes), so the gate is never engaged.
class QuietCompleteSession implements AgentSession {
  async run(opts: AgentRunOptions): Promise<void> {
    await opts.onEvent({ kind: "session", sessionId: "ss-1" })
    await opts.onEvent({ kind: "complete", summary: "nothing to do" })
  }
}

beforeAll(async () => {
  process.env.GREYOS_ENCRYPTION_KEY = process.env.GREYOS_ENCRYPTION_KEY ?? "a".repeat(64)
  await setClaudeToken("sk-fake-ss-token")
  const user = await prisma.user.upsert({
    where: { email: "ss@greyline.local" }, update: {},
    create: { email: "ss@greyline.local", name: "SS", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
  const t = await prisma.systemTarget.create({ data: { name: `crm-ss-${Date.now()}`, kind: "crm", apiBaseUrl: "http://x", healthPath: "/h" } })
  systemTargetId = t.id
  // adapterForKind requires a credential for non-"self" kinds — without one,
  // runOpsSession fails before session.run() is reached. Same fixture pattern as
  // approval-timeout.test.ts / ops-readonly.test.ts.
  await prisma.credential.create({
    data: { name: `crm-ss-cred-${Date.now()}`, systemTargetId, encryptedValue: encrypt("fake-crm-key") },
  })
  const s = await prisma.schedule.create({
    data: { name: "sch", projectId, task: "t", createdById: userId, cadence: "hourly", nextRunAt: new Date(), readOnly: true },
  })
  scheduleId = s.id
})
afterAll(async () => { await prisma.$disconnect() })

describe("scheduled run success ergonomics", () => {
  it("stays quiet on success: COMPLETED + audit log, but no project REVIEW flip and no completion email", async () => {
    const projectBefore = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
    const initialStatus = projectBefore.status
    expect(initialStatus).not.toBe("REVIEW") // sanity: fixture starts pre-REVIEW

    const run = await prisma.run.create({
      data: {
        projectId, task: "operate", driver: "claude", mode: "ops", createdById: userId, status: "RUNNING",
        readOnly: true, scheduleId, systems: { create: [{ systemTargetId }] },
      },
    })
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id: run.id } }), new QuietCompleteSession())

    const after = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
    expect(after.status).toBe("COMPLETED")

    // audit trail still recorded
    const completedLog = await prisma.activityLog.findFirst({ where: { runId: run.id, action: "run.completed" } })
    expect(completedLog).not.toBeNull()

    // project NOT flipped to REVIEW
    const projectAfter = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
    expect(projectAfter.status).toBe(initialStatus)
    expect(projectAfter.status).not.toBe("REVIEW")

    // no completion notification enqueued
    const notif = await prisma.notification.findFirst({ where: { dedupeKey: runKey(run.id, "COMPLETED") } })
    expect(notif).toBeNull()
  })

  it("a MANUAL ops run (no scheduleId) DOES flip the project to REVIEW and enqueues the completion email", async () => {
    const run = await prisma.run.create({
      data: {
        projectId, task: "operate", driver: "claude", mode: "ops", createdById: userId, status: "RUNNING",
        readOnly: true, systems: { create: [{ systemTargetId }] }, // no scheduleId → manual
      },
    })
    await runClaudeSession(await prisma.run.findUniqueOrThrow({ where: { id: run.id } }), new QuietCompleteSession())

    const after = await prisma.run.findUniqueOrThrow({ where: { id: run.id } })
    expect(after.status).toBe("COMPLETED")

    const projectAfter = await prisma.project.findUniqueOrThrow({ where: { id: projectId } })
    expect(projectAfter.status).toBe("REVIEW") // manual path flips REVIEW

    const notif = await prisma.notification.findFirst({ where: { dedupeKey: runKey(run.id, "COMPLETED") } })
    expect(notif).not.toBeNull()
  })
})
