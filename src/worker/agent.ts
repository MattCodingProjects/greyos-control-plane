import type { ZodRawShape } from "zod"

export interface OpsToolSpec {
  name: string
  description: string
  schema: ZodRawShape
  handler: (args: Record<string, unknown>) => Promise<string>
}

export type AgentEvent =
  | { kind: "message"; text: string }
  | { kind: "tool_call"; tool: string; input: Record<string, unknown> }
  | { kind: "tool_result"; tool: string; result: string }
  | { kind: "session"; sessionId: string }
  | { kind: "complete"; summary: string }

export interface AgentRunOptions {
  prompt: string
  cwd: string
  env: Record<string, string>
  resumeSessionId?: string
  canUseTool: (
    toolName: string,
    input: Record<string, unknown>,
  ) => Promise<{ allow: true } | { allow: false; reason: string }>
  onEvent: (e: AgentEvent) => Promise<void>
  opsTools?: OpsToolSpec[]
  noBuiltinTools?: boolean
  model?: string
  pipelineTools?: OpsToolSpec[]
  abortController?: AbortController
}

export interface AgentSession {
  run(opts: AgentRunOptions): Promise<void>
}
