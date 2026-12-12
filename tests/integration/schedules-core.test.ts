import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { createScheduleCore, toggleScheduleCore, deleteScheduleCore } from "@/app/actions/schedules-core"

let userId: string
let projectId: string
let systemTargetId: string

beforeAll(async () => {
  const user = await prisma.user.upsert({
    where: { email: "sched-core@greyline.local" }, update: {},
    create: { email: "sched-core@greyline.local", name: "SC", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
  const t = await prisma.systemTarget.create({ data: { name: `crm-core-${Date.now()}`, kind: "crm", apiBaseUrl: "http://x", healthPath: "/h" } })
  systemTargetId = t.id
})
afterAll(async () => { await prisma.$disconnect() })

describe("schedules-core DB behavior", () => {
  it("creates a schedule with computed nextRunAt and a system link", async () => {
    const now = new Date(2026, 6, 14, 8, 0, 0)
    const res = await createScheduleCore(
      { name: "D", projectId, task: "t", readOnly: true, systemTargetIds: [systemTargetId], cadence: "daily", hour: 9, minute: 0, weekday: null },
      userId, now,
    )
    expect(res.ok).toBe(true)
    const s = await prisma.schedule.findUniqueOrThrow({ where: { id: res.id! }, include: { systems: true } })
    expect(s.systems).toHaveLength(1)
    expect(s.nextRunAt).toEqual(new Date(2026, 6, 14, 9, 0, 0, 0))
  })

  it("toggle off leaves nextRunAt; toggle on recomputes it", async () => {
    const now = new Date(2026, 6, 14, 8, 0, 0)
    const res = await createScheduleCore(
      { name: "D2", projectId, task: "t", readOnly: false, systemTargetIds: [systemTargetId], cadence: "daily", hour: 9, minute: 0, weekday: null },
      userId, now,
    )
    await toggleScheduleCore(res.id!, false, now)
    expect((await prisma.schedule.findUniqueOrThrow({ where: { id: res.id! } })).enabled).toBe(false)
    const later = new Date(2026, 6, 20, 12, 0, 0)
    await toggleScheduleCore(res.id!, true, later)
    const s = await prisma.schedule.findUniqueOrThrow({ where: { id: res.id! } })
    expect(s.enabled).toBe(true)
    expect(s.nextRunAt).toEqual(new Date(2026, 6, 21, 9, 0, 0, 0)) // next 09:00 after 07-20 12:00
  })

  it("delete removes the schedule and cascades its systems", async () => {
    const now = new Date(2026, 6, 14, 8, 0, 0)
    const res = await createScheduleCore(
      { name: "D3", projectId, task: "t", readOnly: true, systemTargetIds: [systemTargetId], cadence: "hourly", hour: 0, minute: 0, weekday: null },
      userId, now,
    )
    await deleteScheduleCore(res.id!)
    expect(await prisma.schedule.findUnique({ where: { id: res.id! } })).toBeNull()
    expect(await prisma.scheduleSystem.count({ where: { scheduleId: res.id! } })).toBe(0)
  })
})
