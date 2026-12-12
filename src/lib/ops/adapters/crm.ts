import { httpJson } from "./http"
import type { CrmAdapter } from "./types"

export class CrmHttpAdapter implements CrmAdapter {
  constructor(
    private baseUrl: string,
    private token: string,
    private fetchImpl: typeof fetch = fetch,
  ) {}
  private auth() {
    return { Authorization: `Bearer ${this.token}` }
  }
  async searchCustomers(q: string): Promise<string> {
    const { status, json } = await httpJson(
      { baseUrl: this.baseUrl, path: `/api/search?q=${encodeURIComponent(q)}`, headers: this.auth() },
      this.fetchImpl,
    )
    if (status >= 300) throw new Error(`CRM search failed (${status})`)
    return JSON.stringify(json)
  }
  async createTicket(input: { subject: string; body: string; customerPhone?: string }): Promise<string> {
    const { status, json } = await httpJson(
      { baseUrl: this.baseUrl, path: `/api/integrations/chatbot/tickets`, method: "POST", headers: this.auth(), body: input },
      this.fetchImpl,
    )
    if (status >= 300) throw new Error(`CRM createTicket failed (${status})`)
    return `Created CRM ticket for "${input.subject}": ${JSON.stringify(json)}`
  }
  async updateRecord(resource: string, id: string, patch: Record<string, unknown>): Promise<string> {
    const { status, json } = await httpJson(
      { baseUrl: this.baseUrl, path: `/api/${resource}/${id}`, method: "POST", headers: this.auth(), body: patch },
      this.fetchImpl,
    )
    if (status >= 300) throw new Error(`CRM updateRecord failed (${status})`)
    return `Updated ${resource}/${id}: ${JSON.stringify(json)}`
  }
}

export class FakeCrmAdapter implements CrmAdapter {
  private tickets: { subject: string; body: string }[] = []
  async searchCustomers(q: string): Promise<string> {
    return JSON.stringify({ query: q, results: [{ id: "fake-1", name: "Fake Customer" }] })
  }
  async createTicket(input: { subject: string; body: string }): Promise<string> {
    this.tickets.push({ subject: input.subject, body: input.body })
    return `Created fake ticket "${input.subject}" (total ${this.tickets.length})`
  }
  async updateRecord(resource: string, id: string): Promise<string> {
    return `Updated fake ${resource}/${id}`
  }
}
