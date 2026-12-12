const TONE: Record<string, string> = {
  QUEUED: "text-text-dim border-greyline-dim",
  RUNNING: "text-accent-foreground border-accent-foreground/40",
  AWAITING_APPROVAL: "text-status-warn border-status-warn/40",
  COMPLETED: "text-status-good border-status-good/40",
  APPROVED: "text-status-good border-status-good/40",
  DONE: "text-status-good border-status-good/40",
  ACTIVE: "text-status-good border-status-good/40",
  ACHIEVED: "text-status-good border-status-good/40",
  OPEN: "text-accent-foreground border-accent-foreground/40",
  REVIEW: "text-status-warn border-status-warn/40",
  PROMOTED: "text-status-good border-status-good/40",
  FAILED: "text-status-bad border-status-bad/40",
  DENIED: "text-status-bad border-status-bad/40",
  ARCHIVED: "text-text-dim border-greyline-dim",
  PAUSED: "text-text-dim border-greyline-dim",
  DRAFT: "text-text-dim border-greyline-dim",
  PENDING: "text-status-warn border-status-warn/40",
}

// Renders the raw status string — smoke tests match exact text like
// "AWAITING_APPROVAL", so never prettify or replace underscores.
export function StatusBadge({ status }: { status: string }) {
  const tone = TONE[status] ?? "text-muted-foreground border-border"
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded border px-1.5 py-px font-mono text-[11px] tracking-wider uppercase ${tone}`}
    >
      {status}
    </span>
  )
}
