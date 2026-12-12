import { z } from "zod"
import type { OpsToolDef, OpsTier } from "./types"
import type { CrmAdapter } from "./adapters/types"
import type { MonitorAdapter } from "./adapters/types"
import type { PsrAdapter } from "./adapters/types"
import type { AuditAdapter } from "./adapters/types"

export const GREYOPS_SERVER = "greyops"

// A trivial self-test tool that needs no adapter — proves the ops-tool path
// end to end before any real system adapter exists.
const GREYOS_PING: OpsToolDef = {
  name: "greyos_ping",
  systemKind: "self",
  tier: "read",
  description: "Echo a message back. A health check that proves the operations tool path works.",
  schema: { message: z.string().describe("Text to echo back") },
  run: async (_adapter, args) => `pong: ${String(args.message ?? "")}`,
}

const CRM_SEARCH: OpsToolDef = {
  name: "crm_search",
  systemKind: "crm",
  tier: "read",
  description: "Search the CRM for customers/records matching a query.",
  schema: { q: z.string().describe("Search query") },
  run: async (adapter, args) => (adapter as CrmAdapter).searchCustomers(String(args.q ?? "")),
}
const CRM_CREATE_TICKET: OpsToolDef = {
  name: "crm_create_ticket",
  systemKind: "crm",
  tier: "write",
  description: "Create a support ticket/query in the CRM.",
  schema: {
    subject: z.string().describe("Ticket subject"),
    body: z.string().describe("Ticket body/details"),
    customerPhone: z.string().default("").describe("Optional customer phone to link the ticket"),
  },
  run: async (adapter, args) =>
    (adapter as CrmAdapter).createTicket({
      subject: String(args.subject ?? ""),
      body: String(args.body ?? ""),
      customerPhone: args.customerPhone ? String(args.customerPhone) : undefined,
    }),
}
const CRM_UPDATE_RECORD: OpsToolDef = {
  name: "crm_update_record",
  systemKind: "crm",
  tier: "write",
  description: "Update a CRM record (e.g. customer, job, invoice) by resource and id.",
  schema: {
    resource: z.string().describe("Resource name, e.g. customers, jobs, invoices"),
    id: z.string().describe("Record id"),
    patch: z.record(z.string(), z.any()).describe("Fields to update"),
  },
  run: async (adapter, args) =>
    (adapter as CrmAdapter).updateRecord(String(args.resource ?? ""), String(args.id ?? ""), (args.patch as Record<string, unknown>) ?? {}),
}

const MONITOR_GET_ALERTS: OpsToolDef = {
  name: "monitor_get_alerts",
  systemKind: "monitor",
  tier: "read",
  description: "List current monitoring alerts.",
  schema: {},
  run: async (adapter) => (adapter as MonitorAdapter).getAlerts(),
}
const MONITOR_GET_METRICS: OpsToolDef = {
  name: "monitor_get_metrics",
  systemKind: "monitor",
  tier: "read",
  description: "Get metrics for a monitored client.",
  schema: { clientId: z.string().describe("Client id") },
  run: async (adapter, args) => (adapter as MonitorAdapter).getMetrics(String(args.clientId ?? "")),
}
const MONITOR_DISPATCH_ACTION: OpsToolDef = {
  name: "monitor_dispatch_action",
  systemKind: "monitor",
  tier: "write",
  description: "Dispatch a remote action to a monitored agent (e.g. restart a service).",
  schema: {
    agentId: z.string().describe("Target agent id"),
    action: z.string().describe("Action name"),
    params: z.record(z.string(), z.any()).default({}).describe("Action parameters"),
  },
  run: async (adapter, args) =>
    (adapter as MonitorAdapter).dispatchAction({
      agentId: String(args.agentId ?? ""),
      action: String(args.action ?? ""),
      params: (args.params as Record<string, unknown>) ?? {},
    }),
}

const PSR_LOOKUP_IDENTITY: OpsToolDef = {
  name: "psr_lookup_identity",
  systemKind: "psr",
  tier: "read",
  description: "Look up a person/device identity in PSR by phone or client id.",
  schema: {
    phone: z.string().default("").describe("Phone number (optional)"),
    clientId: z.string().default("").describe("Client id (optional)"),
  },
  run: async (adapter, args) =>
    (adapter as PsrAdapter).lookupIdentity({
      phone: args.phone ? String(args.phone) : undefined,
      clientId: args.clientId ? String(args.clientId) : undefined,
    }),
}
const PSR_FIX: OpsToolDef = {
  name: "psr_fix",
  systemKind: "psr",
  tier: "write",
  description: "Run a PSR fix runbook against a target device/service.",
  schema: {
    target: z.string().describe("Target device/service id"),
    runbook: z.string().describe("Runbook name"),
  },
  run: async (adapter, args) =>
    (adapter as PsrAdapter).fix({ target: String(args.target ?? ""), runbook: String(args.runbook ?? "") }),
}

const AUDIT_READ_REPORT: OpsToolDef = {
  name: "audit_read_report",
  systemKind: "audit",
  tier: "read",
  description: "Read an existing network-audit report by id.",
  schema: { reportId: z.string().describe("Report id") },
  run: async (adapter, args) => (adapter as AuditAdapter).readReport(String(args.reportId ?? "")),
}
const AUDIT_RUN_SCAN: OpsToolDef = {
  name: "audit_run_scan",
  systemKind: "audit",
  tier: "write", // active network scan → guarded
  description: "Run an active network audit scan against a subnet. This is an outward, intrusive action.",
  schema: {
    subnet: z.string().describe("CIDR subnet to scan, e.g. 192.168.1.0/24"),
    deep: z.boolean().default(false).describe("Deep scan (slower, more intrusive)"),
  },
  run: async (adapter, args) =>
    (adapter as AuditAdapter).runScan({ subnet: String(args.subnet ?? ""), deep: Boolean(args.deep) }),
}

const ALL: OpsToolDef[] = [
  GREYOS_PING,
  CRM_SEARCH,
  CRM_CREATE_TICKET,
  CRM_UPDATE_RECORD,
  MONITOR_GET_ALERTS,
  MONITOR_GET_METRICS,
  MONITOR_DISPATCH_ACTION,
  PSR_LOOKUP_IDENTITY,
  PSR_FIX,
  AUDIT_READ_REPORT,
  AUDIT_RUN_SCAN,
]

export function opsToolDefs(): OpsToolDef[] {
  return ALL
}

export function opsToolsForKinds(kinds: string[]): OpsToolDef[] {
  const enabled = new Set(kinds)
  return ALL.filter((t) => t.systemKind === "self" || enabled.has(t.systemKind))
}

function bareName(toolName: string): string | null {
  const prefix = `mcp__${GREYOPS_SERVER}__`
  return toolName.startsWith(prefix) ? toolName.slice(prefix.length) : null
}

export function classifyOpsTool(toolName: string): OpsTier | null {
  const bare = bareName(toolName)
  if (bare === null) return null
  const def = ALL.find((t) => t.name === bare)
  return def ? def.tier : "write" // unknown greyops tool → fail closed
}

export function opsSystemKind(toolName: string): string | null {
  const bare = bareName(toolName)
  if (bare === null) return null
  return ALL.find((t) => t.name === bare)?.systemKind ?? null
}
