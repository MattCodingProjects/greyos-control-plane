import { execFile } from "child_process"
import { promisify } from "util"
import { existsSync } from "fs"

const run = promisify(execFile)

export async function gitHealth(
  repoPath: string,
): Promise<{ ok: boolean; branch?: string; dirty?: boolean; error?: string }> {
  if (!repoPath || !existsSync(repoPath)) return { ok: false, error: "path not found" }
  try {
    const { stdout: branch } = await run("git", ["-C", repoPath, "rev-parse", "--abbrev-ref", "HEAD"])
    const { stdout: status } = await run("git", ["-C", repoPath, "status", "--porcelain"])
    return { ok: true, branch: branch.trim(), dirty: status.trim().length > 0 }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
}
