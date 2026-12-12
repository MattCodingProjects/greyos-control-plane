import { httpJson } from "./http"
import type { MonitorAdapter } from "./types"

export class MonitorHttpAdapter implements MonitorAdapter {
  constructor(private baseUrl: string, private token: string, private fetchImpl: typeof fetch = fetch) {}
  private auth() {
    return { Authorization: `Bearer ${this.token}` }
  }
  async getAlerts(): Promise<string> {
    const { status, json } = await httpJson({ baseUrl: this.baseUrl, path: `/api/alerts`, headers: this.auth() }, this.fetchImpl)
    if (status >= 300) throw new Error(`Monitor getAlerts failed (${status})`)
    return JSON.stringify(json)
  }
  async getMetrics(clientId: string): Promise<string> {
    const { status, json } = await httpJson(
      { baseUrl: this.baseUrl, path: `/api/metrics?clientId=${encodeURIComponent(clientId)}`, headers: this.auth() },
      this.fetchImpl,
    )
    if (status >= 300) throw new Error(`Monitor getMetrics failed (${status})`)
    return JSON.stringify(json)
  }
  async dispatchAction(input: { agentId: string; action: string; params?: Record<string, unknown> }): Promise<string> {
    const { status, json } = await httpJson(
      { baseUrl: this.baseUrl, path: `/api/actions`, method: "POST", headers: this.auth(), body: input },
      this.fetchImpl,
    )
    if (status >= 300) throw new Error(`Monitor dispatchAction failed (${status})`)
    return `Dispatched "${input.action}" to agent ${input.agentId}: ${JSON.stringify(json)}`
  }
}

export class FakeMonitorAdapter implements MonitorAdapter {
  async getAlerts(): Promise<string> {
    return JSON.stringify({ alerts: [{ id: "a1", severity: "warning" }] })
  }
  async getMetrics(clientId: string): Promise<string> {
    return JSON.stringify({ clientId, cpu: 12 })
  }
  async dispatchAction(input: { agentId: string; action: string }): Promise<string> {
    return `Dispatched fake action "${input.action}" to ${input.agentId}`
  }
}
