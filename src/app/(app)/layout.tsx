import Link from "next/link"
import { prisma } from "@/lib/db"
import { requireUser, signOut } from "@/lib/auth"
import { Button } from "@/components/ui/button"
import { NavLinks } from "@/components/nav-links"

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser()
  const [pendingCount, awaitingTasks] = await Promise.all([
    prisma.approval.count({ where: { status: "PENDING" } }),
    prisma.pipelineTask.count({ where: { status: "AWAITING_HUMAN" } }),
  ])
  const waiting = pendingCount + awaitingTasks

  async function logout() {
    "use server"
    await signOut({ redirectTo: "/login" })
  }

  return (
    <div className="grid min-h-screen grid-cols-[220px_1fr]">
      <aside className="sticky top-0 flex h-screen flex-col gap-6 border-r bg-secondary px-4 py-6">
        <div className="space-y-2 px-3">
          <p className="font-heading text-xl tracking-[0.2em]">GREYOS</p>
          <div className="greyline" />
          <p className="font-mono text-[10px] tracking-widest text-text-dim uppercase">
            Greyline Group
          </p>
        </div>

        <NavLinks />

        {waiting > 0 && (
          <Link
            href="/"
            className="mx-3 flex items-center gap-2 rounded-md border border-status-warn/40 px-3 py-1.5 font-mono text-xs text-status-warn"
          >
            <span className="inline-block size-1.5 rounded-full bg-status-warn" />
            {waiting} waiting on you
          </Link>
        )}

        <div className="mt-auto space-y-2 px-3">
          <div className="greyline" />
          <p className="truncate text-xs text-text-dim" title={user.email ?? undefined}>
            {user.email}
          </p>
          <form action={logout}>
            <Button variant="ghost" size="sm" type="submit">
              Sign out
            </Button>
          </form>
        </div>
      </aside>

      <main className="mx-auto w-full max-w-5xl px-8 py-10">{children}</main>
    </div>
  )
}
