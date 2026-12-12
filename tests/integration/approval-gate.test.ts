import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { resolveToolPermission } from "@/worker/approval-gate"

let userId: string
let projectId: string

async function makeRun(): Promise<string> {
  const run = await prisma.run.create({
    data: { projectId, task: "gate test", driver: "claude", createdById: userId, status: "RUNNING" },
  })
  return run.id
}

beforeAll(async () => {
  const user = await prisma.user.upsert({
    where: { email: "gate@greyline.local" },
    update: {},
    create: { email: "gate@greyline.local", name: "Gate", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({
    data: { title: "g", definitionOfDone: "d", ownerId: userId },
  })
  const project = await prisma.project.create({
    data: { title: "p", brief: "b", goalId: goal.id, createdById: userId },
  })
  projectId = project.id
})

afterAll(async () => {
  await prisma.$disconnect()
})

describe("resolveToolPermission", () => {
  it("allows a safe tool immediately with no approval row", async () => {
    const runId = await makeRun()
    const decision = await resolveToolPermission(runId, "Read", { file_path: "x" })
    expect(decision).toEqual({ allow: true })
    expect(await prisma.approval.count({ where: { runId } })).toBe(0)
  })

  it("suspends a guarded tool, then resolves allow on approval", async () => {
    const runId = await makeRun()
    const gate = resolveToolPermission(runId, "Bash", { command: "git push" }, { pollMs: 50 })
    // wait for the approval row to appear
    let approval = null
    for (let i = 0; i < 40 && !approval; i++) {
      approval = await prisma.approval.findFirst({ where: { runId, status: "PENDING" } })
      if (!approval) await new Promise((r) => setTimeout(r, 25))
    }
    expect(approval).not.toBeNull()
    // The gate creates the Approval row BEFORE flipping run status — poll for
    // the status too rather than racing it.
    let status = ""
    for (let i = 0; i < 40; i++) {
      status = (await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status
      if (status === "AWAITING_APPROVAL") break
      await new Promise((r) => setTimeout(r, 25))
    }
    expect(status).toBe("AWAITING_APPROVAL")
    await prisma.approval.update({ where: { id: approval!.id }, data: { status: "APPROVED", resolvedById: userId, resolvedAt: new Date() } })
    const decision = await gate
    expect(decision).toEqual({ allow: true })
    expect((await prisma.run.findUniqueOrThrow({ where: { id: runId } })).status).toBe("RUNNING")
  })

  it("resolves deny with reason on denial", async () => {
    const runId = await makeRun()
    const gate = resolveToolPermission(runId, "Bash", { command: "git push" }, { pollMs: 50 })
    let approval = null
    for (let i = 0; i < 40 && !approval; i++) {
      approval = await prisma.approval.findFirst({ where: { runId, status: "PENDING" } })
      if (!approval) await new Promise((r) => setTimeout(r, 25))
    }
    await prisma.approval.update({ where: { id: approval!.id }, data: { status: "DENIED", resolvedById: userId, resolvedAt: new Date(), reason: "not now" } })
    const decision = await gate
    expect(decision).toEqual({ allow: false, reason: "not now" })
  })

  it("reuses an existing PENDING approval without duplicating the audit trail", async () => {
    const runId = await makeRun()
    // Pre-existing outstanding approval (as if created before a worker re-entry).
    await prisma.approval.create({ data: { runId, stepIndex: 0, toolName: "Bash", payload: { command: "git push" } } })
    const gate = resolveToolPermission(runId, "Bash", { command: "git push" }, { pollMs: 50 })
    // give the gate a moment to reuse (not create) the row
    await new Promise((r) => setTimeout(r, 100))
    expect(await prisma.approval.count({ where: { runId } })).toBe(1)
    expect(await prisma.runEvent.count({ where: { runId, type: "approval_requested" } })).toBe(0)
    const existing = await prisma.approval.findFirstOrThrow({ where: { runId } })
    await prisma.approval.update({ where: { id: existing.id }, data: { status: "APPROVED", resolvedById: userId, resolvedAt: new Date() } })
    const decision = await gate
    expect(decision).toEqual({ allow: true })
  })
})
