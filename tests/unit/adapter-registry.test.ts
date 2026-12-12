import { describe, it, expect } from "vitest"
import { adapterForKind } from "@/lib/ops/adapters/registry"
import { CrmHttpAdapter } from "@/lib/ops/adapters/crm"

describe("adapterForKind", () => {
  it("returns undefined for self (no adapter, no config needed)", () => {
    expect(adapterForKind("self", { apiBaseUrl: null, credential: null })).toBeUndefined()
  })
  it("fails closed with system-auth when apiBaseUrl is missing", () => {
    expect(() => adapterForKind("crm", { apiBaseUrl: null, credential: "k" })).toThrow(/system-auth/)
  })
  it("fails closed with system-auth when credential is missing", () => {
    expect(() => adapterForKind("crm", { apiBaseUrl: "http://x", credential: null })).toThrow(/system-auth/)
  })
  it("builds a CrmHttpAdapter for a configured crm system", () => {
    const a = adapterForKind("crm", { apiBaseUrl: "http://x", credential: "k" })
    expect(a).toBeInstanceOf(CrmHttpAdapter)
  })
  it("throws for an unknown kind", () => {
    expect(() => adapterForKind("nope", { apiBaseUrl: "http://x", credential: "k" })).toThrow()
  })
})
