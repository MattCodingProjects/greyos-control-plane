import "dotenv/config"
import { prisma } from "@/lib/db"
import { claimNextRun, reapStaleRuns } from "./claim"
import { runClaudeSession } from "./run-claude-session"
import { ClaudeAgentSession } from "./claude-agent-session"
import { startQueuedTasks, advanceFinishedStages } from "./pipeline"
import { materializeDueSchedules } from "./scheduler"
import { drainNotifications } from "./notifier"
import { EmailChannel } from "@/lib/notify/email-channel"

const WORKER_ID = process.env.WORKER_ID ?? `worker-${process.pid}`
const IDLE_SLEEP_MS = 2000
const REAP_AGE_MS = 60_000

let activeRunId: string | null = null
const notifyChannel = new EmailChannel()

// Keep the active run's heartbeat fresh so the reaper never fails a run this
// worker is genuinely driving (including one legitimately awaiting approval).
async function heartbeat() {
  if (!activeRunId) return
  await prisma.run
    .update({ where: { id: activeRunId }, data: { workerHeartbeatAt: new Date() } })
    .catch((e) => console.error(`[greyos-worker] heartbeat update failed:`, e))
}

// Reentrancy guard: an in-flight drain must never overlap with another tick
// of the same interval (e.g. a slow SMTP send still running when the next
// 5s tick fires).
let drainInFlight = false
async function drainTick() {
  if (drainInFlight) return
  drainInFlight = true
  try {
    await drainNotifications(notifyChannel)
  } finally {
    drainInFlight = false
  }
}

async function loop() {
  console.log(`[greyos-worker] ${WORKER_ID} started`)
  const beat = setInterval(heartbeat, 5000)
  // Notification drain runs on its own interval, independent of the
  // run-claiming loop below. The loop blocks for the duration of a run
  // (including polling for approval resolution via runClaudeSession), which
  // previously starved the drain step and left "approval needed" emails
  // PENDING until the human had already approved. Decoupling it here means
  // the drain fires on schedule regardless of what the loop is blocked on.
  const drainTimer = setInterval(() => {
    drainTick().catch((e) => console.error("[notify] drain failed:", e))
  }, 5000)
  try {
    for (;;) {
      await materializeDueSchedules()
      await startQueuedTasks()
      await advanceFinishedStages()
      await reapStaleRuns(REAP_AGE_MS)
      const runId = await claimNextRun(WORKER_ID)
      if (!runId) {
        await new Promise((r) => setTimeout(r, IDLE_SLEEP_MS))
        continue
      }
      activeRunId = runId
      console.log(`[greyos-worker] running ${runId}`)
      const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
      await runClaudeSession(run, new ClaudeAgentSession())
      activeRunId = null
    }
  } finally {
    clearInterval(beat)
    clearInterval(drainTimer)
  }
}

loop().catch((e) => {
  console.error(e)
  process.exit(1)
})
