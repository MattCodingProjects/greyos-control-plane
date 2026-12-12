import { describe, it, expect, afterAll } from "vitest"
import { prisma } from "@/lib/db"

describe("notification schema", () => {
  it("enforces a unique dedupeKey", async () => {
    const key = `dup-${crypto.randomUUID()}`
    await prisma.notification.create({ data: { dedupeKey: key, kind: "test", subject: "s", body: "b", link: "l" } })
    await expect(
      prisma.notification.create({ data: { dedupeKey: key, kind: "test", subject: "s", body: "b", link: "l" } }),
    ).rejects.toThrow()
    // createMany skipDuplicates makes enqueue idempotent
    const res = await prisma.notification.createMany({
      data: [{ dedupeKey: key, kind: "test", subject: "s", body: "b", link: "l" }],
      skipDuplicates: true,
    })
    expect(res.count).toBe(0)
    expect((await prisma.notification.findUniqueOrThrow({ where: { dedupeKey: key } })).status).toBe("PENDING")
  })

  it("has the seeded NotificationSetting singleton", async () => {
    const s = await prisma.notificationSetting.findUnique({ where: { id: "singleton" } })
    expect(s).not.toBeNull()
    expect(s!.enabled).toBe(false)
    expect(s!.notifyEscalations).toBe(true)
  })
})

afterAll(async () => { await prisma.$disconnect() })
