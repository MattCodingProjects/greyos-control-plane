import { describe, it, expect, vi } from "vitest"
import { AuditHttpAdapter, FakeAuditAdapter } from "@/lib/ops/adapters/audit"
import { classifyAgentTool } from "@/lib/runner/policy"

describe("AuditHttpAdapter", () => {
  it("reads a report", async () => {
    const calls: any[] = []
    const fakeFetch = vi.fn(async (url: string, init: any) => {
      calls.push({ url, init })
      return { status: 200, json: async () => ({ id: "r1", risks: [] }) } as any
    })
    const a = new AuditHttpAdapter("http://audit.local", "tok", fakeFetch as any)
    await a.readReport("r1")
    expect(calls[0].url).toContain("/reports/r1")
  })
  it("posts a scan", async () => {
    const calls: any[] = []
    const fakeFetch = vi.fn(async (url: string, init: any) => {
      calls.push({ url, init })
      return { status: 200, json: async () => ({ started: true }) } as any
    })
    const a = new AuditHttpAdapter("http://audit.local", "tok", fakeFetch as any)
    await a.runScan({ subnet: "192.168.1.0/24", deep: false })
    expect(calls[0].url).toContain("/scan")
    expect(calls[0].init.method).toBe("POST")
  })
})

describe("FakeAuditAdapter", () => {
  it("returns a fake report", async () => {
    const a = new FakeAuditAdapter()
    expect(await a.readReport("r1")).toContain("r1")
  })
})

describe("audit tool classification", () => {
  it("scan is guarded, report read is safe", () => {
    expect(classifyAgentTool("mcp__greyops__audit_run_scan", {})).toBe("guarded")
    expect(classifyAgentTool("mcp__greyops__audit_read_report", {})).toBe("safe")
  })
})
