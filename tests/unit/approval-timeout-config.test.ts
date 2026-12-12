import { describe, it, expect, afterEach } from "vitest"
import { approvalTimeoutMs } from "@/worker/ops-run"

const KEY = "GREYOS_APPROVAL_TIMEOUT_MS"
const DEFAULT = 30 * 60 * 1000 // 1800000
const saved = process.env[KEY]

afterEach(() => {
  if (saved === undefined) delete process.env[KEY]
  else process.env[KEY] = saved
})

describe("approvalTimeoutMs (env validation)", () => {
  it("falls back to the 30-min default when unset", () => {
    delete process.env[KEY]
    expect(approvalTimeoutMs()).toBe(DEFAULT)
  })

  it("uses a valid positive numeric value", () => {
    process.env[KEY] = "600000"
    expect(approvalTimeoutMs()).toBe(600000)
  })

  it("falls back on an empty string (Number('')===0, would fire instantly)", () => {
    process.env[KEY] = ""
    expect(approvalTimeoutMs()).toBe(DEFAULT)
  })

  it("falls back on a non-numeric value (NaN, would never fire)", () => {
    process.env[KEY] = "abc"
    expect(approvalTimeoutMs()).toBe(DEFAULT)
  })

  it("falls back on zero", () => {
    process.env[KEY] = "0"
    expect(approvalTimeoutMs()).toBe(DEFAULT)
  })

  it("falls back on a negative value", () => {
    process.env[KEY] = "-5"
    expect(approvalTimeoutMs()).toBe(DEFAULT)
  })
})
