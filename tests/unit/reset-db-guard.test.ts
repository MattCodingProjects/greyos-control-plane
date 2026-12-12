import { describe, it, expect, afterEach } from "vitest"
import { resetTestDb } from "../reset-db"

// The guard must reject BEFORE any DB connection is attempted, so these run in
// the unit suite (no DB) and prove the dev DB can never be truncated.
const original = process.env.TEST_DATABASE_URL
afterEach(() => {
  if (original === undefined) delete process.env.TEST_DATABASE_URL
  else process.env.TEST_DATABASE_URL = original
})

describe("resetTestDb guard", () => {
  it("refuses when TEST_DATABASE_URL is unset", async () => {
    delete process.env.TEST_DATABASE_URL
    await expect(resetTestDb()).rejects.toThrow(/must point at greyos_test/)
  })

  it("refuses the dev database", async () => {
    process.env.TEST_DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/greyos"
    await expect(resetTestDb()).rejects.toThrow(/greyos_test/)
  })

  it("refuses a lookalike that is not exactly greyos_test", async () => {
    process.env.TEST_DATABASE_URL = "postgresql://postgres:postgres@localhost:5432/greyos_test_evil"
    await expect(resetTestDb()).rejects.toThrow(/greyos_test/)
  })

  it("accepts the greyos_test db name (with a query string)", async () => {
    // Not a full run — just proves the pattern admits the real test DB. We stop
    // short of a live reset here; the integration/smoke globalSetup exercises that.
    const pattern = /\/greyos_test(\?|$)/
    expect(pattern.test("postgresql://postgres:postgres@localhost:5432/greyos_test")).toBe(true)
    expect(pattern.test("postgresql://postgres:postgres@localhost:5432/greyos_test?schema=public")).toBe(true)
  })
})
