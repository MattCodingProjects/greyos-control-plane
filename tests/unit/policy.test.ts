import { describe, it, expect } from "vitest"
import { classifyTool } from "@/lib/runner/policy"

describe("policy engine", () => {
  it("classifies allowlisted tools as safe", () => {
    for (const tool of ["read_system_data", "run_audit", "create_ticket", "create_branch_artifact", "generate_report"]) {
      expect(classifyTool(tool)).toBe("safe")
    }
  })

  it("classifies destructive tools as guarded", () => {
    for (const tool of ["merge_to_main", "deploy", "delete_record", "dispatch_remote_action", "psr_fix", "send_to_client"]) {
      expect(classifyTool(tool)).toBe("guarded")
    }
  })

  it("fails closed: unknown tools are guarded", () => {
    expect(classifyTool("drop_all_tables")).toBe("guarded")
    expect(classifyTool("")).toBe("guarded")
  })
})
