import { describe, it, expect } from "vitest"
import { denyIfReadOnlyWrite } from "@/worker/ops-readonly"

describe("denyIfReadOnlyWrite", () => {
  it("denies a write-tier tool on a read-only run", () => {
    const d = denyIfReadOnlyWrite(true, "mcp__greyops__crm_create_ticket")
    expect(d).not.toBeNull()
    expect(d!.allow).toBe(false)
    expect(d!.reason).toMatch(/read-only/)
  })
  it("denies an active audit scan (write tier) on a read-only run", () => {
    expect(denyIfReadOnlyWrite(true, "mcp__greyops__audit_run_scan")).not.toBeNull()
  })
  it("allows (returns null) a read-tier tool on a read-only run", () => {
    expect(denyIfReadOnlyWrite(true, "mcp__greyops__crm_search")).toBeNull()
    expect(denyIfReadOnlyWrite(true, "mcp__greyops__greyos_ping")).toBeNull()
  })
  it("returns null for any tool when the run is not read-only", () => {
    expect(denyIfReadOnlyWrite(false, "mcp__greyops__crm_create_ticket")).toBeNull()
  })
})
