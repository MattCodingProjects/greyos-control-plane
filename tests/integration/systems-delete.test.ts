import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { prisma } from "@/lib/db"
import { deleteSystemTargetCore, referencedTargetIds } from "@/app/actions/systems-core"

let userId: string
let projectId: string

beforeAll(async () => {
  const user = await prisma.user.upsert({
    where: { email: "sysdel@greyline.local" }, update: {},
    create: { email: "sysdel@greyline.local", name: "SD", passwordHash: "x", role: "ADMIN" },
  })
  userId = user.id
  const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: userId } })
  const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: userId } })
  projectId = project.id
})
afterAll(async () => { await prisma.$disconnect() })

describe("deleteSystemTargetCore", () => {
  it("refuses (without throwing) to delete a target referenced by a run", async () => {
    const t = await prisma.systemTarget.create({ data: { name: `repo-ref-${Date.now()}`, kind: "repo", repoPath: "/x" } })
    await prisma.run.create({ data: { projectId, task: "t", createdById: userId, systemTargetId: t.id } })

    const res = await deleteSystemTargetCore(t.id)
    expect(res).toEqual({ ok: false, reason: "in-use" })
    // The target — and its run history — survive.
    expect(await prisma.systemTarget.findUnique({ where: { id: t.id } })).not.toBeNull()
    expect(await referencedTargetIds([t.id])).toEqual(new Set([t.id]))
  })

  it("refuses a target referenced by a pipeline task", async () => {
    const t = await prisma.systemTarget.create({ data: { name: `repo-task-${Date.now()}`, kind: "repo", repoPath: "/y" } })
    await prisma.pipelineTask.create({ data: { title: "pt", projectId, systemTargetId: t.id, createdById: userId } })
    const res = await deleteSystemTargetCore(t.id)
    expect(res.ok).toBe(false)
    expect(await prisma.systemTarget.findUnique({ where: { id: t.id } })).not.toBeNull()
  })

  it("refuses a target referenced only by a PipelineTaskSystem", async () => {
    const opsTarget = await prisma.systemTarget.create({ data: { name: `ops-${Date.now()}`, kind: "crm", apiBaseUrl: "http://x", healthPath: "/h" } })
    const mainTarget = await prisma.systemTarget.create({ data: { name: `repo-${Date.now()}`, kind: "repo", repoPath: "/z" } })
    const task = await prisma.pipelineTask.create({ data: { title: "pt", projectId, systemTargetId: mainTarget.id, createdById: userId } })
    await prisma.pipelineTaskSystem.create({ data: { taskId: task.id, systemTargetId: opsTarget.id } })

    const res = await deleteSystemTargetCore(opsTarget.id)
    expect(res).toEqual({ ok: false, reason: "in-use" })
    expect(await prisma.systemTarget.findUnique({ where: { id: opsTarget.id } })).not.toBeNull()
    expect(await referencedTargetIds([opsTarget.id])).toEqual(new Set([opsTarget.id]))
  })

  it("deletes an unreferenced target", async () => {
    const t = await prisma.systemTarget.create({ data: { name: `repo-free-${Date.now()}`, kind: "repo", repoPath: "/z" } })
    const res = await deleteSystemTargetCore(t.id)
    expect(res).toEqual({ ok: true })
    expect(await prisma.systemTarget.findUnique({ where: { id: t.id } })).toBeNull()
  })
})
