import { Client } from "pg"
import { PrismaClient } from "@prisma/client"
import { PrismaPg } from "@prisma/adapter-pg"
import { seedDatabase } from "../prisma/seed"

// Only ever a database literally named greyos_test may be reset. This guard is
// the single thing standing between a test run and wiping the dev DB, so it
// keys off TEST_DATABASE_URL (never DATABASE_URL, which points at the dev DB in
// the Playwright runner process) and matches the exact db name.
const TEST_DB_PATTERN = /\/greyos_test(\?|$)/

// Truncate every application table and re-apply the canonical seed baseline, so
// each `npm run test:integration` / `npm run test:smoke` starts from a clean,
// deterministic DB instead of accumulating rows across runs (unbounded
// SystemTarget growth was dragging the /systems render past the smoke timeout).
export async function resetTestDb(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL ?? ""
  if (!TEST_DB_PATTERN.test(url)) {
    throw new Error(
      `resetTestDb refused: TEST_DATABASE_URL must point at greyos_test, got: ${url || "(unset)"}`,
    )
  }

  const client = new Client({ connectionString: url })
  await client.connect()
  try {
    const { rows } = await client.query<{ tablename: string }>(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`,
    )
    if (rows.length > 0) {
      const list = rows.map((r) => `"${r.tablename}"`).join(", ")
      // One statement so CASCADE resolves FK order across the whole set.
      await client.query(`TRUNCATE ${list} RESTART IDENTITY CASCADE`)
    }
  } finally {
    await client.end()
  }

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) })
  try {
    process.env.ADMIN_PASSWORD ??= "test-password"
    await seedDatabase(prisma)
  } finally {
    await prisma.$disconnect()
  }
}

// Default export runs once before the suite in BOTH runners: Vitest's
// `globalSetup` and Playwright's `globalSetup` each invoke the module's default
// function. Playwright starts its webServer only after this resolves, so the
// dev server boots against the freshly reset + seeded test DB.
export default async function globalSetup(): Promise<void> {
  await resetTestDb()
}
