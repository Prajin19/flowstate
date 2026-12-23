/**
 * Applies pending migrations. Uses DIRECT_URL when set, because migrations need a direct connection
 * rather than Neon's pooled one. Vercel preview builds are skipped so they never change live data.
 */
import { spawnSync } from "node:child_process";

if (process.env.VERCEL_ENV === "preview") {
  console.log("Preview build: skipping database migrations.");
  process.exit(0);
}

const result = spawnSync("npx prisma migrate deploy", {
  shell: true,
  stdio: "inherit",
  env: { ...process.env, DATABASE_URL: process.env.DIRECT_URL || process.env.DATABASE_URL },
});
process.exit(result.status ?? 1);
