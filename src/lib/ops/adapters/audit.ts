import { httpJson } from "./http"
import type { AuditAdapter } from "./types"

export class AuditHttpAdapter implements AuditAdapter {
  constructor(private baseUrl: string, private token: string, private fetchImpl: typeof fetch = fetch) {}
  private auth() {
    return { Authorization: `Bearer ${this.token}` }
  }
  async readReport(reportId: string): Promise<string> {
    const { status, json } = await httpJson({ baseUrl: this.baseUrl, path: `/reports/${encodeURIComponent(reportId)}`, headers: this.auth() }, this.fetchImpl)
    if (status >= 300) throw new Error(`Audit readReport failed (${status})`)
    return JSON.stringify(json)
  }
  async runScan(input: { subnet: string; deep: boolean }): Promise<string> {
    const { status, json } = await httpJson({ baseUrl: this.baseUrl, path: `/scan`, method: "POST", headers: this.auth(), body: input }, this.fetchImpl)
    if (status >= 300) throw new Error(`Audit runScan failed (${status})`)
    return `Audit scan started on ${input.subnet} (deep=${input.deep}): ${JSON.stringify(json)}`
  }
}

export class FakeAuditAdapter implements AuditAdapter {
  async readReport(reportId: string): Promise<string> {
    return JSON.stringify({ id: reportId, risks: [{ host: "10.0.0.5", level: "medium" }] })
  }
  async runScan(input: { subnet: string; deep: boolean }): Promise<string> {
    return `Fake scan on ${input.subnet} (deep=${input.deep})`
  }
}
