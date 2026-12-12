import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"

let userId: string
let projectId: string
let systemTargetId: string

beforeAll(async () => {
  const user = await prisma.user.upsert({
    where: { email: "sched-schema@greyline.local" }, update: {},
    create: { email: "sched-schema@greyline.local", name: "Sched", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
  const t = await prisma.systemTarget.create({
    data: { name: `crm-schema-${Date.now()}`, kind: "crm", apiBaseUrl: "http://x", healthPath: "/h" },
  })
  systemTargetId = t.id
})
afterAll(async () => { await prisma.$disconnect() })

describe("Schedule schema", () => {
  it("creates a Schedule with a system link and defaults", async () => {
    const s = await prisma.schedule.create({
      data: {
        name: "Morning digest", projectId, task: "summarize", createdById: userId,
        cadence: "daily", hour: 9, minute: 0, nextRunAt: new Date(),
        systems: { create: [{ systemTargetId }] },
      },
      include: { systems: true },
    })
    expect(s.readOnly).toBe(true)     // safe default
    expect(s.enabled).toBe(true)
    expect(s.systems).toHaveLength(1)
  })

  it("creates a Run carrying scheduleId and readOnly", async () => {
    const s = await prisma.schedule.create({
      data: { name: "s2", projectId, task: "t", createdById: userId, cadence: "hourly", nextRunAt: new Date() },
    })
    const run = await prisma.run.create({
      data: { projectId, task: "t", driver: "claude", mode: "ops", createdById: userId, scheduleId: s.id, readOnly: true },
    })
    expect(run.scheduleId).toBe(s.id)
    expect(run.readOnly).toBe(true)
    // default on a normal run
    const manual = await prisma.run.create({ data: { projectId, task: "m", createdById: userId } })
    expect(manual.readOnly).toBe(false)
    expect(manual.scheduleId).toBeNull()
  })
})
