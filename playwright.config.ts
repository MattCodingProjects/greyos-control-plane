import { defineConfig } from "@playwright/test"
import "dotenv/config"

const PORT = 3100
const testDbUrl = process.env.TEST_DATABASE_URL
if (!testDbUrl) {
  throw new Error("TEST_DATABASE_URL is not set — add it to .env (see .env.example), then run npm run db:test:setup")
}

export default defineConfig({
  testDir: "./tests/smoke",
  timeout: 60_000,
  workers: 1,
  // Truncate + reseed greyos_test before the dev server boots, so the smoke run
  // always starts from a clean baseline (no accumulated SystemTargets slowing
  // the /systems render past the per-test timeout).
  globalSetup: "./tests/reset-db.ts",
  use: { baseURL: `http://localhost:${PORT}` },
  webServer: {
    command: `next dev --port ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: false,
    timeout: 120_000,
    // NEXT_DIST_DIR: Next 16 locks `<distDir>/lock` per project dir, not per port.
    // Without a distinct distDir, this webServer can't start alongside an operator's
    // `next dev` on :3000 (same repo, same default `.next` dir). See next.config.ts.
    env: { ...process.env, DATABASE_URL: testDbUrl, PORT: String(PORT), NEXT_DIST_DIR: ".next-smoke" },
  },
})
