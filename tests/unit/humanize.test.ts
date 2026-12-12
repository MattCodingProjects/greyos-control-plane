import { describe, it, expect } from "vitest"
import { humanizeStage, humanizeApproval, humanizeRunStatus } from "@/lib/humanize"

describe("humanizeStage", () => {
  const enabled = ["IMPLEMENT", "VERIFY", "REVIEW", "PUSH", "DEPLOY"]
  it("describes an in-flight stage with position", () => {
    expect(humanizeStage({ status: "RUNNING", currentStage: "REVIEW", enabledStages: enabled })).toBe("reviewing… (stage 3 of 5)")
  })
  it("maps terminal and waiting states to plain words", () => {
    expect(humanizeStage({ status: "AWAITING_HUMAN", currentStage: "VERIFY", enabledStages: enabled })).toBe("waiting for you")
    expect(humanizeStage({ status: "COMPLETED", currentStage: null, enabledStages: enabled })).toBe("done")
    expect(humanizeStage({ status: "FAILED", currentStage: "PUSH", enabledStages: enabled })).toBe("failed")
    expect(humanizeStage({ status: "ABANDONED", currentStage: null, enabledStages: enabled })).toBe("abandoned")
    expect(humanizeStage({ status: "QUEUED", currentStage: null, enabledStages: enabled })).toBe("queued")
  })
})

describe("humanizeApproval", () => {
  it("names the common junctions in plain language", () => {
    expect(humanizeApproval("Bash", { command: "git push origin main" })).toBe("wants to push the branch")
    expect(humanizeApproval("Bash", { command: "curl https://x" })).toBe("wants to reach the network: curl https://x")
    expect(humanizeApproval("Bash", { command: "some-very-long-command " + "x".repeat(80) })).toMatch(/^wants to run: /)
    expect(humanizeApproval("mcp__greyops__crm_create_ticket", { subject: "s" })).toBe("wants to use crm_create_ticket")
    expect(humanizeApproval("mcp__pipeline__submit_verdict", {})).toBe("wants to use submit_verdict")
  })
  it("truncates long raw commands to 60 chars", () => {
    const long = "node " + "a".repeat(100)
    expect(humanizeApproval("Bash", { command: long }).length).toBeLessThanOrEqual("wants to run: ".length + 63)
  })
})

describe("humanizeRunStatus", () => {
  it("plain-words the run statuses", () => {
    expect(humanizeRunStatus("RUNNING")).toBe("working…")
    expect(humanizeRunStatus("AWAITING_APPROVAL")).toBe("waiting for you")
    expect(humanizeRunStatus("COMPLETED")).toBe("done")
  })
})
