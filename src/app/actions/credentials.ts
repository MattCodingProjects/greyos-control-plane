"use server"

import { revalidatePath } from "next/cache"
import { requireUser } from "@/lib/auth"
import { logActivity } from "@/lib/activity"
import { setClaudeToken } from "@/lib/claude-token"

export async function saveClaudeToken(formData: FormData) {
  const user = await requireUser()
  const token = String(formData.get("token") ?? "").trim()
  if (!token) return
  await setClaudeToken(token)
  await logActivity({ actorType: "USER", userId: user.id, action: "credential.claude_oauth.set" })
  revalidatePath("/systems")
}
