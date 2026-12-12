import Link from "next/link"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { createPipelineTask } from "@/app/actions/pipeline"
import { STAGE_ORDER } from "@/worker/pipeline-stages"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { PageTitle } from "@/components/page-title"
import { StatusBadge } from "@/components/status-badge"
import { AutoRefresh } from "@/components/auto-refresh"
import { StageChips } from "@/components/pipeline-stage-chips"
import { humanizeStage } from "@/lib/humanize"

export default async function PipelinePage() {
  await requireUser()
  const [tasks, projects, targets, apiTargets] = await Promise.all([
    prisma.pipelineTask.findMany({
      orderBy: { createdAt: "desc" },
      include: { runs: { orderBy: { createdAt: "asc" } }, systemTarget: true },
    }),
    prisma.project.findMany({ orderBy: { createdAt: "desc" } }),
    prisma.systemTarget.findMany({ where: { repoPath: { not: null } }, orderBy: { name: "asc" } }),
    prisma.systemTarget.findMany({ where: { apiBaseUrl: { not: null } }, orderBy: { name: "asc" } }),
  ])

  return (
    <div className="space-y-8">
      <AutoRefresh />
      <PageTitle title="Pipeline" subtitle="Write a task. The agents take it from there." />

      <Card>
        <CardHeader>
          <CardTitle>Queue a task</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createPipelineTask} className="space-y-3">
            <Textarea name="title" placeholder="What needs doing?" required />
            <div className="flex flex-wrap gap-3">
              <select name="projectId" className="h-9 rounded-md border bg-secondary px-2 text-sm" required>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>{p.title}</option>
                ))}
              </select>
              <select name="systemTargetId" className="h-9 rounded-md border bg-secondary px-2 text-sm" required>
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-3">
              {STAGE_ORDER.map((s) => (
                <label key={s} className="flex items-center gap-1.5 font-mono text-xs">
                  <input
                    type="checkbox" name="stages" value={s}
                    defaultChecked={s === "IMPLEMENT"} disabled={s === "IMPLEMENT"}
                    className="accent-[#006cb7]"
                  />
                  {s}
                </label>
              ))}
            </div>
            {apiTargets.length > 0 && (
              <fieldset className="rounded-md border p-3">
                <legend className="px-1 font-mono text-[10px] tracking-widest text-text-dim uppercase">
                  Live-system access (optional)
                </legend>
                <p className="mb-1 text-xs text-muted-foreground">
                  Every enabled stage gets these systems&apos; tools — reads auto-run, writes pause for approval.
                </p>
                <div className="space-y-1">
                  {apiTargets.map((t) => (
                    <label key={t.id} className="flex items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-accent">
                      <input type="checkbox" name="opsSystemTargetIds" value={t.id} className="accent-[#006cb7]" />
                      {t.name} <span className="font-mono text-xs text-muted-foreground">({t.kind})</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <p className="font-mono text-xs text-text-dim">
              IMPLEMENT always runs. DEPLOY only runs for repos with a deploy command. Each enabled stage runs its own agent session.
            </p>
            <Button type="submit">Queue task</Button>
          </form>
        </CardContent>
      </Card>

      <ul className="space-y-3">
        {tasks.map((t) => (
          <li key={t.id} className="rounded-xl border bg-card p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <Link href={`/pipeline/${t.id}`} className="underline underline-offset-4">
                  {t.title}
                </Link>
                <p className="mt-1 font-mono text-xs text-muted-foreground">
                  {t.systemTarget.name}
                  {t.branch ? ` · ${t.branch}` : ""}
                </p>
                <p className="mt-1 text-sm text-accent-foreground">{humanizeStage(t)}</p>
              </div>
              <StatusBadge status={t.status} />
            </div>
            <div className="mt-3 opacity-80"><StageChips task={t} /></div>
          </li>
        ))}
      </ul>
    </div>
  )
}
