import { describe, it, expect, vi } from "vitest"
import { MonitorHttpAdapter, FakeMonitorAdapter } from "@/lib/ops/adapters/monitor"

describe("MonitorHttpAdapter", () => {
  it("gets alerts with an auth header", async () => {
    const calls: any[] = []
    const fakeFetch = vi.fn(async (url: string, init: any) => {
      calls.push({ url, init })
      return { status: 200, json: async () => ({ alerts: [] }) } as any
    })
    const a = new MonitorHttpAdapter("http://mon.local", "scoped-tok", fakeFetch as any)
    await a.getAlerts()
    expect(calls[0].url).toContain("/api/alerts")
    expect(calls[0].init.headers.Authorization).toBe("Bearer scoped-tok")
  })
  it("dispatches a remote action via POST /api/actions", async () => {
    const calls: any[] = []
    const fakeFetch = vi.fn(async (url: string, init: any) => {
      calls.push({ url, init })
      return { status: 200, json: async () => ({ id: "act1" }) } as any
    })
    const a = new MonitorHttpAdapter("http://mon.local", "scoped-tok", fakeFetch as any)
    await a.dispatchAction({ agentId: "ag1", action: "restart_service", params: { name: "spooler" } })
    expect(calls[0].url).toContain("/api/actions")
    expect(calls[0].init.method).toBe("POST")
  })
})

describe("FakeMonitorAdapter", () => {
  it("records dispatched actions", async () => {
    const a = new FakeMonitorAdapter()
    const out = await a.dispatchAction({ agentId: "ag1", action: "restart_service" })
    expect(out).toContain("restart_service")
  })
})
