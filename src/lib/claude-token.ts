import { prisma } from "@/lib/db"
import { encrypt, decrypt } from "@/lib/crypto"

const NAME = "claude-oauth"

export async function getClaudeToken(): Promise<string | null> {
  const row = await prisma.credential.findUnique({ where: { name: NAME } })
  if (!row) return null
  return decrypt(row.encryptedValue)
}

export async function setClaudeToken(token: string): Promise<void> {
  const encryptedValue = encrypt(token)
  await prisma.credential.upsert({
    where: { name: NAME },
    update: { encryptedValue },
    create: { name: NAME, encryptedValue },
  })
}
