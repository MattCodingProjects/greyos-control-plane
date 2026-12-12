import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { encrypt } from "@/lib/crypto"
import { loadOpsToolset } from "@/worker/ops-toolset"

let userId: string
let projectId: string

beforeAll(async () => {
  process.env.GREYOS_ENCRYPTION_KEY = process.env.GREYOS_ENCRYPTION_KEY ?? "a".repeat(64)
  const user = await prisma.user.upsert({
    where: { email: "toolset@greyline.local" }, update: {},
    create: { email: "toolset@greyline.local", name: "T", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
})
afterAll(async () => { await prisma.$disconnect() })

async function makeRun(): Promise<string> {
  const run = await prisma.run.create({
    data: { projectId, task: "t", driver: "claude", createdById: userId, status: "RUNNING" },
  })
  return run.id
}

async function makeCrmTarget(withCredential = true): Promise<string> {
  const t = await prisma.systemTarget.create({
    data: { name: `crm-ts-${crypto.randomUUID()}`, kind: "crm", apiBaseUrl: "http://x", healthPath: "/h" },
  })
  if (withCredential) {
    await prisma.credential.create({
      data: { name: `crm-ts-cred-${crypto.randomUUID()}`, systemTargetId: t.id, encryptedValue: encrypt("fake-crm-key") },
    })
  }
  return t.id
}

describe("loadOpsToolset", () => {
  it("returns hasSystems=false and only self tools for a run with no links", async () => {
    const runId = await makeRun()
    const ts = await loadOpsToolset(runId)
    expect(ts.hasSystems).toBe(false)
    expect(ts.kinds).toEqual([])
    expect(ts.systemSecrets).toEqual([])
    // opsToolsForKinds([]) still yields the systemKind="self" tools (e.g. greyos_ping) —
    // ops mode mounts them unconditionally; mixed callers gate on hasSystems instead.
    expect(ts.opsTools.map((t) => t.name)).toContain("greyos_ping")
    expect(ts.opsTools.every((t) => !t.name.startsWith("crm_"))).toBe(true)
  })

  it("builds the linked system's tools and decrypts its credential into systemSecrets", async () => {
    const runId = await makeRun()
    const targetId = await makeCrmTarget()
    await prisma.runSystem.create({ data: { runId, systemTargetId: targetId } })
    const ts = await loadOpsToolset(runId)
    expect(ts.hasSystems).toBe(true)
    expect(ts.kinds).toEqual(["crm"])
    expect(ts.systemSecrets).toContain("fake-crm-key")
    expect(ts.opsTools.some((t) => t.name.startsWith("crm_"))).toBe(true)
  })

  it("fails closed on duplicate enabled kinds", async () => {
    const runId = await makeRun()
    await prisma.runSystem.create({ data: { runId, systemTargetId: await makeCrmTarget() } })
    await prisma.runSystem.create({ data: { runId, systemTargetId: await makeCrmTarget() } })
    await expect(loadOpsToolset(runId)).rejects.toThrow(/system-config: multiple enabled systems of kind crm/)
  })

  it("fails closed when a linked non-self system has no credential", async () => {
    const runId = await makeRun()
    await prisma.runSystem.create({ data: { runId, systemTargetId: await makeCrmTarget(false) } })
    await expect(loadOpsToolset(runId)).rejects.toThrow(/system-auth: crm missing credential/)
  })
})
