import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import path from "path"

// worker/index.ts self-executes `loop()` at import time (it's a long-running
// process entrypoint, not a library module), so it cannot be imported directly
// in a test without spinning up a real infinite loop against the DB. Per the
// review, a full loop-level timing test would also be inherently flaky here
// (interval timing, process lifetime). Instead we assert the structural
// invariant directly against the source: the notification drain must run on
// its own interval, decoupled from the run-claiming loop, so a run blocked
// awaiting approval can never starve the drain.
const source = readFileSync(path.resolve(__dirname, "../../src/worker/index.ts"), "utf8")

function extractBlock(startMarker: string, source: string): string {
  const start = source.indexOf(startMarker)
  expect(start, `expected to find "${startMarker}" in worker/index.ts`).toBeGreaterThanOrEqual(0)
  // Slice from the marker to the matching top-level "}" that closes the
  // enclosing `for (;;) { ... }` — good enough for this file's shape: find
  // the next "for (;;) {" then walk braces to its close.
  const forIdx = source.indexOf("for (;;) {", start)
  expect(forIdx, `expected a "for (;;) {" loop after "${startMarker}"`).toBeGreaterThanOrEqual(0)
  let depth = 0
  let i = forIdx
  for (; i < source.length; i++) {
    if (source[i] === "{") depth++
    else if (source[i] === "}") {
      depth--
      if (depth === 0) { i++; break }
    }
  }
  return source.slice(forIdx, i)
}

describe("worker drain/loop decoupling (Issue 1)", () => {
  it("the sequential run-claiming loop no longer calls drainNotifications", () => {
    const loopBody = extractBlock("async function loop()", source)
    expect(loopBody).not.toMatch(/drainNotifications/)
  })

  it("wires a dedicated setInterval for the notification drain, separate from the heartbeat interval", () => {
    const intervalCalls = [...source.matchAll(/setInterval\(/g)]
    // heartbeat + drain = at least two independent intervals
    expect(intervalCalls.length).toBeGreaterThanOrEqual(2)
    expect(source).toMatch(/setInterval\(heartbeat,\s*5000\)/)
    // The drain interval calls into drainTick (the reentrancy-guarded wrapper
    // around drainNotifications), not the run loop.
    expect(source).toMatch(/setInterval\(\s*\(\)\s*=>\s*\{\s*drainTick\(\)/)
  })

  it("guards the drain interval against overlapping ticks (reentrancy)", () => {
    expect(source).toMatch(/let drainInFlight = false/)
    expect(source).toMatch(/if \(drainInFlight\) return/)
  })

  it("clears both intervals in the loop's finally block", () => {
    const fnStart = source.indexOf("async function loop()")
    const finallyIdx = source.indexOf("finally", fnStart)
    expect(finallyIdx).toBeGreaterThanOrEqual(0)
    const finallyBlock = source.slice(finallyIdx, source.indexOf("}", source.lastIndexOf("}", source.length)))
    const tail = source.slice(finallyIdx)
    expect(tail).toMatch(/clearInterval\(beat\)/)
    expect(tail).toMatch(/clearInterval\(drainTimer\)/)
  })

  it("still catches drain errors so a failing drain tick cannot crash the worker", () => {
    expect(source).toMatch(/drainTick\(\)\.catch\(/)
  })
})
