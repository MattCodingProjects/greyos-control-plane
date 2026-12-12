import { prisma } from "@/lib/db"
import { logActivity } from "@/lib/activity"
import { classifyTool } from "./policy"
import { StubDriver } from "./stub-driver"
import type { RunDriver } from "./types"
import type { Prisma } from "@prisma/client"

function driverFor(name: string): RunDriver {
  if (name === "stub") return new StubDriver()
  throw new Error(`Unknown driver: ${name}`)
}

async function addEvent(runId: string, type: string, content: Record<string, unknown>) {
  const seq = await prisma.runEvent.count({ where: { runId } })
  await prisma.runEvent.create({ data: { runId, seq, type, content: content as Prisma.InputJsonValue } })
}

async function executeTool(runId: string, tool: string, payload: Record<string, unknown>) {
  await addEvent(runId, "tool_call", { tool, payload })
  if (tool === "create_branch_artifact") {
    await prisma.artifact.create({
      data: { runId, kind: "branch", label: String(payload.branch ?? "unnamed-branch"), data: payload as Prisma.InputJsonValue },
    })
  }
  await addEvent(runId, "tool_result", { tool, result: "ok (stub)" })
  await logActivity({ actorType: "AGENT", runId, action: "tool.executed", detail: { tool } })
}

export async function processRun(runId: string): Promise<void> {
  // Optimistic claim: only the caller whose updateMany actually flips the
  // status gets to drive this run. This prevents two near-simultaneous
  // invocations (e.g. a double-click approve, or a double form post) from
  // both executing the same step.
  const claimedQueued = await prisma.run.updateMany({
    where: { id: runId, status: "QUEUED" },
    data: { status: "RUNNING", startedAt: new Date() },
  })

  if (claimedQueued.count !== 1) {
    const claimedAwaiting = await prisma.run.updateMany({
      where: { id: runId, status: "AWAITING_APPROVAL" },
      data: { status: "RUNNING" },
    })
    // A run already in RUNNING is owned by another in-flight invocation (see
    // the optimistic-claim note above) and must not be re-entered here. If
    // that owning invocation's process crashes mid-run, the run is left
    // orphaned in RUNNING with nothing left to claim it — recovering those
    // requires a future reaper (Phase 2) that can detect a stalled RUNNING
    // run and safely resume or fail it. Do NOT "fix" this by adding a
    // RUNNING claim here; that would let two invocations both believe they
    // own the run and reintroduce the double-execution race the optimistic
    // claim exists to prevent.
    if (claimedAwaiting.count === 0) return
  }

  try {
    if (claimedQueued.count === 1) {
      const queuedRun = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
      await prisma.project.update({ where: { id: queuedRun.projectId }, data: { status: "RUNNING" } })
      await addEvent(runId, "status", { text: "Run started" })
      await logActivity({ actorType: "AGENT", runId, action: "run.started", detail: { task: queuedRun.task } })
    }

    const run = await prisma.run.findUniqueOrThrow({ where: { id: runId } })

    const driver = driverFor(run.driver)
    const steps = driver.nextSteps(run.task, { deniedTools: run.deniedTools })
    let cursor = run.cursor

    while (cursor < steps.length) {
      const step = steps[cursor]

      if (step.kind === "message") {
        await addEvent(runId, "message", { text: step.text })
      } else if (step.kind === "tool_call") {
        if (classifyTool(step.tool) === "guarded") {
          const approval = await prisma.approval.findUnique({
            where: { runId_stepIndex: { runId, stepIndex: cursor } },
          })
          if (!approval) {
            await prisma.approval.create({
              data: { runId, stepIndex: cursor, toolName: step.tool, payload: step.payload as Prisma.InputJsonValue },
            })
            await prisma.run.update({ where: { id: runId }, data: { status: "AWAITING_APPROVAL", cursor } })
            await addEvent(runId, "approval_requested", { tool: step.tool, payload: step.payload })
            await logActivity({ actorType: "AGENT", runId, action: "approval.requested", detail: { tool: step.tool } })
            return
          }
          if (approval.status === "PENDING") {
            await prisma.run.update({ where: { id: runId }, data: { status: "AWAITING_APPROVAL", cursor } })
            return
          }
          // Fail-closed gate: only an explicit APPROVED may execute. Under
          // normal operation a DENIED approval never reaches here (denial
          // adds the tool to deniedTools, so the driver scripts a different,
          // non-guarded step at this index) — but if it does, that's a
          // driver-contract violation and we must refuse to execute rather
          // than silently falling through.
          if (approval.status !== "APPROVED") {
            throw new Error(
              `Guarded tool ${step.tool} at step ${cursor} was denied but re-scripted; refusing to execute`,
            )
          }
        }
        await executeTool(runId, step.tool, step.payload)
      } else {
        await addEvent(runId, "status", { text: step.summary })
        await prisma.run.update({
          where: { id: runId },
          data: { status: "COMPLETED", endedAt: new Date(), cursor },
        })
        await prisma.project.update({ where: { id: run.projectId }, data: { status: "REVIEW" } })
        await logActivity({ actorType: "AGENT", runId, action: "run.completed", detail: { summary: step.summary } })
        return
      }

      cursor++
      await prisma.run.update({ where: { id: runId }, data: { cursor } })
    }
  } catch (err) {
    await prisma.run.update({
      where: { id: runId },
      data: { status: "FAILED", endedAt: new Date(), error: String(err) },
    })
    await addEvent(runId, "status", { text: `Run failed: ${String(err)}` })
    await logActivity({ actorType: "SYSTEM", runId, action: "run.failed", detail: { error: String(err) } })
  }
}
