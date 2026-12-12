"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/auth"
import { logActivity } from "@/lib/activity"
import { STAGE_ORDER } from "@/worker/pipeline-stages"
import { deleteAgentGuarded, createAgentCore, updateAgentCore } from "./agents-core"

const MODELS = new Set(["sonnet", "opus", "haiku"])

function parseAgentForm(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim()
  const persona = String(formData.get("persona") ?? "").trim()
  const stages = formData.getAll("stages").map(String).filter((s) => (STAGE_ORDER as readonly string[]).includes(s))
  const model = String(formData.get("model") ?? "sonnet")
  return { name, persona, stages, model: MODELS.has(model) ? model : "sonnet" }
}

export async function createAgent(formData: FormData) {
  const user = await requireUser()
  const a = parseAgentForm(formData)
  const res = await createAgentCore(a)
  if (res.ok) {
    await logActivity({ actorType: "USER", userId: user.id, action: "agent.created", detail: { name: a.name } })
  }
  revalidatePath("/agents")
}

export async function updateAgent(formData: FormData) {
  const user = await requireUser()
  const id = String(formData.get("id") ?? "")
  if (!id) return
  const a = parseAgentForm(formData)
  const enabled = formData.get("enabled") === "on"
  const res = await updateAgentCore(id, a, enabled)
  if (res.ok) {
    await logActivity({ actorType: "USER", userId: user.id, action: "agent.updated", detail: { id, name: a.name } })
  }
  revalidatePath("/agents")
}

export async function deleteAgent(formData: FormData) {
  const user = await requireUser()
  const id = String(formData.get("id") ?? "")
  if (!id) return
  const res = await deleteAgentGuarded(id)
  await logActivity({ actorType: "USER", userId: user.id, action: res.deleted ? "agent.deleted" : "agent.delete.refused", detail: { id, reason: res.reason ?? null } })
  revalidatePath("/agents")
}
