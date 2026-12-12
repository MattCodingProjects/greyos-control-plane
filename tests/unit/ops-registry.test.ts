import { describe, it, expect } from "vitest"
import { opsToolDefs, opsToolsForKinds, classifyOpsTool, opsSystemKind, GREYOPS_SERVER } from "@/lib/ops/registry"

describe("ops registry", () => {
  it("has unique tool names", () => {
    const names = opsToolDefs().map((t) => t.name)
    expect(new Set(names).size).toBe(names.length)
  })
  it("always exposes self tools regardless of enabled kinds", () => {
    const names = opsToolsForKinds([]).map((t) => t.name)
    expect(names).toContain("greyos_ping")
  })
  it("classifies a known read tool as read and unknown greyops as write (fail-closed)", () => {
    expect(classifyOpsTool(`mcp__${GREYOPS_SERVER}__greyos_ping`)).toBe("read")
    expect(classifyOpsTool(`mcp__${GREYOPS_SERVER}__does_not_exist`)).toBe("write")
  })
  it("returns null for non-greyops tools", () => {
    expect(classifyOpsTool("Bash")).toBeNull()
    expect(classifyOpsTool("mcp__other__thing")).toBeNull()
  })
  it("reports the system kind for a known tool", () => {
    expect(opsSystemKind(`mcp__${GREYOPS_SERVER}__greyos_ping`)).toBe("self")
    expect(opsSystemKind("Bash")).toBeNull()
  })
})
