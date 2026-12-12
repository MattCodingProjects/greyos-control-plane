"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { logActivity } from "@/lib/activity"

export async function createIdea(formData: FormData) {
  const user = await requireUser()
  const title = String(formData.get("title") ?? "").trim()
  if (!title) return
  const notes = String(formData.get("notes") ?? "").trim() || null
  const idea = await prisma.idea.create({ data: { title, notes, createdById: user.id } })
  await logActivity({ actorType: "USER", userId: user.id, action: "idea.created", detail: { ideaId: idea.id, title } })
  revalidatePath("/ideas")
}

export async function archiveIdea(formData: FormData) {
  const user = await requireUser()
  const id = String(formData.get("id") ?? "")
  if (!id) return
  await prisma.idea.update({ where: { id }, data: { status: "ARCHIVED" } })
  await logActivity({ actorType: "USER", userId: user.id, action: "idea.archived", detail: { ideaId: id } })
  revalidatePath("/ideas")
}

export async function promoteIdeaToGoal(formData: FormData) {
  const user = await requireUser()
  const id = String(formData.get("id") ?? "")
  if (!id) return
  const idea = await prisma.idea.findUnique({ where: { id } })
  if (!idea || idea.status !== "OPEN") return
  const goal = await prisma.goal.create({
    data: { title: idea.title, definitionOfDone: idea.notes ?? idea.title, ownerId: user.id },
  })
  await prisma.idea.update({ where: { id }, data: { status: "PROMOTED", goalId: goal.id } })
  await logActivity({ actorType: "USER", userId: user.id, action: "idea.promoted_to_goal", detail: { ideaId: id, goalId: goal.id } })
  revalidatePath("/ideas")
  revalidatePath("/goals")
}

export async function promoteIdeaToProject(formData: FormData) {
  const user = await requireUser()
  const id = String(formData.get("id") ?? "")
  const goalId = String(formData.get("goalId") ?? "")
  if (!id || !goalId) return
  const idea = await prisma.idea.findUnique({ where: { id } })
  if (!idea || idea.status !== "OPEN") return
  const project = await prisma.project.create({
    data: { goalId, title: idea.title, brief: idea.notes ?? idea.title, createdById: user.id },
  })
  await prisma.idea.update({ where: { id }, data: { status: "PROMOTED", goalId, projectId: project.id } })
  await logActivity({ actorType: "USER", userId: user.id, action: "idea.promoted_to_project", detail: { ideaId: id, projectId: project.id } })
  revalidatePath("/ideas")
  revalidatePath("/projects")
}
