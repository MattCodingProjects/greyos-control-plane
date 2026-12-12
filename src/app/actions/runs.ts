"use server"

import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { logActivity } from "@/lib/activity"
import { processRun } from "@/lib/runner/runner"

export async function startRun(formData: FormData) {
  const user = await requireUser()
  const projectId = String(formData.get("projectId") ?? "")
  const task = String(formData.get("task") ?? "").trim()
  const driver = String(formData.get("driver") ?? "stub")
  const systemTargetId = String(formData.get("systemTargetId") ?? "") || null
  if (!projectId || !task) return

  if (driver === "claude") {
    const mode = String(formData.get("mode") ?? "code")
    if (mode === "ops") {
      const systemTargetIds = formData.getAll("systemTargetIds").map(String).filter(Boolean)
      // Fail closed: an ops run with no enabled systems has no tools and no purpose.
      if (systemTargetIds.length === 0) return
      const run = await prisma.run.create({
        data: {
          projectId,
          task,
          driver: "claude",
          mode: "ops",
          createdById: user.id,
          systems: { create: systemTargetIds.map((systemTargetId) => ({ systemTargetId })) },
        },
      })
      await logActivity({ actorType: "USER", userId: user.id, runId: run.id, action: "run.requested", detail: { task, driver: "claude", mode: "ops", systems: systemTargetIds.length } })
      revalidatePath(`/projects/${projectId}`)
      redirect(`/projects/${projectId}`)
    }
    if (!systemTargetId) return
    // Mixed code+ops: ticked systems give this code agent the greyops tools too
    // (reads auto-run, writes pause for approval). Zero ticks = plain code run.
    const systemTargetIds = formData.getAll("systemTargetIds").map(String).filter(Boolean)
    const run = await prisma.run.create({
      data: {
        projectId, task, driver: "claude", systemTargetId, createdById: user.id,
        ...(systemTargetIds.length > 0
          ? { systems: { create: systemTargetIds.map((id) => ({ systemTargetId: id })) } }
          : {}),
      },
    })
    await logActivity({ actorType: "USER", userId: user.id, runId: run.id, action: "run.requested", detail: { task, driver: "claude", systems: systemTargetIds.length } })
    // Do NOT processRun — the standalone worker claims QUEUED claude runs.
    revalidatePath(`/projects/${projectId}`)
    redirect(`/projects/${projectId}`)
  }

  const run = await prisma.run.create({ data: { projectId, task, createdById: user.id } })
  await logActivity({ actorType: "USER", userId: user.id, runId: run.id, action: "run.requested", detail: { task } })
  await processRun(run.id)
  revalidatePath(`/projects/${projectId}`)
  redirect(`/projects/${projectId}`)
}
