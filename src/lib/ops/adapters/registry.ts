import { CrmHttpAdapter } from "./crm"
import { MonitorHttpAdapter } from "./monitor"
import { PsrHttpAdapter } from "./psr"
import { AuditHttpAdapter } from "./audit"

export function adapterForKind(
  kind: string,
  ctx: { apiBaseUrl: string | null; credential: string | null },
): unknown {
  if (kind === "self") return undefined
  if (!ctx.apiBaseUrl) throw new Error(`system-auth: ${kind} missing apiBaseUrl`)
  if (!ctx.credential) throw new Error(`system-auth: ${kind} missing credential`)
  switch (kind) {
    case "crm":
      return new CrmHttpAdapter(ctx.apiBaseUrl, ctx.credential)
    case "monitor":
      return new MonitorHttpAdapter(ctx.apiBaseUrl, ctx.credential)
    case "psr":
      return new PsrHttpAdapter(ctx.apiBaseUrl, ctx.credential)
    case "audit":
      return new AuditHttpAdapter(ctx.apiBaseUrl, ctx.credential)
    default:
      throw new Error(`no adapter for kind: ${kind}`)
  }
}
