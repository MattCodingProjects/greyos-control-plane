"use server"

import { revalidatePath } from "next/cache"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { logActivity } from "@/lib/activity"
import { encrypt } from "@/lib/crypto"
import { deleteSystemTargetCore } from "./systems-core"

export async function createSystemTarget(formData: FormData) {
  const user = await requireUser()
  const name = String(formData.get("name") ?? "").trim()
  const kind = String(formData.get("kind") ?? "repo").trim() || "repo"
  const repoPath = String(formData.get("repoPath") ?? "").trim() || null
  if (!name) return
  await prisma.systemTarget.upsert({
    where: { name },
    update: { kind, repoPath },
    create: { name, kind, repoPath },
  })
  await logActivity({ actorType: "USER", userId: user.id, action: "system_target.created", detail: { name } })
  revalidatePath("/systems")
}

export async function deleteSystemTarget(formData: FormData) {
  const user = await requireUser()
  const id = String(formData.get("id") ?? "")
  if (!id) return
  // Never throws on a target that still has run/pipeline/schedule history — it
  // returns ok:false and the page shows an "In use" indicator instead of Remove.
  const res = await deleteSystemTargetCore(id)
  if (res.ok) {
    await logActivity({ actorType: "USER", userId: user.id, action: "system_target.deleted", detail: { id } })
  }
  revalidatePath("/systems")
}

export async function createApiTarget(formData: FormData) {
  const user = await requireUser()
  const name = String(formData.get("name") ?? "").trim()
  const kind = String(formData.get("kind") ?? "").trim()
  const apiBaseUrl = String(formData.get("apiBaseUrl") ?? "").trim() || null
  const healthPath = String(formData.get("healthPath") ?? "").trim() || null
  if (!name || !kind || !apiBaseUrl) return
  await prisma.systemTarget.upsert({
    where: { name },
    update: { kind, apiBaseUrl, healthPath },
    create: { name, kind, apiBaseUrl, healthPath },
  })
  await logActivity({ actorType: "USER", userId: user.id, action: "api_target.created", detail: { name, kind } })
  revalidatePath("/systems")
}

export async function saveSystemCredential(formData: FormData) {
  const user = await requireUser()
  const systemTargetId = String(formData.get("systemTargetId") ?? "")
  const value = String(formData.get("value") ?? "").trim()
  if (!systemTargetId || !value) return
  const target = await prisma.systemTarget.findUniqueOrThrow({ where: { id: systemTargetId } })
  const name = `system:${target.name}`
  await prisma.credential.upsert({
    where: { name },
    update: { encryptedValue: encrypt(value), systemTargetId },
    create: { name, encryptedValue: encrypt(value), systemTargetId },
  })
  await logActivity({ actorType: "USER", userId: user.id, action: "system_credential.set", detail: { system: target.name } })
  revalidatePath("/systems")
}

export async function saveDeployCommand(formData: FormData) {
  const user = await requireUser()
  const systemTargetId = String(formData.get("systemTargetId") ?? "")
  if (!systemTargetId) return
  const command = String(formData.get("deployCommand") ?? "").trim() || null
  await prisma.systemTarget.update({ where: { id: systemTargetId }, data: { deployCommand: command } })
  await logActivity({ actorType: "USER", userId: user.id, action: "system_target.deploy_command.set", detail: { systemTargetId, configured: command !== null } })
  revalidatePath("/systems")
}
