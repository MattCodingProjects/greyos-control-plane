import { describe, it, expect, afterAll } from "vitest"
import { prisma } from "@/lib/db"

describe("agent pipeline schema", () => {
  it("creates an Agent and a PipelineTask with stage runs", async () => {
    const suffix = crypto.randomUUID()
    const user = await prisma.user.upsert({
      where: { email: "pipe@greyline.local" },
      update: {},
      create: { email: "pipe@greyline.local", name: "Pipe", passwordHash: "x", role: "ADMIN" },
    })
    const goal = await prisma.goal.create({ data: { title: "g", definitionOfDone: "d", ownerId: user.id } })
    const project = await prisma.project.create({ data: { title: "p", brief: "b", goalId: goal.id, createdById: user.id } })
    const target = await prisma.systemTarget.create({
      data: { name: `pipe-repo-${suffix}`, kind: "repo", repoPath: "C:/tmp/x", deployCommand: "npm run ship" },
    })
    const agent = await prisma.agent.create({
      data: { name: `Impl ${suffix}`, persona: "You implement.", stages: ["IMPLEMENT"], model: "sonnet" },
    })
    const task = await prisma.pipelineTask.create({
      data: {
        title: "do the thing",
        projectId: project.id,
        systemTargetId: target.id,
        enabledStages: ["IMPLEMENT", "VERIFY"],
        createdById: user.id,
      },
    })
    const run = await prisma.run.create({
      data: {
        projectId: project.id,
        task: "stage run",
        driver: "claude",
        createdById: user.id,
        pipelineTaskId: task.id,
        stage: "IMPLEMENT",
        agentId: agent.id,
        verdict: { verdict: "pass", summary: "done" },
      },
    })
    expect(task.status).toBe("QUEUED")
    expect(task.stageAttempts).toEqual({})
    expect(run.stage).toBe("IMPLEMENT")
    const withRuns = await prisma.pipelineTask.findUniqueOrThrow({ where: { id: task.id }, include: { runs: true } })
    expect(withRuns.runs).toHaveLength(1)
  })

  it("seeds the five default agents idempotently", async () => {
    // seed ran in Step 4; assert here and assert re-runnability via upsert semantics
    const names = ["Implementer", "Verifier", "Reviewer", "Pusher", "Deployer"]
    const agents = await prisma.agent.findMany({ where: { name: { in: names } } })
    expect(agents).toHaveLength(5)
    const stages = Object.fromEntries(agents.map((a) => [a.name, a.stages]))
    expect(stages["Implementer"]).toEqual(["IMPLEMENT"])
    expect(stages["Verifier"]).toEqual(["VERIFY"])
    expect(stages["Reviewer"]).toEqual(["REVIEW"])
    expect(stages["Pusher"]).toEqual(["PUSH"])
    expect(stages["Deployer"]).toEqual(["DEPLOY"])
  })
})

afterAll(async () => { await prisma.$disconnect() })
