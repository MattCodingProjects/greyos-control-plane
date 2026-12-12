import { describe, it, expect, vi } from "vitest"
import { apiHealth } from "@/lib/api-health"

describe("apiHealth", () => {
  it("ok on 2xx", async () => {
    const f = vi.fn(async () => ({ status: 200 }) as any)
    expect(await apiHealth("http://x", "/health", f as any)).toEqual({ ok: true, status: 200 })
  })
  it("not ok on 5xx", async () => {
    const f = vi.fn(async () => ({ status: 503 }) as any)
    const h = await apiHealth("http://x", "/health", f as any)
    expect(h.ok).toBe(false)
    expect(h.status).toBe(503)
  })
  it("not ok on network error", async () => {
    const f = vi.fn(async () => { throw new Error("ECONNREFUSED") })
    const h = await apiHealth("http://x", "/health", f as any)
    expect(h.ok).toBe(false)
    expect(h.error).toContain("ECONNREFUSED")
  })

  it("passes an AbortSignal to fetch", async () => {
    let seenSignal: unknown = null
    const f = vi.fn(async (_url: unknown, init?: { signal?: unknown }) => {
      seenSignal = init?.signal
      return { status: 200 } as any
    })
    await apiHealth("http://x", "/health", f as any)
    expect(seenSignal).toBeInstanceOf(AbortSignal)
  })

  it("returns not-ok when the request exceeds the timeout", async () => {
    // fetch impl that hangs until the provided signal aborts (as real fetch does)
    const hang = (_url: unknown, init?: { signal?: AbortSignal }) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("TimeoutError: signal timed out")))
      })
    const h = await apiHealth("http://x", "/health", hang as any, 20)
    expect(h.ok).toBe(false)
    expect(h.error).toContain("Timeout")
  })
})
