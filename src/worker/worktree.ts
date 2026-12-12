import { execFile } from "child_process"
import { promisify } from "util"
import { existsSync } from "fs"
import { join } from "path"

const run = promisify(execFile)

export function branchName(runId: string): string {
  return `greyos/run-${runId}`
}

export function worktreePath(repoPath: string, runId: string): string {
  const root = process.env.GREYOS_WORKTREE_ROOT ?? join(repoPath, ".worktrees")
  return join(root, runId)
}

async function isGitRepo(repoPath: string): Promise<boolean> {
  if (!existsSync(repoPath)) return false
  try {
    await run("git", ["-C", repoPath, "rev-parse", "--is-inside-work-tree"])
    return true
  } catch {
    return false
  }
}

// The PUSH stage ships fast-forward-only onto origin's default branch, so the
// work branch must start from that branch's CURRENT tip — the local checkout
// can be arbitrarily stale (it only advances when something runs deploy.sh).
// No remote, or an unreachable one, falls back to local HEAD (old behavior).
async function remoteDefaultRef(repoPath: string): Promise<string | null> {
  try {
    await run("git", ["-C", repoPath, "fetch", "origin", "--prune"], { timeout: 60_000 })
  } catch {
    return null
  }
  try {
    const { stdout } = await run("git", ["-C", repoPath, "symbolic-ref", "refs/remotes/origin/HEAD"])
    return stdout.trim()
  } catch {
    // origin/HEAD is only set by clone; a hand-added remote needs set-head --auto
    try {
      await run("git", ["-C", repoPath, "remote", "set-head", "origin", "--auto"], { timeout: 60_000 })
      const { stdout } = await run("git", ["-C", repoPath, "symbolic-ref", "refs/remotes/origin/HEAD"])
      return stdout.trim()
    } catch {
      return null
    }
  }
}

export async function createWorktree(
  repoPath: string,
  runId: string,
): Promise<{ path: string; branch: string }> {
  if (!(await isGitRepo(repoPath))) {
    throw new Error(`Not a git repository: ${repoPath}`)
  }
  const path = worktreePath(repoPath, runId)
  const branch = branchName(runId)
  const startRef = await remoteDefaultRef(repoPath)
  await run("git", ["-C", repoPath, "worktree", "add", path, "-b", branch, ...(startRef ? [startRef] : [])])
  return { path, branch }
}

export async function removeWorktree(repoPath: string, runId: string): Promise<void> {
  const path = worktreePath(repoPath, runId)
  try {
    await run("git", ["-C", repoPath, "worktree", "remove", "--force", path])
  } catch {
    /* best effort */
  }
  try {
    await run("git", ["-C", repoPath, "branch", "-D", branchName(runId)])
  } catch {
    /* best effort */
  }
}
