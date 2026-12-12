import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { claimNextRun, reapStaleRuns } from "@/worker/claim"

let userId: string
let projectId: string

beforeAll(async () => {
  const user = await prisma.user.upsert({
    where: { email: "claim@greyline.local" }, update: {},
    create: { email: "claim@greyline.local", name: "C", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
})
afterAll(async () => { await prisma.$disconnect() })

beforeEach(async () => {
  // Isolate from stray QUEUED claude runs the shared dev DB may hold (e.g. left
  // by the smoke suite) so claimNextRun only sees runs created within a test.
  await prisma.run.updateMany({
    where: { status: "QUEUED", driver: "claude" },
    data: { status: "FAILED", error: "test-isolation" },
  })
})

describe("claimNextRun", () => {
  it("claims a queued claude run and ignores stub runs", async () => {
    await prisma.run.create({ data: { projectId, task: "stub one", driver: "stub", createdById: userId, status: "QUEUED" } })
    const claude = await prisma.run.create({ data: { projectId, task: "claude one", driver: "claude", createdById: userId, status: "QUEUED" } })
    const claimed = await claimNextRun("w1")
    expect(claimed).toBe(claude.id)
    const row = await prisma.run.findUniqueOrThrow({ where: { id: claude.id } })
    expect(row.status).toBe("RUNNING")
    expect(row.workerId).toBe("w1")
  })

  it("two workers never claim the same run", async () => {
    const r = await prisma.run.create({ data: { projectId, task: "race", driver: "claude", createdById: userId, status: "QUEUED" } })
    const [a, b] = await Promise.all([claimNextRun("wa"), claimNextRun("wb")])
    const claimedThis = [a, b].filter((x) => x === r.id)
    expect(claimedThis.length).toBeLessThanOrEqual(1)
  })
})

describe("reapStaleRuns", () => {
  it("fails a RUNNING claude run with a stale heartbeat", async () => {
    const old = new Date(Date.now() - 60_000)
    const r = await prisma.run.create({
      data: { projectId, task: "stale", driver: "claude", createdById: userId, status: "RUNNING", workerId: "dead", workerHeartbeatAt: old },
    })
    const n = await reapStaleRuns(30_000)
    expect(n).toBeGreaterThanOrEqual(1)
    expect((await prisma.run.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("FAILED")
  })

  it("does not reap a run with a fresh heartbeat", async () => {
    const r = await prisma.run.create({
      data: { projectId, task: "fresh", driver: "claude", createdById: userId, status: "AWAITING_APPROVAL", workerId: "live", workerHeartbeatAt: new Date() },
    })
    await reapStaleRuns(30_000)
    expect((await prisma.run.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("AWAITING_APPROVAL")
  })
})
