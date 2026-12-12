"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"

const PRIMARY = [
  { href: "/", label: "Inbox" },
  { href: "/pipeline", label: "Pipeline" },
  { href: "/schedules", label: "Schedules" },
  { href: "/agents", label: "Agents" },
  { href: "/systems", label: "Systems" },
]
const SECONDARY = [
  { href: "/mission-control", label: "Mission Control" },
  { href: "/ideas", label: "Ideas" },
  { href: "/goals", label: "Goals" },
  { href: "/projects", label: "Projects" },
]

function NavItem({ href, label, pathname }: { href: string; label: string; pathname: string }) {
  const active = href === "/" ? pathname === "/" : pathname.startsWith(href)
  return (
    <Link
      href={href}
      className={`rounded-md border-l-2 px-3 py-1.5 text-sm transition-colors ${
        active ? "border-primary bg-accent text-accent-foreground" : "border-transparent text-muted-foreground hover:text-foreground"
      }`}
    >
      {label}
    </Link>
  )
}

export function NavLinks() {
  const pathname = usePathname()
  return (
    <nav className="flex flex-col gap-0.5">
      {PRIMARY.map((l) => <NavItem key={l.href} {...l} pathname={pathname} />)}
      <p className="mt-4 px-3 font-mono text-[10px] tracking-widest text-text-dim uppercase">More</p>
      {SECONDARY.map((l) => <NavItem key={l.href} {...l} pathname={pathname} />)}
    </nav>
  )
}
