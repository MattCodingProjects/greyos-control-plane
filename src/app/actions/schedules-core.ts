import { prisma } from "@/lib/db"
import { nextSlotAfter } from "@/worker/schedule-slots"

export const CADENCES = ["hourly", "daily", "weekly"] as const

export type ScheduleInput = {
  name: string
  projectId: string
  task: string
  readOnly: boolean
  systemTargetIds: string[]
  cadence: string
  hour: number
  minute: number
  weekday: number | null
}

function toInt(v: unknown): number | null {
  const s = String(v ?? "").trim()
  if (s === "") return null
  const n = Number(s)
  return Number.isInteger(n) ? n : null
}

export function validateScheduleInput(
  raw: Record<string, unknown>,
): { ok: true; value: ScheduleInput } | { ok: false; error: string } {
  const name = String(raw.name ?? "").trim()
  const projectId = String(raw.projectId ?? "").trim()
  const task = String(raw.task ?? "").trim()
  const cadence = String(raw.cadence ?? "").trim()
  const systemTargetIds = (Array.isArray(raw.systemTargetIds) ? raw.systemTargetIds : []).map(String).filter(Boolean)
  const readOnly = String(raw.readOnly ?? "true") === "true"

  if (!name) return { ok: false, error: "name is required" }
  if (!projectId) return { ok: false, error: "project is required" }
  if (!task) return { ok: false, error: "task is required" }
  if (systemTargetIds.length === 0) return { ok: false, error: "at least one system is required" }
  if (!(CADENCES as readonly string[]).includes(cadence)) return { ok: false, error: "invalid cadence" }

  const hour = toInt(raw.hour) ?? 9
  const minute = toInt(raw.minute) ?? 0
  if (hour < 0 || hour > 23) return { ok: false, error: "hour must be 0-23" }
  if (minute < 0 || minute > 59) return { ok: false, error: "minute must be 0-59" }

  let weekday: number | null = null
  if (cadence === "weekly") {
    weekday = toInt(raw.weekday)
    if (weekday === null || weekday < 0 || weekday > 6) return { ok: false, error: "weekly needs a weekday (0-6)" }
  }

  return { ok: true, value: { name, projectId, task, readOnly, systemTargetIds, cadence, hour, minute, weekday } }
}

export async function createScheduleCore(
  input: ScheduleInput,
  userId: string,
  now: Date,
): Promise<{ ok: boolean; id?: string; error?: string }> {
  const nextRunAt = nextSlotAfter(now, { cadence: input.cadence, hour: input.hour, minute: input.minute, weekday: input.weekday })
  const s = await prisma.schedule.create({
    data: {
      name: input.name,
      projectId: input.projectId,
      task: input.task,
      readOnly: input.readOnly,
      cadence: input.cadence,
      hour: input.hour,
      minute: input.minute,
      weekday: input.weekday,
      nextRunAt,
      createdById: userId,
      systems: { create: input.systemTargetIds.map((systemTargetId) => ({ systemTargetId })) },
    },
  })
  return { ok: true, id: s.id }
}

export async function toggleScheduleCore(id: string, enabled: boolean, now: Date): Promise<void> {
  const s = await prisma.schedule.findUniqueOrThrow({ where: { id } })
  // On re-enable, recompute nextRunAt from now so a long-disabled schedule never
  // fires a stale slot the moment it comes back on.
  const nextRunAt = enabled
    ? nextSlotAfter(now, { cadence: s.cadence, hour: s.hour, minute: s.minute, weekday: s.weekday })
    : s.nextRunAt
  await prisma.schedule.update({ where: { id }, data: { enabled, nextRunAt } })
}

export async function deleteScheduleCore(id: string): Promise<void> {
  // ScheduleSystem cascades; materialized runs keep their history (Run.scheduleId
  // nulls via onDelete: SetNull).
  await prisma.schedule.delete({ where: { id } })
}
