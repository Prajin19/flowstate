import type { AchievementDTO } from "@/types/flowstate";

export interface AchievementMetrics {
  totalSessionsCount: number;
  dailyGoal: number;
  goalMet: boolean;
  totalFocusMs: number;
  completedCount: number;
  streakDays: number;
  level: number;
}

export interface SavedAchievementUnlock {
  id: string;
  unlockedAt: Date;
  unlockedDay: string;
}

export interface AchievementDefinition {
  id: string;
  title: string;
  describe: (m: AchievementMetrics) => string;
  isEarned: (m: AchievementMetrics) => boolean;
}

export const ACHIEVEMENT_DEFINITIONS: ReadonlyArray<AchievementDefinition> = [
  {
    id: "first-session",
    title: "First Flow Block",
    describe: () => "Log your first completed focus session",
    isEarned: (m) => m.totalSessionsCount >= 1,
  },
  {
    id: "daily-goal",
    title: "Daily Target Hit",
    describe: (m) => `Reach ${m.dailyGoal} focus minutes in a single day`,
    isEarned: (m) => m.goalMet,
  },
  {
    id: "deep-hour",
    title: "Deep Work Hour",
    describe: () => "Accumulate 60 total focus minutes",
    isEarned: (m) => m.totalFocusMs >= 60 * 60 * 1000,
  },
  {
    id: "closer",
    title: "Queue Closer",
    describe: () => "Complete 3 activities from the queue",
    isEarned: (m) => m.completedCount >= 3,
  },
  {
    id: "streak-3",
    title: "3-Day Momentum",
    describe: () => "Maintain a 3-day focus streak",
    isEarned: (m) => m.streakDays >= 3,
  },
  {
    id: "streak-7",
    title: "7-Day Rhythm",
    describe: () => "Maintain a 7-day focus streak",
    isEarned: (m) => m.streakDays >= 7,
  },
  {
    id: "streak-30",
    title: "30-Day Discipline",
    describe: () => "Maintain a 30-day focus streak",
    isEarned: (m) => m.streakDays >= 30,
  },
  {
    id: "streak-100",
    title: "100-Day Mastery",
    describe: () => "Maintain a 100-day focus streak",
    isEarned: (m) => m.streakDays >= 100,
  },
  {
    id: "level-3",
    title: "Level 3 Operator",
    describe: () => "Earn 400+ XP across focus blocks",
    isEarned: (m) => m.level >= 3,
  },
];

/**
 * Merges live metrics with persisted unlock dates so earned achievements
 * (including Daily Target Hit) stay unlocked permanently after midnight.
 */
export function buildAchievementsList(params: {
  metrics: AchievementMetrics;
  unlockedMap?: ReadonlyMap<string, SavedAchievementUnlock>;
  now: Date;
  todayStr: string;
}): AchievementDTO[] {
  const { metrics, unlockedMap, now, todayStr } = params;

  return ACHIEVEMENT_DEFINITIONS.map((def) => {
    const saved = unlockedMap?.get(def.id);
    const earnedNow = def.isEarned(metrics);
    const unlocked = Boolean(saved) || earnedNow;

    return {
      id: def.id,
      title: def.title,
      description: def.describe(metrics),
      unlocked,
      unlockedAt: saved
        ? saved.unlockedAt.toISOString()
        : earnedNow
        ? now.toISOString()
        : null,
      unlockedDay: saved ? saved.unlockedDay : earnedNow ? todayStr : null,
    };
  });
}

export function findNewlyEarnedAchievementIds(
  metrics: AchievementMetrics,
  alreadyUnlockedIds: ReadonlySet<string>
): string[] {
  return ACHIEVEMENT_DEFINITIONS.filter(
    (def) => !alreadyUnlockedIds.has(def.id) && def.isEarned(metrics)
  ).map((def) => def.id);
}
