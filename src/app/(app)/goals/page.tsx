import Link from "next/link"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { createGoal, setGoalStatus } from "@/app/actions/goals"
import { createProject } from "@/app/actions/projects"
import { StatusBadge } from "@/components/status-badge"
import { PageTitle } from "@/components/page-title"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"

export default async function GoalsPage() {
  await requireUser()
  const goals = await prisma.goal.findMany({
    orderBy: { createdAt: "desc" },
    include: { owner: true, projects: true },
  })

  return (
    <div className="space-y-8">
      <PageTitle title="Goals" subtitle="Outcomes with a definition of done." />
      <Card>
        <CardHeader>
          <CardTitle>New goal</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createGoal} className="space-y-3">
            <Input name="title" placeholder="Outcome, e.g. CRM live on the VPS" required />
            <Textarea name="definitionOfDone" placeholder="Definition of done" required />
            <Button type="submit">Create goal</Button>
          </form>
        </CardContent>
      </Card>
      <ul className="space-y-3">
        {goals.map((goal) => (
          <li key={goal.id} className="rounded-xl border bg-card p-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="flex items-center gap-2 font-heading text-lg">
                  {goal.title} <StatusBadge status={goal.status} />
                </p>
                <p className="text-sm text-muted-foreground">{goal.definitionOfDone}</p>
                <p className="font-mono text-xs text-muted-foreground">
                  owner {goal.owner.name} · {goal.projects.length} project(s)
                  {goal.projects.map((p) => (
                    <span key={p.id}>
                      {" "}
                      · <Link className="underline" href={`/projects/${p.id}`}>{p.title}</Link>
                    </span>
                  ))}
                </p>
              </div>
              {goal.status === "ACTIVE" && (
                <div className="flex gap-2">
                  {(["ACHIEVED", "PAUSED"] as const).map((s) => (
                    <form key={s} action={setGoalStatus}>
                      <input type="hidden" name="id" value={goal.id} />
                      <input type="hidden" name="status" value={s} />
                      <Button variant="ghost" size="sm" type="submit">
                        Mark {s.toLowerCase()}
                      </Button>
                    </form>
                  ))}
                </div>
              )}
            </div>
            {goal.status === "ACTIVE" && (
              <form action={createProject} className="mt-3 flex items-center gap-2">
                <input type="hidden" name="goalId" value={goal.id} />
                <Input name="title" placeholder="New project title" className="max-w-xs" required />
                <Input name="brief" placeholder="Brief: what / why / success criteria" required />
                <Button variant="secondary" size="sm" type="submit">
                  Add project
                </Button>
              </form>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
