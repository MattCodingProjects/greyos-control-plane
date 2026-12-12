import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { createIdea, archiveIdea, promoteIdeaToGoal, promoteIdeaToProject } from "@/app/actions/ideas"
import { StatusBadge } from "@/components/status-badge"
import { PageTitle } from "@/components/page-title"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"

export default async function IdeasPage() {
  await requireUser()
  const [ideas, goals] = await Promise.all([
    prisma.idea.findMany({
      where: { status: { not: "ARCHIVED" } },
      orderBy: { createdAt: "desc" },
      include: { createdBy: true, goal: true },
    }),
    prisma.goal.findMany({ where: { status: "ACTIVE" }, orderBy: { createdAt: "desc" } }),
  ])

  return (
    <div className="space-y-8">
      <PageTitle title="Ideas" subtitle="Capture first. Promote what survives." />
      <Card>
        <CardHeader>
          <CardTitle>Capture an idea</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createIdea} className="space-y-3">
            <Input name="title" placeholder="Title" required />
            <Textarea name="notes" placeholder="Notes (optional)" />
            <Button type="submit">Capture idea</Button>
          </form>
        </CardContent>
      </Card>
      <ul className="space-y-3">
        {ideas.map((idea) => (
          <li key={idea.id} className="rounded-xl border bg-card p-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="font-heading text-lg">{idea.title}</p>
                {idea.notes && <p className="text-sm text-muted-foreground">{idea.notes}</p>}
                <p className="mt-1 flex items-center gap-2 font-mono text-xs text-muted-foreground">
                  by {idea.createdBy.name} <StatusBadge status={idea.status} />
                  {idea.goal && <> → goal: {idea.goal.title}</>}
                </p>
              </div>
              {idea.status === "OPEN" && (
                <div className="flex items-center gap-2">
                  <form action={promoteIdeaToGoal}>
                    <input type="hidden" name="id" value={idea.id} />
                    <Button variant="secondary" size="sm" type="submit">
                      Promote to goal
                    </Button>
                  </form>
                  {goals.length > 0 && (
                    <form action={promoteIdeaToProject} className="flex items-center gap-2">
                      <input type="hidden" name="id" value={idea.id} />
                      <select name="goalId" className="h-8 rounded-md border bg-secondary px-2 text-sm">
                        {goals.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.title}
                          </option>
                        ))}
                      </select>
                      <Button variant="secondary" size="sm" type="submit">
                        Promote to project
                      </Button>
                    </form>
                  )}
                  <form action={archiveIdea}>
                    <input type="hidden" name="id" value={idea.id} />
                    <Button variant="ghost" size="sm" type="submit">
                      Archive
                    </Button>
                  </form>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}
