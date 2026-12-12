import "dotenv/config"
import { execFileSync } from "child_process"
import { Client } from "pg"

async function main() {
  const testUrl = process.env.TEST_DATABASE_URL
  if (!testUrl) {
    throw new Error("TEST_DATABASE_URL is not set. Add it to .env (see .env.example).")
  }
  const parsed = new URL(testUrl)
  const dbName = parsed.pathname.replace(/^\//, "")
  if (!dbName) throw new Error(`TEST_DATABASE_URL has no database name: ${testUrl}`)

  // Connect to the maintenance 'postgres' database on the same server to create greyos_test.
  const adminUrl = new URL(testUrl)
  adminUrl.pathname = "/postgres"
  const admin = new Client({ connectionString: adminUrl.toString() })
  await admin.connect()
  try {
    const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName])
    if (exists.rowCount === 0) {
      // dbName comes from our own env, not user input; still guard the identifier.
      if (!/^[A-Za-z0-9_]+$/.test(dbName)) throw new Error(`unsafe db name: ${dbName}`)
      await admin.query(`CREATE DATABASE "${dbName}"`)
      console.log(`[setup-test-db] created database ${dbName}`)
    } else {
      console.log(`[setup-test-db] database ${dbName} already exists`)
    }
  } finally {
    await admin.end()
  }

  const childEnv = { ...process.env, DATABASE_URL: testUrl }
  console.log("[setup-test-db] running prisma migrate deploy against the test DB…")
  execFileSync("npx", ["prisma", "migrate", "deploy"], { env: childEnv, stdio: "inherit", shell: true })
  console.log("[setup-test-db] seeding the test DB…")
  execFileSync("npx", ["prisma", "db", "seed"], { env: childEnv, stdio: "inherit", shell: true })
  console.log("[setup-test-db] done.")
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
