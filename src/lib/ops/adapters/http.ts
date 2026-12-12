type FetchLike = typeof fetch

export async function httpJson(
  opts: { baseUrl: string; path: string; method?: string; headers?: Record<string, string>; body?: unknown },
  fetchImpl: FetchLike = fetch,
): Promise<{ status: number; json: any }> {
  const res = await fetchImpl(`${opts.baseUrl}${opts.path}`, {
    method: opts.method ?? "GET",
    headers: { "Content-Type": "application/json", ...(opts.headers ?? {}) },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  } as any)
  const status = (res as { status: number }).status
  let json: any = null
  try {
    json = await (res as { json: () => Promise<any> }).json()
  } catch {
    json = null
  }
  return { status, json }
}
