import Link from "next/link"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { approveApproval, denyApproval } from "@/app/actions/approvals"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { AutoRefresh } from "@/components/auto-refresh"
import { PageTitle } from "@/components/page-title"
import { StatusBadge } from "@/components/status-badge"

export default async function MissionControlPage() {
  await requireUser()
  const [activeRuns, pendingApprovals, goals, activity] = await Promise.all([
    prisma.run.findMany({
      where: { status: { in: ["QUEUED", "RUNNING", "AWAITING_APPROVAL"] } },
      orderBy: { createdAt: "desc" },
      include: { project: true },
    }),
    prisma.approval.findMany({
      where: { status: "PENDING" },
      orderBy: { requestedAt: "asc" },
      include: { run: { include: { project: true } } },
    }),
    prisma.goal.findMany({
      where: { status: "ACTIVE" },
      orderBy: { createdAt: "desc" },
      include: { projects: true },
    }),
    prisma.activityLog.findMany({
      orderBy: { createdAt: "desc" },
      take: 20,
      include: { user: true },
    }),
  ])

  const stats = [
    { label: "Pending approvals", value: pendingApprovals.length },
    { label: "Active runs", value: activeRuns.length },
    { label: "Active goals", value: goals.length },
  ]

  return (
    <div className="space-y-8">
      <AutoRefresh />
      <PageTitle title="Mission Control" subtitle="The operations picture, at a glance." />

      <div className="grid gap-4 sm:grid-cols-3">
        {stats.map((s) => (
          <Card key={s.label}>
            <CardContent className="space-y-1">
              <p className="font-heading text-4xl">{s.value}</p>
              <p className="font-mono text-[10px] tracking-widest text-text-dim uppercase">
                {s.label}
              </p>
            </CardContent>
          </Card>
        ))}
      </div>

      <section className="space-y-3">
        <h2 className="font-heading text-xl">Pending Approvals ({pendingApprovals.length})</h2>
        {pendingApprovals.length === 0 && (
          <p className="text-sm text-muted-foreground">Nothing waiting on you.</p>
        )}
        <ul className="space-y-3">
          {pendingApprovals.map((a) => (
            <li
              key={a.id}
              className="rounded-xl border border-l-2 border-l-status-warn bg-card p-4 text-sm"
            >
              <p>
                <span className="font-mono font-medium text-status-warn">{a.toolName}</span>
                <span className="text-muted-foreground"> · run: </span>
                <Link href={`/runs/${a.runId}`} className="underline underline-offset-4">
                  {a.run.task}
                </Link>
                <span className="text-muted-foreground"> · project: {a.run.project.title}</span>
              </p>
              <pre className="my-3 overflow-x-auto rounded-md border bg-background p-3 font-mono text-xs text-muted-foreground">
                {JSON.stringify(a.payload)}
              </pre>
              <div className="flex items-center gap-2">
                <form action={approveApproval}>
                  <input type="hidden" name="id" value={a.id} />
                  <Button size="sm" type="submit">
                    Approve
                  </Button>
                </form>
                <form action={denyApproval} className="flex items-center gap-2">
                  <input type="hidden" name="id" value={a.id} />
                  <Input name="reason" placeholder="Reason" className="h-8 max-w-40" />
                  <Button size="sm" variant="destructive" type="submit">
                    Deny
                  </Button>
                </form>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Active Runs ({activeRuns.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {activeRuns.length === 0 && (
              <p className="text-sm text-muted-foreground">No agents working right now.</p>
            )}
            <ul className="space-y-2">
              {activeRuns.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
                  <div className="min-w-0">
                    <Link href={`/runs/${r.id}`} className="underline underline-offset-4">
                      {r.task}
                    </Link>
                    <p className="mt-1 font-mono text-xs text-muted-foreground">project: {r.project.title}</p>
                  </div>
                  <StatusBadge status={r.status} />
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Goals</CardTitle>
          </CardHeader>
          <CardContent>
            {goals.length === 0 && <p className="text-sm text-muted-foreground">No active goals.</p>}
            <ul className="space-y-2">
              {goals.map((g) => (
                <li key={g.id} className="rounded-lg border p-3 text-sm">
                  <p className="font-medium">{g.title}</p>
                  <p className="mt-1 font-mono text-xs text-muted-foreground">
                    {g.projects.filter((p) => p.status === "DONE").length}/{g.projects.length} projects done
                  </p>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Recent Activity</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="space-y-1.5">
            {activity.map((a) => (
              <li key={a.id} className="text-sm">
                <span className="font-mono text-xs text-accent-foreground">{a.action}</span>{" "}
                <span className="font-mono text-xs text-muted-foreground">
                  · {a.actorType === "USER" ? a.user?.name ?? "user" : a.actorType.toLowerCase()} ·{" "}
                  {a.createdAt.toLocaleTimeString()}
                </span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}
