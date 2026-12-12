import { prisma } from "@/lib/db"
import { auth } from "@/lib/auth"

export const dynamic = "force-dynamic"

const TERMINAL = new Set(["COMPLETED", "FAILED"])

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user) return new Response("unauthorized", { status: 401 })
  const { id } = await params

  let closed = false
  const stop = () => {
    closed = true
  }
  req.signal.addEventListener("abort", stop)

  const stream = new ReadableStream({
    async start(controller) {
      const enc = new TextEncoder()
      let lastSeq = -1
      const send = (obj: unknown) => controller.enqueue(enc.encode(`data: ${JSON.stringify(obj)}\n\n`))
      send({ hello: true })

      const tick = async () => {
        if (closed) return
        try {
          const events = await prisma.runEvent.findMany({
            where: { runId: id, seq: { gt: lastSeq } },
            orderBy: { seq: "asc" },
          })
          for (const e of events) {
            lastSeq = e.seq
            send({ seq: e.seq, type: e.type })
          }
          const run = await prisma.run.findUnique({ where: { id }, select: { status: true } })
          if (!run || TERMINAL.has(run.status)) {
            send({ done: true })
            closed = true
            controller.close()
            return
          }
        } catch {
          closed = true
          try { controller.close() } catch { /* already closed */ }
          return
        }
        setTimeout(tick, 1000)
      }
      setTimeout(tick, 500)
    },
    cancel() {
      // Consumer (browser EventSource) disconnected — stop the poll loop.
      stop()
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  })
}
