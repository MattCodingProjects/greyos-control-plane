import type { DriverStep, RunDriver } from "./types"

export class StubDriver implements RunDriver {
  nextSteps(task: string, ctx: { deniedTools: string[] }): DriverStep[] {
    const steps: DriverStep[] = [
      { kind: "message", text: `Analyzing task: ${task}` },
      { kind: "tool_call", tool: "read_system_data", payload: { target: "crm" } },
    ]
    if (ctx.deniedTools.includes("merge_to_main")) {
      steps.push(
        { kind: "message", text: "Merge to main was denied — preparing a branch for manual review instead." },
        { kind: "tool_call", tool: "create_branch_artifact", payload: { branch: "greyos/stub-run" } },
        { kind: "complete", summary: "Changes staged on branch greyos/stub-run for manual review." },
      )
    } else {
      steps.push(
        { kind: "tool_call", tool: "merge_to_main", payload: { branch: "greyos/stub-run" } },
        { kind: "complete", summary: "Task completed and merged." },
      )
    }
    return steps
  }
}
