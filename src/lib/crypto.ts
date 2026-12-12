import { createCipheriv, createDecipheriv, randomBytes } from "crypto"

const ALG = "aes-256-gcm"

function key(): Buffer {
  const hex = process.env.GREYOS_ENCRYPTION_KEY
  if (!hex || !/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error("GREYOS_ENCRYPTION_KEY must be 64 hex characters (32 bytes)")
  }
  return Buffer.from(hex, "hex")
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv(ALG, key(), iv)
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()])
  return [iv, cipher.getAuthTag(), enc].map((b) => b.toString("base64")).join(".")
}

export function decrypt(packed: string): string {
  const parts = packed.split(".")
  if (parts.length !== 3) throw new Error("Malformed encrypted value")
  const [iv, tag, data] = parts.map((p) => Buffer.from(p, "base64"))
  const decipher = createDecipheriv(ALG, key(), iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8")
}
