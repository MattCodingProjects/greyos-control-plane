import { prisma } from "@/lib/db"
import type { ActorType, Prisma } from "@prisma/client"

export async function logActivity(entry: {
  actorType: ActorType
  userId?: string
  runId?: string
  action: string
  detail?: Prisma.InputJsonValue
}) {
  await prisma.activityLog.create({ data: entry })
}
