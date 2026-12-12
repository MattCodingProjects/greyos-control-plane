import { describe, it, expect, afterAll } from "vitest"
import { readFileSync } from "fs"
import { parse } from "dotenv"
import { Client } from "pg"
import { prisma } from "@/lib/db"

describe("test-db isolation", () => {
  it("binds the app Prisma client to greyos_test, not the dev DB", () => {
    expect(process.env.DATABASE_URL, "integration runtime must use the test DB").toMatch(/\/greyos_test$/)
  })

  it("does not touch the dev database", async () => {
    // Read the DEV url straight from .env (process.env.DATABASE_URL is overridden to the test DB).
    const devUrl = parse(readFileSync(".env")).DATABASE_URL
    expect(devUrl, ".env DATABASE_URL").toBeTruthy()
    expect(devUrl).not.toMatch(/greyos_test/)

    const marker = `isolation-sentinel-${crypto.randomUUID()}`
    const dev = new Client({ connectionString: devUrl })
    await dev.connect()
    try {
      // Write a sentinel row directly into the DEV db.
      await dev.query(
        `INSERT INTO "ActivityLog" (id, "actorType", action, detail, "createdAt") VALUES ($1, 'SYSTEM', $2, '{}'::jsonb, now())`,
        [marker, marker],
      )
      // Perform a broad delete through the APP client (bound to the test DB).
      // If the override regressed, this would wipe the dev sentinel we just wrote.
      await prisma.activityLog.deleteMany({})
      // The sentinel must still be in the dev DB.
      const found = await dev.query(`SELECT 1 FROM "ActivityLog" WHERE id = $1`, [marker])
      expect(found.rowCount, "dev sentinel survived → app client did not touch dev DB").toBe(1)
    } finally {
      await dev.query(`DELETE FROM "ActivityLog" WHERE id = $1`, [marker]).catch((e) => console.error(`[db-isolation] failed to clean up sentinel ${marker}:`, e))
      await dev.end()
    }
  })
})

afterAll(async () => {
  await prisma.$disconnect()
})
