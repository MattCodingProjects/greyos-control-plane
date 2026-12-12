import { describe, it, expect } from "vitest"
import { validateScheduleInput } from "@/app/actions/schedules-core"

const base = {
  name: "Digest", projectId: "p1", task: "do it", readOnly: "true",
  systemTargetIds: ["s1"], cadence: "daily", hour: "9", minute: "0", weekday: "",
}

describe("validateScheduleInput", () => {
  it("accepts valid daily input and coerces types", () => {
    const r = validateScheduleInput(base)
    expect(r.ok).toBe(true)
    if (r.ok) {
      expect(r.value).toMatchObject({ name: "Digest", projectId: "p1", task: "do it", readOnly: true, cadence: "daily", hour: 9, minute: 0, weekday: null })
      expect(r.value.systemTargetIds).toEqual(["s1"])
    }
  })
  it("rejects zero systems", () => {
    expect(validateScheduleInput({ ...base, systemTargetIds: [] })).toEqual({ ok: false, error: "at least one system is required" })
  })
  it("rejects empty task or name", () => {
    expect(validateScheduleInput({ ...base, task: "   " }).ok).toBe(false)
    expect(validateScheduleInput({ ...base, name: "" }).ok).toBe(false)
  })
  it("rejects an unknown cadence", () => {
    expect(validateScheduleInput({ ...base, cadence: "yearly" }).ok).toBe(false)
  })
  it("rejects an out-of-range hour or minute", () => {
    expect(validateScheduleInput({ ...base, hour: "24" }).ok).toBe(false)
    expect(validateScheduleInput({ ...base, minute: "60" }).ok).toBe(false)
  })
  it("requires a weekday iff weekly", () => {
    expect(validateScheduleInput({ ...base, cadence: "weekly", weekday: "" }).ok).toBe(false)
    const r = validateScheduleInput({ ...base, cadence: "weekly", weekday: "3" })
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.value.weekday).toBe(3)
  })
})
