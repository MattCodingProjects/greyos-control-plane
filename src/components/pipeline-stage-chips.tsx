import { STAGE_ORDER } from "@/worker/pipeline-stages"

export type PipelineTaskView = {
  status: string
  currentStage: string | null
  enabledStages: string[]
  skippedStages?: string[]
  runs: { stage: string | null; status: string; verdict: unknown }[]
}

export function stageState(task: PipelineTaskView, stage: string): "pending" | "running" | "awaiting" | "passed" | "failed" | "skipped" {
  if (!task.enabledStages.includes(stage)) return "skipped"
  if (task.skippedStages?.includes(stage)) return "skipped"
  const latest = [...task.runs].reverse().find((r) => r.stage === stage)
  if (task.currentStage === stage) {
    if (task.status === "AWAITING_HUMAN") return "awaiting"
    if (task.status === "FAILED") return "failed"
    if (task.status === "RUNNING") return "running"
  }
  if (latest && latest.status === "COMPLETED" && (latest.verdict as { verdict?: string } | null)?.verdict === "pass") return "passed"
  if (latest && (latest.status === "FAILED" || task.status === "FAILED")) return "failed"
  return "pending"
}

function chipClass(state: ReturnType<typeof stageState>): string {
  const base = "inline-flex items-center rounded border px-1.5 py-px font-mono text-[11px] tracking-wider uppercase"
  switch (state) {
    case "running": return `${base} text-accent-foreground border-accent-foreground/40`
    case "awaiting": return `${base} text-status-warn border-status-warn/40`
    case "passed": return `${base} text-status-good border-status-good/40`
    case "failed": return `${base} text-status-bad border-status-bad/40`
    default: return `${base} text-text-dim border-greyline-dim`
  }
}

export function StageChips({ task }: { task: PipelineTaskView }) {
  return (
    <div className="flex flex-wrap gap-2">
      {STAGE_ORDER.map((s) => (
        <span key={s} className={chipClass(stageState(task, s))}>{s}</span>
      ))}
    </div>
  )
}
