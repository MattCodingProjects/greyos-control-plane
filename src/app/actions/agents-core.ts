import { Prisma } from "@prisma/client"
import { prisma } from "@/lib/db"
import { logActivity } from "@/lib/activity"

type AgentInput = { name: string; persona: string; stages: string[]; model: string }

function validateAgentInput(input: AgentInput): boolean {
  return Boolean(input.name) && Boolean(input.persona) && input.stages.length > 0
}

function isDuplicateNameError(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"
}

export async function createAgentCore(input: AgentInput): Promise<{ ok: boolean; reason?: string }> {
  if (!validateAgentInput(input)) return { ok: false }
  try {
    await prisma.agent.create({ data: input })
    return { ok: true }
  } catch (e) {
    if (isDuplicateNameError(e)) return { ok: false, reason: "name already exists" }
    throw e
  }
}

export async function updateAgentCore(
  id: string,
  input: AgentInput,
  enabled: boolean,
): Promise<{ ok: boolean; reason?: string }> {
  if (!validateAgentInput(input)) return { ok: false }
  try {
    await prisma.agent.update({ where: { id }, data: { ...input, enabled } })
    return { ok: true }
  } catch (e) {
    if (isDuplicateNameError(e)) return { ok: false, reason: "name already exists" }
    throw e
  }
}

// Fail-closed: never delete the only enabled agent for a stage that a live task still needs.
// A disabled agent contributes zero coverage (createStageRun only selects enabled agents), so
// deleting one can never reduce coverage — the guard is skipped entirely for disabled agents.
// The whole read-guard-null-delete flow runs inside a Serializable transaction so two concurrent
// deletes of mutually-backup agents can't both pass the guard (TOCTOU); a serialization failure
// fails closed (refuses the delete) rather than risking a race.
export async function deleteAgentGuarded(id: string): Promise<{ deleted: boolean; reason?: string }> {
  try {
    return await prisma.$transaction(
      async (tx) => {
        const agent = await tx.agent.findUnique({ where: { id } })
        if (!agent) return { deleted: false, reason: "not found" }

        if (agent.enabled) {
          const liveTasks = await tx.pipelineTask.findMany({
            where: { status: { in: ["QUEUED", "RUNNING", "AWAITING_HUMAN"] } },
            select: { enabledStages: true },
          })
          const neededStages = new Set(liveTasks.flatMap((t) => t.enabledStages))
          for (const stage of agent.stages) {
            if (!neededStages.has(stage)) continue
            const others = await tx.agent.count({
              where: { id: { not: id }, enabled: true, stages: { has: stage } },
            })
            if (others === 0) {
              await logActivity({ actorType: "SYSTEM", action: "agent.delete.blocked", detail: { agentId: id, stage } })
              return { deleted: false, reason: `last enabled agent for ${stage} needed by a live task` }
            }
          }
        }

        await tx.run.updateMany({ where: { agentId: id }, data: { agentId: null } })
        await tx.agent.delete({ where: { id } })
        return { deleted: true }
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    )
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2034") {
      return { deleted: false, reason: "concurrent modification — retry" }
    }
    throw e
  }
}
