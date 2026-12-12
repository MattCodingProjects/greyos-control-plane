import { describe, it, expect, beforeEach, afterEach } from "vitest"
import { mkdtempSync, rmSync, existsSync } from "fs"
import { tmpdir } from "os"
import { join } from "path"
import { execFileSync } from "child_process"
import { worktreePath, branchName, createWorktree, removeWorktree } from "@/worker/worktree"

describe("worktree path helpers", () => {
  it("derives a deterministic branch name", () => {
    expect(branchName("abc123")).toBe("greyos/run-abc123")
  })
  it("defaults the worktree root under the repo", () => {
    const p = worktreePath("/repos/crm", "abc123")
    expect(p.replace(/\\/g, "/")).toBe("/repos/crm/.worktrees/abc123")
  })
  it("honors GREYOS_WORKTREE_ROOT", () => {
    const saved = process.env.GREYOS_WORKTREE_ROOT
    process.env.GREYOS_WORKTREE_ROOT = "/scratch/wt"
    expect(worktreePath("/repos/crm", "abc").replace(/\\/g, "/")).toBe("/scratch/wt/abc")
    if (saved === undefined) {
      delete process.env.GREYOS_WORKTREE_ROOT
    } else {
      process.env.GREYOS_WORKTREE_ROOT = saved
    }
  })
})

describe("createWorktree / removeWorktree", () => {
  let repo: string
  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), "greyos-repo-"))
    execFileSync("git", ["init", "-b", "main"], { cwd: repo })
    execFileSync("git", ["config", "user.email", "t@t.local"], { cwd: repo })
    execFileSync("git", ["config", "user.name", "t"], { cwd: repo })
    execFileSync("git", ["commit", "--allow-empty", "-m", "init"], { cwd: repo })
  })
  afterEach(() => {
    delete process.env.GREYOS_WORKTREE_ROOT
    rmSync(repo, { recursive: true, force: true })
  })

  it("creates a worktree on a new branch, then removes it", async () => {
    const { path, branch } = await createWorktree(repo, "run1")
    expect(existsSync(path)).toBe(true)
    expect(branch).toBe("greyos/run-run1")
    await removeWorktree(repo, "run1")
    expect(existsSync(path)).toBe(false)
  })

  it("throws on a non-git path", async () => {
    const notRepo = mkdtempSync(join(tmpdir(), "greyos-plain-"))
    await expect(createWorktree(notRepo, "run2")).rejects.toThrow()
    rmSync(notRepo, { recursive: true, force: true })
  })
})

describe("createWorktree bases the branch on the remote default branch", () => {
  let upstream: string
  let repo: string

  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd }).toString().trim()

  const commit = (cwd: string, msg: string) => {
    execFileSync("git", ["commit", "--allow-empty", "-m", msg], { cwd })
  }

  beforeEach(() => {
    upstream = mkdtempSync(join(tmpdir(), "greyos-upstream-"))
    execFileSync("git", ["init", "-b", "master"], { cwd: upstream })
    git(upstream, "config", "user.email", "t@t.local")
    git(upstream, "config", "user.name", "t")
    commit(upstream, "base")
  })
  afterEach(() => {
    rmSync(upstream, { recursive: true, force: true })
    rmSync(repo, { recursive: true, force: true })
  })

  it("branches from origin's default branch tip, not the stale local HEAD", async () => {
    repo = mkdtempSync(join(tmpdir(), "greyos-clone-"))
    rmSync(repo, { recursive: true, force: true })
    execFileSync("git", ["clone", upstream, repo])
    // upstream moves on after the clone — the local checkout is now stale
    commit(upstream, "newer upstream commit")
    const upstreamTip = git(upstream, "rev-parse", "HEAD")

    const { path } = await createWorktree(repo, "runA")
    expect(git(path, "rev-parse", "HEAD")).toBe(upstreamTip)
    await removeWorktree(repo, "runA")
  })

  it("resolves the default branch even when origin/HEAD was never set locally", async () => {
    // remote added by hand (no clone) — refs/remotes/origin/HEAD doesn't exist
    repo = mkdtempSync(join(tmpdir(), "greyos-manual-"))
    execFileSync("git", ["init", "-b", "main"], { cwd: repo })
    git(repo, "config", "user.email", "t@t.local")
    git(repo, "config", "user.name", "t")
    commit(repo, "unrelated local init")
    git(repo, "remote", "add", "origin", upstream)
    const upstreamTip = git(upstream, "rev-parse", "HEAD")

    const { path } = await createWorktree(repo, "runB")
    expect(git(path, "rev-parse", "HEAD")).toBe(upstreamTip)
    await removeWorktree(repo, "runB")
  })

  it("falls back to local HEAD when the repo has no remote", async () => {
    repo = mkdtempSync(join(tmpdir(), "greyos-noremote-"))
    execFileSync("git", ["init", "-b", "main"], { cwd: repo })
    git(repo, "config", "user.email", "t@t.local")
    git(repo, "config", "user.name", "t")
    commit(repo, "local only")
    const localTip = git(repo, "rev-parse", "HEAD")

    const { path } = await createWorktree(repo, "runC")
    expect(git(path, "rev-parse", "HEAD")).toBe(localTip)
    await removeWorktree(repo, "runC")
  })
})
