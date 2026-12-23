import { describe, expect, it } from "vitest";
import { buildAchievementsList } from "../src/lib/achievements";
import { buildAnalyticsFromAggregates } from "../src/services/analytics-service";

describe("sticky achievements and streak tiers", () => {
  it("keeps Daily Target Hit unlocked across midnight with its original unlock date", () => {
    const unlockDate = new Date("2026-12-16T18:00:00.000Z");
    const unlockedMap = new Map([
      ["daily-goal", { id: "daily-goal", unlockedAt: unlockDate, unlockedDay: "2026-12-16" }],
      [
        "first-session",
        { id: "first-session", unlockedAt: unlockDate, unlockedDay: "2026-12-16" },
      ],
    ]);

    // Next day (2026-12-17): todayFocusMs = 0, goalMet = false, yet daily-goal stays unlocked!
    const { analytics } = buildAnalyticsFromAggregates({
      msByDay: new Map([["2026-12-16", 60 * 60_000]]),
      msByType: new Map([["PRODUCTIVE", 60 * 60_000]]),
      categoryBreakdown: [{ category: "Engineering", minutes: 60 }],
      todayFocusMs: 0,
      todaySessionsCount: 0,
      totalFocusMs: 60 * 60_000,
      totalSessionsCount: 1,
      recentSessions: [],
      activities: [],
      unlockedMap,
      profileXp: 120,
      dailyGoal: 60,
      timezone: "UTC",
      now: new Date("2026-12-17T08:00:00.000Z"),
    });

    const dailyGoal = analytics.achievements.find((a) => a.id === "daily-goal");
    expect(dailyGoal?.unlocked).toBe(true);
    expect(dailyGoal?.unlockedDay).toBe("2026-12-16");
    expect(dailyGoal?.unlockedAt).toBe("2026-12-16T18:00:00.000Z");
  });

  it("includes 7-, 30-, and 100-day streak tiers and preserves saved unlock dates", () => {
    const now = new Date("2026-12-17T10:00:00.000Z");
    const list100 = buildAchievementsList({
      metrics: {
        totalSessionsCount: 100,
        dailyGoal: 60,
        goalMet: true,
        totalFocusMs: 3000 * 60_000,
        completedCount: 10,
        streakDays: 100,
        level: 5,
      },
      now,
      todayStr: "2026-12-17",
    });

    for (const id of ["streak-3", "streak-7", "streak-30", "streak-100"]) {
      const item = list100.find((a) => a.id === id);
      expect(item?.unlocked).toBe(true);
      expect(item?.unlockedDay).toBe("2026-12-17");
    }

    // Even if streak later resets to 0, persisted streak-30 remains unlocked with saved date
    const listBroken = buildAchievementsList({
      metrics: {
        totalSessionsCount: 100,
        dailyGoal: 60,
        goalMet: false,
        totalFocusMs: 3000 * 60_000,
        completedCount: 10,
        streakDays: 0,
        level: 5,
      },
      unlockedMap: new Map([
        [
          "streak-30",
          {
            id: "streak-30",
            unlockedAt: new Date("2026-12-10T12:00:00.000Z"),
            unlockedDay: "2026-12-10",
          },
        ],
      ]),
      now,
      todayStr: "2026-12-17",
    });

    expect(listBroken.find((a) => a.id === "streak-30")?.unlocked).toBe(true);
    expect(listBroken.find((a) => a.id === "streak-30")?.unlockedDay).toBe("2026-12-10");
    expect(listBroken.find((a) => a.id === "streak-100")?.unlocked).toBe(false);
  });
});
