import { prisma } from "@/lib/db"
import { logActivity } from "@/lib/activity"
import { nextSlotAfter } from "./schedule-slots"
import type { RunStatus } from "@prisma/client"

const ACTIVE_STATUSES: RunStatus[] = ["QUEUED", "RUNNING", "AWAITING_APPROVAL"]

// Turns every due, enabled schedule into a QUEUED ops run, then advances its slot.
// Called each pass of the worker loop. Returns the number of runs created.
export async function materializeDueSchedules(now: Date = new Date()): Promise<number> {
  const due = await prisma.schedule.findMany({
    where: { enabled: true, nextRunAt: { lte: now } },
    include: { systems: true },
  })
  let created = 0
  for (const s of due) {
    // Skip-if-active: never stack a second run while a prior occurrence is
    // still QUEUED/RUNNING/AWAITING_APPROVAL — just advance the slot.
    const active = await prisma.run.count({ where: { scheduleId: s.id, status: { in: ACTIVE_STATUSES } } })
    if (active === 0) {
      const run = await prisma.run.create({
        data: {
          projectId: s.projectId,
          task: s.task,
          driver: "claude",
          mode: "ops",
          readOnly: s.readOnly,
          scheduleId: s.id,
          createdById: s.createdById,
          systems: { create: s.systems.map((link) => ({ systemTargetId: link.systemTargetId })) },
        },
      })
      await logActivity({ actorType: "SYSTEM", runId: run.id, action: "run.scheduled", detail: { scheduleId: s.id, name: s.name } })
      created++
    }
    await prisma.schedule.update({
      where: { id: s.id },
      data: {
        lastRunAt: now,
        nextRunAt: nextSlotAfter(now, { cadence: s.cadence, hour: s.hour, minute: s.minute, weekday: s.weekday }),
      },
    })
  }
  return created
}
