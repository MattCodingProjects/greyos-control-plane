import Link from "next/link"
import { prisma } from "@/lib/db"
import { requireUser } from "@/lib/auth"
import { StatusBadge } from "@/components/status-badge"
import { PageTitle } from "@/components/page-title"

export default async function ProjectsPage() {
  await requireUser()
  const projects = await prisma.project.findMany({
    orderBy: { createdAt: "desc" },
    include: { goal: true, runs: true },
  })

  return (
    <div className="space-y-8">
      <PageTitle title="Projects" subtitle="Where goals become runs." />
      <ul className="space-y-3">
        {projects.map((p) => (
          <li key={p.id} className="rounded-xl border bg-card p-4">
            <Link href={`/projects/${p.id}`} className="font-heading text-lg underline underline-offset-4">
              {p.title}
            </Link>{" "}
            <StatusBadge status={p.status} />
            <p className="mt-1 font-mono text-xs text-muted-foreground">
              goal: {p.goal.title} · {p.runs.length} run(s)
            </p>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">Create projects from the Goals page or by promoting an idea.</p>
    </div>
  )
}
