"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { requireUser } from "@/lib/auth"
import { logActivity } from "@/lib/activity"
import { retryStageCore, skipStageCore, createPipelineTaskCore, abandonTaskCore } from "./pipeline-core"

export async function createPipelineTask(formData: FormData) {
  const user = await requireUser()
  const title = String(formData.get("title") ?? "")
  const projectId = String(formData.get("projectId") ?? "")
  const systemTargetId = String(formData.get("systemTargetId") ?? "")
  const requestedStages = formData.getAll("stages").map(String)
  const opsSystemTargetIds = formData.getAll("opsSystemTargetIds").map(String).filter(Boolean)
  const res = await createPipelineTaskCore({ title, projectId, systemTargetId, requestedStages, userId: user.id, opsSystemTargetIds })
  if (!res.ok) return
  await logActivity({
    actorType: "USER",
    userId: user.id,
    action: "pipeline.task.created",
    detail: { taskId: res.taskId, stages: res.enabledStages },
  })
  revalidatePath("/pipeline")
  redirect("/pipeline")
}

export async function retryStage(formData: FormData) {
  await requireUser()
  const id = String(formData.get("id") ?? "")
  if (!id) return
  const context = String(formData.get("context") ?? "").trim() || null
  await retryStageCore(id, context)
  revalidatePath(`/pipeline/${id}`)
  revalidatePath("/pipeline")
}

export async function skipStage(formData: FormData) {
  await requireUser()
  const id = String(formData.get("id") ?? "")
  if (!id) return
  await skipStageCore(id)
  revalidatePath(`/pipeline/${id}`)
  revalidatePath("/pipeline")
}

export async function abandonTask(formData: FormData) {
  const user = await requireUser()
  const id = String(formData.get("id") ?? "")
  if (!id) return
  const res = await abandonTaskCore(id)
  if (res.ok) {
    await logActivity({ actorType: "USER", userId: user.id, action: "pipeline.task.abandoned", detail: { taskId: id } })
  }
  revalidatePath(`/pipeline/${id}`)
  revalidatePath("/pipeline")
}
