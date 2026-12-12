export async function apiHealth(
  baseUrl: string,
  healthPath: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = 5000,
): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const res = (await fetchImpl(`${baseUrl}${healthPath || "/"}`, {
      signal: AbortSignal.timeout(timeoutMs),
    })) as { status: number }
    return { ok: res.status >= 200 && res.status < 300, status: res.status }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
}
