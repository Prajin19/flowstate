import type { ActivityType } from "@prisma/client";
import { NotFoundError, ValidationError } from "@/lib/errors";
import {
  advanceHabitDeadline,
  effectiveHabitStreak,
  isHabitDueForRequeue,
  recordHabitCompletion,
} from "@/lib/habits";
import { prisma } from "@/lib/prisma";
import { estimateToTimerMs } from "@/lib/timer-bounds";
import { isoDateInTimeZone, normalizeTimeZone } from "@/lib/timezone";
import { syncAchievementUnlocksInTx } from "@/services/achievement-service";
import * as queueEngine from "@/services/queue-engine";
import * as rewards from "@/services/rewards";
import { toActivityDTO } from "@/services/activity-service";
import {
  DEFAULT_DURATION_MS,
  bumpWorkspaceVersion,
  commitElapsedTimerSession,
  keepActiveTimerAtFront,
  lockTimerSingletons,
  persistQueuePositions,
  syncTimerToFrontActivity,
} from "@/services/session-helper";
import type { ActivityDTO } from "@/types/flowstate";

type TxClient = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

async function loadOrderedActivities(tx: TxClient, userId: string) {
  return tx.activity.findMany({
    where: { userId, archivedAt: null },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    include: {
      subtasks: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] },
    },
  });
}

async function loadLastWorkedContext(tx: TxClient, userId: string): Promise<{
  lastWorkedMap: Map<string, number | null>;
  lastSessionType: ActivityType | null;
}> {
  const lastWorkedMap = new Map<string, number | null>();

  const [grouped, latest] = await Promise.all([
    tx.session.groupBy({
      by: ["activityId"],
      where: { userId },
      _max: { endedAt: true, startedAt: true },
    }),
    tx.session.findFirst({
      where: { userId },
      orderBy: { startedAt: "desc" },
      select: { activity: { select: { type: true } } },
    }),
  ]);

  for (const row of grouped) {
    const ts = row._max.endedAt ?? row._max.startedAt;
    lastWorkedMap.set(row.activityId, ts ? ts.getTime() : null);
  }

  return {
    lastWorkedMap,
    lastSessionType: latest?.activity?.type ?? null,
  };
}

function assertQueueTarget(
  items: Array<{ id: string; status: string }>,
  id: string,
  expectedStatus: "QUEUED" | "PAUSED",
  actionLabel: string
) {
  const target = items.find((item) => item.id === id);
  if (!target) {
    throw new NotFoundError(`Activity ${id} not found`);
  }
  if (target.status !== expectedStatus) {
    throw new ValidationError(
      `Cannot ${actionLabel} activity with status ${target.status}`
    );
  }
}

export async function rotateQueue(userId: string): Promise<ActivityDTO[]> {
  const rows = await prisma.$transaction(async (tx) => {
    const now = Date.now();
    const { timer, profile } = await lockTimerSingletons(tx, userId);
    const items = await loadOrderedActivities(tx, userId);
    const prevCur = queueEngine.current(items);
    if (!prevCur) return items;

    const updated = queueEngine.rotate(items);
    const nextCur = queueEngine.current(updated);

    await persistQueuePositions(tx, items, updated);

    if (nextCur && nextCur.id !== prevCur.id) {
      await tx.activity.update({
        where: { id: prevCur.id },
        data: { rotateCount: { increment: 1 } },
      });
      if (timer.activityId) {
        await commitElapsedTimerSession(tx, timer, now, { profile });
      }
      await tx.timerState.update({
        where: { userId },
        data: {
          activityId: nextCur.id,
          status: "IDLE",
          startedAt: null,
          accumulated: 0,
          committedMs: 0,
          activeSessionId: null,
          durationMs: estimateToTimerMs(nextCur.estimateMin),
        },
      });
    }

    await bumpWorkspaceVersion(tx, userId);
    return loadOrderedActivities(tx, userId);
  });

  return rows.map(toActivityDTO);
}

/**
 * Smart rotate: commits active timer elapsed time, moves the current activity back,
 * and promotes the next task by deadline -> priority -> time since last worked on,
 * balanced across energy types.
 */
export async function smartRotateQueue(userId: string): Promise<ActivityDTO[]> {
  const rows = await prisma.$transaction(async (tx) => {
    const now = Date.now();
    const { timer, profile } = await lockTimerSingletons(tx, userId);
    const items = await loadOrderedActivities(tx, userId);
    const prevCur = queueEngine.current(items);
    if (!prevCur) return items;

    if (timer.activityId) {
      await commitElapsedTimerSession(tx, timer, now, { profile });
    }

    const { lastWorkedMap } = await loadLastWorkedContext(tx, userId);
    // Outgoing task was just on stage, so update its recency timestamp before ranking.
    lastWorkedMap.set(prevCur.id, now);

    const updated = queueEngine.smartRotate(items, {
      nowMs: now,
      lastType: prevCur.type,
      lastWorkedMap,
    });
    const nextCur = queueEngine.current(updated);

    await persistQueuePositions(tx, items, updated);

    if (nextCur && nextCur.id !== prevCur.id) {
      await tx.activity.update({
        where: { id: prevCur.id },
        data: { rotateCount: { increment: 1 } },
      });
      await tx.timerState.update({
        where: { userId },
        data: {
          activityId: nextCur.id,
          status: "IDLE",
          startedAt: null,
          accumulated: 0,
          committedMs: 0,
          activeSessionId: null,
          durationMs: estimateToTimerMs(nextCur.estimateMin),
        },
      });
    }

    await bumpWorkspaceVersion(tx, userId);
    return loadOrderedActivities(tx, userId);
  });

  return rows.map(toActivityDTO);
}

/**
 * Orders the entire active queue using deadline -> priority -> idle time
 * while interleaving activity types to balance energy.
 */
export async function prioritizeQueue(userId: string): Promise<ActivityDTO[]> {
  const rows = await prisma.$transaction(async (tx) => {
    const now = Date.now();
    const { timer, profile } = await lockTimerSingletons(tx, userId);
    const items = await loadOrderedActivities(tx, userId);
    const prevCur = queueEngine.current(items);
    if (!prevCur) return items;

    const { lastWorkedMap, lastSessionType } = await loadLastWorkedContext(tx, userId);
    const updated = queueEngine.prioritize(items, {
      nowMs: now,
      lastType: lastSessionType,
      lastWorkedMap,
    });

    await persistQueuePositions(tx, items, updated);

    const nextCur = queueEngine.current(updated);
    if (nextCur && timer.activityId !== nextCur.id) {
      await syncTimerToFrontActivity(tx, timer, nextCur, now, profile);
    }

    await bumpWorkspaceVersion(tx, userId);
    return loadOrderedActivities(tx, userId);
  });

  return rows.map(toActivityDTO);
}

export async function completeCurrentActivity(
  userId: string,
  nowMs: number = Date.now()
): Promise<ActivityDTO[]> {
  const { rows, todayStr } = await prisma.$transaction(async (tx) => {
    const now = nowMs;
    const { timer, profile } = await lockTimerSingletons(tx, userId);
    const todayStr = isoDateInTimeZone(new Date(now), normalizeTimeZone(profile.timezone));
    const items = await loadOrderedActivities(tx, userId);
    const cur = queueEngine.current(items);
    if (!cur) return { rows: items, todayStr };

    const committed = timer.activityId
      ? await commitElapsedTimerSession(tx, timer, now, { profile })
      : null;

    const completionXp = rewards.xpForCompletion(cur.priority);
    const updatedProfile =
      completionXp > 0
        ? await tx.profile.update({
            where: { userId },
            data: { xp: { increment: completionXp } },
          })
        : {
            ...profile,
            xp: profile.xp + (committed?.xpEarned ?? 0),
          };

    const updated = queueEngine.complete(items);
    await persistQueuePositions(tx, items, updated);

    if (cur.recurrence !== "NONE") {
      const habitData = recordHabitCompletion({
        currentStreak: cur.habitStreak,
        lastCompletedDay: cur.habitLastCompletedDay,
        recurrence: cur.recurrence,
        recurrenceDays: cur.recurrenceDays,
        todayStr,
      });
      const nextDeadline = advanceHabitDeadline(
        cur.deadline,
        habitData.habitNextDueDay,
        profile.timezone
      );
      await tx.activity.update({
        where: { id: cur.id },
        data: {
          ...habitData,
          deadline: nextDeadline,
        },
      });
    }

    const nextCur = queueEngine.current(updated);
    await tx.timerState.update({
      where: { userId },
      data: {
        activityId: nextCur?.id ?? null,
        status: "IDLE",
        startedAt: null,
        accumulated: 0,
        committedMs: 0,
        activeSessionId: null,
        durationMs: nextCur ? estimateToTimerMs(nextCur.estimateMin) : DEFAULT_DURATION_MS,
      },
    });

    await syncAchievementUnlocksInTx(tx, userId, now, updatedProfile);
    await bumpWorkspaceVersion(tx, userId);

    return { rows: await loadOrderedActivities(tx, userId), todayStr };
  });

  return rows.map((row) => toActivityDTO(row, effectiveHabitStreak(row, todayStr)));
}

/**
 * Re-queues any completed recurring activities whose next scheduled calendar day has arrived
 * in the user's configured timezone, updating broken streaks cleanly.
 */
export async function syncRecurringActivities(
  userId: string,
  nowMs: number = Date.now()
): Promise<ActivityDTO[]> {
  const { rows, todayStr } = await prisma.$transaction(async (tx) => {
    const { timer, profile } = await lockTimerSingletons(tx, userId);
    const todayStr = isoDateInTimeZone(new Date(nowMs), normalizeTimeZone(profile.timezone));
    const items = await loadOrderedActivities(tx, userId);

    const dueItems = items.filter((item) => isHabitDueForRequeue(item, todayStr));
    if (dueItems.length === 0) {
      return { rows: items, todayStr };
    }

    let nextQueue = items.map((item) => ({ ...item }));
    const updates: Promise<unknown>[] = [];

    for (const due of dueItems) {
      const nextStreak = effectiveHabitStreak(due, todayStr);
      const nextDeadline = advanceHabitDeadline(due.deadline, todayStr, profile.timezone);
      const withoutDue = nextQueue.filter((item) => item.id !== due.id);
      nextQueue = queueEngine.add(withoutDue, {
        ...due,
        deadline: nextDeadline,
        status: "QUEUED",
        habitStreak: nextStreak,
        habitNextDueDay: null,
      });
      updates.push(
        tx.activity.update({
          where: { id: due.id },
          data: {
            status: "QUEUED",
            habitStreak: nextStreak,
            habitNextDueDay: null,
            deadline: nextDeadline,
          },
        })
      );
    }

    nextQueue = keepActiveTimerAtFront(timer, nextQueue);
    await Promise.all(updates);
    await persistQueuePositions(tx, items, nextQueue);

    const nextCur = queueEngine.current(nextQueue);
    if (nextCur && timer.activityId !== nextCur.id) {
      await syncTimerToFrontActivity(tx, timer, nextCur, nowMs, profile);
    }

    await bumpWorkspaceVersion(tx, userId);
    return { rows: await loadOrderedActivities(tx, userId), todayStr };
  });

  return rows.map((row) => toActivityDTO(row, effectiveHabitStreak(row, todayStr)));
}

export async function pauseQueuedActivity(userId: string, id: string): Promise<ActivityDTO[]> {
  const rows = await prisma.$transaction(async (tx) => {
    const now = Date.now();
    const { timer, profile } = await lockTimerSingletons(tx, userId);
    const items = await loadOrderedActivities(tx, userId);
    assertQueueTarget(items, id, "QUEUED", "pause");

    const updated = queueEngine.pause(items, id);
    await persistQueuePositions(tx, items, updated);

    if (timer.activityId === id) {
      await commitElapsedTimerSession(tx, timer, now, { profile });
      const nextCur = queueEngine.current(updated);
      await tx.timerState.update({
        where: { userId },
        data: {
          activityId: nextCur?.id ?? null,
          status: "IDLE",
          startedAt: null,
          accumulated: 0,
          committedMs: 0,
          activeSessionId: null,
          durationMs: nextCur ? estimateToTimerMs(nextCur.estimateMin) : DEFAULT_DURATION_MS,
        },
      });
    }

    await bumpWorkspaceVersion(tx, userId);
    return loadOrderedActivities(tx, userId);
  });

  return rows.map(toActivityDTO);
}

export async function resumePausedActivity(userId: string, id: string): Promise<ActivityDTO[]> {
  const rows = await prisma.$transaction(async (tx) => {
    const now = Date.now();
    const { timer, profile } = await lockTimerSingletons(tx, userId);
    const items = await loadOrderedActivities(tx, userId);
    assertQueueTarget(items, id, "PAUSED", "resume");

    const updated = keepActiveTimerAtFront(timer, queueEngine.resume(items, id));
    await persistQueuePositions(tx, items, updated);

    const nextCur = queueEngine.current(updated);
    if (nextCur && timer.activityId !== nextCur.id) {
      await syncTimerToFrontActivity(tx, timer, nextCur, now, profile);
    }

    await bumpWorkspaceVersion(tx, userId);
    return loadOrderedActivities(tx, userId);
  });

  return rows.map(toActivityDTO);
}

export async function reorderQueuedActivity(
  userId: string,
  id: string,
  newIndex: number
): Promise<ActivityDTO[]> {
  const rows = await prisma.$transaction(async (tx) => {
    const now = Date.now();
    const { timer, profile } = await lockTimerSingletons(tx, userId);
    const items = await loadOrderedActivities(tx, userId);
    assertQueueTarget(items, id, "QUEUED", "reorder");

    const updated = queueEngine.reorder(items, id, newIndex);
    await persistQueuePositions(tx, items, updated);

    const nextCur = queueEngine.current(updated);
    if (nextCur && timer.activityId !== nextCur.id) {
      await syncTimerToFrontActivity(tx, timer, nextCur, now, profile);
    }

    await bumpWorkspaceVersion(tx, userId);
    return loadOrderedActivities(tx, userId);
  });

  return rows.map(toActivityDTO);
}
