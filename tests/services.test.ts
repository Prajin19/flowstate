import { describe, it, expect, vi, beforeEach } from "vitest";
import { diffSubtasks } from "../src/lib/subtask-diff";
import {
  validateCreateActivity,
  validateUpdateActivity,
} from "../src/services/activity-service";
import {
  buildAnalyticsAndProfile,
  buildProfileUpdateData,
  isoDateInTimeZone,
  isValidTimeZone,
  normalizeTimeZone,
  resolveValidTimeZone,
} from "../src/services/analytics-service";

const USER = "user_1";

// In-memory store to verify transactional queue + timer orchestration without requiring a live DB
type MemActivity = {
  id: string;
  title: string;
  category: string;
  type: "PRODUCTIVE" | "RESTORATIVE" | "ENTERTAINMENT" | "ESSENTIAL";
  priority: number;
  estimateMin: number;
  deadline: Date | null;
  status: "QUEUED" | "PAUSED" | "COMPLETED";
  position: number;
  totalMs: number;
  rotateCount: number;
  recurrence: "NONE" | "DAILY" | "WEEKLY";
  recurrenceDays: number[];
  habitStreak: number;
  habitLastCompletedDay: string | null;
  habitNextDueDay: string | null;
  isBreak: boolean;
  archivedAt: Date | null;
  createdAt: Date;
};

type MemSession = {
  id: string;
  activityId: string;
  startedAt: Date;
  endedAt: Date | null;
  durationMs: number;
  note: string | null;
};

const mem = vi.hoisted(() => ({
  activities: [] as MemActivity[],
  subtasks: [] as Array<{
    id: string;
    activityId: string;
    title: string;
    completed: boolean;
    position: number;
    createdAt: Date;
  }>,
  sessions: [] as MemSession[],
  achievementUnlocks: [] as Array<{
    id: string;
    unlockedAt: Date;
    unlockedDay: string;
  }>,
  timer: {
    id: 1,
    activityId: null as string | null,
    status: "IDLE" as "IDLE" | "RUNNING" | "PAUSED",
    durationMs: 25 * 60000,
    startedAt: null as Date | null,
    accumulated: 0,
    committedMs: 0,
    activeSessionId: null as string | null,
    version: 1,
  },
  profile: {
    id: 1,
    xp: 0,
    dailyGoal: 60,
    timezone: "UTC",
  },
  timerLockCount: 0,
  profileFindCount: 0,
  seq: 1,
}));

vi.mock("@/lib/prisma", () => {
  const tx = {
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const sql = strings.join(" ");
      if (sql.includes('"TimerState"')) {
        mem.timerLockCount += 1;
        return [{ id: 1 }];
      }
      if (sql.includes('FROM "Session"')) {
        const timeZone = typeof values[0] === "string" ? values[0] : "UTC";
        const cutoff = values[1] instanceof Date ? values[1].getTime() : 0;
        const byDay = new Map<string, number>();
        for (const s of mem.sessions) {
          if (s.startedAt.getTime() < cutoff) continue;
          const parts = new Intl.DateTimeFormat("en-US", {
            timeZone,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
          }).formatToParts(s.startedAt);
          const day = `${parts.find((p) => p.type === "year")?.value ?? "1970"}-${
            parts.find((p) => p.type === "month")?.value ?? "01"
          }-${parts.find((p) => p.type === "day")?.value ?? "01"}`;
          byDay.set(day, (byDay.get(day) ?? 0) + s.durationMs);
        }
        return Array.from(byDay.entries()).map(([day, ms]) => ({
          day,
          totalMs: BigInt(ms),
        }));
      }
      return [];
    },
    activity: {
      findMany: async (args?: { where?: { archivedAt?: Date | null; status?: string } }) =>
        mem.activities
          .filter((a) => {
            if (args?.where?.archivedAt === null && a.archivedAt !== null) return false;
            if (args?.where?.status && a.status !== args.where.status) return false;
            return true;
          })
          .sort((a, b) => a.position - b.position),
      findUnique: async ({ where }: { where: { id: string } }) => {
        const found = mem.activities.find((a) => a.id === where.id);
        return found ? { ...found } : null;
      },
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const found = mem.activities.find((a) => a.id === where.id);
        if (!found) throw new Error(`Activity ${where.id} not found`);
        return {
          ...found,
          subtasks: mem.subtasks
            .filter((s) => s.activityId === found.id)
            .sort((a, b) => a.position - b.position),
        };
      },
      create: async ({ data }: { data: Partial<MemActivity> & { title: string } }) => {
        const row: MemActivity = {
          id: `act_${mem.seq++}`,
          title: data.title,
          category: data.category ?? "General",
          type: data.type ?? "PRODUCTIVE",
          priority: data.priority ?? 2,
          estimateMin: data.estimateMin ?? 25,
          deadline: data.deadline ?? null,
          status: data.status ?? "QUEUED",
          position: data.position ?? 0,
          totalMs: data.totalMs ?? 0,
          rotateCount: data.rotateCount ?? 0,
          recurrence: data.recurrence ?? "NONE",
          recurrenceDays: data.recurrenceDays ?? [],
          habitStreak: data.habitStreak ?? 0,
          habitLastCompletedDay: data.habitLastCompletedDay ?? null,
          habitNextDueDay: data.habitNextDueDay ?? null,
          isBreak: Boolean(data.isBreak),
          archivedAt: data.archivedAt ?? null,
          createdAt: new Date(),
        };
        mem.activities.push(row);
        return row;
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Record<string, unknown>;
      }) => {
        const row = mem.activities.find((a) => a.id === where.id);
        if (!row) throw new Error(`Activity ${where.id} not found`);
        if (
          data.totalMs &&
          typeof data.totalMs === "object" &&
          "increment" in data.totalMs
        ) {
          row.totalMs += Number((data.totalMs as { increment: number }).increment);
        }
        if (
          data.rotateCount &&
          typeof data.rotateCount === "object" &&
          "increment" in data.rotateCount
        ) {
          row.rotateCount += Number((data.rotateCount as { increment: number }).increment);
        }
        for (const [k, v] of Object.entries(data)) {
          if (k !== "totalMs" && k !== "rotateCount") {
            (row as Record<string, unknown>)[k] = v;
          }
        }
        return row;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        mem.activities = mem.activities.filter((a) => a.id !== where.id);
        mem.sessions = mem.sessions.filter((s) => s.activityId !== where.id);
      },
      count: async (args?: { where?: { status?: string; archivedAt?: Date | null } }) =>
        mem.activities.filter((a) => {
          if (args?.where?.archivedAt === null && a.archivedAt !== null) return false;
          if (args?.where?.status && a.status !== args.where.status) return false;
          return true;
        }).length,
    },
    session: {
      create: async ({
        data,
      }: {
        data: { activityId: string; startedAt: Date; endedAt?: Date | null; durationMs: number };
      }) => {
        const row: MemSession = {
          id: `ses_${mem.seq++}`,
          activityId: data.activityId,
          startedAt: data.startedAt,
          endedAt: data.endedAt ?? null,
          durationMs: data.durationMs,
          note: null,
        };
        mem.sessions.push(row);
        return row;
      },
      findUnique: async ({ where }: { where: { id: string } }) =>
        mem.sessions.find((s) => s.id === where.id) ?? null,
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: {
          note?: string | null;
          endedAt?: Date | null;
          durationMs?: number | { increment?: number };
        };
      }) => {
        const row = mem.sessions.find((s) => s.id === where.id);
        if (!row) throw new Error(`Session ${where.id} not found`);
        if ("note" in data) row.note = data.note ?? null;
        if ("endedAt" in data) row.endedAt = data.endedAt ?? null;
        if (typeof data.durationMs === "number") {
          row.durationMs = data.durationMs;
        } else if (data.durationMs && typeof data.durationMs.increment === "number") {
          row.durationMs += data.durationMs.increment;
        }
        return row;
      },
      groupBy: async () => {
        const map = new Map<
          string,
          { endedAt: Date | null; startedAt: Date | null }
        >();
        for (const s of mem.sessions) {
          const prev = map.get(s.activityId);
          const sTime = (s.endedAt ?? s.startedAt).getTime();
          const prevTime = prev ? (prev.endedAt ?? prev.startedAt)?.getTime() ?? 0 : 0;
          if (!prev || sTime > prevTime) {
            map.set(s.activityId, { endedAt: s.endedAt, startedAt: s.startedAt });
          }
        }
        return Array.from(map.entries()).map(([activityId, _max]) => ({
          activityId,
          _max,
        }));
      },
      findMany: async () => [...mem.sessions],
      aggregate: async () => ({
        _sum: {
          durationMs: mem.sessions.reduce((sum, s) => sum + s.durationMs, 0),
        },
        _count: { _all: mem.sessions.length },
      }),
      findFirst: async () => {
        const sorted = [...mem.sessions].sort(
          (a, b) => b.startedAt.getTime() - a.startedAt.getTime()
        );
        const latest = sorted[0];
        if (!latest) return null;
        const act = mem.activities.find((a) => a.id === latest.activityId);
        return act ? { activity: { type: act.type } } : null;
      },
    },
    timerState: {
      upsert: async () => ({ ...mem.timer }),
      findUnique: async () => ({ ...mem.timer }),
      findUniqueOrThrow: async () => ({ ...mem.timer }),
      update: async ({ data }: { data: Record<string, unknown> }) => {
        const { version, ...rest } = data;
        Object.assign(mem.timer, rest);
        if (version && typeof version === "object" && "increment" in version) {
          mem.timer.version += Number((version as { increment: number }).increment);
        } else if (typeof version === "number") {
          mem.timer.version = version;
        }
        return { ...mem.timer };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: Record<string, unknown>;
        data: Record<string, unknown>;
      }) => {
        const matches = Object.entries(where).every(([key, expected]) => {
          const actual = (mem.timer as Record<string, unknown>)[key];
          if (expected instanceof Date && actual instanceof Date) {
            return expected.getTime() === actual.getTime();
          }
          return actual === expected;
        });
        if (!matches) return { count: 0 };
        const { version, ...rest } = data;
        Object.assign(mem.timer, rest);
        if (version && typeof version === "object" && "increment" in version) {
          mem.timer.version += Number((version as { increment: number }).increment);
        } else if (typeof version === "number") {
          mem.timer.version = version;
        }
        return { count: 1 };
      },
    },
    profile: {
      findUnique: async () => {
        mem.profileFindCount += 1;
        return { ...mem.profile };
      },
      upsert: async ({
        update,
      }: {
        update?: { xp?: { increment?: number }; dailyGoal?: number };
      }) => {
        if (update?.xp?.increment) mem.profile.xp += update.xp.increment;
        if (typeof update?.dailyGoal === "number") {
          mem.profile.dailyGoal = update.dailyGoal;
        }
        return mem.profile;
      },
      update: async ({
        data,
      }: {
        data: { xp?: { increment?: number }; dailyGoal?: number };
      }) => {
        if (data.xp?.increment) mem.profile.xp += data.xp.increment;
        if (typeof data.dailyGoal === "number") {
          mem.profile.dailyGoal = data.dailyGoal;
        }
        return mem.profile;
      },
    },
    achievementUnlock: {
      findMany: async () => [...mem.achievementUnlocks],
      createMany: async ({
        data,
      }: {
        data: Array<{ id: string; unlockedAt: Date; unlockedDay: string }>;
      }) => {
        for (const entry of data) {
          if (!mem.achievementUnlocks.some((e) => e.id === entry.id)) {
            mem.achievementUnlocks.push(entry);
          }
        }
        return { count: data.length };
      },
    },
    subtask: {
      count: async ({ where }: { where: { activityId: string } }) =>
        mem.subtasks.filter((s) => s.activityId === where.activityId).length,
      create: async ({
        data,
      }: {
        data: { activityId: string; title: string; completed: boolean; position: number };
      }) => {
        const row = {
          id: `sub_${mem.seq++}`,
          activityId: data.activityId,
          title: data.title,
          completed: data.completed,
          position: data.position,
          createdAt: new Date(),
        };
        mem.subtasks.push(row);
        return row;
      },
      createMany: async ({
        data,
      }: {
        data: Array<{
          activityId: string;
          title: string;
          completed: boolean;
          position: number;
        }>;
      }) => {
        for (const item of data) {
          mem.subtasks.push({
            id: `sub_${mem.seq++}`,
            activityId: item.activityId,
            title: item.title,
            completed: item.completed,
            position: item.position,
            createdAt: new Date(),
          });
        }
        return { count: data.length };
      },
      findMany: async ({ where }: { where: { activityId: string } }) =>
        mem.subtasks
          .filter((s) => s.activityId === where.activityId)
          .sort((a, b) => a.position - b.position),
      deleteMany: async ({
        where,
      }: {
        where: { activityId: string; id?: { notIn?: string[]; in?: string[] } };
      }) => {
        const keepSet = where.id?.notIn ? new Set(where.id.notIn) : null;
        const removeSet = where.id?.in ? new Set(where.id.in) : null;
        mem.subtasks = mem.subtasks.filter((s) => {
          if (s.activityId !== where.activityId) return true;
          if (removeSet !== null) return !removeSet.has(s.id);
          if (keepSet !== null) return keepSet.has(s.id);
          return false;
        });
        return { count: 1 };
      },
      findUnique: async ({ where }: { where: { id: string } }) =>
        mem.subtasks.find((s) => s.id === where.id) ?? null,
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: { completed?: boolean; title?: string; position?: number };
      }) => {
        const row = mem.subtasks.find((s) => s.id === where.id);
        if (!row) throw new Error(`Subtask ${where.id} not found`);
        Object.assign(row, data);
        return row;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        mem.subtasks = mem.subtasks.filter((s) => s.id !== where.id);
      },
    },
  };

  return {
    prisma: {
      ...tx,
      $transaction: async <T>(fn: (client: typeof tx) => Promise<T>) => fn(tx),
    },
  };
});

import {
  addSubtask,
  createActivity,
  deleteActivity,
  deleteSubtask,
  listActivities,
  restoreActivity,
  toggleSubtask,
  updateActivity,
} from "../src/services/activity-service";
import {
  completeCurrentActivity,
  pauseQueuedActivity,
  prioritizeQueue,
  reorderQueuedActivity,
  resumePausedActivity,
  rotateQueue,
  smartRotateQueue,
  syncRecurringActivities,
} from "../src/services/queue-service";
import {
  MAX_TIMER_DURATION_MS,
  MIN_TIMER_DURATION_MS,
  clampTimerDurationMs,
  completeTimerSession,
  pauseTimer,
  setTimerDuration,
  startTimer,
} from "../src/services/timer-service";
import { updateSessionNote } from "../src/services/review-service";

describe("activity validation", () => {
  it("validates and clamps create input", () => {
    const out = validateCreateActivity({
      title: "  Write tests  ",
      category: "",
      priority: 99,
      estimateMin: 0,
    });
    expect(out.title).toBe("Write tests");
    expect(out.category).toBe("General");
    expect(out.priority).toBe(3);
    expect(out.estimateMin).toBe(1);
  });

  it("rejects blank titles", () => {
    expect(() => validateCreateActivity({ title: "   " })).toThrow();
    expect(() => validateUpdateActivity({ title: "" })).toThrow();
  });
});

describe("analytics aggregation", () => {
  it("computes real metrics, heatmap, streak, and achievements", () => {
    const now = new Date("2026-12-15T12:00:00.000Z");
    const { profile, analytics } = buildAnalyticsAndProfile({
      now,
      profileXp: 150,
      dailyGoal: 60,
      activities: [
        { id: "a1", status: "COMPLETED" },
        { id: "a2", status: "COMPLETED" },
        { id: "a3", status: "COMPLETED" },
        { id: "a4", status: "QUEUED" },
      ],
      sessions: [
        {
          id: "s1",
          activityId: "a1",
          activityTitle: "Build API",
          activityCategory: "Engineering",
          activityType: "PRODUCTIVE",
          startedAt: new Date("2026-12-14T10:00:00.000Z"),
          durationMs: 30 * 60000,
        },
        {
          id: "s2",
          activityId: "a2",
          activityTitle: "Walk",
          activityCategory: "Health",
          activityType: "RESTORATIVE",
          startedAt: new Date("2026-12-15T09:00:00.000Z"),
          durationMs: 65 * 60000,
        },
      ],
    });

    expect(profile.level).toBe(2);
    expect(profile.streakDays).toBe(2);
    expect(profile.goalMet).toBe(true);
    expect(analytics.todayFocusMs).toBe(65 * 60000);
    expect(analytics.completedCount).toBe(3);
    expect(analytics.dailyTrend).toHaveLength(14);
    expect(analytics.heatmap).toHaveLength(84);
    expect(analytics.achievements.find((a) => a.id === "daily-goal")?.unlocked).toBe(true);
    expect(analytics.achievements.find((a) => a.id === "closer")?.unlocked).toBe(true);
    expect(analytics.achievements.find((a) => a.id === "streak-3")?.unlocked).toBe(false);
  });

  it("groups sessions, daily goal, streaks, and heatmap in the user's configured timezone", () => {
    expect(isValidTimeZone("Asia/Kolkata")).toBe(true);
    expect(isValidTimeZone("America/New_York")).toBe(true);
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("Not/A_Zone")).toBe(false);
    // Numeric offsets and POSIX-sign Etc/GMT zones must be rejected so Node and Postgres never disagree
    expect(isValidTimeZone("+05:30")).toBe(false);
    expect(isValidTimeZone("-04:00")).toBe(false);
    expect(isValidTimeZone("Etc/GMT+5")).toBe(false);

    // Canonical resolvedOptions().timeZone values are stored instead of raw aliases
    const expectedKolkata = new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Kolkata",
    }).resolvedOptions().timeZone;
    expect(resolveValidTimeZone("Asia/Kolkata")).toBe(expectedKolkata);
    expect(resolveValidTimeZone("IST")).toBe(expectedKolkata);
    expect(resolveValidTimeZone("Etc/UTC")).toBe("UTC");
    expect(resolveValidTimeZone("+05:30")).toBeNull();
    expect(normalizeTimeZone("+05:30")).toBe("UTC");
    expect(normalizeTimeZone("IST")).toBe(expectedKolkata);

    expect(buildProfileUpdateData({ timezone: "IST" })).toEqual({
      timezone: expectedKolkata,
    });
    expect(buildProfileUpdateData({ timezone: "Etc/UTC" })).toEqual({
      timezone: "UTC",
    });
    expect(() => buildProfileUpdateData({ timezone: "+05:30" })).toThrow();

    // 2026-12-16T19:30:00Z is 2026-12-17 01:00:00 AM in Asia/Kolkata (UTC+5:30)
    const now = new Date("2026-12-16T19:30:00.000Z");
    expect(isoDateInTimeZone(now, "Asia/Kolkata")).toBe("2026-12-17");

    // Session at 00:15 AM IST (18:45Z prev UTC day) must count toward 2026-12-17 IST
    const istEarlyMorningSession = new Date("2026-12-16T18:45:00.000Z");
    // Session at 22:30 PM IST (17:00Z) belongs to 2026-12-16 IST
    const istPrevNightSession = new Date("2026-12-16T17:00:00.000Z");

    const { profile, analytics } = buildAnalyticsAndProfile({
      now,
      profileXp: 200,
      dailyGoal: 30,
      timezone: "Asia/Kolkata",
      activities: [{ id: "a1", status: "QUEUED" }],
      sessions: [
        {
          id: "s-today-ist",
          activityId: "a1",
          activityTitle: "Midnight Study",
          activityCategory: "Deep Work",
          activityType: "PRODUCTIVE",
          startedAt: istEarlyMorningSession,
          durationMs: 35 * 60000,
        },
        {
          id: "s-prev-ist",
          activityId: "a1",
          activityTitle: "Evening Prep",
          activityCategory: "Deep Work",
          activityType: "PRODUCTIVE",
          startedAt: istPrevNightSession,
          durationMs: 20 * 60000,
        },
      ],
    });

    expect(profile.timezone).toBe(expectedKolkata);
    expect(profile.todayFocusMs).toBe(35 * 60000);
    expect(profile.goalMet).toBe(true);
    expect(profile.streakDays).toBe(2);
    expect(analytics.todaySessionsCount).toBe(1);
    expect(analytics.heatmap[analytics.heatmap.length - 1]).toMatchObject({
      date: "2026-12-17",
      minutes: 35,
    });
    expect(analytics.heatmap[analytics.heatmap.length - 2]).toMatchObject({
      date: "2026-12-16",
      minutes: 20,
    });
  });
});

describe("transactional queue and timer services", () => {
  beforeEach(() => {
    mem.activities = [];
    mem.subtasks = [];
    mem.sessions = [];
    mem.achievementUnlocks = [];
    mem.timer = {
      id: 1,
      activityId: null,
      status: "IDLE",
      durationMs: 25 * 60000,
      startedAt: null,
      accumulated: 0,
      committedMs: 0,
      activeSessionId: null,
      version: 1,
    };
    mem.profile = { id: 1, xp: 0, dailyGoal: 60, timezone: "UTC" };
    mem.profileFindCount = 0;
    mem.seq = 1;
  });

  it("creates activities, binds timer, rotates, commits sessions, and completes with XP", async () => {
    const a1 = await createActivity(USER, { title: "Task One", estimateMin: 20, priority: 3 });
    const a2 = await createActivity(USER, { title: "Task Two", estimateMin: 15, priority: 1 });

    expect(mem.timer.activityId).toBe(a1.id);
    expect(mem.timer.durationMs).toBe(20 * 60000);

    await startTimer(USER, a1.id);
    expect(mem.timer.status).toBe("RUNNING");

    // Simulate 2 minutes elapsed
    mem.timer.startedAt = new Date(Date.now() - 2 * 60000);
    const completed = await completeTimerSession(USER);
    expect(completed.committedMs).toBeGreaterThanOrEqual(119000);
    expect(completed.xpEarned).toBeGreaterThanOrEqual(4);
    expect(mem.sessions).toHaveLength(1);

    const rotated = await rotateQueue(USER);
    expect(rotated.filter((a) => a.status === "QUEUED").map((a) => a.id)).toEqual([
      a2.id,
      a1.id,
    ]);
    expect(mem.timer.activityId).toBe(a2.id);

    const afterComplete = await completeCurrentActivity(USER);
    expect(afterComplete.find((a) => a.id === a2.id)?.status).toBe("COMPLETED");
    expect(mem.timer.activityId).toBe(a1.id);

    await deleteActivity(USER, a1.id);
    expect(mem.timer.activityId).toBeNull();
  });

  it("commits only once when two concurrent completeTimerSession calls race", async () => {
    const a1 = await createActivity(USER, { title: "Concurrent Focus", estimateMin: 25, priority: 2 });
    await startTimer(USER, a1.id);
    mem.timer.startedAt = new Date(Date.now() - 25 * 60000);

    // Simulate two tabs (main page + /player) completing simultaneously before either resets
    const [first, second] = await Promise.all([
      completeTimerSession(USER),
      completeTimerSession(USER),
    ]);

    const committedTotals = [first.committedMs, second.committedMs];
    const xpTotals = [first.xpEarned, second.xpEarned];
    const completedFlags = [first.completed, second.completed];

    expect(committedTotals.filter((ms) => ms > 0)).toHaveLength(1);
    expect(committedTotals.filter((ms) => ms === 0)).toHaveLength(1);
    expect(completedFlags.filter(Boolean)).toHaveLength(1);
    expect(completedFlags.filter((v) => !v)).toHaveLength(1);
    expect(xpTotals.reduce((a, b) => a + b, 0)).toBe(50);
    expect(mem.sessions).toHaveLength(1);
    expect(mem.profile.xp).toBe(50);
    expect(mem.activities.find((a) => a.id === a1.id)?.totalMs).toBe(25 * 60000);
    expect(mem.timer.status).toBe("IDLE");
    expect(mem.timer.startedAt).toBeNull();
    expect(mem.timer.accumulated).toBe(0);
    expect(mem.timer.committedMs).toBe(0);
  });

  it("saves real start time and caps late completion at startedAt + duration", async () => {
    const a1 = await createActivity(USER, { title: "Overnight Tab", estimateMin: 25, priority: 2 });
    const realStart = new Date("2026-12-16T22:00:00.000Z").getTime();
    await startTimer(USER, a1.id, 25 * 60000, realStart);

    // Tab reopened the next morning at 09:00 UTC
    const nextMorning = new Date("2026-12-17T09:00:00.000Z").getTime();
    const res = await completeTimerSession(USER, nextMorning);

    expect(res.committedMs).toBe(25 * 60000);
    expect(mem.sessions).toHaveLength(1);
    expect(mem.sessions[0].startedAt.toISOString()).toBe("2026-12-16T22:00:00.000Z");
    expect(mem.sessions[0].endedAt?.toISOString()).toBe("2026-12-16T22:25:00.000Z");
    expect(mem.sessions[0].durationMs).toBe(25 * 60000);
  });

  it("consolidates multiple pauses within one block into a single session with full block duration and note target", async () => {
    const a1 = await createActivity(USER, { title: "Paused Block", estimateMin: 25, priority: 2 });
    const t1Start = new Date("2026-12-16T10:00:00.000Z").getTime();
    const t1Pause = new Date("2026-12-16T10:05:00.000Z").getTime(); // 5m
    const t2Resume = new Date("2026-12-16T10:15:00.000Z").getTime();
    const t2Pause = new Date("2026-12-16T10:20:00.000Z").getTime(); // +5m (10m)
    const t3Resume = new Date("2026-12-16T11:00:00.000Z").getTime();
    const t3Pause = new Date("2026-12-16T11:05:00.000Z").getTime(); // +5m (15m)
    const t4Resume = new Date("2026-12-16T11:20:00.000Z").getTime(); // 15m gap
    const t4LateFinish = new Date("2026-12-16T18:00:00.000Z").getTime(); // +10m (25m)

    await startTimer(USER, a1.id, 25 * 60000, t1Start);
    await pauseTimer(USER, t1Pause);

    expect(mem.sessions).toHaveLength(1);
    expect(mem.timer.status).toBe("PAUSED");
    expect(mem.timer.activeSessionId).toBe(mem.sessions[0].id);
    expect(mem.sessions[0].durationMs).toBe(5 * 60000);

    await startTimer(USER, a1.id, undefined, t2Resume);
    await pauseTimer(USER, t2Pause);
    await startTimer(USER, a1.id, undefined, t3Resume);
    await pauseTimer(USER, t3Pause);

    // Still just ONE Session row for the entire paused block
    expect(mem.sessions).toHaveLength(1);
    expect(mem.sessions[0].durationMs).toBe(15 * 60000);

    await startTimer(USER, a1.id, undefined, t4Resume);
    const res = await completeTimerSession(USER, t4LateFinish);

    expect(res.completed).toBe(true);
    expect(res.committedMs).toBe(10 * 60000);
    expect(res.blockDurationMs).toBe(25 * 60000);
    expect(mem.sessions).toHaveLength(1);
    expect(mem.sessions[0].id).toBe(res.sessionId);
    expect(mem.sessions[0].startedAt.toISOString()).toBe("2026-12-16T10:00:00.000Z");
    expect(mem.sessions[0].endedAt?.toISOString()).toBe("2026-12-16T11:30:00.000Z");
    expect(mem.sessions[0].durationMs).toBe(25 * 60000);
    expect(mem.timer.activeSessionId).toBeNull();

    // Attaching a note applies to the whole 25-minute block
    await updateSessionNote(USER, res.sessionId!, "Completed after three pauses");
    expect(mem.sessions[0].note).toBe("Completed after three pauses");

    expect(mem.activities.find((a) => a.id === a1.id)?.totalMs).toBe(25 * 60000);
    expect(mem.profile.xp).toBe(50);

    // Starting a new block creates a second distinct Session
    await startTimer(USER, a1.id, 15 * 60000, new Date("2026-12-16T13:00:00.000Z").getTime());
    await completeTimerSession(USER, new Date("2026-12-16T13:15:00.000Z").getTime());
    expect(mem.sessions).toHaveLength(2);
  });

  it("starts a new session when resuming on a different local day or after a >60m pause gap", async () => {
    mem.profile.timezone = "Asia/Calcutta"; // UTC+5:30
    const a1 = await createActivity(USER, { title: "Cross-Day Task", estimateMin: 25, priority: 2 });

    // Pause at 23:50 IST on Dec 16 (= 18:20Z) after 10m work
    const eveningStart = new Date("2026-12-16T18:10:00.000Z").getTime();
    const eveningPause = new Date("2026-12-16T18:20:00.000Z").getTime();
    await startTimer(USER, a1.id, 25 * 60000, eveningStart);
    await pauseTimer(USER, eveningPause);
    expect(mem.sessions).toHaveLength(1);
    expect(mem.timer.activeSessionId).toBe(mem.sessions[0].id);

    // Resume just 15 minutes later at 00:05 IST on Dec 17 (= 18:35Z) -> different local day!
    const afterMidnightStart = new Date("2026-12-16T18:35:00.000Z").getTime();
    const afterMidnightEnd = new Date("2026-12-16T18:50:00.000Z").getTime(); // 15m -> 25m total
    await startTimer(USER, a1.id, undefined, afterMidnightStart);
    expect(mem.timer.activeSessionId).toBeNull();
    const morningRes = await completeTimerSession(USER, afterMidnightEnd);

    expect(mem.sessions).toHaveLength(2);
    expect(mem.sessions[0].durationMs).toBe(10 * 60000);
    expect(mem.sessions[0].startedAt.toISOString()).toBe("2026-12-16T18:10:00.000Z");
    expect(mem.sessions[1].durationMs).toBe(15 * 60000);
    expect(mem.sessions[1].startedAt.toISOString()).toBe("2026-12-16T18:35:00.000Z");
    expect(morningRes.blockDurationMs).toBe(15 * 60000);

    // Same local day (Dec 17 IST), but paused for 2 hours (> 60m gap) -> also starts a new Session
    const dayStart = new Date("2026-12-17T04:00:00.000Z").getTime();
    const dayPause = new Date("2026-12-17T04:10:00.000Z").getTime();
    const laterResume = new Date("2026-12-17T06:20:00.000Z").getTime(); // 2h10m later
    const laterEnd = new Date("2026-12-17T06:35:00.000Z").getTime();

    await startTimer(USER, a1.id, 25 * 60000, dayStart);
    await pauseTimer(USER, dayPause);
    await startTimer(USER, a1.id, undefined, laterResume);
    expect(mem.timer.activeSessionId).toBeNull();
    await completeTimerSession(USER, laterEnd);

    expect(mem.sessions).toHaveLength(4);
    expect(mem.sessions[2].durationMs).toBe(10 * 60000);
    expect(mem.sessions[3].durationMs).toBe(15 * 60000);
  });

  it("soft-archives activities while preserving sessions and XP, and supports undo restore", async () => {
    const a1 = await createActivity(USER, { title: "Preserve History", estimateMin: 25, priority: 2 });
    const startMs = new Date("2026-12-16T10:00:00.000Z").getTime();
    await startTimer(USER, a1.id, 25 * 60000, startMs);
    await completeTimerSession(USER, startMs + 25 * 60000);

    expect(mem.sessions).toHaveLength(1);
    expect(mem.profile.xp).toBe(50);

    await deleteActivity(USER, a1.id);

    // Hidden from active list & timer cleared, but Activity row + Session + XP remain intact
    expect(await listActivities(USER)).toHaveLength(0);
    expect(mem.activities.find((a) => a.id === a1.id)?.archivedAt).not.toBeNull();
    expect(mem.sessions).toHaveLength(1);
    expect(mem.profile.xp).toBe(50);
    expect(mem.timer.activityId).toBeNull();

    // Undo restores the activity back into the active queue
    const restored = await restoreActivity(USER, a1.id);
    expect(restored.id).toBe(a1.id);
    expect(await listActivities(USER)).toHaveLength(1);
    expect(mem.timer.activityId).toBe(a1.id);
  });

  it("rejects non-existent, archived, paused, completed, or empty-queue targets in startTimer", async () => {
    // Empty queue
    await expect(startTimer(USER)).rejects.toThrow(/Cannot start timer/i);

    const a1 = await createActivity(USER, { title: "Queued Item", estimateMin: 25, priority: 2 });
    const a2 = await createActivity(USER, { title: "To Pause", estimateMin: 25, priority: 2 });
    const a3 = await createActivity(USER, { title: "To Archive", estimateMin: 25, priority: 2 });

    // Non-existent ID
    await expect(startTimer(USER, "missing_id")).rejects.toThrow(/not found/i);

    // Paused activity
    await pauseQueuedActivity(USER, a2.id);
    await expect(startTimer(USER, a2.id)).rejects.toThrow(/Cannot start timer/i);

    // Archived activity
    await deleteActivity(USER, a3.id);
    await expect(startTimer(USER, a3.id)).rejects.toThrow(/not found/i);

    // Completed activity
    await completeCurrentActivity(USER); // completes a1
    await expect(startTimer(USER, a1.id)).rejects.toThrow(/Cannot start timer/i);
  });

  it("enforces consistent 1–240 minute duration bounds across startTimer and setTimerDuration", async () => {
    expect(clampTimerDurationMs(1000)).toBe(MIN_TIMER_DURATION_MS);
    expect(clampTimerDurationMs(999 * 60_000)).toBe(MAX_TIMER_DURATION_MS);
    expect(() => clampTimerDurationMs(Number.NaN)).toThrow(/Invalid timer duration/i);

    const a1 = await createActivity(USER, { title: "Bounds 1", estimateMin: 25, priority: 2 });
    const a2 = await createActivity(USER, { title: "Bounds 2", estimateMin: 400, priority: 2 });

    // Below min clamped to 1 min on initial start
    const sLow = await startTimer(USER, a1.id, 5000);
    expect(sLow.durationMs).toBe(MIN_TIMER_DURATION_MS);

    // Switching activity clamps above max to 240 min (both explicit and large estimateMin)
    const sHigh = await startTimer(USER, a2.id, 500 * 60_000);
    expect(sHigh.durationMs).toBe(MAX_TIMER_DURATION_MS);

    // setTimerDuration uses identical bounds
    const dLow = await setTimerDuration(USER, 10);
    expect(dLow.durationMs).toBe(MIN_TIMER_DURATION_MS);
    const dHigh = await setTimerDuration(USER, 500 * 60_000);
    expect(dHigh.durationMs).toBe(MAX_TIMER_DURATION_MS);

    // Starting without explicit duration when switching to a2 clamps a2's 400m estimateMin to 240m
    await startTimer(USER, a1.id);
    const sDefault = await startTimer(USER, a2.id);
    expect(sDefault.durationMs).toBe(MAX_TIMER_DURATION_MS);
  });

  it("smartRotateQueue and prioritizeQueue use deadline, priority, session recency, and type balance", async () => {
    const a1 = await createActivity(USER, {
      title: "Deep Work A",
      type: "PRODUCTIVE",
      priority: 3,
      estimateMin: 25,
    });
    const a2 = await createActivity(USER, {
      title: "Walk & Stretch",
      type: "RESTORATIVE",
      priority: 2,
      estimateMin: 15,
    });
    const a3 = await createActivity(USER, {
      title: "Deep Work B",
      type: "PRODUCTIVE",
      priority: 2,
      estimateMin: 25,
    });

    // Prioritize balances energy when no session has happened yet (a1 Prod -> a2 Rest -> a3 Prod)
    const balanced = await prioritizeQueue(USER);
    expect(balanced.map((a) => a.id)).toEqual([a1.id, a2.id, a3.id]);

    // Smart rotate from a1 (PRODUCTIVE) promotes a2 (RESTORATIVE) and binds timer
    const smartRotated = await smartRotateQueue(USER);
    expect(smartRotated.map((a) => a.id)).toEqual([a2.id, a3.id, a1.id]);
    expect(mem.timer.activityId).toBe(a2.id);
  });

  it("tracks recurring habit streaks on completion and automatically re-queues when the next scheduled day arrives", async () => {
    const gym = await createActivity(USER, {
      title: "Gym",
      type: "RESTORATIVE",
      priority: 3,
      estimateMin: 45,
      recurrence: "WEEKLY",
      recurrenceDays: [1, 3, 5], // Mon/Wed/Fri
    });

    // Complete Gym on Monday 2026-12-14
    const monMs = new Date("2026-12-14T10:00:00.000Z").getTime();
    const afterMon = await completeCurrentActivity(USER, monMs);
    const gymAfterMon = afterMon.find((a) => a.id === gym.id);
    expect(gymAfterMon?.status).toBe("COMPLETED");
    expect(gymAfterMon?.habitStreak).toBe(1);
    expect(gymAfterMon?.habitLastCompletedDay).toBe("2026-12-14");
    expect(gymAfterMon?.habitNextDueDay).toBe("2026-12-16"); // Wednesday

    // Tuesday 2026-12-15: not due yet -> stays COMPLETED
    const tueSync = await syncRecurringActivities(
      USER,
      new Date("2026-12-15T10:00:00.000Z").getTime()
    );
    expect(tueSync.find((a) => a.id === gym.id)?.status).toBe("COMPLETED");

    // Wednesday 2026-12-16: due -> automatically re-queued with streak preserved
    const wedMs = new Date("2026-12-16T08:00:00.000Z").getTime();
    const wedSync = await syncRecurringActivities(USER, wedMs);
    const gymWed = wedSync.find((a) => a.id === gym.id);
    expect(gymWed?.status).toBe("QUEUED");
    expect(gymWed?.habitStreak).toBe(1);
    expect(gymWed?.habitNextDueDay).toBeNull();

    // Completing on Wednesday increments streak to 2 and schedules Friday 2026-12-18
    const afterWed = await completeCurrentActivity(USER, wedMs);
    const gymAfterWed = afterWed.find((a) => a.id === gym.id);
    expect(gymAfterWed?.habitStreak).toBe(2);
    expect(gymAfterWed?.habitNextDueDay).toBe("2026-12-18");

    // Miss Friday (2026-12-18) and sync on Saturday (2026-12-19): re-queued cleanly with broken streak reset to 0
    const satSync = await syncRecurringActivities(
      USER,
      new Date("2026-12-19T10:00:00.000Z").getTime()
    );
    const gymSat = satSync.find((a) => a.id === gym.id);
    expect(gymSat?.status).toBe("QUEUED");
    expect(gymSat?.habitStreak).toBe(0);
  });

  it("returns sessionId on completion, saves session notes, and increments rotateCount on rotations", async () => {
    const a1 = await createActivity(USER, { title: "Auth Refactor", estimateMin: 25, priority: 3 });
    const a2 = await createActivity(USER, { title: "Code Review", estimateMin: 15, priority: 2 });

    const startMs = new Date("2026-12-17T09:00:00.000Z").getTime();
    await startTimer(USER, a1.id, 25 * 60_000, startMs);
    const completed = await completeTimerSession(USER, startMs + 25 * 60_000);
    expect(completed.sessionId).toBeTruthy();

    const saved = await updateSessionNote(USER, completed.sessionId!, "  Finished JWT middleware  ");
    expect(saved.note).toBe("Finished JWT middleware");

    const cleared = await updateSessionNote(USER, completed.sessionId!, "   ");
    expect(cleared.note).toBeNull();

    await expect(updateSessionNote(USER, "missing_ses", "hello")).rejects.toThrow(/not found/i);

    // Rotating away from a1 increments rotateCount
    const afterRotate = await rotateQueue(USER);
    expect(afterRotate.find((a) => a.id === a1.id)?.rotateCount).toBe(1);
    expect(afterRotate.find((a) => a.id === a2.id)?.rotateCount).toBe(0);
  });

  it("persists achievement unlocks with unlock date when daily goal or session milestones are reached", async () => {
    const a1 = await createActivity(USER, { title: "Daily Goal Task", estimateMin: 60, priority: 2 });
    const dec16Start = new Date("2026-12-16T09:00:00.000Z").getTime();
    await startTimer(USER, a1.id, 60 * 60_000, dec16Start);
    await completeTimerSession(USER, dec16Start + 60 * 60_000);

    const unlockedIds = mem.achievementUnlocks.map((u) => u.id);
    expect(unlockedIds).toContain("first-session");
    expect(unlockedIds).toContain("daily-goal");
    expect(unlockedIds).toContain("deep-hour");
    expect(mem.achievementUnlocks.find((u) => u.id === "daily-goal")?.unlockedDay).toBe(
      "2026-12-16"
    );
  });

  it("creates, toggles, and deletes activity subtasks cleanly", async () => {
    const task = await createActivity(USER, {
      title: "Launch Feature",
      subtasks: [{ title: "Schema migration" }, { title: "Unit tests", completed: true }],
    });
    expect(task.subtasks).toHaveLength(2);
    expect(task.subtasks[0]).toMatchObject({ title: "Schema migration", completed: false });
    expect(task.subtasks[1]).toMatchObject({ title: "Unit tests", completed: true });

    const added = await addSubtask(USER, task.id, "Production build");
    expect(added.title).toBe("Production build");
    expect(added.position).toBe(2);

    const toggled = await toggleSubtask(USER, task.id, added.id, true);
    expect(toggled.completed).toBe(true);

    await deleteSubtask(USER, task.id, added.id);
    expect(mem.subtasks.filter((s) => s.activityId === task.id)).toHaveLength(2);

    // Deleting an earlier item leaves position gaps; adding a new subtask must use max(position)+1, not count
    await deleteSubtask(USER, task.id, task.subtasks[0].id);
    const afterGap = await addSubtask(USER, task.id, "Post-gap follow-up");
    expect(afterGap.position).toBe(2);
    const positions = mem.subtasks
      .filter((s) => s.activityId === task.id)
      .map((s) => s.position);
    expect(new Set(positions).size).toBe(positions.length);
  });

  it("preserves existing subtask IDs on updateActivity and does not revert concurrent ticks when subtasks are omitted", async () => {
    const task = await createActivity(USER, {
      title: "Concurrent Checklist",
      subtasks: [{ title: "Step 1" }, { title: "Step 2" }],
    });
    const [sub1, sub2] = task.subtasks;

    // Concurrent tick from player window sets sub1 completed = true
    await toggleSubtask(USER, task.id, sub1.id, true);

    // Updating title/priority WITHOUT sending subtasks preserves sub1's completed tick and both IDs
    const titleOnly = await updateActivity(USER, task.id, { title: "Updated Title" });
    expect(titleOnly.title).toBe("Updated Title");
    expect(titleOnly.subtasks.map((s) => s.id)).toEqual([sub1.id, sub2.id]);
    expect(titleOnly.subtasks[0].completed).toBe(true);

    // Editing checklist by ID updates existing IDs in place, deletes removed items, and creates new ones
    const reconciled = await updateActivity(USER, task.id, {
      subtasks: [
        { id: sub1.id, title: "Step 1 Edited", completed: true },
        { title: "Step 3 New", completed: false },
      ],
    });
    expect(reconciled.subtasks).toHaveLength(2);
    expect(reconciled.subtasks[0].id).toBe(sub1.id);
    expect(reconciled.subtasks[0].title).toBe("Step 1 Edited");
    expect(reconciled.subtasks[1].id).not.toBe(sub2.id);
    expect(reconciled.subtasks[1].title).toBe("Step 3 New");

    // sub1 remains toggleable by its original ID without "not found"
    const reToggled = await toggleSubtask(USER, task.id, sub1.id, false);
    expect(reToggled.id).toBe(sub1.id);
    expect(reToggled.completed).toBe(false);
  });

  it("sends only changed subtasks via diffSubtasks so concurrent ticks on untouched items are never undone", async () => {
    const task = await createActivity(USER, {
      title: "Delta Checklist",
      subtasks: [
        { title: "Step 1", completed: false },
        { title: "Step 2", completed: false },
      ],
    });
    const [sub1, sub2] = task.subtasks;
    const dialogInitial = task.subtasks.map((s) => ({ ...s }));
    const versionBefore = mem.timer.version;

    // Concurrent tick on sub1 from the mini-player while dialog is open with sub1.completed === false
    await toggleSubtask(USER, task.id, sub1.id, true);
    expect(mem.timer.version).toBe(versionBefore + 1);

    // User in dialog edits only sub2 (deletes it) and adds "Step 3", leaving dialog's stale copy of sub1 untouched
    const dialogDraft = [
      { id: sub1.id, title: sub1.title, completed: false },
      { title: "Step 3", completed: false },
    ];
    const delta = diffSubtasks(dialogInitial, dialogDraft);
    expect(delta).toEqual({
      add: [{ title: "Step 3", completed: false }],
      deleteIds: [sub2.id],
    });

    const afterDelta = await updateActivity(USER, task.id, { subtaskChanges: delta! });
    expect(afterDelta.subtasks.map((s) => s.title)).toEqual(["Step 1", "Step 3"]);
    // sub1's concurrent tick from the other window MUST stay true!
    expect(afterDelta.subtasks[0].completed).toBe(true);
    expect(mem.timer.version).toBe(versionBefore + 2);
  });

  it("saves running timer focus time and switches timer when the front task changes, and preserves manual drag order when priority/deadline are unchanged", async () => {
    const taskA = await createActivity(USER, {
      title: "Task A",
      estimateMin: 25,
      priority: 3,
      deadline: "2026-12-22T23:59:00.000Z",
    });
    const taskB = await createActivity(USER, { title: "Task B", estimateMin: 15, priority: 1 });

    // Start timer on A, simulate 5 minutes worked
    const startA = Date.now() - 5 * 60_000;
    await startTimer(USER, taskA.id, 25 * 60_000, startA);

    // Drag B to index 0 -> saves A's 5m session immediately and switches timer cleanly to B!
    const reordered = await reorderQueuedActivity(USER, taskB.id, 0);
    expect(reordered.map((a) => a.id)).toEqual([taskB.id, taskA.id]);
    expect(mem.sessions.filter((s) => s.activityId === taskA.id)).toHaveLength(1);
    expect(mem.activities.find((a) => a.id === taskA.id)?.totalMs).toBeGreaterThanOrEqual(
      4 * 60_000 + 55_000
    );
    expect(mem.timer.activityId).toBe(taskB.id);
    expect(mem.timer.status).toBe("IDLE");
    expect(mem.timer.durationMs).toBe(15 * 60_000);

    // Start timer on B, then rename A while passing its unchanged stored priority & deadline:
    // manual drag order [B, A] and B's running timer must both remain untouched!
    const startB = Date.now() - 2 * 60_000;
    await startTimer(USER, taskB.id, 15 * 60_000, startB);
    await updateActivity(USER, taskA.id, {
      title: "Task A Renamed",
      priority: 3,
      deadline: "2026-12-22T23:59:00.000Z",
    });
    expect((await listActivities(USER)).map((a) => a.id)).toEqual([taskB.id, taskA.id]);
    expect(mem.timer.activityId).toBe(taskB.id);
    expect(mem.timer.status).toBe("RUNNING");

    // Editing another task's deadline while B's timer is running must NOT stop B's timer:
    // B stays pinned at front (index 0) and A moves right behind it at index 1.
    await updateActivity(USER, taskA.id, {
      deadline: "2026-12-20T23:59:00.000Z",
    });
    expect((await listActivities(USER)).map((a) => a.id)).toEqual([taskB.id, taskA.id]);
    expect(mem.timer.activityId).toBe(taskB.id);
    expect(mem.timer.status).toBe("RUNNING");

    // Creating an urgent task OR syncing a due recurring habit while timer runs on B
    // ALSO keeps B at front and never stops B's focus block!
    const urgentNew = await createActivity(USER, {
      title: "Urgent Interrupt",
      priority: 3,
      deadline: "2026-12-19T10:00:00.000Z",
    });
    const dueHabit = await createActivity(USER, {
      title: "Morning Habit",
      priority: 3,
      recurrence: "DAILY",
    });
    mem.activities.find((a) => a.id === dueHabit.id)!.status = "COMPLETED";
    mem.activities.find((a) => a.id === dueHabit.id)!.habitNextDueDay = "2026-12-18";
    await syncRecurringActivities(USER, new Date("2026-12-18T09:00:00.000Z").getTime());

    const activeWhileRunning = await listActivities(USER);
    expect(activeWhileRunning[0].id).toBe(taskB.id);
    expect(activeWhileRunning.map((a) => a.id)).toContain(urgentNew.id);
    expect(activeWhileRunning.map((a) => a.id)).toContain(dueHabit.id);
    expect(mem.timer.activityId).toBe(taskB.id);
    expect(mem.timer.status).toBe("RUNNING");

    // Explicit manual prioritizeQueue DOES move the urgent task to front, saves B's time, and switches timer
    await prioritizeQueue(USER);
    expect((await listActivities(USER))[0].id).toBe(urgentNew.id);
    expect(mem.sessions.filter((s) => s.activityId === taskB.id)).toHaveLength(1);
    expect(mem.timer.activityId).toBe(urgentNew.id);
    expect(mem.timer.status).toBe("IDLE");

    // When timer IS idle with 0ms elapsed, editing another task's priority/deadline switches normally
    await reorderQueuedActivity(USER, taskB.id, 0);
    expect(mem.timer.activityId).toBe(taskB.id);
    expect(mem.timer.status).toBe("IDLE");
    await updateActivity(USER, taskA.id, { deadline: "2026-12-19T08:00:00.000Z" });
    expect((await listActivities(USER))[0].id).toBe(taskA.id);
    expect(mem.timer.activityId).toBe(taskA.id);
  });

  it("keeps a running or paused timer on its task when another task is restored or resumed", async () => {
    const urgent = { priority: 3, deadline: "2026-12-19T08:00:00.000Z" };
    const focus = await createActivity(USER, { title: "Focus", estimateMin: 25, priority: 1 });
    const archived = await createActivity(USER, { title: "Archived urgent", ...urgent });
    const parked = await createActivity(USER, { title: "Parked urgent", ...urgent });
    await deleteActivity(USER, archived.id);
    await pauseQueuedActivity(USER, parked.id);

    await startTimer(USER, focus.id, 25 * 60_000, Date.now() - 5 * 60_000);
    await restoreActivity(USER, archived.id);
    expect((await listActivities(USER))[0].id).toBe(focus.id);
    expect(mem.timer).toMatchObject({ activityId: focus.id, status: "RUNNING" });
    expect(mem.sessions).toHaveLength(0);

    await pauseTimer(USER);
    await resumePausedActivity(USER, parked.id);
    const queue = await listActivities(USER);
    expect(queue[0].id).toBe(focus.id);
    expect(queue.find((a) => a.id === parked.id)?.status).toBe("QUEUED");
    expect(mem.timer).toMatchObject({ activityId: focus.id, status: "PAUSED" });
  });

  it("never submits ML feedback for unconfirmed auto-predictions, only for user-confirmed or overridden types", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        calls.push({ url, body });
        if (url.endsWith("/predict")) {
          return {
            ok: true,
            json: async () => ({
              predicted_type: "RESTORATIVE",
              confidence: 0.94,
              uncertain: false,
              reason: null,
              model_version: "test",
            }),
          };
        }
        return {
          ok: true,
          json: async () => ({ saved: true, total_corrections: 1 }),
        };
      })
    );

    vi.stubEnv("ML_FEEDBACK_ENABLED", "true");
    try {
      // 1. No explicit type -> ML predicts RESTORATIVE, must NOT feed guess back into /feedback
      const autoCreated = await createActivity(USER, { title: "Evening stretch" });
      expect(autoCreated.type).toBe("RESTORATIVE");
      expect(calls.some((c) => c.url.endsWith("/predict"))).toBe(true);
      expect(calls.some((c) => c.url.endsWith("/feedback"))).toBe(false);

      // 2. Explicit type without predictedType (e.g. unclicked preview) -> must NOT call /feedback
      calls.length = 0;
      const unconfirmedPreview = await createActivity(USER, {
        title: "Read chapter",
        type: "RESTORATIVE",
      });
      expect(unconfirmedPreview.type).toBe("RESTORATIVE");
      expect(calls.some((c) => c.url.endsWith("/feedback"))).toBe(false);

      // 3. Explicit confirmation -> DOES submit /feedback with is_correction: false
      calls.length = 0;
      await createActivity(USER, {
        title: "Confirmed walk",
        type: "RESTORATIVE",
        predictedType: "RESTORATIVE",
        predictionConfidence: 0.94,
      });
      await Promise.resolve();
      const confirmCall = calls.find((c) => c.url.endsWith("/feedback"));
      expect(confirmCall?.body).toMatchObject({
        predicted_type: "RESTORATIVE",
        corrected_type: "RESTORATIVE",
        is_correction: false,
      });

      // 4. Explicit override -> DOES submit /feedback with is_correction: true
      calls.length = 0;
      await createActivity(USER, {
        title: "Tax filing",
        type: "ESSENTIAL",
        predictedType: "PRODUCTIVE",
        predictionConfidence: 0.85,
      });
      await Promise.resolve();
      const overrideCall = calls.find((c) => c.url.endsWith("/feedback"));
      expect(overrideCall?.body).toMatchObject({
        predicted_type: "PRODUCTIVE",
        corrected_type: "ESSENTIAL",
        is_correction: true,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("acquires the TimerState FOR UPDATE lock via lockTimerSingletons in createActivity and updateActivity", async () => {
    const beforeCreate = mem.timerLockCount;
    const task = await createActivity(USER, { title: "Lock checked task", estimateMin: 25 });
    expect(mem.timerLockCount).toBe(beforeCreate + 1);

    const beforeUpdate = mem.timerLockCount;
    await updateActivity(USER, task.id, { estimateMin: 40, priority: 3 });
    expect(mem.timerLockCount).toBe(beforeUpdate + 1);
  });

  it("clamps timer durationMs to 240 minutes for long task estimates across create, update, rotate, and restore", async () => {
    const tLong = await createActivity(USER, { title: "Marathon Build", estimateMin: 480, priority: 2 });
    expect(tLong.estimateMin).toBe(480);
    expect(mem.timer.durationMs).toBe(MAX_TIMER_DURATION_MS);

    await updateActivity(USER, tLong.id, { estimateMin: 360 });
    expect(mem.timer.durationMs).toBe(MAX_TIMER_DURATION_MS);

    const tShort = await createActivity(USER, { title: "Quick Check", estimateMin: 15, priority: 1 });
    await rotateQueue(USER);
    expect(mem.timer.activityId).toBe(tShort.id);
    expect(mem.timer.durationMs).toBe(15 * 60_000);

    await rotateQueue(USER);
    expect(mem.timer.activityId).toBe(tLong.id);
    expect(mem.timer.durationMs).toBe(MAX_TIMER_DURATION_MS);

    await deleteActivity(USER, tLong.id);
    await restoreActivity(USER, tLong.id);
    expect(mem.timer.durationMs).toBe(MAX_TIMER_DURATION_MS);
  });

  it("restoreActivity preserves subtasks on non-archived items and inserts archived items by priority/deadline", async () => {
    const lowTask = await createActivity(USER, {
      title: "Low Priority",
      estimateMin: 20,
      priority: 1,
      subtasks: [{ title: "Checklist item" }],
    });
    expect(lowTask.subtasks).toHaveLength(1);

    // Calling restore on a non-archived item still returns its subtasks
    const alreadyActive = await restoreActivity(USER, lowTask.id);
    expect(alreadyActive.subtasks).toHaveLength(1);
    expect(alreadyActive.subtasks[0].title).toBe("Checklist item");

    // Archive a high-priority urgent task, then restore -> should jump ahead of Low Priority
    const urgentTask = await createActivity(USER, {
      title: "Urgent Launch",
      estimateMin: 30,
      priority: 3,
      deadline: "2026-12-20T12:00:00.000Z",
    });
    await deleteActivity(USER, urgentTask.id);
    expect(mem.timer.activityId).toBe(lowTask.id);

    await restoreActivity(USER, urgentTask.id);
    const active = await listActivities(USER);
    expect(active.map((a) => a.id)).toEqual([urgentTask.id, lowTask.id]);
    expect(mem.timer.activityId).toBe(urgentTask.id);
    expect(mem.timer.durationMs).toBe(30 * 60_000);
  });

  it("advances habit deadlines across completions and syncs so habits do not go permanently overdue", async () => {
    const habit = await createActivity(USER, {
      title: "Daily Vitamins",
      estimateMin: 5,
      priority: 2,
      recurrence: "DAILY",
      deadline: "2026-12-16T23:59:00.000Z",
    });

    const dec16Ms = new Date("2026-12-16T10:00:00.000Z").getTime();
    await completeCurrentActivity(USER, dec16Ms);

    const afterComplete = mem.activities.find((a) => a.id === habit.id)!;
    expect(afterComplete.habitNextDueDay).toBe("2026-12-17");
    expect(afterComplete.deadline?.toISOString()).toBe("2026-12-17T23:59:00.000Z");

    // Syncing 3 days later on Dec 20 advances the missed deadline cleanly to Dec 20
    const dec20Ms = new Date("2026-12-20T09:00:00.000Z").getTime();
    await syncRecurringActivities(USER, dec20Ms);
    const afterSync = mem.activities.find((a) => a.id === habit.id)!;
    expect(afterSync.status).toBe("QUEUED");
    expect(afterSync.deadline?.toISOString()).toBe("2026-12-20T23:59:00.000Z");
  });

  it("automatically rotates renamed isBreak breaks back after completion while keeping user-named tasks at the front", async () => {
    const work = await createActivity(USER, { title: "Ship Core API", estimateMin: 45, priority: 2 });
    const restBreak = await createActivity(USER, {
      title: "Restorative Break",
      category: "Recovery",
      type: "RESTORATIVE",
      estimateMin: 5,
      priority: 1,
      isBreak: true,
    });
    expect(restBreak.isBreak).toBe(true);

    // Renaming a break or changing its category preserves isBreak: true
    const renamedBreak = await updateActivity(USER, restBreak.id, {
      title: "Tea & Stretch",
      category: "Wellness",
    });
    expect(renamedBreak.isBreak).toBe(true);

    // Simulate takeRestorativeBreak putting the break at index 0 and starting timer
    await reorderQueuedActivity(USER, restBreak.id, 0);
    const startMs = new Date("2026-12-18T10:00:00.000Z").getTime();
    await startTimer(USER, restBreak.id, 5 * 60_000, startMs);

    await completeTimerSession(USER, startMs + 5 * 60_000);

    const queuedIds = (await listActivities(USER))
      .filter((a) => a.status === "QUEUED")
      .map((a) => a.id);
    expect(queuedIds).toEqual([work.id, restBreak.id]);
    expect(mem.timer.activityId).toBe(work.id);
    expect(mem.timer.durationMs).toBe(45 * 60_000);

    // A regular user task that happens to have the same title & category (isBreak: false) stays put
    const userNamedTask = await createActivity(USER, {
      title: "Restorative Break",
      category: "Recovery",
      type: "RESTORATIVE",
      estimateMin: 15,
      priority: 2,
    });
    expect(userNamedTask.isBreak).toBe(false);
    await reorderQueuedActivity(USER, userNamedTask.id, 0);
    await startTimer(USER, userNamedTask.id, 15 * 60_000, startMs + 30 * 60_000);
    await completeTimerSession(USER, startMs + 45 * 60_000);

    const queuedAfterUserTask = (await listActivities(USER))
      .filter((a) => a.status === "QUEUED")
      .map((a) => a.id);
    expect(queuedAfterUserTask[0]).toBe(userNamedTask.id);
  });

  it("caches Intl.DateTimeFormat instances per timezone in isoDateInTimeZone", () => {
    const OriginalDtf = Intl.DateTimeFormat;
    const spy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(
      ((locale?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) =>
        new OriginalDtf(locale, options)) as typeof Intl.DateTimeFormat
    );
    try {
      const sample = new Date("2026-12-17T12:00:00.000Z");
      const first = isoDateInTimeZone(sample, "Europe/Berlin");
      const callsAfterFirst = spy.mock.calls.length;

      for (let i = 0; i < 10; i++) {
        expect(isoDateInTimeZone(sample, "Europe/Berlin")).toBe(first);
      }

      // Subsequent calls for the same timezone must reuse the cached formatter
      expect(spy.mock.calls.length).toBe(callsAfterFirst);
    } finally {
      spy.mockRestore();
    }
  });

  it("reuses the locked profile without extra profile.findUnique calls across pause and completeTimerSession", async () => {
    const task = await createActivity(USER, { title: "No Extra Lookups", estimateMin: 25 });
    const baseMs = new Date("2026-12-18T10:00:00.000Z").getTime();

    mem.profileFindCount = 0;
    await startTimer(USER, task.id, 25 * 60_000, baseMs);
    await pauseTimer(USER, baseMs + 5 * 60_000);
    await startTimer(USER, task.id, undefined, baseMs + 6 * 60_000);
    await completeTimerSession(USER, baseMs + 26 * 60_000);

    expect(mem.profileFindCount).toBe(0);
    expect(mem.sessions).toHaveLength(1);
    expect(mem.sessions[0].durationMs).toBe(25 * 60_000);
  });
});
