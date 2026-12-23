import type { RecurrenceRule } from "@prisma/client";
import { ValidationError } from "@/lib/errors";
import { isoDateInTimeZone, normalizeTimeZone } from "@/lib/timezone";

export const WEEKDAY_OPTIONS: ReadonlyArray<{ day: number; short: string; letter: string }> = [
  { day: 1, short: "Mon", letter: "M" },
  { day: 2, short: "Tue", letter: "T" },
  { day: 3, short: "Wed", letter: "W" },
  { day: 4, short: "Thu", letter: "T" },
  { day: 5, short: "Fri", letter: "F" },
  { day: 6, short: "Sat", letter: "S" },
  { day: 0, short: "Sun", letter: "S" },
];

const SHORT_DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MON_FIRST_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

export function normalizeRecurrence(
  recurrence: RecurrenceRule = "NONE",
  recurrenceDays?: number[]
): { recurrence: RecurrenceRule; recurrenceDays: number[] } {
  if (recurrence === "NONE") {
    return { recurrence: "NONE", recurrenceDays: [] };
  }
  if (recurrence === "DAILY") {
    return { recurrence: "DAILY", recurrenceDays: [] };
  }

  const raw = Array.isArray(recurrenceDays) ? recurrenceDays : [];
  const validSet = new Set<number>();
  for (const d of raw) {
    if (Number.isInteger(d) && d >= 0 && d <= 6) {
      validSet.add(d);
    }
  }
  const normalized = MON_FIRST_ORDER.filter((d) => validSet.has(d));
  if (normalized.length === 0) {
    throw new ValidationError("Select at least one weekday for weekly recurring habits");
  }
  return { recurrence: "WEEKLY", recurrenceDays: normalized };
}

export function formatRecurrenceLabel(
  recurrence: RecurrenceRule,
  recurrenceDays: number[]
): string | null {
  if (recurrence === "NONE") return null;
  if (recurrence === "DAILY") return "Daily";

  const daySet = new Set(recurrenceDays);
  const ordered = MON_FIRST_ORDER.filter((d) => daySet.has(d));
  if (ordered.length === 0) return "Weekly";
  if (ordered.length === 7) return "Daily";
  return ordered.map((d) => SHORT_DAY_NAMES[d]).join("/");
}

function addDaysToIsoDate(baseDateStr: string, deltaDays: number): string {
  const d = new Date(`${baseDateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function dayOfWeekForIsoDate(dateStr: string): number {
  return new Date(`${dateStr}T00:00:00.000Z`).getUTCDay();
}

export function isScheduledDay(
  dateStr: string,
  recurrence: RecurrenceRule,
  recurrenceDays: number[]
): boolean {
  if (recurrence === "DAILY") return true;
  if (recurrence === "WEEKLY") {
    return recurrenceDays.includes(dayOfWeekForIsoDate(dateStr));
  }
  return false;
}

export function nextScheduledDayAfter(
  dateStr: string,
  recurrence: RecurrenceRule,
  recurrenceDays: number[]
): string | null {
  if (recurrence === "NONE") return null;
  for (let offset = 1; offset <= 7; offset++) {
    const candidate = addDaysToIsoDate(dateStr, offset);
    if (isScheduledDay(candidate, recurrence, recurrenceDays)) {
      return candidate;
    }
  }
  return null;
}

function hasMissedScheduledDayBetween(
  startExclusive: string,
  endExclusive: string,
  recurrence: RecurrenceRule,
  recurrenceDays: number[]
): boolean {
  if (recurrence === "NONE" || startExclusive >= endExclusive) return false;

  // Check up to 14 days (covers any WEEKLY gap cleanly in O(1))
  let cursor = addDaysToIsoDate(startExclusive, 1);
  for (let steps = 0; steps < 14 && cursor < endExclusive; steps++) {
    if (isScheduledDay(cursor, recurrence, recurrenceDays)) {
      return true;
    }
    cursor = addDaysToIsoDate(cursor, 1);
  }
  return cursor < endExclusive;
}

/**
 * Computes updated streak and next scheduled occurrence date when completing a recurring habit today.
 */
export function recordHabitCompletion(params: {
  currentStreak: number;
  lastCompletedDay: string | null;
  recurrence: RecurrenceRule;
  recurrenceDays: number[];
  todayStr: string;
}): {
  habitStreak: number;
  habitLastCompletedDay: string | null;
  habitNextDueDay: string | null;
} {
  if (params.recurrence === "NONE") {
    return {
      habitStreak: 0,
      habitLastCompletedDay: null,
      habitNextDueDay: null,
    };
  }

  const nextDue = nextScheduledDayAfter(
    params.todayStr,
    params.recurrence,
    params.recurrenceDays
  );

  let nextStreak = 1;
  if (params.lastCompletedDay === params.todayStr) {
    nextStreak = Math.max(1, params.currentStreak);
  } else if (
    params.lastCompletedDay &&
    params.lastCompletedDay < params.todayStr &&
    !hasMissedScheduledDayBetween(
      params.lastCompletedDay,
      params.todayStr,
      params.recurrence,
      params.recurrenceDays
    )
  ) {
    nextStreak = Math.max(0, params.currentStreak) + 1;
  }

  return {
    habitStreak: nextStreak,
    habitLastCompletedDay: params.todayStr,
    habitNextDueDay: nextDue,
  };
}

/**
 * Computes the live streak as of todayStr: resets to 0 once a scheduled day has passed uncompleted.
 */
export function effectiveHabitStreak(
  activity: {
    recurrence: RecurrenceRule;
    recurrenceDays: number[];
    habitStreak: number;
    habitLastCompletedDay: string | null;
  },
  todayStr: string
): number {
  if (
    activity.recurrence === "NONE" ||
    activity.habitStreak <= 0 ||
    !activity.habitLastCompletedDay
  ) {
    return 0;
  }

  if (activity.habitLastCompletedDay >= todayStr) {
    return activity.habitStreak;
  }

  return hasMissedScheduledDayBetween(
    activity.habitLastCompletedDay,
    todayStr,
    activity.recurrence,
    activity.recurrenceDays
  )
    ? 0
    : activity.habitStreak;
}

export function isHabitDueForRequeue(
  activity: {
    status: string;
    recurrence: RecurrenceRule;
    habitNextDueDay: string | null;
  },
  todayStr: string
): boolean {
  return (
    activity.status === "COMPLETED" &&
    activity.recurrence !== "NONE" &&
    activity.habitNextDueDay !== null &&
    activity.habitNextDueDay <= todayStr
  );
}

/**
 * Advances an expired habit occurrence deadline forward to `targetDayStr`
 * (preserving time-of-day) so completed recurring habits never stay permanently overdue.
 * Future multi-day deadlines (`>= targetDayStr`) are left untouched.
 */
export function advanceHabitDeadline(
  deadline: Date | null | undefined,
  targetDayStr: string | null | undefined,
  timeZone = "UTC"
): Date | null {
  if (!deadline || !targetDayStr) return deadline ?? null;
  const currentDeadlineDay = isoDateInTimeZone(deadline, normalizeTimeZone(timeZone));
  if (currentDeadlineDay >= targetDayStr) {
    return deadline;
  }
  const currentUtcMs = Date.parse(`${currentDeadlineDay}T00:00:00.000Z`);
  const targetUtcMs = Date.parse(`${targetDayStr}T00:00:00.000Z`);
  if (!Number.isFinite(currentUtcMs) || !Number.isFinite(targetUtcMs)) {
    return deadline;
  }
  const dayDeltaMs = targetUtcMs - currentUtcMs;
  return new Date(deadline.getTime() + dayDeltaMs);
}
