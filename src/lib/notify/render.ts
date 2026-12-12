export function snippet(text: string | null | undefined): string {
  const s = (text ?? "").replace(/\s+/g, " ").trim()
  return s.length > 200 ? s.slice(0, 200) : s
}

export type RenderInput =
  | { kind: "escalation"; taskTitle: string; stage: string | null; findings: string | null; link: string }
  | { kind: "approval"; runTask: string; toolName: string; link: string }
  | { kind: "run_failed" | "run_completed" | "task_failed" | "task_completed"; title: string; detail?: string | null; link: string }
  | { kind: "test"; link: string }

export function renderNotification(input: RenderInput): { subject: string; body: string } {
  const foot = (link: string) => `\n\nOpen it: ${link}`
  switch (input.kind) {
    case "escalation": {
      const subject = `GREYOS: escalation needs you — "${input.taskTitle}"`
      const body = `${input.stage ?? "A stage"} escalated and needs your decision.\n\n${snippet(input.findings)}${foot(input.link)}`
      return { subject, body }
    }
    case "approval": {
      const subject = `GREYOS: approval needed — "${input.runTask}"`
      const body = `A run wants to use "${input.toolName}" and is waiting for your approval.${foot(input.link)}`
      return { subject, body }
    }
    case "run_failed":
      return { subject: `GREYOS: run failed — "${input.title}"`, body: `A run failed.\n\n${snippet(input.detail)}${foot(input.link)}` }
    case "run_completed":
      return { subject: `GREYOS: run completed — "${input.title}"`, body: `A run completed.\n\n${snippet(input.detail)}${foot(input.link)}` }
    case "task_failed":
      return { subject: `GREYOS: task failed — "${input.title}"`, body: `A pipeline task failed.\n\n${snippet(input.detail)}${foot(input.link)}` }
    case "task_completed":
      return { subject: `GREYOS: task completed — "${input.title}"`, body: `A pipeline task finished.\n\n${snippet(input.detail)}${foot(input.link)}` }
    case "test":
      return { subject: "GREYOS: test notification", body: `If you're reading this, notifications work.${foot(input.link)}` }
  }
}
