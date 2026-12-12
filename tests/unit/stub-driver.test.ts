import { describe, it, expect } from "vitest"
import { StubDriver } from "@/lib/runner/stub-driver"

describe("StubDriver", () => {
  const driver = new StubDriver()

  it("scripts message → safe read → guarded merge → complete", () => {
    const steps = driver.nextSteps("Ship it", { deniedTools: [] })
    expect(steps.map((s) => s.kind)).toEqual(["message", "tool_call", "tool_call", "complete"])
    expect(steps[1]).toMatchObject({ kind: "tool_call", tool: "read_system_data" })
    expect(steps[2]).toMatchObject({ kind: "tool_call", tool: "merge_to_main" })
  })

  it("adapts when merge_to_main is denied, keeping earlier steps stable", () => {
    const original = driver.nextSteps("Ship it", { deniedTools: [] })
    const adapted = driver.nextSteps("Ship it", { deniedTools: ["merge_to_main"] })
    expect(adapted.slice(0, 2)).toEqual(original.slice(0, 2))
    expect(adapted.some((s) => s.kind === "tool_call" && s.tool === "merge_to_main")).toBe(false)
    expect(adapted.some((s) => s.kind === "tool_call" && s.tool === "create_branch_artifact")).toBe(true)
    expect(adapted[adapted.length - 1].kind).toBe("complete")
  })
})
