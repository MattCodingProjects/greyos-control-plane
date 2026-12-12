import Link from "next/link"
import { notFound } from "next/navigation"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { startRun } from "@/app/actions/runs"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { StatusBadge } from "@/components/status-badge"

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser()
  const { id } = await params
  const project = await prisma.project.findUnique({
    where: { id },
    include: { goal: true, runs: { orderBy: { createdAt: "desc" } } },
  })
  if (!project) notFound()

  const targets = await prisma.systemTarget.findMany({
    where: { repoPath: { not: null } },
    orderBy: { name: "asc" },
  })

  const apiTargets = await prisma.systemTarget.findMany({
    where: { apiBaseUrl: { not: null } },
    orderBy: { name: "asc" },
  })

  const selectClass = "h-9 rounded-md border bg-secondary px-2 text-sm"

  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <h1 className="flex items-center gap-3 font-heading text-3xl tracking-tight">
          {project.title} <StatusBadge status={project.status} />
        </h1>
        <p className="font-mono text-xs text-muted-foreground">goal: {project.goal.title}</p>
        <div className="greyline" />
        <p className="text-sm text-muted-foreground">{project.brief}</p>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>New Run</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={startRun} className="space-y-3">
            <input type="hidden" name="projectId" value={project.id} />
            <div className="flex flex-wrap gap-3">
              <select name="driver" defaultValue="stub" className={selectClass}>
                <option value="stub">Stub (demo)</option>
                <option value="claude">Claude (agent)</option>
              </select>
              <select name="mode" defaultValue="code" className={selectClass}>
                <option value="code">Code (repo agent)</option>
                <option value="ops">Ops (operate live systems)</option>
              </select>
            </div>
            {targets.length > 0 && (
              <select name="systemTargetId" className={`${selectClass} w-full`}>
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} — {t.repoPath}
                  </option>
                ))}
              </select>
            )}
            {apiTargets.length > 0 && (
              <fieldset className="rounded-md border p-3">
                <legend className="px-1 font-mono text-[10px] tracking-widest text-text-dim uppercase">
                  Systems to operate
                </legend>
                <p className="mb-1 text-xs text-muted-foreground">
                  Optional in Code mode — the agent gets these systems&apos; tools alongside the repo; reads auto-run, writes pause for approval.
                </p>
                <div className="space-y-1">
                  {apiTargets.map((t) => (
                    <label key={t.id} className="flex items-center gap-2 rounded px-1 py-0.5 text-sm hover:bg-accent">
                      <input type="checkbox" name="systemTargetIds" value={t.id} className="accent-[#006cb7]" />
                      {t.name} <span className="font-mono text-xs text-muted-foreground">({t.kind})</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <Textarea name="task" placeholder="What should the agent do?" required />
            <Button type="submit">Start run</Button>
          </form>
        </CardContent>
      </Card>

      <section className="space-y-3">
        <h2 className="font-heading text-xl">Runs</h2>
        {project.runs.length === 0 && <p className="text-sm text-muted-foreground">No runs yet.</p>}
        <ul className="space-y-2">
          {project.runs.map((run) => (
            <li key={run.id} className="flex items-center justify-between gap-3 rounded-xl border bg-card p-3 text-sm">
              <div className="min-w-0">
                <Link href={`/runs/${run.id}`} className="underline underline-offset-4">
                  {run.task}
                </Link>
                <p className="mt-1 font-mono text-xs text-muted-foreground">
                  {run.driver}
                  {run.driver === "claude" ? ` · ${run.mode}` : ""}
                </p>
              </div>
              <StatusBadge status={run.status} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
