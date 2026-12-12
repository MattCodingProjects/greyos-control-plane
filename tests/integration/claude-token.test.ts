import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { getClaudeToken, setClaudeToken } from "@/lib/claude-token"

beforeAll(() => {
  process.env.GREYOS_ENCRYPTION_KEY = process.env.GREYOS_ENCRYPTION_KEY ?? "a".repeat(64)
})
afterAll(async () => {
  await prisma.credential.deleteMany({ where: { name: "claude-oauth" } })
  await prisma.$disconnect()
})

describe("claude token storage", () => {
  it("returns null when unset", async () => {
    await prisma.credential.deleteMany({ where: { name: "claude-oauth" } })
    expect(await getClaudeToken()).toBeNull()
  })
  it("round-trips an encrypted token and does not store plaintext", async () => {
    await setClaudeToken("sk-oauth-secret-xyz")
    const row = await prisma.credential.findUniqueOrThrow({ where: { name: "claude-oauth" } })
    expect(row.encryptedValue).not.toContain("sk-oauth-secret-xyz")
    expect(await getClaudeToken()).toBe("sk-oauth-secret-xyz")
  })
  it("upsert replaces the prior token", async () => {
    await setClaudeToken("first")
    await setClaudeToken("second")
    expect(await getClaudeToken()).toBe("second")
    expect(await prisma.credential.count({ where: { name: "claude-oauth" } })).toBe(1)
  })
})
