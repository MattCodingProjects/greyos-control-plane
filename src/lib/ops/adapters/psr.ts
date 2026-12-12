import { httpJson } from "./http"
import type { PsrAdapter } from "./types"

export class PsrHttpAdapter implements PsrAdapter {
  constructor(private baseUrl: string, private apiKey: string, private fetchImpl: typeof fetch = fetch) {}
  private auth() {
    return { "X-API-Key": this.apiKey }
  }
  async lookupIdentity(input: { phone?: string; clientId?: string }): Promise<string> {
    if (!input.phone && !input.clientId) throw new Error("psr-lookup: provide phone or clientId")
    const qs = input.phone ? `phone=${encodeURIComponent(input.phone)}` : `clientId=${encodeURIComponent(input.clientId ?? "")}`
    const { status, json } = await httpJson({ baseUrl: this.baseUrl, path: `/identity/lookup?${qs}`, headers: this.auth() }, this.fetchImpl)
    if (status >= 300) throw new Error(`PSR lookupIdentity failed (${status})`)
    return JSON.stringify(json)
  }
  async fix(input: { target: string; runbook: string }): Promise<string> {
    const { status, json } = await httpJson({ baseUrl: this.baseUrl, path: `/fix`, method: "POST", headers: this.auth(), body: input }, this.fetchImpl)
    if (status >= 300) throw new Error(`PSR fix failed (${status})`)
    return `PSR fix "${input.runbook}" on ${input.target}: ${JSON.stringify(json)}`
  }
}

export class FakePsrAdapter implements PsrAdapter {
  async lookupIdentity(input: { phone?: string; clientId?: string }): Promise<string> {
    if (!input.phone && !input.clientId) throw new Error("psr-lookup: provide phone or clientId")
    return JSON.stringify({ query: input, person: { id: input.clientId ?? "fake" } })
  }
  async fix(input: { target: string; runbook: string }): Promise<string> {
    return `Fake fix "${input.runbook}" on ${input.target}`
  }
}
