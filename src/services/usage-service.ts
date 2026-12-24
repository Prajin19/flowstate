import { createHmac } from "node:crypto";
import { getAuthSettings } from "@/lib/auth-config";
import type { UsageLimit } from "@/lib/limits";
import { prisma } from "@/lib/prisma";

const LONGEST_WINDOW_MS = 24 * 60 * 60_000;

/** Addresses and emails are stored only as keyed hashes. */
function counterKey(scope: string, subject: string): string {
  const secret = getAuthSettings()?.secret ?? "";
  return `${scope}:${createHmac("sha256", secret).update(subject).digest("hex")}`;
}

/**
 * Counts one use. Returns null if it is allowed, or the seconds to wait if it isn't.
 * Counting takes a single statement, so simultaneous requests can't slip under the limit.
 */
export async function consumeUsage(
  scope: string,
  subject: string,
  limit: UsageLimit,
  now: Date = new Date()
): Promise<number | null> {
  const cutoff = new Date(now.getTime() - limit.windowMs);
  const [row] = await prisma.$queryRaw<Array<{ count: number; windowStart: Date }>>`
    INSERT INTO "UsageCounter" ("key", "count", "windowStart")
    VALUES (${counterKey(scope, subject)}, 1, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "UsageCounter"."windowStart" <= ${cutoff}
        THEN 1 ELSE "UsageCounter"."count" + 1 END,
      "windowStart" = CASE WHEN "UsageCounter"."windowStart" <= ${cutoff}
        THEN ${now} ELSE "UsageCounter"."windowStart" END
    RETURNING "count", "windowStart"
  `;
  if (row.count <= limit.max) return null;
  return Math.max(
    1,
    Math.ceil((row.windowStart.getTime() + limit.windowMs - now.getTime()) / 1000)
  );
}

export async function deleteOldCounters(now: Date = new Date()): Promise<void> {
  await prisma.usageCounter.deleteMany({
    where: { windowStart: { lt: new Date(now.getTime() - LONGEST_WINDOW_MS) } },
  });
}
