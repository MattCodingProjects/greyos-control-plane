import { describe, it, expect, beforeAll } from "vitest"

beforeAll(() => {
  process.env.GREYOS_ENCRYPTION_KEY = "a".repeat(64)
})

describe("crypto", () => {
  it("round-trips a secret", async () => {
    const { encrypt, decrypt } = await import("@/lib/crypto")
    const packed = encrypt("crm-bearer-token-123")
    expect(packed).not.toContain("crm-bearer-token-123")
    expect(decrypt(packed)).toBe("crm-bearer-token-123")
  })

  it("produces different ciphertext each call (random IV)", async () => {
    const { encrypt } = await import("@/lib/crypto")
    expect(encrypt("same")).not.toBe(encrypt("same"))
  })

  it("throws on tampered ciphertext", async () => {
    const { encrypt, decrypt } = await import("@/lib/crypto")
    const [iv, tag, data] = encrypt("secret").split(".")
    const tampered = [iv, tag, Buffer.from("xx" + Buffer.from(data, "base64").toString("hex"), "hex").toString("base64")].join(".")
    expect(() => decrypt(tampered)).toThrow()
  })

  it("throws when the key is missing or malformed", async () => {
    const { encrypt } = await import("@/lib/crypto")
    const saved = process.env.GREYOS_ENCRYPTION_KEY
    process.env.GREYOS_ENCRYPTION_KEY = "too-short"
    expect(() => encrypt("x")).toThrow(/GREYOS_ENCRYPTION_KEY/)
    process.env.GREYOS_ENCRYPTION_KEY = saved
  })
})
