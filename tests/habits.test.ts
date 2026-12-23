import { describe, expect, it } from "vitest";
import {
  advanceHabitDeadline,
  effectiveHabitStreak,
  formatRecurrenceLabel,
  isHabitDueForRequeue,
  nextScheduledDayAfter,
  normalizeRecurrence,
  recordHabitCompletion,
} from "../src/lib/habits";

describe("recurring activities & per-habit streaks", () => {
  it("normalizes and formats daily and Mon/Wed/Fri weekly schedules", () => {
    expect(normalizeRecurrence("DAILY", [1, 2])).toEqual({
      recurrence: "DAILY",
      recurrenceDays: [],
    });
    expect(normalizeRecurrence("WEEKLY", [5, 1, 3, 5])).toEqual({
      recurrence: "WEEKLY",
      recurrenceDays: [1, 3, 5],
    });
    expect(() => normalizeRecurrence("WEEKLY", [])).toThrow();

    expect(formatRecurrenceLabel("NONE", [])).toBeNull();
    expect(formatRecurrenceLabel("DAILY", [])).toBe("Daily");
    expect(formatRecurrenceLabel("WEEKLY", [5, 1, 3])).toBe("Mon/Wed/Fri");
  });

  it("advances daily and Mon/Wed/Fri streaks cleanly and resets when a scheduled day is missed", () => {
    // Daily habit completed on Dec 16, then Dec 17 -> streak 2, next due Dec 18
    const d1 = recordHabitCompletion({
      currentStreak: 0,
      lastCompletedDay: null,
      recurrence: "DAILY",
      recurrenceDays: [],
      todayStr: "2026-12-16",
    });
    expect(d1).toEqual({
      habitStreak: 1,
      habitLastCompletedDay: "2026-12-16",
      habitNextDueDay: "2026-12-17",
    });

    const d2 = recordHabitCompletion({
      currentStreak: d1.habitStreak,
      lastCompletedDay: d1.habitLastCompletedDay,
      recurrence: "DAILY",
      recurrenceDays: [],
      todayStr: "2026-12-17",
    });
    expect(d2.habitStreak).toBe(2);
    expect(d2.habitNextDueDay).toBe("2026-12-18");

    // Mon/Wed/Fri habit: Mon (12-14) -> Wed (12-16) keeps streak, Fri (12-18) after missing Wed resets to 1
    expect(nextScheduledDayAfter("2026-12-14", "WEEKLY", [1, 3, 5])).toBe("2026-12-16");
    expect(nextScheduledDayAfter("2026-12-18", "WEEKLY", [1, 3, 5])).toBe("2026-12-21");

    const gymWed = recordHabitCompletion({
      currentStreak: 1,
      lastCompletedDay: "2026-12-14",
      recurrence: "WEEKLY",
      recurrenceDays: [1, 3, 5],
      todayStr: "2026-12-16",
    });
    expect(gymWed.habitStreak).toBe(2);

    const gymMissedWed = recordHabitCompletion({
      currentStreak: 1,
      lastCompletedDay: "2026-12-14",
      recurrence: "WEEKLY",
      recurrenceDays: [1, 3, 5],
      todayStr: "2026-12-18",
    });
    expect(gymMissedWed.habitStreak).toBe(1);
  });

  it("keeps live streak valid until the end of the due day, then decays to 0 and flags due re-queue", () => {
    const gym = {
      status: "COMPLETED",
      recurrence: "WEEKLY" as const,
      recurrenceDays: [1, 3, 5],
      habitStreak: 4,
      habitLastCompletedDay: "2026-12-14", // Mon
      habitNextDueDay: "2026-12-16", // Wed
    };

    // Tue 12-15: not due yet, streak alive
    expect(isHabitDueForRequeue(gym, "2026-12-15")).toBe(false);
    expect(effectiveHabitStreak(gym, "2026-12-15")).toBe(4);

    // Wed 12-16: due today -> re-queue needed, streak still alive all day
    expect(isHabitDueForRequeue(gym, "2026-12-16")).toBe(true);
    expect(effectiveHabitStreak(gym, "2026-12-16")).toBe(4);

    // Thu 12-17: Wed passed uncompleted -> streak decays to 0
    expect(effectiveHabitStreak(gym, "2026-12-17")).toBe(0);
  });

  it("advances expired habit deadlines to the next due day without moving future deadlines back", () => {
    const dec16End = new Date("2026-12-16T23:59:00.000Z");
    expect(advanceHabitDeadline(dec16End, "2026-12-17", "UTC")?.toISOString()).toBe(
      "2026-12-17T23:59:00.000Z"
    );
    expect(advanceHabitDeadline(dec16End, "2026-12-20", "UTC")?.toISOString()).toBe(
      "2026-12-20T23:59:00.000Z"
    );

    const dec25Goal = new Date("2026-12-25T23:59:00.000Z");
    expect(advanceHabitDeadline(dec25Goal, "2026-12-17", "UTC")?.toISOString()).toBe(
      "2026-12-25T23:59:00.000Z"
    );
    expect(advanceHabitDeadline(null, "2026-12-17", "UTC")).toBeNull();
  });
});
