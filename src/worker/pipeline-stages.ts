export const STAGE_ORDER = ["IMPLEMENT", "VERIFY", "REVIEW", "PUSH", "DEPLOY"] as const

export function nextEnabledStage(enabledStages: string[], after: string | null): string | null {
  const enabled = new Set(enabledStages)
  const startIdx = after === null ? 0 : STAGE_ORDER.indexOf(after as (typeof STAGE_ORDER)[number]) + 1
  for (let i = startIdx; i < STAGE_ORDER.length; i++) {
    if (enabled.has(STAGE_ORDER[i])) return STAGE_ORDER[i]
  }
  return null
}

const VERDICT_CONTRACT = `Before you finish, you MUST call mcp__pipeline__submit_verdict exactly once:
- verdict "pass" with a one-paragraph summary of what you did/observed, or
- verdict "escalate" with a summary plus findings describing what a human must decide.
A session that ends without a verdict is treated as an escalation.`

export function stageTemplate(stage: string, deployCommand?: string | null): string {
  switch (stage) {
    case "IMPLEMENT":
      return `Your stage: IMPLEMENT. Do the task in this worktree. Make the smallest correct change, follow the repo's existing patterns, and commit your work (git add + git commit) with a clear message. If the task is unclear or impossible, escalate instead of guessing.`
    case "VERIFY":
      return `Your stage: VERIFY. Run this repository's tests and build and report exactly what you observe. You may write scratch files if needed but do not change product code. Verdict pass only if everything is green; otherwise escalate with the failing output in findings.`
    case "REVIEW":
      return `Your stage: REVIEW. Read the full diff of this branch against its base (git diff main...HEAD or the repo's default branch). Fix findings that have one obvious, low-risk solution directly and commit the fixes. Escalate findings that need judgment, design decisions, or carry risk — put them in findings. Verdict pass if the branch is sound after your fixes.`
    case "PUSH":
      return `Your stage: PUSH. Ship your committed changes by fast-forwarding them onto the remote's DEFAULT branch so the DEPLOY stage picks them up. First detect the default branch (run \`git remote show origin | sed -n 's/.*HEAD branch: //p'\` — usually main or master), then run \`git push origin HEAD:<default-branch>\`. If the push is rejected (non-fast-forward, or no remote configured), escalate with the exact error. Never force-push.`
    case "DEPLOY":
      return `Your stage: DEPLOY. Run exactly this command in the worktree and nothing else:\n\n${deployCommand ?? "(no deploy command configured — escalate)"}\n\nReport its full output. Verdict pass if it succeeds, escalate with the output otherwise.`
    default:
      return `Your stage: ${stage}. Escalate: unknown stage.`
  }
}

export function composeStagePrompt(args: {
  persona: string
  stage: string
  taskTitle: string
  priorSummaries: { stage: string; summary: string }[]
  retryContext?: string | null
  deployCommand?: string | null
}): string {
  const prior =
    args.priorSummaries.length > 0
      ? `\n\nWhat happened in earlier stages:\n${args.priorSummaries.map((s) => `- ${s.stage}: ${s.summary}`).join("\n")}`
      : ""
  const retry = args.retryContext ? `\n\nRetry context from the human:\n${args.retryContext}` : ""
  return `${args.persona}

${stageTemplate(args.stage, args.deployCommand)}

The task:
${args.taskTitle}${prior}${retry}

${VERDICT_CONTRACT}`
}
