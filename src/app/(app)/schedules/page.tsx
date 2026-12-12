import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { createSchedule, toggleSchedule, deleteSchedule } from "@/app/actions/schedules"
import { CADENCES } from "@/app/actions/schedules-core"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { Input } from "@/components/ui/input"
import { PageTitle } from "@/components/page-title"

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const selectClass = "h-9 rounded-md border bg-secondary px-2 text-sm"

function cadenceSummary(s: { cadence: string; hour: number; minute: number; weekday: number | null }): string {
  const hhmm = `${String(s.hour).padStart(2, "0")}:${String(s.minute).padStart(2, "0")}`
  if (s.cadence === "hourly") return "Hourly"
  if (s.cadence === "daily") return `Daily ${hhmm}`
  return `Weekly ${WEEKDAYS[s.weekday ?? 0]} ${hhmm}`
}

export default async function SchedulesPage() {
  await requireUser()
  const [schedules, projects, apiTargets] = await Promise.all([
    prisma.schedule.findMany({ orderBy: { createdAt: "desc" }, include: { project: true, runs: { orderBy: { createdAt: "desc" }, take: 1 } } }),
    prisma.project.findMany({ orderBy: { createdAt: "desc" } }),
    prisma.systemTarget.findMany({ where: { apiBaseUrl: { not: null } }, orderBy: { name: "asc" } }),
  ])

  return (
    <div className="space-y-8">
      <PageTitle title="Schedules" subtitle="Recurring ops runs. Read-only runs stay hands-off; write-capable runs pause for your approval." />

      <Card>
        <CardHeader>
          <CardTitle>New schedule</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createSchedule} className="space-y-3">
            <Input name="name" placeholder="Name, e.g. Morning CRM digest" required />
            <Textarea name="task" placeholder="What should the agent do each time?" required />
            <div className="flex flex-wrap gap-3">
              <select name="projectId" className={selectClass} required>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
              </select>
              <select name="readOnly" defaultValue="true" className={selectClass}>
                <option value="true">Read-only (no writes)</option>
                <option value="false">Write-capable (writes need approval)</option>
              </select>
              <select name="cadence" defaultValue="daily" className={selectClass}>
                {CADENCES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <label className="flex items-center gap-1.5 text-sm">At
                <input name="hour" type="number" min={0} max={23} defaultValue={9} className={`${selectClass} w-16`} />:
                <input name="minute" type="number" min={0} max={59} defaultValue={0} className={`${selectClass} w-16`} />
              </label>
              <select name="weekday" defaultValue="1" className={selectClass}>
                {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            </div>
            {apiTargets.length > 0 && (
              <fieldset className="rounded-md border p-3">
                <legend className="px-1 font-mono text-[10px] tracking-widest text-text-dim uppercase">Systems to operate</legend>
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
            <p className="font-mono text-xs text-text-dim">
              Hour/minute apply to daily & weekly; weekday applies to weekly. Times use the server timezone (TZ).
            </p>
            <Button type="submit">Create schedule</Button>
          </form>
        </CardContent>
      </Card>

      <ul className="space-y-3">
        {schedules.map((s) => (
          <li key={s.id} className="rounded-xl border bg-card p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="font-medium">{s.name}</span>
                <p className="mt-1 font-mono text-xs text-muted-foreground">
                  {s.project.title} · {cadenceSummary(s)} · {s.readOnly ? "read-only" : "write"}
                </p>
                <p className="mt-1 font-mono text-xs text-text-dim">
                  next {s.nextRunAt.toISOString()} {s.runs[0] ? `· last run ${s.runs[0].status}` : ""}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <form action={toggleSchedule}>
                  <input type="hidden" name="id" value={s.id} />
                  <input type="hidden" name="enabled" value={String(!s.enabled)} />
                  <Button type="submit" variant="secondary">{s.enabled ? "Disable" : "Enable"}</Button>
                </form>
                <form action={deleteSchedule}>
                  <input type="hidden" name="id" value={s.id} />
                  <Button type="submit" variant="secondary">Delete</Button>
                </form>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
