import { describe, it, expect } from "vitest"
import { redactSecrets, redactJson } from "@/worker/events"

describe("redactSecrets", () => {
  it("replaces every occurrence of each secret", () => {
    const out = redactSecrets("token=sk-abc12345 again sk-abc12345", ["sk-abc12345"])
    expect(out).toBe("token=[redacted] again [redacted]")
  })
  it("ignores empty and short (<8 char) secrets", () => {
    expect(redactSecrets("short=abc123", ["", "abc123"])).toBe("short=abc123")
  })
})

describe("redactJson", () => {
  it("redacts secrets nested anywhere in a JSON value", () => {
    const input = { command: "curl -H 'Auth: sk-abc12345'", nested: { arr: ["sk-abc12345", "ok"] } }
    const out = redactJson(input, ["sk-abc12345"])
    expect(out).toEqual({ command: "curl -H 'Auth: [redacted]'", nested: { arr: ["[redacted]", "ok"] } })
  })
  it("does not mutate the original value", () => {
    const input = { key: "sk-abc12345" }
    redactJson(input, ["sk-abc12345"])
    expect(input.key).toBe("sk-abc12345")
  })
})
