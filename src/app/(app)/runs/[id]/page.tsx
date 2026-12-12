import Link from "next/link"
import { notFound } from "next/navigation"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { approveApproval, denyApproval } from "@/app/actions/approvals"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { RunEventStream } from "@/components/run-event-stream"
import { StatusBadge } from "@/components/status-badge"
import { humanizeApproval } from "@/lib/humanize"

// Per-event-type console styling. Content values must remain visible text —
// smoke tests assert on payload fragments like "merge_to_main".
const EVENT_STYLE: Record<string, { row: string; label: string }> = {
  message: { row: "text-foreground", label: "text-text-dim" },
  tool_call: { row: "text-accent-foreground", label: "text-accent-foreground" },
  tool_result: { row: "border-l-2 border-greyline-dim pl-2 text-muted-foreground", label: "text-text-dim" },
  approval_requested: { row: "text-status-warn", label: "text-status-warn" },
  approval_resolved: { row: "text-status-warn", label: "text-status-warn" },
  status: { row: "italic text-muted-foreground", label: "text-text-dim" },
}

function eventText(content: unknown): string {
  if (content && typeof content === "object") {
    const c = content as Record<string, unknown>
    if (typeof c.text === "string" && Object.keys(c).length === 1) return c.text
  }
  return JSON.stringify(content)
}

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser()
  const { id } = await params
  const run = await prisma.run.findUnique({
    where: { id },
    include: {
      project: true,
      events: { orderBy: { seq: "asc" } },
      approvals: { orderBy: { requestedAt: "asc" }, include: { resolvedBy: true } },
      artifacts: true,
      systems: { include: { systemTarget: true } },
    },
  })
  if (!run) notFound()

  return (
    <div className="space-y-8">
      <RunEventStream runId={run.id} />
      <header className="space-y-2">
        <h1 className="flex items-center gap-3 font-heading text-3xl tracking-tight">
          Run <StatusBadge status={run.status} />
        </h1>
        <p className="text-sm text-muted-foreground">
          <Link href={`/projects/${run.projectId}`} className="underline underline-offset-4">
            {run.project.title}
          </Link>{" "}
          · {run.task}
        </p>
        <div className="greyline" />
        {run.error && <p className="font-mono text-sm text-status-bad">{run.error}</p>}
      </header>

      {run.approvals.filter((a) => a.status === "PENDING").map((a) => (
        <Card key={a.id} className="ring-status-warn/40">
          <CardHeader>
            <CardTitle className="text-status-warn">Approval required: {a.toolName}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-muted-foreground">{humanizeApproval(a.toolName, a.payload)}</p>
            <details>
              <summary className="cursor-pointer font-mono text-xs text-muted-foreground">details</summary>
              <pre className="mt-2 overflow-x-auto rounded-md border bg-background p-3 font-mono text-xs text-muted-foreground">
                {JSON.stringify(a.payload, null, 2)}
              </pre>
            </details>
            <div className="flex items-center gap-2">
              <form action={approveApproval}>
                <input type="hidden" name="id" value={a.id} />
                <Button type="submit">Approve</Button>
              </form>
              <form action={denyApproval} className="flex items-center gap-2">
                <input type="hidden" name="id" value={a.id} />
                <Input name="reason" placeholder="Reason (optional)" className="max-w-xs" />
                <Button variant="destructive" type="submit">
                  Deny
                </Button>
              </form>
            </div>
          </CardContent>
        </Card>
      ))}

      <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
        <section className="min-w-0 space-y-3">
          <h2 className="font-heading text-xl">Transcript</h2>
          <div className="rounded-xl border bg-background p-4">
            <ul className="space-y-2 font-mono text-xs leading-relaxed">
              {run.events.map((e) => {
                const style = EVENT_STYLE[e.type] ?? { row: "text-muted-foreground", label: "text-text-dim" }
                const text = eventText(e.content)
                const collapse = e.type === "tool_call" && text.length > 200
                return (
                  <li key={e.id} className={style.row}>
                    <span className={`mr-2 ${style.label}`}>{e.type}</span>
                    {collapse ? (
                      <details className="inline">
                        <summary className="inline cursor-pointer">payload ({text.length} chars)</summary>
                        <span className="break-words whitespace-pre-wrap">{text}</span>
                      </details>
                    ) : (
                      <span className="break-words whitespace-pre-wrap">{text}</span>
                    )}
                  </li>
                )
              })}
              {run.events.length === 0 && <li className="text-muted-foreground">No events yet.</li>}
            </ul>
          </div>
        </section>

        <aside className="space-y-6">
          <Card size="sm">
            <CardHeader>
              <CardTitle>Run</CardTitle>
            </CardHeader>
            <CardContent className="space-y-1 font-mono text-xs text-muted-foreground">
              <p>driver: {run.driver}</p>
              <p>mode: {run.mode}</p>
              {run.systems.length > 0 && (
                <p>systems: {run.systems.map((s) => `${s.systemTarget.name} (${s.systemTarget.kind})`).join(", ")}</p>
              )}
              <p>created: {run.createdAt.toLocaleString()}</p>
              {run.endedAt && <p>ended: {run.endedAt.toLocaleString()}</p>}
            </CardContent>
          </Card>

          {run.artifacts.length > 0 && (
            <section className="space-y-2">
              <h2 className="font-heading text-xl">Artifacts</h2>
              <ul className="space-y-1">
                {run.artifacts.map((a) => (
                  <li key={a.id} className="rounded-lg border bg-card p-2 text-sm">
                    <Badge variant="outline">{a.kind}</Badge>{" "}
                    <span className="font-mono text-xs">{a.label}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {run.approvals.some((a) => a.status !== "PENDING") && (
            <section className="space-y-2">
              <h2 className="font-heading text-xl">Approval history</h2>
              <ul className="space-y-1">
                {run.approvals.filter((a) => a.status !== "PENDING").map((a) => (
                  <li key={a.id} className="rounded-lg border bg-card p-2 text-sm">
                    <span className="font-mono text-xs">{a.toolName}</span> —{" "}
                    <span className={a.status === "APPROVED" ? "text-status-good" : "text-status-bad"}>
                      {a.status.toLowerCase()}
                    </span>{" "}
                    by {a.resolvedBy?.name ?? "?"}
                    {a.reason && <span className="text-text-dim"> · “{a.reason}”</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  )
}
