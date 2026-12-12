import type { z } from "zod"

export type OpsTier = "read" | "write"

export interface OpsToolDef {
  name: string
  systemKind: string // "self" | "crm" | "monitor" | "psr" | "audit"
  tier: OpsTier
  description: string
  schema: z.ZodRawShape
  // The worker binds `adapter` to the instance for this tool's systemKind
  // ("self" tools receive undefined). Returns the text the agent reads.
  run: (adapter: any, args: Record<string, unknown>) => Promise<string>
}
