import { describe, expect, it } from "vitest";
import {
  buildCategoryEstimateFromTotals,
  findCategoryEstimateSuggestion,
  learnCategoryEstimates,
  roundBlockMinutes,
} from "../src/lib/estimate-learning";
import { buildAnalyticsAndProfile } from "../src/services/analytics-service";

describe("category estimate learning", () => {
  it("rounds suggested block durations cleanly into realistic increments", () => {
    expect(roundBlockMinutes(3)).toBe(5);
    expect(roundBlockMinutes(12)).toBe(12);
    expect(roundBlockMinutes(22)).toBe(20);
    expect(roundBlockMinutes(23)).toBe(25);
    expect(roundBlockMinutes(44)).toBe(45);
    expect(roundBlockMinutes(300)).toBe(240);
  });

  it("learns from completed and estimate-met tasks while ignoring incomplete 0m/partial tasks", () => {
    const estimates = learnCategoryEstimates([
      { category: "Engineering", status: "COMPLETED", estimateMin: 25, totalMs: 42 * 60_000 },
      { category: "engineering ", status: "COMPLETED", estimateMin: 30, totalMs: 48 * 60_000 },
      // Active partial task (10m of 45m) should NOT drag Engineering estimate down
      { category: "Engineering", status: "QUEUED", estimateMin: 45, totalMs: 10 * 60_000 },
      // Active task that exceeded its estimate DOES count
      { category: "Reading", status: "QUEUED", estimateMin: 15, totalMs: 22 * 60_000 },
      // Archived completed task still counts
      {
        category: "Writing",
        status: "COMPLETED",
        estimateMin: 25,
        totalMs: 60 * 60_000,
        archivedAt: new Date(),
      },
    ]);

    const eng = findCategoryEstimateSuggestion(estimates, "engineering");
    expect(eng).toEqual({
      category: "Engineering",
      sampleCount: 2,
      avgEstimateMin: 28,
      avgActualMin: 45,
      suggestedMin: 45,
      varianceMin: 17,
    });

    const reading = findCategoryEstimateSuggestion(estimates, "Reading");
    expect(reading).toMatchObject({
      category: "Reading",
      sampleCount: 1,
      avgEstimateMin: 15,
      avgActualMin: 22,
      suggestedMin: 20,
    });

    const writing = findCategoryEstimateSuggestion(estimates, "Writing");
    expect(writing?.suggestedMin).toBe(60);
  });

  it("builds category estimates from raw totals and integrates with buildAnalyticsAndProfile", () => {
    expect(
      buildCategoryEstimateFromTotals({
        category: "Design",
        sampleCount: 2,
        sumEstimateMin: 50,
        sumTotalMs: 70 * 60_000,
      })
    ).toEqual({
      category: "Design",
      sampleCount: 2,
      avgEstimateMin: 25,
      avgActualMin: 35,
      suggestedMin: 35,
      varianceMin: 10,
    });

    const { analytics } = buildAnalyticsAndProfile({
      sessions: [],
      activities: [
        {
          id: "a1",
          status: "COMPLETED",
          category: "Health",
          estimateMin: 15,
          totalMs: 32 * 60_000,
        },
      ],
      profileXp: 0,
      dailyGoal: 60,
    });

    expect(analytics.categoryEstimates).toHaveLength(1);
    expect(analytics.categoryEstimates[0].suggestedMin).toBe(30);
  });

  it("excludes recurring habits so multi-occurrence totalMs does not inflate learned estimates", () => {
    const estimates = learnCategoryEstimates([
      // Non-recurring task in Health: 25m estimate, 30m actual
      {
        category: "Health",
        status: "COMPLETED",
        estimateMin: 25,
        totalMs: 30 * 60_000,
        recurrence: "NONE",
      },
      // 20-minute daily habit completed 30 times (600m accumulated totalMs) must NOT inflate Health
      {
        category: "Health",
        status: "PAUSED",
        estimateMin: 20,
        totalMs: 600 * 60_000,
        recurrence: "DAILY",
      },
      // Weekly habit must also be excluded even if only in its own category
      {
        category: "Fitness",
        status: "QUEUED",
        estimateMin: 45,
        totalMs: 450 * 60_000,
        recurrence: "WEEKLY",
      },
    ]);

    expect(findCategoryEstimateSuggestion(estimates, "Fitness")).toBeNull();
    expect(findCategoryEstimateSuggestion(estimates, "Health")).toEqual({
      category: "Health",
      sampleCount: 1,
      avgEstimateMin: 25,
      avgActualMin: 30,
      suggestedMin: 30,
      varianceMin: 5,
    });

    const { analytics } = buildAnalyticsAndProfile({
      sessions: [],
      activities: [
        {
          id: "habit-daily",
          status: "PAUSED",
          category: "Reading",
          estimateMin: 20,
          totalMs: 600 * 60_000,
          recurrence: "DAILY",
        },
        {
          id: "task-one-off",
          status: "COMPLETED",
          category: "Reading",
          estimateMin: 20,
          totalMs: 25 * 60_000,
          recurrence: "NONE",
        },
      ],
      profileXp: 0,
      dailyGoal: 60,
    });

    expect(analytics.categoryEstimates).toHaveLength(1);
    expect(analytics.categoryEstimates[0]).toMatchObject({
      category: "Reading",
      sampleCount: 1,
      avgActualMin: 25,
      suggestedMin: 25,
    });
  });
});
