import "dotenv/config"
import { defineConfig } from "vitest/config"
import path from "path"

const testDbUrl = process.env.TEST_DATABASE_URL
if (!testDbUrl) {
  throw new Error("TEST_DATABASE_URL is not set — add it to .env (see .env.example), then run npm run db:test:setup")
}

export default defineConfig({
  test: {
    include: ["tests/integration/**/*.test.ts"],
    environment: "node",
    fileParallelism: false,
    env: { DATABASE_URL: testDbUrl },
    // Truncate + reseed greyos_test once before the suite so runs never
    // accumulate rows across invocations.
    globalSetup: ["./tests/reset-db.ts"],
  },
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
})
