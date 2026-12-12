import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { gitHealth } from "@/lib/git-health"
import { apiHealth } from "@/lib/api-health"
import { getClaudeToken } from "@/lib/claude-token"
import { createSystemTarget, deleteSystemTarget, createApiTarget, saveSystemCredential, saveDeployCommand } from "@/app/actions/systems"
import { referencedTargetIds } from "@/app/actions/systems-core"
import { saveClaudeToken } from "@/app/actions/credentials"
import { saveNotificationSettings, sendTestNotification } from "@/app/actions/notifications"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { PageTitle } from "@/components/page-title"

function healthLabel(h: { ok: boolean; status?: number; error?: string } | undefined): {
  text: string
  tone: string
} {
  if (h?.ok) return { text: "reachable", tone: "text-status-good" }
  if (h?.error?.includes("TimeoutError")) return { text: "timeout (5s)", tone: "text-status-bad" }
  return { text: h?.error ?? `status ${h?.status}`, tone: "text-status-bad" }
}

export default async function SystemsPage() {
  await requireUser()
  const [targets, token, notify] = await Promise.all([
    prisma.systemTarget.findMany({ where: { repoPath: { not: null } }, orderBy: { name: "asc" } }),
    getClaudeToken(),
    prisma.notificationSetting.findUnique({ where: { id: "singleton" } }),
  ])
  const health = await Promise.all(
    targets.map(async (t) => ({ t, h: t.repoPath ? await gitHealth(t.repoPath) : null })),
  )

  const apiTargets = await prisma.systemTarget.findMany({ where: { apiBaseUrl: { not: null } }, orderBy: { name: "asc" } })
  // Targets with run/pipeline/schedule history can't be deleted — show "In use"
  // instead of a Remove button that would fail.
  const referenced = await referencedTargetIds([...targets, ...apiTargets].map((t) => t.id))
  const apiHealthById = Object.fromEntries(
    await Promise.all(
      apiTargets.map(async (t) => [t.id, await apiHealth(t.apiBaseUrl!, t.healthPath ?? "/")] as const),
    ),
  )
  const credByTarget = new Set(
    (await prisma.credential.findMany({ where: { systemTargetId: { in: apiTargets.map((t) => t.id) } }, select: { systemTargetId: true } }))
      .map((c) => c.systemTargetId!),
  )
  // Per-system query (JSON path filter) — a chatty system can no longer crowd
  // the others out of a shared take-20 window.
  const opsActivityByTarget = Object.fromEntries(
    await Promise.all(
      apiTargets.map(
        async (t) =>
          [
            t.id,
            await prisma.activityLog.findMany({
              where: { action: "ops.tool.executed", detail: { path: ["system"], equals: t.kind } },
              orderBy: { createdAt: "desc" },
              take: 5,
            }),
          ] as const,
      ),
    ),
  )

  return (
    <div className="space-y-8">
      <PageTitle title="Systems" subtitle="Repositories the agents write to. Live systems they operate." />

      {!token && (
        <div className="rounded-xl border border-status-warn/40 bg-card p-3 text-sm text-status-warn">
          Claude token not configured. Run <code className="font-mono">claude setup-token</code> and paste it
          below — code agents can’t run without it.
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>
            Claude token{" "}
            <span className={`font-mono text-[11px] uppercase tracking-wider ${token ? "text-status-good" : "text-status-warn"}`}>
              {token ? "configured" : "missing"}
            </span>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form action={saveClaudeToken} className="flex items-center gap-2">
            <Input name="token" type="password" placeholder="CLAUDE_CODE_OAUTH_TOKEN" className="max-w-md font-mono" />
            <Button type="submit">Save token</Button>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Notifications</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <form action={saveNotificationSettings} className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                name="recipientEmail"
                type="email"
                placeholder="you@example.com"
                defaultValue={notify?.recipientEmail ?? ""}
                className="max-w-md font-mono"
              />
              <label className="flex items-center gap-1.5 font-mono text-xs">
                <input type="checkbox" name="enabled" defaultChecked={notify?.enabled} className="accent-[#006cb7]" />
                enabled
              </label>
            </div>
            <div className="flex flex-wrap gap-3">
              <label className="flex items-center gap-1.5 font-mono text-xs">
                <input
                  type="checkbox"
                  name="notifyEscalations"
                  defaultChecked={notify?.notifyEscalations}
                  className="accent-[#006cb7]"
                />
                escalations
              </label>
              <label className="flex items-center gap-1.5 font-mono text-xs">
                <input
                  type="checkbox"
                  name="notifyApprovals"
                  defaultChecked={notify?.notifyApprovals}
                  className="accent-[#006cb7]"
                />
                approvals
              </label>
              <label className="flex items-center gap-1.5 font-mono text-xs">
                <input
                  type="checkbox"
                  name="notifyFailures"
                  defaultChecked={notify?.notifyFailures}
                  className="accent-[#006cb7]"
                />
                failures
              </label>
              <label className="flex items-center gap-1.5 font-mono text-xs">
                <input
                  type="checkbox"
                  name="notifyCompletions"
                  defaultChecked={notify?.notifyCompletions}
                  className="accent-[#006cb7]"
                />
                completions
              </label>
            </div>
            <Button type="submit">Save notifications</Button>
          </form>
          <form action={sendTestNotification}>
            <Button type="submit" variant="outline" size="sm">
              Send test email
            </Button>
          </form>
        </CardContent>
      </Card>

      <section className="space-y-3">
        <h2 className="font-heading text-xl">Repositories</h2>
        <div className="greyline" />
        <Card>
          <CardHeader>
            <CardTitle>Add repository target</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={createSystemTarget} className="flex flex-wrap items-center gap-2">
              <Input name="name" placeholder="Name (e.g. Greyline CRM)" className="max-w-xs" required />
              <input type="hidden" name="kind" value="repo" />
              <Input name="repoPath" placeholder="Absolute repo path" className="max-w-md font-mono" required />
              <Button type="submit">Add</Button>
            </form>
          </CardContent>
        </Card>
        <ul className="space-y-3">
          {health.map(({ t, h }) => (
            <li key={t.id} className="rounded-xl border bg-card p-4">
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 font-medium">
                    {t.name}
                    <span className="font-mono text-[11px] uppercase tracking-wider text-text-dim">{t.kind}</span>
                  </p>
                  {t.repoPath && <p className="mt-1 truncate font-mono text-xs text-muted-foreground">{t.repoPath}</p>}
                  {h && (
                    <p className="mt-1 font-mono text-xs">
                      {h.ok ? (
                        <span className="text-muted-foreground">
                          <span className="text-status-good">●</span> branch {h.branch} · {h.dirty ? "dirty" : "clean"}
                        </span>
                      ) : (
                        <span className="text-status-bad">● git error: {h.error}</span>
                      )}
                    </p>
                  )}
                </div>
                {referenced.has(t.id) ? (
                  <span className="text-xs text-text-dim" title="Has run, pipeline, or schedule history — can't be removed">
                    In use
                  </span>
                ) : (
                  <form action={deleteSystemTarget}>
                    <input type="hidden" name="id" value={t.id} />
                    <Button variant="ghost" size="sm" type="submit">
                      Remove
                    </Button>
                  </form>
                )}
              </div>
              <form action={saveDeployCommand} className="mt-3 flex items-center gap-2">
                <input type="hidden" name="systemTargetId" value={t.id} />
                <Input name="deployCommand" defaultValue={t.deployCommand ?? ""} placeholder="Deploy command (optional, e.g. npm run deploy)" className="max-w-md font-mono" />
                <Button type="submit" variant="outline" size="sm">
                  Save deploy command
                </Button>
              </form>
            </li>
          ))}
        </ul>
      </section>

      <section className="space-y-3">
        <h2 className="font-heading text-xl">Live systems</h2>
        <div className="greyline" />
        <Card>
          <CardHeader>
            <CardTitle>Add API system</CardTitle>
          </CardHeader>
          <CardContent>
            <form action={createApiTarget} className="flex flex-wrap items-center gap-2">
              <Input name="name" placeholder="Name (e.g. Greyline CRM API)" className="max-w-xs" required />
              <select name="kind" defaultValue="crm" className="h-9 rounded-md border bg-secondary px-2 text-sm" required>
                <option value="crm">crm</option>
                <option value="monitor">monitor</option>
                <option value="psr">psr</option>
                <option value="audit">audit</option>
              </select>
              <Input name="apiBaseUrl" placeholder="https://api.example.com" className="max-w-md font-mono" required />
              <Input name="healthPath" placeholder="/health (optional)" className="max-w-xs font-mono" />
              <Button type="submit">Add API system</Button>
            </form>
          </CardContent>
        </Card>
        <ul className="space-y-3">
          {apiTargets.map((t) => {
            const h = apiHealthById[t.id]
            const hasCred = credByTarget.has(t.id)
            const activityForSystem = opsActivityByTarget[t.id] ?? []
            const label = healthLabel(h)
            return (
              <li key={t.id} className="rounded-xl border bg-card p-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {t.name}
                      <span className="font-mono text-[11px] uppercase tracking-wider text-text-dim">{t.kind}</span>
                      <span className={`font-mono text-[11px] ${label.tone}`}>● {label.text}</span>
                      <span className={`font-mono text-[11px] ${hasCred ? "text-status-good" : "text-status-warn"}`}>
                        {hasCred ? "credential set" : "no credential"}
                      </span>
                    </p>
                    <p className="mt-1 truncate font-mono text-xs text-muted-foreground">{t.apiBaseUrl}</p>
                  </div>
                  {referenced.has(t.id) ? (
                    <span className="text-xs text-text-dim" title="Has run, pipeline, or schedule history — can't be removed">
                      In use
                    </span>
                  ) : (
                    <form action={deleteSystemTarget}>
                      <input type="hidden" name="id" value={t.id} />
                      <Button variant="ghost" size="sm" type="submit">
                        Remove
                      </Button>
                    </form>
                  )}
                </div>

                <form action={saveSystemCredential} className="mt-3 flex items-center gap-2">
                  <input type="hidden" name="systemTargetId" value={t.id} />
                  <Input name="value" type="password" placeholder="API credential" className="max-w-md font-mono" />
                  <Button type="submit" variant="outline" size="sm">
                    Save credential
                  </Button>
                </form>

                {activityForSystem.length > 0 && (
                  <ul className="mt-3 space-y-1 border-t pt-3">
                    {activityForSystem.map((a) => {
                      const d = (a.detail ?? {}) as { tool?: string; tier?: string; approvedBy?: string | null }
                      return (
                        <li key={a.id} className="font-mono text-xs text-muted-foreground">
                          {a.createdAt.toISOString()}{" "}
                          <span className={d.tier === "write" ? "text-status-warn" : "text-muted-foreground"}>
                            {d.tool ?? "tool"}
                          </span>
                          {d.tier && <> · {d.tier}</>}
                          {d.approvedBy && <> · approved by {d.approvedBy}</>}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      </section>
    </div>
  )
}
