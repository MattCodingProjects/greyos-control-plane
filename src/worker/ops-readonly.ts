import { classifyOpsTool } from "@/lib/ops/registry"

// A read-only (unattended, safe) run must HARD-DENY write-tier ops tools —
// live-system writes and active audit scans — instead of pausing for approval,
// so it can never create an approval row and never block the worker.
export function denyIfReadOnlyWrite(
  readOnly: boolean,
  toolName: string,
): { allow: false; reason: string } | null {
  if (readOnly && classifyOpsTool(toolName) === "write") {
    return { allow: false, reason: "read-only schedule: writes are disabled" }
  }
  return null
}
