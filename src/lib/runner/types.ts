export type DriverStep =
  | { kind: "message"; text: string }
  | { kind: "tool_call"; tool: string; payload: Record<string, unknown> }
  | { kind: "complete"; summary: string }

export interface RunDriver {
  /**
   * Return the full step script for a task. Contract: steps at indices the
   * runner has already processed (below the run's cursor) must be identical
   * across calls when deniedTools only grows.
   */
  nextSteps(task: string, ctx: { deniedTools: string[] }): DriverStep[]
}
