import { prisma } from "@/lib/db"
import type { NotificationChannel } from "@/lib/notify/channel"

const MAX_ATTEMPTS = 5
// A row stuck SENDING longer than this is assumed to be from a crashed/aborted
// send (process died mid-send, etc.) and is reset to PENDING so it can retry
// instead of being stranded forever outside the claimable set.
const STALE_SENDING_MS = 120_000

// kind → the NotificationSetting boolean that gates it
const KIND_TOGGLE: Record<string, "notifyEscalations" | "notifyApprovals" | "notifyFailures" | "notifyCompletions"> = {
  escalation: "notifyEscalations",
  approval: "notifyApprovals",
  run_failed: "notifyFailures",
  task_failed: "notifyFailures",
  run_completed: "notifyCompletions",
  task_completed: "notifyCompletions",
  // "test" has no toggle — always allowed when enabled + recipient present
}

export async function drainNotifications(channel: NotificationChannel, opts: { batch?: number } = {}): Promise<void> {
  const setting = await prisma.notificationSetting.findUnique({ where: { id: "singleton" } })
  if (!setting || !setting.enabled || !setting.recipientEmail) return // wait; rows stay PENDING

  // Reap stale SENDING rows before selecting a batch: a crash mid-send (or a
  // killed worker) otherwise strands the row outside the claimable set
  // forever. Anything claimed longer than STALE_SENDING_MS ago is assumed
  // dead and returned to PENDING for retry.
  const staleCutoff = new Date(Date.now() - STALE_SENDING_MS)
  await prisma.notification.updateMany({
    where: { status: "SENDING", claimedAt: { lt: staleCutoff } },
    data: { status: "PENDING", claimedAt: null },
  })

  const pending = await prisma.notification.findMany({
    where: { status: "PENDING", attempts: { lt: MAX_ATTEMPTS } },
    orderBy: { createdAt: "asc" },
    take: opts.batch ?? 20,
  })

  for (const n of pending) {
    const toggle = KIND_TOGGLE[n.kind]
    if (toggle && !setting[toggle]) {
      // Muted: do not send; retire the row so it doesn't accumulate.
      await prisma.notification.update({ where: { id: n.id }, data: { status: "SENT", lastError: "muted", sentAt: new Date() } })
      continue
    }
    // Atomically claim the row by flipping it to SENDING (mirrors
    // claimNextRun's CAS on Run.status). Once claimed, the row is out of the
    // PENDING candidate set, so a concurrent drain (same process, via the
    // interval, or another worker process) cannot also claim and send it —
    // closing the duplicate-delivery window that leaving it PENDING left open.
    const claimed = await prisma.notification.updateMany({
      where: { id: n.id, status: "PENDING", attempts: n.attempts },
      data: { status: "SENDING", attempts: n.attempts + 1, claimedAt: new Date() },
    })
    if (claimed.count !== 1) continue // another worker (or tick) already took it

    try {
      await channel.send({ to: setting.recipientEmail, subject: n.subject, body: n.body, link: n.link })
      await prisma.notification.update({ where: { id: n.id }, data: { status: "SENT", sentAt: new Date(), lastError: null } })
    } catch (e) {
      const attempts = n.attempts + 1 // already applied by the claim CAS above
      await prisma.notification.update({
        where: { id: n.id },
        data: { lastError: String(e), status: attempts >= MAX_ATTEMPTS ? "FAILED" : "PENDING", claimedAt: null },
      })
    }
  }
}
