import { describe, it, expect, vi } from "vitest"
import { PsrHttpAdapter, FakePsrAdapter } from "@/lib/ops/adapters/psr"

describe("PsrHttpAdapter", () => {
  it("looks up identity with an X-API-Key header", async () => {
    const calls: any[] = []
    const fakeFetch = vi.fn(async (url: string, init: any) => {
      calls.push({ url, init })
      return { status: 200, json: async () => ({ person: { id: "p1" } }) } as any
    })
    const a = new PsrHttpAdapter("http://psr.local", "psr-key", fakeFetch as any)
    await a.lookupIdentity({ phone: "27820001111" })
    expect(calls[0].url).toContain("/identity/lookup")
    expect(calls[0].init.headers["X-API-Key"]).toBe("psr-key")
  })
  it("posts a fix", async () => {
    const calls: any[] = []
    const fakeFetch = vi.fn(async (url: string, init: any) => {
      calls.push({ url, init })
      return { status: 200, json: async () => ({ status: "queued" }) } as any
    })
    const a = new PsrHttpAdapter("http://psr.local", "psr-key", fakeFetch as any)
    await a.fix({ target: "dev-42", runbook: "reset-vpn" })
    expect(calls[0].url).toContain("/fix")
    expect(calls[0].init.method).toBe("POST")
    expect(calls[0].init.headers["X-API-Key"]).toBe("psr-key")
  })
  it("rejects a lookup with neither phone nor clientId", async () => {
    const adapter = new PsrHttpAdapter("http://psr", "key", (async () => {
      throw new Error("fetch should not be called")
    }) as any)
    await expect(adapter.lookupIdentity({})).rejects.toThrow("psr-lookup: provide phone or clientId")
  })
})

describe("FakePsrAdapter", () => {
  it("returns a fake identity", async () => {
    const a = new FakePsrAdapter()
    const out = await a.lookupIdentity({ clientId: "c1" })
    expect(out).toContain("c1")
  })
  it("fake rejects a lookup with neither phone nor clientId (parity with real)", async () => {
    await expect(new FakePsrAdapter().lookupIdentity({})).rejects.toThrow("psr-lookup: provide phone or clientId")
  })
})
