export const approvalKey = (approvalId: string) => `approval:${approvalId}`
export const escalateKey = (taskId: string, stageRunId: string) => `escalate:${taskId}:${stageRunId}`
export const runKey = (runId: string, status: string) => `run:${runId}:${status}`
export const taskKey = (taskId: string, status: string) => `task:${taskId}:${status}`
