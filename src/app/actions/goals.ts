"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { logActivity } from "@/lib/activity"
import type { GoalStatus } from "@prisma/client"

export async function createGoal(formData: FormData) {
  const user = await requireUser()
  const title = String(formData.get("title") ?? "").trim()
  const definitionOfDone = String(formData.get("definitionOfDone") ?? "").trim()
  if (!title || !definitionOfDone) return
  const goal = await prisma.goal.create({ data: { title, definitionOfDone, ownerId: user.id } })
  await logActivity({ actorType: "USER", userId: user.id, action: "goal.created", detail: { goalId: goal.id, title } })
  revalidatePath("/goals")
}

export async function setGoalStatus(formData: FormData) {
  const user = await requireUser()
  const id = String(formData.get("id") ?? "")
  const status = String(formData.get("status") ?? "") as GoalStatus
  if (!id || !["ACTIVE", "ACHIEVED", "PAUSED"].includes(status)) return
  await prisma.goal.update({ where: { id }, data: { status } })
  await logActivity({ actorType: "USER", userId: user.id, action: "goal.status", detail: { goalId: id, status } })
  revalidatePath("/goals")
}
