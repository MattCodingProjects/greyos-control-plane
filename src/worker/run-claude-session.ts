import { prisma } from "@/lib/db"
import { logActivity } from "@/lib/activity"
import { createWorktree } from "./worktree"
import { getClaudeToken } from "@/lib/claude-token"
import { resolveToolPermission } from "./approval-gate"
import { runOpsSession } from "./ops-run"
import { composeStagePrompt } from "./pipeline-stages"
import { loadOpsToolset, recordOpsToolResult } from "./ops-toolset"
import type { AgentSession, AgentEvent, OpsToolSpec } from "./agent"
import { Prisma } from "@prisma/client"
import { addEvent, redactSecrets, redactJson } from "./events"
import { z } from "zod"
import { runKey } from "@/lib/notify/keys"
import { runLink } from "@/lib/notify/links"
import { renderNotification } from "@/lib/notify/render"
import { enqueueNotification } from "@/lib/notify/outbox"

type RunRow = {
  id: string
  task: string
  projectId: string
  systemTargetId: string | null
  claudeSessionId: string | null
  mode: string
  pipelineTaskId?: string | null
  stage?: string | null
  agentId?: string | null
  readOnly?: boolean
  scheduleId?: string | null
}

export async function runClaudeSession(run: RunRow, session: AgentSession): Promise<void> {
  if (run.mode === "ops") {
    return runOpsSession(run, session)
  }
  if (run.pipelineTaskId) {
    return runPipelineStage(run as RunRow & { pipelineTaskId: string }, session)
  }
  try {
    if (!run.systemTargetId) throw new Error("Claude run has no systemTargetId")
    const target = await prisma.systemTarget.findUniqueOrThrow({ where: { id: run.systemTargetId } })
    if (!target.repoPath) throw new Error(`SystemTarget ${target.name} has no repoPath`)

    const token = await getClaudeToken()
    if (!token) throw new Error("claude-auth: no Claude OAuth token configured")

    const secrets = [token, process.env.GREYOS_ENCRYPTION_KEY, process.env.AUTH_SECRET, process.env.DATABASE_URL].filter(
      (s): s is string => typeof s === "string" && s.length >= 8,
    )

    const { path, branch } = await createWorktree(target.repoPath, run.id)
    await prisma.artifact.create({
      data: { runId: run.id, kind: "branch", label: branch, data: { branch, worktree: path } as Prisma.InputJsonValue },
    })
    await addEvent(run.id, "status", { text: `Worktree ready on ${branch}` })

    // Mixed code+ops: a code run with RunSystem links gets the greyops tools
    // mounted NEXT TO its built-in tools (unlike ops mode: no noBuiltinTools,
    // no non-greyops hard-deny). Reads auto-run; writes pause for approval via
    // the same classifier. hasSystems=false → plain code run, no greyops server.
    const toolset = await loadOpsToolset(run.id)
    if (toolset.hasSystems) {
      // Same ≥8-char filter the base secrets list uses — a shorter string in the
      // redaction list would false-positive on ordinary transcript text.
      secrets.push(...toolset.systemSecrets.filter((s) => s.length >= 8))
      await addEvent(run.id, "status", { text: `Live-system access: ${toolset.kinds.join(", ")}` })
    }

    await session.run({
      prompt: run.task,
      cwd: path,
      env: { CLAUDE_CODE_OAUTH_TOKEN: token },
      resumeSessionId: run.claudeSessionId ?? undefined,
      opsTools: toolset.hasSystems ? toolset.opsTools : undefined,
      canUseTool: (toolName, input) => resolveToolPermission(run.id, toolName, input, { secrets, deployCommand: target.deployCommand }),
      onEvent: async (e: AgentEvent) => {
        if (e.kind === "session") {
          await prisma.run.update({ where: { id: run.id }, data: { claudeSessionId: e.sessionId } })
        } else if (e.kind === "message") {
          await addEvent(run.id, "message", { text: redactSecrets(e.text, secrets) })
        } else if (e.kind === "tool_call") {
          await addEvent(run.id, "tool_call", { tool: e.tool, payload: redactJson(e.input, secrets) })
        } else if (e.kind === "tool_result") {
          await addEvent(run.id, "tool_result", { tool: e.tool, result: redactSecrets(e.result, secrets) })
          if (e.tool.startsWith("mcp__greyops__")) {
            await recordOpsToolResult(run.id, e.tool)
          } else {
            await logActivity({ actorType: "AGENT", runId: run.id, action: "tool.executed", detail: { tool: e.tool } })
          }
        } else {
          await addEvent(run.id, "status", { text: e.summary })
          await prisma.run.update({ where: { id: run.id }, data: { status: "COMPLETED", endedAt: new Date() } })
          await prisma.project.update({ where: { id: run.projectId }, data: { status: "REVIEW" } })
          await logActivity({ actorType: "AGENT", runId: run.id, action: "run.completed", detail: { summary: e.summary } })
          if (!run.pipelineTaskId) {
            const { subject, body } = renderNotification({ kind: "run_completed", title: run.task, detail: e.summary, link: runLink(run.id) })
            await enqueueNotification({ dedupeKey: runKey(run.id, "COMPLETED"), kind: "run_completed", subject, body, link: runLink(run.id) })
          }
        }
      },
    })
  } catch (err) {
    await prisma.run.update({
      where: { id: run.id },
      data: { status: "FAILED", endedAt: new Date(), error: String(err) },
    })
    await addEvent(run.id, "status", { text: `Run failed: ${String(err)}` })
    await logActivity({ actorType: "SYSTEM", runId: run.id, action: "run.failed", detail: { error: String(err) } })
    if (!run.pipelineTaskId) {
      const { subject, body } = renderNotification({ kind: "run_failed", title: run.task, detail: String(err), link: runLink(run.id) })
      await enqueueNotification({ dedupeKey: runKey(run.id, "FAILED"), kind: "run_failed", subject, body, link: runLink(run.id) })
    }
  }
}

async function runPipelineStage(run: RunRow & { pipelineTaskId: string }, session: AgentSession): Promise<void> {
  try {
    const task = await prisma.pipelineTask.findUniqueOrThrow({
      where: { id: run.pipelineTaskId },
      include: { systemTarget: true },
    })
    if (["ABANDONED", "FAILED", "COMPLETED"].includes(task.status)) {
      throw new Error("pipeline: task is " + task.status.toLowerCase() + " — stage run cancelled")
    }
    const stage = run.stage ?? "IMPLEMENT"
    const agent = run.agentId
      ? await prisma.agent.findUniqueOrThrow({ where: { id: run.agentId } })
      : null
    if (!agent) throw new Error("pipeline: stage run has no agent")

    const token = await getClaudeToken()
    if (!token) throw new Error("claude-auth: no Claude OAuth token configured")
    const secrets = [token, process.env.GREYOS_ENCRYPTION_KEY, process.env.AUTH_SECRET, process.env.DATABASE_URL].filter(
      (s): s is string => typeof s === "string" && s.length >= 8,
    )

    // Worktree: IMPLEMENT creates it; every later stage reuses it.
    let cwd: string
    if (stage === "IMPLEMENT") {
      if (!task.systemTarget.repoPath) throw new Error(`SystemTarget ${task.systemTarget.name} has no repoPath`)
      const { path, branch } = await createWorktree(task.systemTarget.repoPath, run.id)
      cwd = path
      await prisma.pipelineTask.update({ where: { id: task.id }, data: { branch, worktreePath: path } })
      await prisma.artifact.create({
        data: { runId: run.id, kind: "branch", label: branch, data: { branch, worktree: path } as Prisma.InputJsonValue },
      })
      await addEvent(run.id, "status", { text: `Worktree ready on ${branch}` })
    } else {
      if (!task.worktreePath) throw new Error("pipeline: no worktree recorded for this task (IMPLEMENT must run first)")
      cwd = task.worktreePath
      await addEvent(run.id, "status", { text: `Stage ${stage} in ${task.worktreePath}` })
    }

    // Mixed code+ops: stage runs inherit the task's system links (copied to
    // RunSystem at stage-enqueue). Same mount rules as plain mixed code runs.
    const toolset = await loadOpsToolset(run.id)
    if (toolset.hasSystems) {
      // Same ≥8-char filter the base secrets list uses — a shorter string in the
      // redaction list would false-positive on ordinary transcript text.
      secrets.push(...toolset.systemSecrets.filter((s) => s.length >= 8))
      await addEvent(run.id, "status", { text: `Live-system access: ${toolset.kinds.join(", ")}` })
    }

    // Prior pass summaries, in canonical creation order.
    const priorRuns = await prisma.run.findMany({
      where: { pipelineTaskId: task.id, id: { not: run.id }, verdict: { not: Prisma.JsonNull } },
      orderBy: { createdAt: "asc" },
      select: { stage: true, verdict: true },
    })
    const priorSummaries = priorRuns
      .filter((r) => (r.verdict as { verdict?: string } | null)?.verdict === "pass" && r.stage !== stage)
      .map((r) => ({ stage: r.stage ?? "?", summary: ((r.verdict as { summary?: string })?.summary ?? "").trim() }))
      .filter((s) => s.summary)

    const prompt = composeStagePrompt({
      persona: agent.persona,
      stage,
      taskTitle: task.title,
      priorSummaries,
      retryContext: task.retryContext ?? null,
      deployCommand: task.systemTarget.deployCommand,
    })

    const pipelineTools: OpsToolSpec[] = [
      {
        name: "submit_verdict",
        description:
          "Report this stage's outcome. Call exactly once before finishing. verdict: pass | escalate.",
        schema: {
          verdict: z.enum(["pass", "escalate"]).describe("pass to advance, escalate to pause for a human"),
          summary: z.string().describe("One paragraph: what you did or observed"),
          findings: z.string().default("").describe("For escalate: what the human must look at"),
        },
        handler: async (args) => {
          const v = redactJson(
            { verdict: String(args.verdict ?? "escalate"), summary: String(args.summary ?? ""), findings: String(args.findings ?? "") },
            secrets,
          )
          await prisma.run.update({ where: { id: run.id }, data: { verdict: v as Prisma.InputJsonValue } })
          return "verdict recorded"
        },
      },
    ]

    const deployStage = stage === "DEPLOY"
    const pushStage = stage === "PUSH"
    await session.run({
      prompt,
      cwd,
      env: { CLAUDE_CODE_OAUTH_TOKEN: token },
      resumeSessionId: run.claudeSessionId ?? undefined,
      model: agent.model,
      pipelineTools,
      opsTools: toolset.hasSystems ? toolset.opsTools : undefined,
      canUseTool: (toolName, input) => resolveToolPermission(run.id, toolName, input, { secrets, deployStage, pushStage, deployCommand: task.systemTarget.deployCommand }),
      onEvent: async (e: AgentEvent) => {
        if (e.kind === "session") {
          await prisma.run.update({ where: { id: run.id }, data: { claudeSessionId: e.sessionId } })
        } else if (e.kind === "message") {
          await addEvent(run.id, "message", { text: redactSecrets(e.text, secrets) })
        } else if (e.kind === "tool_call") {
          await addEvent(run.id, "tool_call", { tool: e.tool, payload: redactJson(e.input, secrets) })
        } else if (e.kind === "tool_result") {
          await addEvent(run.id, "tool_result", { tool: e.tool, result: redactSecrets(e.result, secrets) })
          if (e.tool.startsWith("mcp__greyops__")) {
            await recordOpsToolResult(run.id, e.tool)
          } else {
            await logActivity({ actorType: "AGENT", runId: run.id, action: "tool.executed", detail: { tool: e.tool } })
          }
        } else {
          await addEvent(run.id, "status", { text: e.summary })
          // NOTE: unlike plain code runs, pipeline stage runs do NOT flip the
          // project to REVIEW — the PipelineTask carries the lifecycle.
          await prisma.run.update({ where: { id: run.id }, data: { status: "COMPLETED", endedAt: new Date() } })
          await logActivity({ actorType: "AGENT", runId: run.id, action: "run.completed", detail: { summary: e.summary, stage } })
        }
      },
    })
  } catch (err) {
    await prisma.run.update({
      where: { id: run.id },
      data: { status: "FAILED", endedAt: new Date(), error: String(err) },
    })
    await addEvent(run.id, "status", { text: `Run failed: ${String(err)}` })
    await logActivity({ actorType: "SYSTEM", runId: run.id, action: "run.failed", detail: { error: String(err) } })
  }
}
