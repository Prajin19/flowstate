import { describe, expect, it } from "vitest";
import { sessionNoteSchema } from "../src/lib/schemas";
import { buildWeeklyReview } from "../src/lib/weekly-review";

describe("session note validation", () => {
  it("trims valid notes and rejects overly long notes", () => {
    expect(sessionNoteSchema.parse({ note: "  Shipped weekly review  " })).toEqual({
      note: "Shipped weekly review",
    });
    expect(() =>
      sessionNoteSchema.parse({ note: "x".repeat(501) })
    ).toThrow();
  });
});

describe("buildWeeklyReview", () => {
  it("computes best hours in user timezone, most-rotated tasks, estimate vs actual, and weekly notes", () => {
    const now = new Date("2026-12-17T12:00:00.000Z"); // 2026-12-17 17:30 IST
    const review = buildWeeklyReview({
      now,
      timezone: "Asia/Kolkata",
      sessions: [
        {
          id: "s-old",
          activityId: "a1",
          activityTitle: "API Work",
          activityCategory: "Engineering",
          activityType: "PRODUCTIVE",
          activityEstimateMin: 25,
          // 10 days ago (outside 7-day window)
          startedAt: new Date("2026-12-06T03:30:00.000Z"),
          durationMs: 60 * 60_000,
          note: "Too old",
        },
        {
          id: "s1",
          activityId: "a1",
          activityTitle: "API Work",
          activityCategory: "Engineering",
          activityType: "PRODUCTIVE",
          activityEstimateMin: 25,
          // 2026-12-16 09:00 IST (03:30 UTC)
          startedAt: new Date("2026-12-16T03:30:00.000Z"),
          durationMs: 40 * 60_000,
          note: "Wired Postgres aggregations",
        },
        {
          id: "s2",
          activityId: "a1",
          activityTitle: "API Work",
          activityCategory: "Engineering",
          activityType: "PRODUCTIVE",
          activityEstimateMin: 25,
          // 2026-12-17 09:15 IST (03:45 UTC)
          startedAt: new Date("2026-12-17T03:45:00.000Z"),
          durationMs: 30 * 60_000,
          note: "Fixed session completion race",
        },
        {
          id: "s3",
          activityId: "a2",
          activityTitle: "Walk",
          activityCategory: "Health",
          activityType: "RESTORATIVE",
          activityEstimateMin: 20,
          // 2026-12-17 16:00 IST (10:30 UTC)
          startedAt: new Date("2026-12-17T10:30:00.000Z"),
          durationMs: 15 * 60_000,
          note: null,
        },
      ],
      rotatedActivities: [
        {
          id: "a1",
          title: "API Work",
          category: "Engineering",
          type: "PRODUCTIVE",
          status: "QUEUED",
          rotateCount: 5,
          totalMs: 70 * 60_000,
          estimateMin: 25,
        },
        {
          id: "a2",
          title: "Walk",
          category: "Health",
          type: "RESTORATIVE",
          status: "QUEUED",
          rotateCount: 1,
          totalMs: 15 * 60_000,
          estimateMin: 20,
        },
        {
          id: "a3",
          title: "Zero Rotations",
          category: "General",
          type: "ESSENTIAL",
          status: "QUEUED",
          rotateCount: 0,
          totalMs: 25 * 60_000,
          estimateMin: 25,
        },
      ],
    });

    expect(review.weekStart).toBe("2026-12-11");
    expect(review.weekEnd).toBe("2026-12-17");
    expect(review.sessionCount).toBe(3);
    expect(review.notedCount).toBe(2);
    expect(review.totalFocusMs).toBe(85 * 60_000);

    // Best hour should be 9 AM IST (40m + 30m = 70m across 2 blocks)
    expect(review.bestHours[0]).toEqual({
      hour: 9,
      label: "9 AM",
      minutes: 70,
      sessions: 2,
    });
    expect(review.bestHours[1]).toEqual({
      hour: 16,
      label: "4 PM",
      minutes: 15,
      sessions: 1,
    });

    // Most rotated excludes 0-rotation tasks and sorts descending
    expect(review.mostRotatedTasks.map((t) => t.id)).toEqual(["a1", "a2"]);
    expect(review.mostRotatedTasks[0].rotateCount).toBe(5);

    // Estimate vs actual: API Work (2 blocks * 25m = 50m est vs 70m actual => +20m variance)
    const apiComp = review.estimateComparisons.find((c) => c.activityId === "a1");
    expect(apiComp).toMatchObject({
      estimateMin: 25,
      sessionCount: 2,
      plannedMin: 50,
      actualMin: 70,
      varianceMin: 20,
    });

    // Walk (1 block * 20m = 20m est vs 15m actual => -5m variance)
    const walkComp = review.estimateComparisons.find((c) => c.activityId === "a2");
    expect(walkComp).toMatchObject({
      plannedMin: 20,
      actualMin: 15,
      varianceMin: -5,
    });
  });
});
