"use client"

import { useRouter } from "next/navigation"
import { useEffect } from "react"

export function RunEventStream({ runId }: { runId: string }) {
  const router = useRouter()
  useEffect(() => {
    const es = new EventSource(`/api/runs/${runId}/events`)
    es.onmessage = (ev) => {
      // The stream opens with a `{hello:true}` handshake before any real
      // event — refreshing on it would re-render a page that just rendered.
      try {
        if (JSON.parse(ev.data)?.hello) return
      } catch {
        /* non-JSON frame — fall through to refresh */
      }
      router.refresh()
    }
    es.onerror = () => es.close()
    return () => es.close()
  }, [runId, router])
  return null
}
