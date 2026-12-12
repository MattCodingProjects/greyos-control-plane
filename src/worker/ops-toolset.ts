import { prisma } from "@/lib/db"
import { decrypt } from "@/lib/crypto"
import { logActivity } from "@/lib/activity"
import { opsToolsForKinds, opsSystemKind, classifyOpsTool } from "@/lib/ops/registry"
import { adapterForKind } from "@/lib/ops/adapters/registry"
import type { OpsToolSpec } from "./agent"

export type OpsToolset = {
  opsTools: OpsToolSpec[]
  kinds: string[]
  systemSecrets: string[]
  hasSystems: boolean
}

// Single owner of "which live systems does this session get": reads the run's
// RunSystem links, decrypts each system's credential, constructs adapters
// (fail-closed on duplicate kinds and missing credentials), and maps registry
// defs to OpsToolSpecs. Note: with zero links the returned opsTools still
// contains the systemKind="self" tools (opsToolsForKinds([]) semantics) — ops
// mode mounts them unconditionally; mixed (code/pipeline) callers gate the
// whole mount on hasSystems so a plain code run gets no greyops server at all.
export async function loadOpsToolset(runId: string): Promise<OpsToolset> {
  const links = await prisma.runSystem.findMany({
    where: { runId },
    include: { systemTarget: true },
  })
  const kinds: string[] = []
  const adapters = new Map<string, unknown>()
  const systemSecrets: string[] = []
  for (const link of links) {
    const t = link.systemTarget
    kinds.push(t.kind)
    const cred = await prisma.credential.findFirst({ where: { systemTargetId: t.id } })
    const credential = cred ? decrypt(cred.encryptedValue) : null
    if (credential) systemSecrets.push(credential)
    if (adapters.has(t.kind)) {
      throw new Error(`system-config: multiple enabled systems of kind ${t.kind}; enable at most one per kind`)
    }
    adapters.set(t.kind, adapterForKind(t.kind, { apiBaseUrl: t.apiBaseUrl, credential }))
  }
  const defs = opsToolsForKinds(kinds)
  const opsTools: OpsToolSpec[] = defs.map((def) => ({
    name: def.name,
    description: def.description,
    schema: def.schema,
    handler: (args) => def.run(adapters.get(def.systemKind), args),
  }))
  return { opsTools, kinds, systemSecrets, hasSystems: links.length > 0 }
}

// Shared ops audit: classify the tier, look up how the (write-tier) approval was
// resolved, and log ops.tool.executed / ops.tool.denied. A "write" gate always
// suspends for human approval; the SDK still synthesizes a tool_result on denial
// (the tool never ran), so branch on the most recently resolved Approval's status
// rather than assuming approval — a denied write must never be recorded as executed.
export async function recordOpsToolResult(runId: string, tool: string): Promise<void> {
  const tier = classifyOpsTool(tool)
  let approvedBy: string | null = null
  let deniedBy: string | null = null
  let wasDenied = false
  if (tier === "write") {
    const approval = await prisma.approval.findFirst({
      where: { runId, toolName: tool, status: { in: ["APPROVED", "DENIED"] } },
      orderBy: { resolvedAt: "desc" },
      include: { resolvedBy: { select: { email: true } } },
    })
    if (approval?.status === "DENIED") {
      wasDenied = true
      deniedBy = approval.resolvedBy?.email ?? null
    } else {
      approvedBy = approval?.resolvedBy?.email ?? null
    }
  }
  if (wasDenied) {
    await logActivity({
      actorType: "AGENT",
      runId,
      action: "ops.tool.denied",
      detail: { tool, system: opsSystemKind(tool), tier, deniedBy },
    })
  } else {
    await logActivity({
      actorType: "AGENT",
      runId,
      action: "ops.tool.executed",
      detail: { tool, system: opsSystemKind(tool), tier, approvedBy },
    })
  }
}
