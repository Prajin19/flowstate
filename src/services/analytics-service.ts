import type {
  ActivityType,
  Prisma,
  PrismaClient,
  QueueStatus,
  RecurrenceRule,
} from "@prisma/client";
import {
  buildAchievementsList,
  type SavedAchievementUnlock,
} from "@/lib/achievements";
import { ValidationError } from "@/lib/errors";
import {
  buildCategoryEstimateFromTotals,
  learnCategoryEstimates,
} from "@/lib/estimate-learning";
import { effectiveHabitStreak } from "@/lib/habits";
import { prisma } from "@/lib/prisma";
import {
  isoDateInTimeZone,
  normalizeTimeZone,
  resolveValidTimeZone,
} from "@/lib/timezone";
import { syncAchievementUnlocksInTx } from "@/services/achievement-service";
import * as queueEngine from "@/services/queue-engine";
import * as rewards from "@/services/rewards";
import { toActivityDTO } from "@/services/activity-service";
import {
  DEFAULT_PROFILE_SNAPSHOT,
  bumpWorkspaceVersion,
  lockTimerSingletons,
  resolveReadOnlyTimerDTO,
} from "@/services/session-helper";
import type {
  AnalyticsDTO,
  CategoryBreakdownPoint,
  CategoryEstimateDTO,
  DailyTrendPoint,
  HeatmapPoint,
  ProfileDTO,
  RecentSessionDTO,
  TypeBreakdownPoint,
  WorkspaceStateDTO,
} from "@/types/flowstate";

const TYPE_LABELS: Record<ActivityType, string> = {
  PRODUCTIVE: "Productive",
  RESTORATIVE: "Restorative",
  ENTERTAINMENT: "Entertainment",
  ESSENTIAL: "Essential",
};

const HEATMAP_DAYS = 84;
// Covers 100-day streak tier cleanly while heatmap displays trailing 84 days.
const DAY_QUERY_LOOKBACK_DAYS = 105;
const RECENT_SESSIONS_LIMIT = 10;

export interface AnalyticsSessionInput {
  id: string;
  activityId: string;
  activityTitle: string;
  activityCategory: string;
  activityType: ActivityType;
  startedAt: Date;
  durationMs: number;
  note?: string | null;
}

export interface AnalyticsActivityInput {
  id: string;
  status: QueueStatus;
  category?: string;
  estimateMin?: number;
  totalMs?: number;
  recurrence?: RecurrenceRule;
}

export interface AggregatedAnalyticsInput {
  msByDay: Map<string, number>;
  msByType: Map<ActivityType, number>;
  todayMsByType?: Map<ActivityType, number>;
  categoryBreakdown: CategoryBreakdownPoint[];
  categoryEstimates?: CategoryEstimateDTO[];
  todayFocusMs: number;
  todaySessionsCount: number;
  totalFocusMs: number;
  totalSessionsCount: number;
  recentSessions: RecentSessionDTO[];
  activities: AnalyticsActivityInput[];
  unlockedMap?: ReadonlyMap<string, SavedAchievementUnlock>;
  profileXp: number;
  dailyGoal: number;
  timezone?: string;
  now?: Date;
}

export {
  isValidTimeZone,
  normalizeTimeZone,
  isoDateInTimeZone,
  isoDateUTC,
  resolveValidTimeZone,
} from "@/lib/timezone";

function addCalendarDays(baseDateStr: string, deltaDays: number): string {
  const d = new Date(`${baseDateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

/**
 * Builds profile and dashboard analytics DTOs from pre-aggregated metrics.
 */
export function buildAnalyticsFromAggregates(
  input: AggregatedAnalyticsInput
): { profile: ProfileDTO; analytics: AnalyticsDTO } {
  const timeZone = normalizeTimeZone(input.timezone);
  const now = input.now ?? new Date();
  const todayStr = isoDateInTimeZone(now, timeZone);

  const activeDays = Array.from(input.msByDay.entries())
    .filter(([, ms]) => ms > 0)
    .map(([day]) => day);

  const streakDays = rewards.currentStreak(activeDays, todayStr);
  const level = rewards.levelFromXp(input.profileXp);
  const currentLevelXp = rewards.xpForLevel(level);
  const nextLevelXp = rewards.xpForLevel(level + 1);
  const goalMet = rewards.dailyGoalMet(input.todayFocusMs, input.dailyGoal);

  // 14-day trend
  const dailyTrend: DailyTrendPoint[] = [];
  for (let offset = -13; offset <= 0; offset++) {
    const date = addCalendarDays(todayStr, offset);
    const ms = input.msByDay.get(date) ?? 0;
    const parsed = new Date(`${date}T00:00:00.000Z`);
    const label = parsed.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
    dailyTrend.push({
      date,
      label,
      minutes: Math.round(ms / 60000),
    });
  }

  // 84-day (12 weeks) heatmap
  const heatmap: HeatmapPoint[] = [];
  for (let offset = -(HEATMAP_DAYS - 1); offset <= 0; offset++) {
    const date = addCalendarDays(todayStr, offset);
    const minutes = Math.round((input.msByDay.get(date) ?? 0) / 60000);
    let levelBucket: 0 | 1 | 2 | 3 | 4 = 0;
    if (minutes >= 90) levelBucket = 4;
    else if (minutes >= 45) levelBucket = 3;
    else if (minutes >= 20) levelBucket = 2;
    else if (minutes > 0) levelBucket = 1;
    heatmap.push({ date, minutes, level: levelBucket });
  }

  const buildTypeBreakdown = (source: Map<ActivityType, number>): TypeBreakdownPoint[] =>
    (["PRODUCTIVE", "RESTORATIVE", "ESSENTIAL", "ENTERTAINMENT"] as ActivityType[]).map(
      (type) => ({
        type,
        label: TYPE_LABELS[type],
        minutes: Math.round((source.get(type) ?? 0) / 60000),
      })
    );

  const typeBreakdown = buildTypeBreakdown(input.msByType);
  const todayTypeBreakdown = buildTypeBreakdown(input.todayMsByType ?? new Map());

  const completedCount = input.activities.filter((a) => a.status === "COMPLETED").length;
  const queuedCount = input.activities.filter((a) => a.status === "QUEUED").length;
  const pausedCount = input.activities.filter((a) => a.status === "PAUSED").length;

  const achievements = buildAchievementsList({
    metrics: {
      totalSessionsCount: input.totalSessionsCount,
      dailyGoal: input.dailyGoal,
      goalMet,
      totalFocusMs: input.totalFocusMs,
      completedCount,
      streakDays,
      level,
    },
    unlockedMap: input.unlockedMap,
    now,
    todayStr,
  });

  return {
    profile: {
      xp: input.profileXp,
      level,
      currentLevelXp,
      nextLevelXp,
      dailyGoal: input.dailyGoal,
      timezone: timeZone,
      todayFocusMs: input.todayFocusMs,
      goalMet,
      streakDays,
    },
    analytics: {
      todayFocusMs: input.todayFocusMs,
      todaySessionsCount: input.todaySessionsCount,
      totalFocusMs: input.totalFocusMs,
      completedCount,
      queuedCount,
      pausedCount,
      dailyTrend,
      typeBreakdown,
      todayTypeBreakdown,
      categoryBreakdown: input.categoryBreakdown,
      categoryEstimates: input.categoryEstimates ?? [],
      heatmap,
      recentSessions: input.recentSessions,
      achievements,
    },
  };
}

export function buildAnalyticsAndProfile(params: {
  sessions: AnalyticsSessionInput[];
  activities: AnalyticsActivityInput[];
  unlockedMap?: ReadonlyMap<string, SavedAchievementUnlock>;
  profileXp: number;
  dailyGoal: number;
  timezone?: string;
  now?: Date;
}): { profile: ProfileDTO; analytics: AnalyticsDTO } {
  const timeZone = normalizeTimeZone(params.timezone);
  const now = params.now ?? new Date();
  const todayStr = isoDateInTimeZone(now, timeZone);

  const msByDay = new Map<string, number>();
  const msByType = new Map<ActivityType, number>();
  const todayMsByType = new Map<ActivityType, number>();
  const msByCategory = new Map<string, number>();

  let todayFocusMs = 0;
  let todaySessionsCount = 0;
  let totalFocusMs = 0;

  for (const s of params.sessions) {
    totalFocusMs += s.durationMs;
    const dayStr = isoDateInTimeZone(s.startedAt, timeZone);
    msByDay.set(dayStr, (msByDay.get(dayStr) ?? 0) + s.durationMs);
    msByType.set(s.activityType, (msByType.get(s.activityType) ?? 0) + s.durationMs);
    msByCategory.set(
      s.activityCategory,
      (msByCategory.get(s.activityCategory) ?? 0) + s.durationMs
    );

    if (dayStr === todayStr) {
      todayFocusMs += s.durationMs;
      todaySessionsCount += 1;
      todayMsByType.set(
        s.activityType,
        (todayMsByType.get(s.activityType) ?? 0) + s.durationMs
      );
    }
  }

  const categoryBreakdown: CategoryBreakdownPoint[] = Array.from(msByCategory.entries())
    .map(([category, ms]) => ({ category, minutes: Math.round(ms / 60000) }))
    .filter((item) => item.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 6);

  const recentSessions: RecentSessionDTO[] = [...params.sessions]
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime())
    .slice(0, RECENT_SESSIONS_LIMIT)
    .map((s) => ({
      id: s.id,
      activityId: s.activityId,
      activityTitle: s.activityTitle,
      activityType: s.activityType,
      startedAt: s.startedAt.toISOString(),
      durationMs: s.durationMs,
      note: s.note ?? null,
    }));

  const categoryEstimates = learnCategoryEstimates(
    params.activities
      .filter(
        (a): a is AnalyticsActivityInput & {
          category: string;
          estimateMin: number;
          totalMs: number;
        } =>
          typeof a.category === "string" &&
          typeof a.estimateMin === "number" &&
          typeof a.totalMs === "number"
      )
      .map((a) => ({
        category: a.category,
        status: a.status,
        estimateMin: a.estimateMin,
        totalMs: a.totalMs,
        recurrence: a.recurrence,
      }))
  );

  return buildAnalyticsFromAggregates({
    msByDay,
    msByType,
    todayMsByType,
    categoryBreakdown,
    categoryEstimates,
    todayFocusMs,
    todaySessionsCount,
    totalFocusMs,
    totalSessionsCount: params.sessions.length,
    recentSessions,
    activities: params.activities,
    profileXp: params.profileXp,
    dailyGoal: params.dailyGoal,
    timezone: timeZone,
    now,
  });
}

interface DayAggRow {
  day: string;
  totalMs: bigint;
  sessionCount: bigint;
}

interface TypeAggRow {
  type: ActivityType;
  totalMs: bigint;
}

interface CategoryAggRow {
  category: string;
  totalMs: bigint;
}

interface CategoryEstimateAggRow {
  categoryLabel: string;
  sampleCount: bigint;
  sumEstimateMin: bigint;
  sumTotalMs: bigint;
}

/**
 * Loads learned category estimate calibrations from PostgreSQL (non-recurring
 * completed or estimate-met tasks; recurring habits are excluded because totalMs
 * accumulates across all occurrences while estimateMin applies to one occurrence).
 */
export async function fetchLearnedCategoryEstimates(
  userId: string,
  db: Prisma.TransactionClient | PrismaClient = prisma
): Promise<CategoryEstimateDTO[]> {
  const rows = await db.$queryRaw<CategoryEstimateAggRow[]>`
    SELECT
      MIN(TRIM("category")) AS "categoryLabel",
      COUNT(*)::bigint AS "sampleCount",
      COALESCE(SUM("estimateMin"), 0)::bigint AS "sumEstimateMin",
      COALESCE(SUM("totalMs"), 0)::bigint AS "sumTotalMs"
    FROM "Activity"
    WHERE "userId" = ${userId}
      AND "totalMs" >= 60000
      AND "estimateMin" > 0
      AND "recurrence" = 'NONE'
      AND (
        "status" = 'COMPLETED'
        OR ("archivedAt" IS NULL AND "totalMs" >= ("estimateMin" * 60000))
      )
    GROUP BY LOWER(TRIM("category"))
    ORDER BY COUNT(*) DESC, "sumTotalMs" DESC
    LIMIT 12
  `;

  return rows.map((row) =>
    buildCategoryEstimateFromTotals({
      category: row.categoryLabel || "General",
      sampleCount: Number(row.sampleCount),
      sumEstimateMin: Number(row.sumEstimateMin),
      sumTotalMs: Number(row.sumTotalMs),
    })
  );
}

export async function getWorkspaceState(userId: string): Promise<WorkspaceStateDTO> {
  const now = new Date();

  const {
    activities,
    existingTimer,
    existingProfile,
    timeZone,
    todayStr,
    sessionTotals,
    dayRows,
    typeRows,
    todayTypeRows,
    categoryRows,
    categoryEstimates,
    recentSessionRows,
    savedUnlocks,
  } = await prisma.$transaction(
    async (tx) => {
      const [activities, existingTimer, existingProfile] = await Promise.all([
        tx.activity.findMany({
          where: { userId, archivedAt: null },
          orderBy: [{ position: "asc" }, { createdAt: "asc" }],
          include: {
            subtasks: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] },
          },
        }),
        tx.timerState.findUnique({ where: { userId } }),
        tx.profile.findUnique({ where: { userId } }),
      ]);

      const snapshotProfile = existingProfile ?? DEFAULT_PROFILE_SNAPSHOT;
      const timeZone = normalizeTimeZone(snapshotProfile.timezone);
      const todayStr = isoDateInTimeZone(now, timeZone);
      // Extra 2-day buffer covers UTC-12..UTC+14 timezone shifts across the streak & heatmap window.
      const dayWindowCutoff = new Date(
        now.getTime() - (DAY_QUERY_LOOKBACK_DAYS + 2) * 24 * 60 * 60 * 1000
      );
      const todayWindowCutoff = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

      const [
        sessionTotals,
        dayRows,
        typeRows,
        todayTypeRows,
        categoryRows,
        categoryEstimates,
        recentSessionRows,
        savedUnlocks,
      ] = await Promise.all([
        tx.session.aggregate({
          where: { userId },
          _sum: { durationMs: true },
          _count: { _all: true },
        }),
        tx.$queryRaw<DayAggRow[]>`
        SELECT
          to_char(s."startedAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone}, 'YYYY-MM-DD') AS day,
          COALESCE(SUM(s."durationMs"), 0)::bigint AS "totalMs",
          COUNT(*)::bigint AS "sessionCount"
        FROM "Session" s
        WHERE s."startedAt" >= ${dayWindowCutoff}
          AND s."userId" = ${userId}
        GROUP BY 1
      `,
        tx.$queryRaw<TypeAggRow[]>`
        SELECT
          a."type" AS type,
          COALESCE(SUM(s."durationMs"), 0)::bigint AS "totalMs"
        FROM "Session" s
        INNER JOIN "Activity" a ON a."id" = s."activityId"
        WHERE s."userId" = ${userId}
        GROUP BY a."type"
      `,
        tx.$queryRaw<TypeAggRow[]>`
        SELECT
          a."type" AS type,
          COALESCE(SUM(s."durationMs"), 0)::bigint AS "totalMs"
        FROM "Session" s
        INNER JOIN "Activity" a ON a."id" = s."activityId"
        WHERE s."startedAt" >= ${todayWindowCutoff}
          AND s."userId" = ${userId}
          AND to_char(s."startedAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone}, 'YYYY-MM-DD') = ${todayStr}
        GROUP BY a."type"
      `,
        tx.$queryRaw<CategoryAggRow[]>`
        SELECT
          a."category" AS category,
          COALESCE(SUM(s."durationMs"), 0)::bigint AS "totalMs"
        FROM "Session" s
        INNER JOIN "Activity" a ON a."id" = s."activityId"
        WHERE s."userId" = ${userId}
        GROUP BY a."category"
        HAVING SUM(s."durationMs") > 0
        ORDER BY "totalMs" DESC
        LIMIT 6
      `,
        fetchLearnedCategoryEstimates(userId, tx),
        tx.session.findMany({
          where: { userId },
          take: RECENT_SESSIONS_LIMIT,
          orderBy: { startedAt: "desc" },
          select: {
            id: true,
            activityId: true,
            startedAt: true,
            durationMs: true,
            note: true,
            activity: {
              select: { title: true, type: true },
            },
          },
        }),
        tx.achievementUnlock.findMany({ where: { userId } }),
      ]);

      return {
        activities,
        existingTimer,
        existingProfile,
        timeZone,
        todayStr,
        sessionTotals,
        dayRows,
        typeRows,
        todayTypeRows,
        categoryRows,
        categoryEstimates,
        recentSessionRows,
        savedUnlocks,
      };
    },
    { isolationLevel: "RepeatableRead" }
  );

  const profile = existingProfile ?? DEFAULT_PROFILE_SNAPSHOT;
  const cur = queueEngine.current(activities);
  const timerDto = resolveReadOnlyTimerDTO(existingTimer, cur);

  const msByDay = new Map<string, number>();
  let todayFocusMs = 0;
  let todaySessionsCount = 0;

  for (const row of dayRows) {
    const ms = Number(row.totalMs);
    msByDay.set(row.day, ms);
    if (row.day === todayStr) {
      todayFocusMs = ms;
      todaySessionsCount = Number(row.sessionCount);
    }
  }

  const msByType = new Map<ActivityType, number>();
  for (const row of typeRows) {
    msByType.set(row.type, Number(row.totalMs));
  }

  const todayMsByType = new Map<ActivityType, number>();
  for (const row of todayTypeRows) {
    todayMsByType.set(row.type, Number(row.totalMs));
  }

  const categoryBreakdown: CategoryBreakdownPoint[] = categoryRows
    .map((row) => ({
      category: row.category,
      minutes: Math.round(Number(row.totalMs) / 60000),
    }))
    .filter((item) => item.minutes > 0);

  const recentSessions: RecentSessionDTO[] = recentSessionRows.map((s) => ({
    id: s.id,
    activityId: s.activityId,
    activityTitle: s.activity.title,
    activityType: s.activity.type,
    startedAt: s.startedAt.toISOString(),
    durationMs: s.durationMs,
    note: s.note ?? null,
  }));

  const dtos = activities.map((row) =>
    toActivityDTO(row, effectiveHabitStreak(row, todayStr))
  );
  const queuedDtos = dtos.filter((a) => a.status === "QUEUED");
  const currentActivity = queuedDtos[0] ?? null;
  const nextActivity = queuedDtos[1] ?? null;

  const unlockedMap = new Map(
    savedUnlocks.map((u) => [u.id, u])
  );

  const { profile: profileDto, analytics } = buildAnalyticsFromAggregates({
    msByDay,
    msByType,
    todayMsByType,
    categoryBreakdown,
    categoryEstimates,
    todayFocusMs,
    todaySessionsCount,
    totalFocusMs: sessionTotals._sum.durationMs ?? 0,
    totalSessionsCount: sessionTotals._count._all,
    recentSessions,
    activities: activities.map((a) => ({ id: a.id, status: a.status })),
    unlockedMap,
    profileXp: profile.xp,
    dailyGoal: profile.dailyGoal,
    timezone: timeZone,
    now,
  });

  return {
    version: existingTimer?.version ?? 1,
    activities: dtos,
    currentActivity,
    nextActivity,
    timer: timerDto,
    profile: profileDto,
    analytics,
  };
}

export function buildProfileUpdateData(input: {
  dailyGoal?: number;
  timezone?: string;
}): { dailyGoal?: number; timezone?: string } {
  const updateData: { dailyGoal?: number; timezone?: string } = {};

  if (input.dailyGoal !== undefined) {
    updateData.dailyGoal = Math.max(10, Math.min(720, Math.round(input.dailyGoal)));
  }

  if (input.timezone !== undefined) {
    const resolvedTimeZone = resolveValidTimeZone(input.timezone);
    if (!resolvedTimeZone) {
      throw new ValidationError(`Invalid IANA timezone: ${input.timezone}`);
    }
    updateData.timezone = resolvedTimeZone;
  }

  return updateData;
}

export async function updateProfileSettings(userId: string, input: {
  dailyGoal?: number;
  timezone?: string;
}): Promise<ProfileDTO> {
  const updateData = buildProfileUpdateData(input);

  await prisma.$transaction(async (tx) => {
    await lockTimerSingletons(tx, userId);
    await tx.profile.upsert({
      where: { userId },
      update: updateData,
      create: {
        userId,
        xp: 0,
        dailyGoal: updateData.dailyGoal ?? 60,
        timezone: updateData.timezone ?? "UTC",
      },
    });
    await syncAchievementUnlocksInTx(tx, userId);
    await bumpWorkspaceVersion(tx, userId);
  });

  const state = await getWorkspaceState(userId);
  return state.profile;
}

export async function updateDailyGoal(userId: string, dailyGoalMin: number): Promise<ProfileDTO> {
  return updateProfileSettings(userId, { dailyGoal: dailyGoalMin });
}

export async function getPlayerSnapshot(userId: string): Promise<{
  currentActivity: WorkspaceStateDTO["currentActivity"];
  nextActivity: WorkspaceStateDTO["nextActivity"];
  timer: WorkspaceStateDTO["timer"];
}> {
  const [queued, existingTimer, existingProfile] = await Promise.all([
    prisma.activity.findMany({
      where: { userId, status: "QUEUED", archivedAt: null },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      take: 2,
      include: {
        subtasks: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] },
      },
    }),
    prisma.timerState.findUnique({ where: { userId } }),
    prisma.profile.findUnique({ where: { userId } }),
  ]);

  const todayStr = isoDateInTimeZone(
    new Date(),
    normalizeTimeZone(existingProfile?.timezone ?? "UTC")
  );
  const dtos = queued.map((row) =>
    toActivityDTO(row, effectiveHabitStreak(row, todayStr))
  );
  return {
    currentActivity: dtos[0] ?? null,
    nextActivity: dtos[1] ?? null,
    timer: resolveReadOnlyTimerDTO(existingTimer, queued[0] ?? null),
  };
}
