import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { materializeDueSchedules } from "@/worker/scheduler"

let userId: string
let projectId: string
let systemTargetId: string

async function makeSchedule(overrides: Record<string, unknown> = {}) {
  return prisma.schedule.create({
    data: {
      name: "S", projectId, task: "digest", createdById: userId,
      cadence: "daily", hour: 9, minute: 0, readOnly: true,
      nextRunAt: new Date(2026, 6, 14, 9, 0, 0), // due at/after the test's `now`
      systems: { create: [{ systemTargetId }] },
      ...overrides,
    },
  })
}

beforeAll(async () => {
  const user = await prisma.user.upsert({
    where: { email: "scheduler@greyline.local" }, update: {},
    create: { email: "scheduler@greyline.local", name: "Sch", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
  const t = await prisma.systemTarget.create({ data: { name: `crm-sch-${Date.now()}`, kind: "crm", apiBaseUrl: "http://x", healthPath: "/h" } })
  systemTargetId = t.id
})
afterAll(async () => { await prisma.$disconnect() })

describe("materializeDueSchedules", () => {
  it("materializes a due schedule into a QUEUED ops run and advances nextRunAt", async () => {
    const s = await makeSchedule()
    const now = new Date(2026, 6, 14, 9, 30, 0)
    const created = await materializeDueSchedules(now)
    expect(created).toBeGreaterThanOrEqual(1)
    const run = await prisma.run.findFirstOrThrow({ where: { scheduleId: s.id } })
    expect(run.status).toBe("QUEUED")
    expect(run.driver).toBe("claude")
    expect(run.mode).toBe("ops")
    expect(run.readOnly).toBe(true)
    expect(run.createdById).toBe(userId)
    const links = await prisma.runSystem.findMany({ where: { runId: run.id } })
    expect(links.map((l) => l.systemTargetId)).toEqual([systemTargetId])
    const after = await prisma.schedule.findUniqueOrThrow({ where: { id: s.id } })
    expect(after.nextRunAt).toEqual(new Date(2026, 6, 15, 9, 0, 0, 0)) // advanced past now
    expect(after.lastRunAt).not.toBeNull()
  })

  it("skips a schedule that already has a non-terminal run (no stacking)", async () => {
    const s = await makeSchedule({ nextRunAt: new Date(2026, 6, 14, 9, 0, 0) })
    await prisma.run.create({
      data: { projectId, task: "x", driver: "claude", mode: "ops", createdById: userId, scheduleId: s.id, status: "RUNNING" },
    })
    const now = new Date(2026, 6, 14, 9, 30, 0)
    await materializeDueSchedules(now)
    const queued = await prisma.run.count({ where: { scheduleId: s.id, status: "QUEUED" } })
    expect(queued).toBe(0) // no new QUEUED run stacked on top of the RUNNING one
    const after = await prisma.schedule.findUniqueOrThrow({ where: { id: s.id } })
    expect(after.nextRunAt).toEqual(new Date(2026, 6, 15, 9, 0, 0, 0)) // still advances
  })

  it("ignores disabled schedules", async () => {
    const s = await makeSchedule({ enabled: false, nextRunAt: new Date(2026, 6, 14, 9, 0, 0) })
    await materializeDueSchedules(new Date(2026, 6, 14, 9, 30, 0))
    expect(await prisma.run.count({ where: { scheduleId: s.id } })).toBe(0)
  })

  it("ignores schedules not yet due", async () => {
    const s = await makeSchedule({ nextRunAt: new Date(2026, 6, 14, 23, 0, 0) })
    await materializeDueSchedules(new Date(2026, 6, 14, 9, 30, 0))
    expect(await prisma.run.count({ where: { scheduleId: s.id } })).toBe(0)
  })
})
