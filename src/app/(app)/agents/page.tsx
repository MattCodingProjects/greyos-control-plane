import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { createAgent, updateAgent, deleteAgent } from "@/app/actions/agents"
import { STAGE_ORDER } from "@/worker/pipeline-stages"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { PageTitle } from "@/components/page-title"

const MODELS = ["sonnet", "opus", "haiku"]

function StageChecks({ selected }: { selected: string[] }) {
  return (
    <div className="flex flex-wrap gap-3">
      {STAGE_ORDER.map((s) => (
        <label key={s} className="flex items-center gap-1.5 font-mono text-xs">
          <input type="checkbox" name="stages" value={s} defaultChecked={selected.includes(s)} className="accent-[#006cb7]" />
          {s}
        </label>
      ))}
    </div>
  )
}

export default async function AgentsPage() {
  await requireUser()
  const agents = await prisma.agent.findMany({ orderBy: { createdAt: "asc" } })

  return (
    <div className="space-y-8">
      <PageTitle title="Agents" subtitle="Who does the work. Each pipeline stage is picked up by its agent." />

      <Card>
        <CardHeader>
          <CardTitle>Add agent</CardTitle>
        </CardHeader>
        <CardContent>
          <form action={createAgent} className="space-y-3">
            <Input name="name" placeholder="Name (e.g. Vera the Verifier)" className="max-w-xs" required />
            <Textarea name="persona" placeholder="Persona / instructions appended to this agent's stage prompt" required />
            <StageChecks selected={[]} />
            <select name="model" defaultValue="sonnet" className="h-9 rounded-md border bg-secondary px-2 text-sm">
              {MODELS.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
            <div>
              <Button type="submit">Add agent</Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <ul className="space-y-3">
        {agents.map((a) => (
          <li key={a.id} className="rounded-xl border bg-card p-4">
            <p className="mb-3 font-heading text-lg">{a.name}</p>
            <form action={updateAgent} className="space-y-3">
              <input type="hidden" name="id" value={a.id} />
              <div className="flex flex-wrap items-center gap-3">
                <Input name="name" defaultValue={a.name} className="max-w-xs" placeholder="Agent name" required />
                <select name="model" defaultValue={a.model} className="h-9 rounded-md border bg-secondary px-2 text-sm">
                  {MODELS.map((m) => (
                    <option key={m} value={m}>{m}</option>
                  ))}
                </select>
                <label className="flex items-center gap-1.5 font-mono text-xs">
                  <input type="checkbox" name="enabled" defaultChecked={a.enabled} className="accent-[#006cb7]" />
                  enabled
                </label>
              </div>
              <Textarea name="persona" defaultValue={a.persona} required />
              <StageChecks selected={a.stages} />
              <div className="flex items-center gap-2">
                <Button type="submit" size="sm">Save</Button>
              </div>
            </form>
            <form action={deleteAgent} className="mt-2">
              <input type="hidden" name="id" value={a.id} />
              <Button variant="ghost" size="sm" type="submit">Delete</Button>
            </form>
          </li>
        ))}
      </ul>
    </div>
  )
}
