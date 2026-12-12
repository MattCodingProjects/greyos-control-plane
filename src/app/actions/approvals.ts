"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { logActivity } from "@/lib/activity"
import { processRun } from "@/lib/runner/runner"

export async function approveApproval(formData: FormData) {
  const user = await requireUser()
  const id = String(formData.get("id") ?? "")
  if (!id) return
  const { count } = await prisma.approval.updateMany({
    where: { id, status: "PENDING" },
    data: { status: "APPROVED", resolvedById: user.id, resolvedAt: new Date() },
  })
  if (count === 0) return
  const approval = await prisma.approval.findUniqueOrThrow({ where: { id } })
  const run = await prisma.run.findUniqueOrThrow({ where: { id: approval.runId } })
  await logActivity({ actorType: "USER", userId: user.id, runId: run.id, action: "approval.approved", detail: { tool: approval.toolName } })
  if (run.driver !== "claude") {
    // The worker's approval gate is polling this row and will resume the run.
    await processRun(run.id)
  }
  revalidatePath("/", "layout")
}

export async function denyApproval(formData: FormData) {
  const user = await requireUser()
  const id = String(formData.get("id") ?? "")
  if (!id) return
  const reason = String(formData.get("reason") ?? "").trim() || null
  const { count } = await prisma.approval.updateMany({
    where: { id, status: "PENDING" },
    data: { status: "DENIED", resolvedById: user.id, resolvedAt: new Date(), reason },
  })
  if (count === 0) return
  const approval = await prisma.approval.findUniqueOrThrow({ where: { id } })
  const run = await prisma.run.findUniqueOrThrow({ where: { id: approval.runId } })
  await prisma.run.update({
    where: { id: run.id },
    data: { deniedTools: [...run.deniedTools, approval.toolName] },
  })
  await logActivity({ actorType: "USER", userId: user.id, runId: run.id, action: "approval.denied", detail: { tool: approval.toolName, reason } })
  if (run.driver !== "claude") {
    await processRun(run.id)
  }
  revalidatePath("/", "layout")
}
