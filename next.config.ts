import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Standalone output for VPS deploy: `npm run build` emits a self-contained
  // .next/standalone/server.js run directly with `node` (no `next start`).
  output: "standalone",
  // Next 16 acquires a lockfile at `<distDir>/lock` for `next dev`/`next build`,
  // scoped to the project directory (not the port). That blocks running a second
  // `next dev` in this repo — e.g. the smoke suite's own server on :3100 alongside
  // an operator's dev server on :3000. Allow overriding distDir via env so the
  // smoke webServer gets its own lock and doesn't collide with the default `.next`.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
};

export default nextConfig;
