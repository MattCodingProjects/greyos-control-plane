import { query, createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk"
import type { AgentSession, AgentRunOptions } from "./agent"

// Flattens a tool_result block's `content` (string | Array<TextBlockParam | ImageBlockParam |
// SearchResultBlockParam | DocumentBlockParam | ToolReferenceBlockParam> | undefined) down to a
// plain string for the AgentEvent tool_result shape. Non-text blocks (images, search results,
// etc.) are dropped since AgentEvent only carries a string result.
function flattenToolResultContent(content: unknown): string {
  if (typeof content === "string") return content
  if (Array.isArray(content)) {
    return content
      .filter((block): block is { type: "text"; text: string } => {
        return (
          typeof block === "object" &&
          block !== null &&
          (block as { type?: unknown }).type === "text" &&
          typeof (block as { text?: unknown }).text === "string"
        )
      })
      .map((block) => block.text)
      .join("\n")
  }
  return ""
}

// The ONLY file that touches real SDK types. If the installed SDK's option or
// message field names differ from those below, fix them HERE — do not change
// the AgentSession interface. Verify with `npx tsc --noEmit`.
export class ClaudeAgentSession implements AgentSession {
  async run(opts: AgentRunOptions): Promise<void> {
    const opsServer =
      opts.opsTools && opts.opsTools.length > 0
        ? createSdkMcpServer({
            name: "greyops",
            version: "1.0.0",
            tools: opts.opsTools.map((t) =>
              tool(t.name, t.description, t.schema, async (args: Record<string, unknown>) => {
                const text = await t.handler(args)
                return { content: [{ type: "text" as const, text }] }
              }),
            ),
          })
        : undefined

    const pipelineServer =
      opts.pipelineTools && opts.pipelineTools.length > 0
        ? createSdkMcpServer({
            name: "pipeline",
            version: "1.0.0",
            tools: opts.pipelineTools.map((t) =>
              tool(t.name, t.description, t.schema, async (args: Record<string, unknown>) => {
                const text = await t.handler(args)
                return { content: [{ type: "text" as const, text }] }
              }),
            ),
          })
        : undefined

    // The worker runs under NODE_ENV=production (systemd), but agent bash builds and
    // tests TARGET repos — `npm ci` under NODE_ENV=production silently OMITS
    // devDependencies (tailwindcss, typescript, postcss, …), so `next build` fails
    // with "Cannot find module 'tailwindcss'". Unset it for agent sessions so installs
    // are complete; `next build` still emits a production bundle on its own.
    const childEnv = { ...process.env, ...opts.env } as Record<string, string>
    delete childEnv.NODE_ENV

    const iterator = query({
      prompt: opts.prompt,
      options: {
        cwd: opts.cwd,
        env: childEnv,
        resume: opts.resumeSessionId,
        permissionMode: "default",
        // SDK isolation mode: do not load ~/.claude/settings.json, repo
        // .claude/settings.json, or .claude/settings.local.json. Those
        // filesystem sources can carry `allow` rules that the SDK evaluates
        // BEFORE canUseTool, which would let a permissive local/global
        // setting silently skip our approval gate. canUseTool below must be
        // the sole permission boundary.
        settingSources: [],
        canUseTool: async (toolName: string, input: Record<string, unknown>) => {
          const decision = await opts.canUseTool(toolName, input)
          if (decision.allow) return { behavior: "allow", updatedInput: input } as const
          return { behavior: "deny", message: decision.reason } as const
        },
        ...(opsServer || pipelineServer
          ? {
              mcpServers: {
                ...(opsServer ? { greyops: opsServer } : {}),
                ...(pipelineServer ? { pipeline: pipelineServer } : {}),
              },
            }
          : {}),
        ...(opts.noBuiltinTools ? { tools: [] } : {}),
        ...(opts.model ? { model: opts.model } : {}),
        ...(opts.abortController ? { abortController: opts.abortController } : {}),
      },
    })

    const toolNames = new Map<string, string>()

    for await (const message of iterator) {
      if (message.type === "system" && "session_id" in message && message.session_id) {
        await opts.onEvent({ kind: "session", sessionId: String(message.session_id) })
      } else if (message.type === "assistant") {
        for (const block of message.message.content) {
          if (block.type === "text") {
            await opts.onEvent({ kind: "message", text: block.text })
          } else if (block.type === "tool_use") {
            toolNames.set(block.id, block.name)
            await opts.onEvent({ kind: "tool_call", tool: block.name, input: block.input as Record<string, unknown> })
          }
        }
      } else if (message.type === "user") {
        const content = message.message.content
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block.type === "tool_result") {
              const toolName = toolNames.get(block.tool_use_id) ?? "tool"
              const result = flattenToolResultContent(block.content)
              await opts.onEvent({ kind: "tool_result", tool: toolName, result })
            }
          }
        }
      } else if (message.type === "result") {
        const summary = "result" in message ? String(message.result ?? "completed") : "completed"
        await opts.onEvent({ kind: "complete", summary })
      }
    }
  }
}
