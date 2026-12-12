import Link from "next/link"
import { notFound } from "next/navigation"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { retryStage, skipStage, abandonTask } from "@/app/actions/pipeline"
import { MAX_STAGE_ATTEMPTS } from "@/app/actions/pipeline-core"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { StatusBadge } from "@/components/status-badge"
import { StageChips } from "@/components/pipeline-stage-chips"
import { AutoRefresh } from "@/components/auto-refresh"
import { humanizeStage } from "@/lib/humanize"

export default async function PipelineTaskPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser()
  const { id } = await params
  const task = await prisma.pipelineTask.findUnique({
    where: { id },
    include: {
      runs: { orderBy: { createdAt: "asc" }, include: { agent: true } },
      systemTarget: true,
      project: true,
    },
  })
  if (!task) notFound()

  const attempts = (task.stageAttempts as Record<string, number>) ?? {}
  const atCap = task.currentStage ? (attempts[task.currentStage] ?? 0) >= MAX_STAGE_ATTEMPTS : false

  return (
    <div className="space-y-8">
      <AutoRefresh />
      <header className="space-y-2">
        <h1 className="flex items-center gap-3 font-heading text-3xl tracking-tight">
          Task <StatusBadge status={task.status} />
        </h1>
        <p className="text-sm text-muted-foreground">{task.title}</p>
        <p className="text-sm text-accent-foreground">{humanizeStage(task)}</p>
        <p className="font-mono text-xs text-muted-foreground">
          {task.project.title} · {task.systemTarget.name}
          {task.branch ? ` · ${task.branch}` : ""}
        </p>
        <div className="greyline" />
      </header>

      <StageChips task={task} />

      {task.status === "COMPLETED" && task.skippedStages.length > 0 && (
        <div className="rounded-xl border border-l-2 border-l-status-warn bg-card p-4">
          <p className="font-mono text-xs text-status-warn">{task.findings}</p>
        </div>
      )}

      {task.status === "AWAITING_HUMAN" && (
        <div className="space-y-3 rounded-xl border border-l-2 border-l-status-warn bg-card p-4">
          <p className="font-mono text-xs text-status-warn">
            {task.currentStage} escalated{atCap ? " (attempt cap reached)" : ""}
          </p>
          <pre className="overflow-x-auto rounded-md border bg-background p-3 font-mono text-xs whitespace-pre-wrap text-muted-foreground">
            {task.findings ?? "(no findings)"}
          </pre>
          <form action={retryStage} className="space-y-2">
            <input type="hidden" name="id" value={task.id} />
            <details>
              <summary className="cursor-pointer font-mono text-xs text-muted-foreground">add context</summary>
              <Textarea name="context" placeholder="Optional context for the retry" className="mt-2" />
            </details>
            <div className="flex items-center gap-2">
              <Button type="submit" size="sm" disabled={atCap}>
                Retry stage
              </Button>
            </div>
          </form>
          <div className="flex items-center gap-2">
            <form action={skipStage}>
              <input type="hidden" name="id" value={task.id} />
              <Button variant="outline" size="sm" type="submit">Skip stage</Button>
            </form>
            <form action={abandonTask}>
              <input type="hidden" name="id" value={task.id} />
              <Button variant="destructive" size="sm" type="submit">Abandon</Button>
            </form>
          </div>
        </div>
      )}

      <section className="space-y-3">
        <h2 className="font-heading text-xl">Stage runs</h2>
        <ul className="space-y-2">
          {task.runs.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 rounded-xl border bg-card p-3 text-sm">
              <div className="min-w-0">
                <Link href={`/runs/${r.id}`} className="underline underline-offset-4">
                  {r.stage ?? "?"} — {r.agent?.name ?? "agent"}
                </Link>
                <p className="mt-1 font-mono text-xs text-muted-foreground">
                  {(r.verdict as { summary?: string } | null)?.summary ?? r.error ?? "…"}
                </p>
              </div>
              <StatusBadge status={r.status} />
            </li>
          ))}
          {task.runs.length === 0 && <li className="text-sm text-muted-foreground">No stage runs yet.</li>}
        </ul>
      </section>
    </div>
  )
}
