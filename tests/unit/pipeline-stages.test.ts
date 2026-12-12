import { describe, it, expect } from "vitest"
import { STAGE_ORDER, nextEnabledStage, composeStagePrompt, stageTemplate } from "@/worker/pipeline-stages"

describe("STAGE_ORDER / nextEnabledStage", () => {
  it("is the canonical five stages", () => {
    expect([...STAGE_ORDER]).toEqual(["IMPLEMENT", "VERIFY", "REVIEW", "PUSH", "DEPLOY"])
  })
  it("walks enabled stages in canonical order regardless of input order", () => {
    const enabled = ["REVIEW", "IMPLEMENT"]
    expect(nextEnabledStage(enabled, null)).toBe("IMPLEMENT")
    expect(nextEnabledStage(enabled, "IMPLEMENT")).toBe("REVIEW")
    expect(nextEnabledStage(enabled, "REVIEW")).toBeNull()
  })
  it("skips disabled stages and ignores unknown names", () => {
    expect(nextEnabledStage(["IMPLEMENT", "PUSH", "BOGUS"], "IMPLEMENT")).toBe("PUSH")
  })
})

describe("composeStagePrompt", () => {
  it("contains persona, stage mandate, the task, and prior summaries", () => {
    const p = composeStagePrompt({
      persona: "You are Vera.",
      stage: "VERIFY",
      taskTitle: "Add a health endpoint",
      priorSummaries: [{ stage: "IMPLEMENT", summary: "Added /health route" }],
    })
    expect(p).toContain("You are Vera.")
    expect(p).toContain("Add a health endpoint")
    expect(p).toContain("IMPLEMENT: Added /health route")
    expect(p).toContain("mcp__pipeline__submit_verdict")
    expect(p).toContain("do not change product code")
  })
  it("includes retry context when present", () => {
    const p = composeStagePrompt({
      persona: "x", stage: "IMPLEMENT", taskTitle: "t", priorSummaries: [],
      retryContext: "Human: the endpoint must return JSON",
    })
    expect(p).toContain("Human: the endpoint must return JSON")
  })
  it("embeds the deploy command verbatim in the DEPLOY template and forbids anything else", () => {
    const t = stageTemplate("DEPLOY", "pm2 restart crm && echo done")
    expect(t).toContain("pm2 restart crm && echo done")
    expect(t).toContain("nothing else")
  })
})
