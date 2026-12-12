import { describe, it, expect } from "vitest"
import { EmailChannel } from "@/lib/notify/email-channel"
import { FakeChannel } from "@/lib/notify/fake-channel"

describe("EmailChannel", () => {
  it("sends via the injected transport with from/to/subject/text", async () => {
    const calls: unknown[] = []
    const fakeTransport = { sendMail: async (opts: unknown) => { calls.push(opts); return {} } }
    const ch = new EmailChannel({ from: "greyos@x", transport: fakeTransport as never })
    await ch.send({ to: "matt@x", subject: "s", body: "b", link: "http://x/y" })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ from: "greyos@x", to: "matt@x", subject: "s" })
    expect((calls[0] as { text: string }).text).toContain("b")
  })
  it("propagates transport failure", async () => {
    const ch = new EmailChannel({ from: "x", transport: { sendMail: async () => { throw new Error("smtp down") } } as never })
    await expect(ch.send({ to: "a", subject: "s", body: "b", link: "l" })).rejects.toThrow("smtp down")
  })
})

describe("FakeChannel", () => {
  it("records sends and can be told to throw", async () => {
    const f = new FakeChannel()
    await f.send({ to: "a", subject: "s", body: "b", link: "l" })
    expect(f.sent).toHaveLength(1)
    f.throwNext = true
    await expect(f.send({ to: "a", subject: "s", body: "b", link: "l" })).rejects.toThrow()
  })
})
