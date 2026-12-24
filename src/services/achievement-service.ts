import type { Prisma, PrismaClient, Profile } from "@prisma/client";
import {
  ACHIEVEMENT_DEFINITIONS,
  findNewlyEarnedAchievementIds,
  type AchievementMetrics,
} from "@/lib/achievements";
import { isoDateInTimeZone, normalizeTimeZone } from "@/lib/timezone";
import * as rewards from "@/services/rewards";

type DbClient = Prisma.TransactionClient | PrismaClient;

const STREAK_QUERY_LOOKBACK_DAYS = 107;

export type ProfileUnlockContext = Pick<Profile, "xp" | "dailyGoal" | "timezone">;

/**
 * Evaluates all achievement conditions inside an existing write transaction/client
 * and persists any newly unlocked achievement IDs with their exact unlock timestamp & local date.
 */
export async function syncAchievementUnlocksInTx(
  tx: DbClient,
  userId: string,
  nowMs: number = Date.now(),
  profileSnapshot?: ProfileUnlockContext
): Promise<string[]> {
  const existing = await tx.achievementUnlock.findMany({
    where: { userId },
    select: { id: true },
  });
  const alreadyUnlocked = new Set(existing.map((e) => e.id));
  if (alreadyUnlocked.size >= ACHIEVEMENT_DEFINITIONS.length) {
    return [];
  }

  const now = new Date(nowMs);
  const profile =
    profileSnapshot ?? (await tx.profile.findUnique({ where: { userId } }));

  const xp = profile?.xp ?? 0;
  const dailyGoal = profile?.dailyGoal ?? 60;
  const timeZone = normalizeTimeZone(profile?.timezone);
  const todayStr = isoDateInTimeZone(now, timeZone);
  const cutoff = new Date(nowMs - STREAK_QUERY_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);

  const [sessionAgg, dayRows, completedCount] = await Promise.all([
    tx.session.aggregate({
      where: { userId },
      _sum: { durationMs: true },
      _count: { _all: true },
    }),
    tx.$queryRaw<Array<{ day: string; totalMs: bigint }>>`
      SELECT
        to_char(s."startedAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone}, 'YYYY-MM-DD') AS day,
        COALESCE(SUM(s."durationMs"), 0)::bigint AS "totalMs"
      FROM "Session" s
      WHERE s."startedAt" >= ${cutoff}
        AND s."userId" = ${userId}
      GROUP BY 1
    `,
    tx.activity.count({
      where: { userId, status: "COMPLETED", archivedAt: null },
    }),
  ]);

  const totalFocusMs = sessionAgg._sum.durationMs ?? 0;
  const totalSessionsCount = sessionAgg._count._all;
  let todayFocusMs = 0;
  const activeDays: string[] = [];

  for (const row of dayRows) {
    const ms = Number(row.totalMs);
    if (ms > 0) activeDays.push(row.day);
    if (row.day === todayStr) todayFocusMs = ms;
  }

  const streakDays = rewards.currentStreak(activeDays, todayStr);
  const level = rewards.levelFromXp(xp);
  const goalMet = rewards.dailyGoalMet(todayFocusMs, dailyGoal);

  const metrics: AchievementMetrics = {
    totalSessionsCount,
    dailyGoal,
    goalMet,
    totalFocusMs,
    completedCount,
    streakDays,
    level,
  };

  const newlyEarned = findNewlyEarnedAchievementIds(metrics, alreadyUnlocked);
  if (newlyEarned.length === 0) {
    return [];
  }

  await tx.achievementUnlock.createMany({
    data: newlyEarned.map((id) => ({
      userId,
      id,
      unlockedAt: now,
      unlockedDay: todayStr,
    })),
    skipDuplicates: true,
  });

  return newlyEarned;
}
