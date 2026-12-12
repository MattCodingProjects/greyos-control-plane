import { describe, it, expect, beforeEach, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { drainNotifications } from "@/worker/notifier"
import { FakeChannel } from "@/lib/notify/fake-channel"
import type { NotificationChannel, NotificationMessage } from "@/lib/notify/channel"

async function setSetting(patch: Record<string, unknown>) {
  await prisma.notificationSetting.upsert({ where: { id: "singleton" }, update: patch, create: { id: "singleton", ...patch } })
}
async function enqueue(kind: string, key: string) {
  return prisma.notification.create({ data: { dedupeKey: key, kind, subject: "s", body: "b", link: "http://x/y" } })
}

// Delays before resolving so two concurrent drains can race on the same row.
class SlowChannel implements NotificationChannel {
  sent: NotificationMessage[] = []
  constructor(private delayMs: number) {}
  async send(msg: NotificationMessage): Promise<void> {
    await new Promise((r) => setTimeout(r, this.delayMs))
    this.sent.push(msg)
  }
}

beforeEach(async () => {
  await prisma.notification.deleteMany({})
  await setSetting({ enabled: true, recipientEmail: "matt@x", notifyEscalations: true, notifyApprovals: true, notifyFailures: true, notifyCompletions: true })
})
afterAll(async () => {
  // NotificationSetting is a singleton row, not reset by the per-test beforeEach
  // (which only clears Notification rows). Restore the seeded defaults so other
  // test files (e.g. notification-schema.test.ts) don't see this suite's mutations.
  await setSetting({ enabled: false, recipientEmail: null, notifyEscalations: true, notifyApprovals: true, notifyFailures: true, notifyCompletions: true })
  await prisma.$disconnect()
})

describe("drainNotifications", () => {
  it("sends pending rows once and marks them SENT", async () => {
    await enqueue("escalation", `k-${crypto.randomUUID()}`)
    const ch = new FakeChannel()
    await drainNotifications(ch)
    expect(ch.sent).toHaveLength(1)
    expect(ch.sent[0].to).toBe("matt@x")
    await drainNotifications(ch) // second pass: nothing left
    expect(ch.sent).toHaveLength(1)
    const rows = await prisma.notification.findMany({})
    expect(rows.every((r) => r.status === "SENT")).toBe(true)
  })
  it("no-ops when disabled or no recipient (rows stay PENDING)", async () => {
    await enqueue("escalation", `k-${crypto.randomUUID()}`)
    await setSetting({ enabled: false })
    const ch = new FakeChannel()
    await drainNotifications(ch)
    expect(ch.sent).toHaveLength(0)
    expect((await prisma.notification.findFirst({}))!.status).toBe("PENDING")
  })
  it("mutes a toggled-off kind (marks SENT, does not send)", async () => {
    await enqueue("task_completed", `k-${crypto.randomUUID()}`)
    await setSetting({ notifyCompletions: false })
    const ch = new FakeChannel()
    await drainNotifications(ch)
    expect(ch.sent).toHaveLength(0)
    const row = await prisma.notification.findFirst({})
    expect(row!.status).toBe("SENT")
    expect(row!.lastError).toBe("muted")
  })
  it("retries a throwing send, then FAILs after the cap", async () => {
    const created = await enqueue("approval", `k-${crypto.randomUUID()}`)
    const ch = new FakeChannel()
    // Each failing tick claims PENDING->SENDING (attempts++), then the catch
    // path drops it back to PENDING (claimedAt cleared) until the cap, at
    // which point it goes to FAILED. The claim/fail cycle must not double
    // count attempts — 5 ticks should land on exactly attempts === 5.
    for (let i = 0; i < 5; i++) {
      ch.throwNext = true
      await drainNotifications(ch)
      const mid = await prisma.notification.findUniqueOrThrow({ where: { id: created.id } })
      expect(mid.attempts).toBe(i + 1)
      expect(mid.status).toBe(i + 1 >= 5 ? "FAILED" : "PENDING")
      expect(mid.claimedAt).toBeNull()
    }
    const row = await prisma.notification.findFirst({})
    expect(row!.status).toBe("FAILED")
    expect(row!.attempts).toBe(5)
  })

  it("does not send a row twice when two drains race on it (SENDING claim closes the window)", async () => {
    await enqueue("escalation", `k-${crypto.randomUUID()}`)
    const ch = new SlowChannel(150)
    await Promise.all([drainNotifications(ch), drainNotifications(ch)])
    expect(ch.sent).toHaveLength(1)
    const rows = await prisma.notification.findMany({})
    expect(rows).toHaveLength(1)
    expect(rows[0].status).toBe("SENT")
    expect(rows[0].attempts).toBe(1)
  })

  it("treats a row already claimed SENDING by someone else as unclaimable", async () => {
    const created = await enqueue("escalation", `k-${crypto.randomUUID()}`)
    // Simulate a concurrent claimant: flip straight to SENDING as the CAS in
    // drainNotifications would, without actually sending.
    await prisma.notification.update({ where: { id: created.id }, data: { status: "SENDING", attempts: 1, claimedAt: new Date() } })
    const ch = new FakeChannel()
    await drainNotifications(ch)
    expect(ch.sent).toHaveLength(0)
    const row = await prisma.notification.findUniqueOrThrow({ where: { id: created.id } })
    expect(row.status).toBe("SENDING") // untouched: claimedAt is fresh, not stale
  })

  it("reaps a stale SENDING row back to PENDING and sends it on the next drain", async () => {
    const created = await enqueue("escalation", `k-${crypto.randomUUID()}`)
    await prisma.notification.update({
      where: { id: created.id },
      data: { status: "SENDING", attempts: 1, claimedAt: new Date(Date.now() - 130_000) }, // older than the 120s reap threshold
    })
    const ch = new FakeChannel()
    await drainNotifications(ch)
    expect(ch.sent).toHaveLength(1)
    const row = await prisma.notification.findUniqueOrThrow({ where: { id: created.id } })
    expect(row.status).toBe("SENT")
  })

  it("leaves a fresh SENDING row alone (not reaped, not sent)", async () => {
    const created = await enqueue("escalation", `k-${crypto.randomUUID()}`)
    await prisma.notification.update({
      where: { id: created.id },
      data: { status: "SENDING", attempts: 1, claimedAt: new Date() }, // fresh, well under the reap threshold
    })
    const ch = new FakeChannel()
    await drainNotifications(ch)
    expect(ch.sent).toHaveLength(0)
    const row = await prisma.notification.findUniqueOrThrow({ where: { id: created.id } })
    expect(row.status).toBe("SENDING")
  })
})
