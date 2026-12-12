"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { logActivity } from "@/lib/activity"

export async function createProject(formData: FormData) {
  const user = await requireUser()
  const goalId = String(formData.get("goalId") ?? "")
  const title = String(formData.get("title") ?? "").trim()
  const brief = String(formData.get("brief") ?? "").trim()
  if (!goalId || !title || !brief) return
  const project = await prisma.project.create({ data: { goalId, title, brief, createdById: user.id } })
  await logActivity({ actorType: "USER", userId: user.id, action: "project.created", detail: { projectId: project.id, title } })
  revalidatePath("/goals")
  revalidatePath("/projects")
}
