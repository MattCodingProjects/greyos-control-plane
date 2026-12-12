import { describe, it, expect, vi } from "vitest"
import { CrmHttpAdapter, FakeCrmAdapter } from "@/lib/ops/adapters/crm"

describe("CrmHttpAdapter", () => {
  it("sends a Bearer header and hits the search endpoint", async () => {
    const calls: any[] = []
    const fakeFetch = vi.fn(async (url: string, init: any) => {
      calls.push({ url, init })
      return { status: 200, json: async () => ({ results: [{ id: "c1", name: "Acme" }] }) } as any
    })
    const a = new CrmHttpAdapter("http://crm.local", "bearer-xyz", fakeFetch as any)
    const out = await a.searchCustomers("acme")
    expect(calls[0].url).toContain("/api/search")
    expect(calls[0].init.headers.Authorization).toBe("Bearer bearer-xyz")
    expect(out).toContain("Acme")
  })
  it("posts a ticket to the integrations endpoint", async () => {
    const calls: any[] = []
    const fakeFetch = vi.fn(async (url: string, init: any) => {
      calls.push({ url, init })
      return { status: 200, json: async () => ({ id: "t1" }) } as any
    })
    const a = new CrmHttpAdapter("http://crm.local", "bearer-xyz", fakeFetch as any)
    await a.createTicket({ subject: "Printer down", body: "help" })
    expect(calls[0].url).toContain("/api/integrations/chatbot/tickets")
    expect(calls[0].init.method).toBe("POST")
    expect(calls[0].init.headers.Authorization).toBe("Bearer bearer-xyz")
  })
})

describe("FakeCrmAdapter", () => {
  it("creates and lists tickets in memory", async () => {
    const a = new FakeCrmAdapter()
    const created = await a.createTicket({ subject: "S", body: "B" })
    expect(created).toContain("S")
  })
})
