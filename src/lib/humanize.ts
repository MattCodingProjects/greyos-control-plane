export const STAGE_LABELS: Record<string, string> = {
  IMPLEMENT: "implementing",
  VERIFY: "verifying",
  REVIEW: "reviewing",
  PUSH: "pushing",
  DEPLOY: "deploying",
}

// A skipped stage never ran — whatever it ships (a push, a deploy) did not
// happen, so a completion that skipped stages must never read as a clean one.
export function skippedStagesNote(skippedStages: string[]): string | null {
  if (skippedStages.length === 0) return null
  return `Completed with skipped stages: ${skippedStages.join(", ")}. A skipped stage never ran — whatever it was meant to ship did not happen.`
}

export function humanizeStage(task: {
  status: string
  currentStage: string | null
  enabledStages: string[]
  skippedStages?: string[]
}): string {
  switch (task.status) {
    case "COMPLETED":
      return task.skippedStages?.length
        ? `done — but ${task.skippedStages.join(", ")} skipped`
        : "done"
    case "FAILED": return "failed"
    case "ABANDONED": return "abandoned"
    case "QUEUED": return "queued"
    case "AWAITING_HUMAN": return "waiting for you"
  }
  // RUNNING
  const stage = task.currentStage
  if (!stage) return "working…"
  const idx = task.enabledStages.indexOf(stage)
  const label = STAGE_LABELS[stage] ?? stage.toLowerCase()
  return idx >= 0
    ? `${label}… (stage ${idx + 1} of ${task.enabledStages.length})`
    : `${label}…`
}

export function humanizeApproval(toolName: string, payload: unknown): string {
  if (toolName === "Bash") {
    const cmd = String((payload as { command?: unknown })?.command ?? "").trim()
    // Most specific / most informative first. The deploy label only fires on an
    // actual deploy INVOCATION (run-script, script, or deploy CLI) — never the
    // bare word "deploy", which shows up in filenames, grep terms, and messages.
    if (/(^|\s)(curl|wget|nc|ncat|ssh|scp|rsync)(\s|$)/i.test(cmd)) return `wants to reach the network: ${cmd}`
    if (/\bgit\b[\s\S]*\bpush\b/i.test(cmd)) return "wants to push the branch"
    if (/\b(npm|yarn|pnpm)\s+publish\b|\bdocker\s+push\b|\bgh\s+release\b/i.test(cmd)) return "wants to publish"
    if (
      /\b(?:npm|yarn|pnpm|bun|make|rake)\s+(?:run\s+)?[\w:.-]*\b(?:deploy|release)\b/i.test(cmd) ||
      /(?:^|[\n;&|(`]|&&|\|\||\b(?:sh|bash|zsh|npx)\s+)\s*\.?\/?[\w./-]*\b(?:deploy|release)\b/i.test(cmd) ||
      /\b(?:vercel|wrangler|netlify|flyctl|fly|serverless|sls|pulumi|kamal|cap|eb)\b/i.test(cmd)
    )
      return "wants to run the deploy command"
    return `wants to run: ${cmd.length > 60 ? cmd.slice(0, 60) + "…" : cmd}`
  }
  if (toolName.startsWith("mcp__")) {
    const bare = toolName.split("__").pop() ?? toolName
    return `wants to use ${bare}`
  }
  return `wants to use ${toolName}`
}

export function humanizeRunStatus(status: string): string {
  switch (status) {
    case "QUEUED": return "queued"
    case "RUNNING": return "working…"
    case "AWAITING_APPROVAL": return "waiting for you"
    case "COMPLETED": return "done"
    case "FAILED": return "failed"
    default: return status.toLowerCase()
  }
}
