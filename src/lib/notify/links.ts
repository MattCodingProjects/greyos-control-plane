export function baseUrl(): string {
  return (process.env.AUTH_URL?.replace(/\/$/, "")) || "http://localhost:3000"
}
export const taskLink = (taskId: string) => `${baseUrl()}/pipeline/${taskId}`
export const runLink = (runId: string) => `${baseUrl()}/runs/${runId}`
