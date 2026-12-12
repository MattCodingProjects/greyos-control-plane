"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { logActivity } from "@/lib/activity"
import { enqueueNotification } from "@/lib/notify/outbox"
import { renderNotification } from "@/lib/notify/render"
import { baseUrl } from "@/lib/notify/links"

export async function saveNotificationSettings(formData: FormData) {
  const user = await requireUser()
  const recipientEmail = String(formData.get("recipientEmail") ?? "").trim() || null
  const data = {
    recipientEmail,
    enabled: formData.get("enabled") === "on",
    notifyEscalations: formData.get("notifyEscalations") === "on",
    notifyApprovals: formData.get("notifyApprovals") === "on",
    notifyFailures: formData.get("notifyFailures") === "on",
    notifyCompletions: formData.get("notifyCompletions") === "on",
  }
  await prisma.notificationSetting.upsert({ where: { id: "singleton" }, update: data, create: { id: "singleton", ...data } })
  await logActivity({ actorType: "USER", userId: user.id, action: "notifications.settings.saved", detail: { enabled: data.enabled } })
  revalidatePath("/systems")
}

export async function sendTestNotification() {
  await requireUser()
  const setting = await prisma.notificationSetting.findUnique({ where: { id: "singleton" } })
  if (!setting?.recipientEmail) return
  const link = `${baseUrl()}/systems`
  const { subject, body } = renderNotification({ kind: "test", link })
  // Unique key each time so repeated tests each enqueue; worker drain sends it.
  await enqueueNotification({ dedupeKey: `test:${Date.now()}:${Math.round(Math.random() * 1e9)}`, kind: "test", subject, body, link })
  revalidatePath("/systems")
}
