import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtempSync, rmSync, writeFileSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { execFileSync } from "child_process"
import { gitHealth } from "@/lib/git-health"

describe("gitHealth", () => {
  let repo: string
  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "greyos-health-"))
  })
  afterEach(() => rmSync(repo, { recursive: true, force: true }))

  it("reports not-ok for a non-git path", async () => {
    const h = await gitHealth(repo)
    expect(h.ok).toBe(false)
  })

  it("reports branch and clean/dirty for a git repo", async () => {
    execFileSync("git", ["init", "-b", "main"], { cwd: repo })
    execFileSync("git", ["config", "user.email", "t@t.local"], { cwd: repo })
    execFileSync("git", ["config", "user.name", "t"], { cwd: repo })
    execFileSync("git", ["commit", "--allow-empty", "-m", "init"], { cwd: repo })
    const clean = await gitHealth(repo)
    expect(clean.ok).toBe(true)
    expect(clean.branch).toBe("main")
    expect(clean.dirty).toBe(false)
    writeFileSync(join(repo, "x.txt"), "hi")
    const dirty = await gitHealth(repo)
    expect(dirty.dirty).toBe(true)
  })
})
