import { describe, it, expect } from "vitest"
import { nextSlotAfter } from "@/worker/schedule-slots"

describe("nextSlotAfter", () => {
  it("hourly → next top of the hour, strictly after now", () => {
    expect(nextSlotAfter(new Date(2026, 6, 14, 10, 30, 0), { cadence: "hourly", hour: 0, minute: 0, weekday: null }))
      .toEqual(new Date(2026, 6, 14, 11, 0, 0, 0))
    // exactly on the hour still advances (strictly after)
    expect(nextSlotAfter(new Date(2026, 6, 14, 10, 0, 0), { cadence: "hourly", hour: 0, minute: 0, weekday: null }))
      .toEqual(new Date(2026, 6, 14, 11, 0, 0, 0))
  })

  it("daily → today's HH:MM if still ahead, else tomorrow", () => {
    expect(nextSlotAfter(new Date(2026, 6, 14, 8, 0, 0), { cadence: "daily", hour: 9, minute: 0, weekday: null }))
      .toEqual(new Date(2026, 6, 14, 9, 0, 0, 0))
    expect(nextSlotAfter(new Date(2026, 6, 14, 10, 0, 0), { cadence: "daily", hour: 9, minute: 0, weekday: null }))
      .toEqual(new Date(2026, 6, 15, 9, 0, 0, 0))
    // exactly on the slot advances to tomorrow (strictly after)
    expect(nextSlotAfter(new Date(2026, 6, 14, 9, 0, 0), { cadence: "daily", hour: 9, minute: 0, weekday: null }))
      .toEqual(new Date(2026, 6, 15, 9, 0, 0, 0))
  })

  it("weekly → next occurrence of weekday at HH:MM, wrapping to next week", () => {
    // 2026-07-14 is a Tuesday (getDay()===2). Target Wednesday (3).
    expect(nextSlotAfter(new Date(2026, 6, 14, 8, 0, 0), { cadence: "weekly", hour: 9, minute: 0, weekday: 3 }))
      .toEqual(new Date(2026, 6, 15, 9, 0, 0, 0))
    // Target Tuesday (2) but this Tuesday's slot already passed → next Tuesday.
    expect(nextSlotAfter(new Date(2026, 6, 14, 10, 0, 0), { cadence: "weekly", hour: 9, minute: 0, weekday: 2 }))
      .toEqual(new Date(2026, 6, 21, 9, 0, 0, 0))
    // Target Monday (1), earlier in the week → wraps to next Monday.
    expect(nextSlotAfter(new Date(2026, 6, 14, 8, 0, 0), { cadence: "weekly", hour: 9, minute: 0, weekday: 1 }))
      .toEqual(new Date(2026, 6, 20, 9, 0, 0, 0))
  })
})
