import { prisma } from "@/lib/db"
import type { Prisma } from "@prisma/client"

// §10 backstop: strip secret literals from content before it is persisted, so
// even if a guarded/approved command surfaces a secret, the raw value never
// lands in a RunEvent or Approval payload (and therefore never reaches the
// browser/transcript).
export function redactSecrets(text: string, secrets: string[]): string {
  let out = text
  for (const s of secrets) {
    if (s && s.length >= 8) out = out.split(s).join("[redacted]")
  }
  return out
}

// Redact a JSON-serializable value (tool inputs, approval payloads) by
// round-tripping through JSON. Secrets containing characters that JSON
// escapes (quotes/backslashes) would not match post-stringify — our secrets
// (OAuth tokens, hex keys, API keys) are plain ASCII, which does match.
export function redactJson<T>(value: T, secrets: string[]): T {
  return JSON.parse(redactSecrets(JSON.stringify(value), secrets)) as T
}

export async function addEvent(runId: string, type: string, content: Record<string, unknown>) {
  const seq = await prisma.runEvent.count({ where: { runId } })
  await prisma.runEvent.create({
    data: { runId, seq, type, content: content as Prisma.InputJsonValue },
  })
}
