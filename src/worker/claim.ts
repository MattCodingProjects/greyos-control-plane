import { prisma } from "@/lib/db"

export async function claimNextRun(workerId: string): Promise<string | null> {
  const candidate = await prisma.run.findFirst({
    where: { status: "QUEUED", driver: "claude" },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  })
  if (!candidate) return null
  const claimed = await prisma.run.updateMany({
    where: { id: candidate.id, status: "QUEUED" },
    data: { status: "RUNNING", startedAt: new Date(), workerId, workerHeartbeatAt: new Date() },
  })
  return claimed.count === 1 ? candidate.id : null
}

export async function reapStaleRuns(olderThanMs: number): Promise<number> {
  const cutoff = new Date(Date.now() - olderThanMs)
  const res = await prisma.run.updateMany({
    where: {
      driver: "claude",
      status: { in: ["RUNNING", "AWAITING_APPROVAL"] },
      workerHeartbeatAt: { lt: cutoff },
    },
    data: { status: "FAILED", endedAt: new Date(), error: "worker-stale" },
  })
  return res.count
}
