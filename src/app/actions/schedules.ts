"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { requireUser } from "@/lib/auth"
import { logActivity } from "@/lib/activity"
import { validateScheduleInput, createScheduleCore, toggleScheduleCore, deleteScheduleCore } from "./schedules-core"

export async function createSchedule(formData: FormData) {
  const user = await requireUser()
  const raw = {
    name: formData.get("name"),
    projectId: formData.get("projectId"),
    task: formData.get("task"),
    readOnly: formData.get("readOnly"),
    systemTargetIds: formData.getAll("systemTargetIds").map(String),
    cadence: formData.get("cadence"),
    hour: formData.get("hour"),
    minute: formData.get("minute"),
    weekday: formData.get("weekday"),
  }
  const parsed = validateScheduleInput(raw)
  if (!parsed.ok) return
  const res = await createScheduleCore(parsed.value, user.id, new Date())
  if (res.ok) {
    await logActivity({ actorType: "USER", userId: user.id, action: "schedule.created", detail: { scheduleId: res.id, name: parsed.value.name } })
  }
  revalidatePath("/schedules")
  redirect("/schedules")
}

export async function toggleSchedule(formData: FormData) {
  await requireUser()
  const id = String(formData.get("id") ?? "")
  if (!id) return
  const enabled = String(formData.get("enabled") ?? "") === "true"
  await toggleScheduleCore(id, enabled, new Date())
  revalidatePath("/schedules")
}

export async function deleteSchedule(formData: FormData) {
  const user = await requireUser()
  const id = String(formData.get("id") ?? "")
  if (!id) return
  await deleteScheduleCore(id)
  await logActivity({ actorType: "USER", userId: user.id, action: "schedule.deleted", detail: { scheduleId: id } })
  revalidatePath("/schedules")
}
