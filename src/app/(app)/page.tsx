import Link from "next/link"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { approveApproval, denyApproval } from "@/app/actions/approvals"
import { retryStage, skipStage, abandonTask } from "@/app/actions/pipeline"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { AutoRefresh } from "@/components/auto-refresh"
import { PageTitle } from "@/components/page-title"
import { humanizeStage, humanizeApproval } from "@/lib/humanize"

function startOfToday(): Date {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d
}

export default async function InboxPage() {
  await requireUser()
  const [approvals, awaiting, working, doneTasks] = await Promise.all([
    prisma.approval.findMany({
      where: { status: "PENDING" },
      orderBy: { requestedAt: "asc" },
      include: { run: { include: { project: true } } },
    }),
    prisma.pipelineTask.findMany({
      where: { status: "AWAITING_HUMAN" },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.pipelineTask.findMany({
      where: { status: { in: ["QUEUED", "RUNNING"] } },
      orderBy: { updatedAt: "desc" },
    }),
    prisma.pipelineTask.findMany({
      where: { status: "COMPLETED", updatedAt: { gte: startOfToday() } },
      orderBy: { updatedAt: "desc" },
      take: 10,
    }),
  ])

  const needsYou = approvals.length + awaiting.length

  return (
    <div className="space-y-10">
      <AutoRefresh />
      <PageTitle title="Inbox" subtitle="What needs you, what's working, what's done." />

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 font-heading text-xl">
          <span className="inline-block size-2 rounded-full bg-status-warn" /> Needs you ({needsYou})
        </h2>
        {needsYou === 0 && <p className="text-muted-foreground">Nothing needs you.</p>}

        {awaiting.map((t) => (
          <div key={t.id} className="rounded-xl border border-l-2 border-l-status-warn bg-card p-4">
            <Link href={`/pipeline/${t.id}`} className="font-heading text-lg underline underline-offset-4">
              {t.title}
            </Link>
            <p className="mt-1 text-sm text-muted-foreground">
              {t.currentStage} escalated — {(t.findings ?? "").slice(0, 200)}
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <form action={retryStage} className="space-y-2">
                <input type="hidden" name="id" value={t.id} />
                <details>
                  <summary className="cursor-pointer font-mono text-xs text-muted-foreground">add context</summary>
                  <Textarea name="context" placeholder="Optional context for the retry" className="mt-2" />
                </details>
                <Button size="sm" type="submit">Retry</Button>
              </form>
              <form action={skipStage}>
                <input type="hidden" name="id" value={t.id} />
                <Button size="sm" variant="outline" type="submit">Skip</Button>
              </form>
              <form action={abandonTask}>
                <input type="hidden" name="id" value={t.id} />
                <Button size="sm" variant="destructive" type="submit">Abandon</Button>
              </form>
            </div>
          </div>
        ))}

        {approvals.map((a) => (
          <div key={a.id} className="rounded-xl border border-l-2 border-l-status-warn bg-card p-4">
            <p className="text-sm">
              <Link href={`/runs/${a.runId}`} className="font-heading text-lg underline underline-offset-4">
                {a.run.task}
              </Link>
            </p>
            <p className="mt-1 text-muted-foreground">{humanizeApproval(a.toolName, a.payload)}</p>
            <details className="mt-2">
              <summary className="cursor-pointer font-mono text-xs text-text-dim">details</summary>
              <pre className="mt-2 overflow-x-auto rounded-md border bg-background p-3 font-mono text-xs text-muted-foreground">
                {JSON.stringify(a.payload)}
              </pre>
            </details>
            <div className="mt-3 flex items-center gap-2">
              <form action={approveApproval}>
                <input type="hidden" name="id" value={a.id} />
                <Button size="sm" type="submit">Approve</Button>
              </form>
              <form action={denyApproval} className="flex items-center gap-2">
                <input type="hidden" name="id" value={a.id} />
                <Input name="reason" placeholder="Reason" className="h-8 max-w-40" />
                <Button size="sm" variant="destructive" type="submit">Deny</Button>
              </form>
            </div>
          </div>
        ))}
      </section>

      <section className="space-y-3">
        <h2 className="font-heading text-xl">Working ({working.length})</h2>
        {working.length === 0 && <p className="text-muted-foreground">Nothing in flight.</p>}
        <ul className="space-y-2">
          {working.map((t) => (
            <li key={t.id} className="flex items-center justify-between gap-3 rounded-xl border bg-card p-3">
              <Link href={`/pipeline/${t.id}`} className="underline underline-offset-4">{t.title}</Link>
              <span className="font-mono text-xs text-accent-foreground">{humanizeStage(t)}</span>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="font-heading text-xl">Done today ({doneTasks.length})</h2>
        {doneTasks.length === 0 && <p className="text-muted-foreground">Nothing finished yet today.</p>}
        <ul className="space-y-1">
          {doneTasks.map((t) => (
            <li key={t.id} className="text-sm text-text-dim">
              <span className="text-status-good">✓</span>{" "}
              <Link href={`/pipeline/${t.id}`} className="underline underline-offset-4">{t.title}</Link>
              {t.branch ? <span className="font-mono"> — {t.branch}</span> : null}
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
