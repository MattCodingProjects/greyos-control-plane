import { prisma } from "@/lib/db"
import type { Prisma } from "@prisma/client"

// Best-effort: enqueue must NEVER break the state transition it rides on.
export async function enqueueNotification(row: {
  dedupeKey: string
  kind: string
  subject: string
  body: string
  link: string
}): Promise<void> {
  try {
    await prisma.notification.createMany({ data: [row as Prisma.NotificationCreateManyInput], skipDuplicates: true })
  } catch (e) {
    console.error("[notify] enqueue failed:", e)
  }
}
