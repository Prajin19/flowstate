import { createHmac } from "node:crypto";
import { prisma } from "@/lib/prisma";

export const LOGIN_WINDOW_MS = 15 * 60_000;
export const MAX_ATTEMPTS_PER_ADDRESS = 5;
/** Slows guessing spread across many addresses. */
export const MAX_ATTEMPTS_TOTAL = 100;
const TOTAL_KEY = "total";

/** The first forwarded address is set by the host (Vercel overwrites whatever the visitor sent). */
export function clientAddress(headers: Headers): string {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

/** Addresses are stored only as keyed hashes. */
function addressKey(address: string, secret: string): string {
  return `ip:${createHmac("sha256", secret).update(address).digest("hex")}`;
}

/** Counts in one statement so simultaneous guesses can't slip under the limit. */
async function countAttempt(key: string, now: Date): Promise<{ count: number; windowStart: Date }> {
  const cutoff = new Date(now.getTime() - LOGIN_WINDOW_MS);
  const [row] = await prisma.$queryRaw<Array<{ count: number; windowStart: Date }>>`
    INSERT INTO "LoginAttempt" ("key", "count", "windowStart")
    VALUES (${key}, 1, ${now})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "LoginAttempt"."windowStart" <= ${cutoff}
        THEN 1 ELSE "LoginAttempt"."count" + 1 END,
      "windowStart" = CASE WHEN "LoginAttempt"."windowStart" <= ${cutoff}
        THEN ${now} ELSE "LoginAttempt"."windowStart" END
    RETURNING "count", "windowStart"
  `;
  return row;
}

/** Records an attempt before the password is checked. Returns seconds to wait, or null if allowed. */
export async function registerLoginAttempt(
  address: string,
  secret: string,
  now: Date = new Date()
): Promise<number | null> {
  const waitSeconds = (windowStart: Date) =>
    Math.max(1, Math.ceil((windowStart.getTime() + LOGIN_WINDOW_MS - now.getTime()) / 1000));

  const own = await countAttempt(addressKey(address, secret), now);
  // Stop here so one blocked address can't use up the shared limit.
  if (own.count > MAX_ATTEMPTS_PER_ADDRESS) return waitSeconds(own.windowStart);

  const total = await countAttempt(TOTAL_KEY, now);
  return total.count > MAX_ATTEMPTS_TOTAL ? waitSeconds(total.windowStart) : null;
}

export async function clearLoginAttempts(
  address: string,
  secret: string,
  now: Date = new Date()
): Promise<void> {
  await prisma.loginAttempt.deleteMany({
    where: {
      OR: [
        { key: addressKey(address, secret) },
        { windowStart: { lt: new Date(now.getTime() - LOGIN_WINDOW_MS) } },
      ],
    },
  });
}
