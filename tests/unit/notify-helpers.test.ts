import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { approvalKey, escalateKey, runKey, taskKey } from "@/lib/notify/keys"
import { baseUrl, taskLink, runLink } from "@/lib/notify/links"
import { snippet, renderNotification } from "@/lib/notify/render"

describe("keys", () => {
  it("builds stable per-instance dedupe keys", () => {
    expect(approvalKey("a1")).toBe("approval:a1")
    expect(escalateKey("t1", "r9")).toBe("escalate:t1:r9")
    expect(runKey("r1", "FAILED")).toBe("run:r1:FAILED")
    expect(taskKey("t1", "COMPLETED")).toBe("task:t1:COMPLETED")
  })
})

describe("links", () => {
  const orig = process.env.AUTH_URL
  afterEach(() => { if (orig === undefined) delete process.env.AUTH_URL; else process.env.AUTH_URL = orig })
  it("falls back to localhost when AUTH_URL is unset", () => {
    delete process.env.AUTH_URL
    expect(baseUrl()).toBe("http://localhost:3000")
    expect(taskLink("t1")).toBe("http://localhost:3000/pipeline/t1")
  })
  it("uses AUTH_URL (trailing slash stripped)", () => {
    process.env.AUTH_URL = "https://greyos.example.com/"
    expect(runLink("r1")).toBe("https://greyos.example.com/runs/r1")
  })
})

describe("snippet", () => {
  it("trims, collapses whitespace, caps at 200 chars", () => {
    expect(snippet("  a\n\n  b  ")).toBe("a b")
    expect(snippet(null)).toBe("")
    expect(snippet("x".repeat(300)).length).toBe(200)
  })
})

describe("renderNotification", () => {
  it("escalation: subject names the task, body has the findings snippet and link", () => {
    const { subject, body } = renderNotification({
      kind: "escalation", taskTitle: "Fix login bug", stage: "REVIEW", findings: "needs a design decision", link: "http://x/pipeline/t1",
    })
    expect(subject).toContain("Fix login bug")
    expect(subject.toLowerCase()).toContain("escalat")
    expect(body).toContain("needs a design decision")
    expect(body).toContain("http://x/pipeline/t1")
    expect(body).not.toContain("payload")
  })
  it("approval: subject mentions the tool, body links to the run", () => {
    const { subject, body } = renderNotification({ kind: "approval", runTask: "deploy the thing", toolName: "Bash", link: "http://x/runs/r1" })
    expect(subject).toContain("deploy the thing")
    expect(body).toContain("http://x/runs/r1")
  })
  it("run/task terminal kinds render a subject+body+link", () => {
    for (const k of ["run_failed", "run_completed", "task_failed", "task_completed"] as const) {
      const { subject, body } = renderNotification({ kind: k, title: "T", link: "http://x/y", detail: "d" })
      expect(subject.length).toBeGreaterThan(0)
      expect(body).toContain("http://x/y")
    }
  })
})
