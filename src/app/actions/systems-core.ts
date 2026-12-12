import { prisma } from "@/lib/db"

// A SystemTarget can't be deleted while a Run, PipelineTask, RunSystem, or
// ScheduleSystem row still references it (foreign keys) — and we don't want to
// silently destroy that run/pipeline/schedule history to force the delete. Returns
// the subset of the given target ids that are referenced, so the UI can show an
// "in use" indicator instead of a Remove button that would fail.
export async function referencedTargetIds(ids: string[]): Promise<Set<string>> {
  const referenced = new Set<string>()
  if (ids.length === 0) return referenced
  const where = { systemTargetId: { in: ids } }
  const [runs, tasks, runSystems, scheduleSystems, pipelineTaskSystems] = await Promise.all([
    prisma.run.findMany({ where, select: { systemTargetId: true }, distinct: ["systemTargetId"] }),
    prisma.pipelineTask.findMany({ where, select: { systemTargetId: true }, distinct: ["systemTargetId"] }),
    prisma.runSystem.findMany({ where, select: { systemTargetId: true }, distinct: ["systemTargetId"] }),
    prisma.scheduleSystem.findMany({ where, select: { systemTargetId: true }, distinct: ["systemTargetId"] }),
    prisma.pipelineTaskSystem.findMany({ where, select: { systemTargetId: true }, distinct: ["systemTargetId"] }),
  ])
  for (const r of runs) if (r.systemTargetId) referenced.add(r.systemTargetId)
  for (const r of tasks) referenced.add(r.systemTargetId)
  for (const r of runSystems) referenced.add(r.systemTargetId)
  for (const r of scheduleSystems) referenced.add(r.systemTargetId)
  for (const r of pipelineTaskSystems) referenced.add(r.systemTargetId)
  return referenced
}

// Delete a target only when nothing references it. Never throws on a referenced
// target — that previously surfaced as a 500 on /systems (a raw foreign-key error
// escaping the server action). Returns { ok: false, reason: "in-use" } instead.
export async function deleteSystemTargetCore(id: string): Promise<{ ok: boolean; reason?: "in-use" }> {
  const referenced = await referencedTargetIds([id])
  if (referenced.has(id)) return { ok: false, reason: "in-use" }
  await prisma.systemTarget.delete({ where: { id } })
  return { ok: true }
}
