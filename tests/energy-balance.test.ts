import { describe, expect, it } from "vitest";
import {
  buildDailyBalanceSummary,
  computeBreakSuggestion,
} from "../src/lib/energy-balance";
import { buildAnalyticsAndProfile } from "../src/services/analytics-service";
import type { ActivityDTO, RecentSessionDTO } from "../src/types/flowstate";

const mkAct = (
  id: string,
  title: string,
  type: ActivityDTO["type"],
  position: number
): ActivityDTO => ({
  id,
  title,
  category: "General",
  type,
  priority: 2,
  estimateMin: 15,
  deadline: null,
  status: "QUEUED",
  position,
  totalMs: 0,
  rotateCount: 0,
  recurrence: "NONE",
  recurrenceDays: [],
  habitStreak: 0,
  habitLastCompletedDay: null,
  habitNextDueDay: null,
  isBreak: false,
  subtasks: [],
  createdAt: "2026-12-17T08:00:00.000Z",
});

const mkSession = (
  id: string,
  type: RecentSessionDTO["activityType"],
  minutes: number,
  startedAt: string
): RecentSessionDTO => ({
  id,
  activityId: `act_${id}`,
  activityTitle: `Task ${id}`,
  activityType: type,
  startedAt,
  durationMs: minutes * 60_000,
  note: null,
});

describe("computeBreakSuggestion", () => {
  it("suggests a 5m restorative break after a 25m+ Productive block and selects queued Restorative task", () => {
    const prod = mkAct("a1", "Ship API", "PRODUCTIVE", 0);
    const rest = mkAct("a2", "Stretch & Walk", "RESTORATIVE", 1);

    const suggestion = computeBreakSuggestion({
      recentSessions: [mkSession("s1", "PRODUCTIVE", 30, "2026-12-17T09:00:00.000Z")],
      activities: [prod, rest],
      currentActivity: prod,
    });

    expect(suggestion).not.toBeNull();
    expect(suggestion?.triggerSessionId).toBe("s1");
    expect(suggestion?.productiveMinutes).toBe(30);
    expect(suggestion?.recommendedBreakMin).toBe(5);
    expect(suggestion?.restorativeActivity?.id).toBe("a2");
  });

  it("accumulates consecutive Productive blocks and suggests a 10m break at 50m+", () => {
    const prod = mkAct("a1", "Deep Work", "PRODUCTIVE", 0);
    const suggestion = computeBreakSuggestion({
      recentSessions: [
        mkSession("s2", "PRODUCTIVE", 30, "2026-12-17T10:00:00.000Z"),
        mkSession("s1", "PRODUCTIVE", 25, "2026-12-17T09:15:00.000Z"),
      ],
      activities: [prod],
      currentActivity: prod,
    });

    expect(suggestion?.productiveMinutes).toBe(55);
    expect(suggestion?.recommendedBreakMin).toBe(10);
    expect(suggestion?.restorativeActivity).toBeNull();
  });

  it("clears break suggestion when latest session is Restorative or current activity is Restorative", () => {
    const prod = mkAct("a1", "Deep Work", "PRODUCTIVE", 0);
    const rest = mkAct("a2", "Walk", "RESTORATIVE", 1);

    expect(
      computeBreakSuggestion({
        recentSessions: [
          mkSession("s2", "RESTORATIVE", 10, "2026-12-17T10:00:00.000Z"),
          mkSession("s1", "PRODUCTIVE", 45, "2026-12-17T09:00:00.000Z"),
        ],
        activities: [prod, rest],
        currentActivity: prod,
      })
    ).toBeNull();

    expect(
      computeBreakSuggestion({
        recentSessions: [mkSession("s1", "PRODUCTIVE", 45, "2026-12-17T09:00:00.000Z")],
        activities: [rest, prod],
        currentActivity: rest,
      })
    ).toBeNull();
  });
});

describe("buildDailyBalanceSummary & todayTypeBreakdown", () => {
  it("builds accurate donut segment lengths, offsets, percentages, and status", () => {
    const circ = 200;
    const summary = buildDailyBalanceSummary(
      [
        { type: "PRODUCTIVE", label: "Productive", minutes: 60 },
        { type: "RESTORATIVE", label: "Restorative", minutes: 20 },
        { type: "ESSENTIAL", label: "Essential", minutes: 20 },
        { type: "ENTERTAINMENT", label: "Entertainment", minutes: 0 },
      ],
      circ
    );

    expect(summary.totalMinutes).toBe(100);
    expect(summary.statusLabel).toBe("Balanced flow");
    expect(summary.segments[0].pct).toBe(60);
    expect(summary.segments[0].dashLength).toBeCloseTo(120);
    expect(summary.segments[0].dashOffset).toBeCloseTo(0);
    expect(summary.segments[1].dashLength).toBeCloseTo(40);
    expect(summary.segments[1].dashOffset).toBeCloseTo(-120);
    expect(summary.segments[2].dashLength).toBeCloseTo(40);
    expect(summary.segments[2].dashOffset).toBeCloseTo(-160);
  });

  it("separates todayTypeBreakdown from all-time typeBreakdown in the configured timezone", () => {
    const now = new Date("2026-12-17T10:00:00.000Z");
    const { analytics } = buildAnalyticsAndProfile({
      now,
      timezone: "Asia/Kolkata",
      profileXp: 100,
      dailyGoal: 60,
      activities: [],
      sessions: [
        {
          id: "yest",
          activityId: "a1",
          activityTitle: "Yesterday Work",
          activityCategory: "Code",
          activityType: "PRODUCTIVE",
          // 2026-12-16 23:00 IST
          startedAt: new Date("2026-12-16T17:30:00.000Z"),
          durationMs: 60 * 60_000,
        },
        {
          id: "today",
          activityId: "a2",
          activityTitle: "Morning Walk",
          activityCategory: "Health",
          activityType: "RESTORATIVE",
          // 2026-12-17 09:00 IST
          startedAt: new Date("2026-12-17T03:30:00.000Z"),
          durationMs: 20 * 60_000,
        },
      ],
    });

    expect(analytics.typeBreakdown.find((t) => t.type === "PRODUCTIVE")?.minutes).toBe(60);
    expect(analytics.todayTypeBreakdown.find((t) => t.type === "PRODUCTIVE")?.minutes).toBe(0);
    expect(analytics.todayTypeBreakdown.find((t) => t.type === "RESTORATIVE")?.minutes).toBe(20);
  });
});
