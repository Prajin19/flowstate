import type {
  Prisma,
  Profile as DbProfile,
  TimerState as DbTimerState,
} from "@prisma/client";
import {
  DEFAULT_TIMER_DURATION_MS,
  estimateToTimerMs,
} from "@/lib/timer-bounds";
import { isoDateInTimeZone, normalizeTimeZone } from "@/lib/timezone";
import {
  syncAchievementUnlocksInTx,
  type ProfileUnlockContext,
} from "@/services/achievement-service";
import * as queueEngine from "@/services/queue-engine";
import * as timerEngine from "@/services/timer";
import * as rewards from "@/services/rewards";
import type { TimerSnapshotDTO } from "@/types/flowstate";

export const DEFAULT_DURATION_MS = DEFAULT_TIMER_DURATION_MS;

export const DEFAULT_PROFILE_SNAPSHOT = {
  xp: 0,
  dailyGoal: 60,
  timezone: "UTC",
} as const;

export function toEngineTimer(row: DbTimerState): timerEngine.TimerState {
  return {
    status: row.status,
    durationMs: row.durationMs,
    startedAt: row.startedAt ? row.startedAt.getTime() : null,
    accumulatedMs: row.accumulated,
  };
}

export function toTimerDTO(row: DbTimerState): TimerSnapshotDTO {
  return {
    activityId: row.activityId,
    status: row.status,
    durationMs: row.durationMs,
    startedAt: row.startedAt ? row.startedAt.getTime() : null,
    accumulatedMs: row.accumulated,
  };
}

/**
 * Resolves a read-only timer snapshot without mutating the database on GET requests.
 */
export function resolveReadOnlyTimerDTO(
  row: DbTimerState | null,
  currentActivity?: { id: string; estimateMin: number } | null
): TimerSnapshotDTO {
  if (!row) {
    return {
      activityId: currentActivity?.id ?? null,
      status: "IDLE",
      durationMs: estimateToTimerMs(currentActivity?.estimateMin),
      startedAt: null,
      accumulatedMs: 0,
    };
  }

  if (!row.activityId && currentActivity) {
    return {
      ...toTimerDTO(row),
      activityId: currentActivity.id,
      durationMs: estimateToTimerMs(currentActivity.estimateMin),
    };
  }

  return toTimerDTO(row);
}

export async function ensureSingletons(tx: Prisma.TransactionClient, userId: string) {
  const [timer, profile] = await Promise.all([
    tx.timerState.upsert({
      where: { userId },
      update: {},
      create: {
        userId,
        status: "IDLE",
        durationMs: DEFAULT_DURATION_MS,
        accumulated: 0,
        committedMs: 0,
        activeSessionId: null,
      },
    }),
    tx.profile.upsert({
      where: { userId },
      update: {},
      create: { userId, xp: 0, dailyGoal: 60 },
    }),
  ]);
  return { timer, profile };
}

/**
 * Acquires a row-level PostgreSQL FOR UPDATE lock on this person's TimerState before
 * reading it, so their concurrent timer/queue transactions serialize safely without blocking others.
 */
export async function lockTimerSingletons(tx: Prisma.TransactionClient, userId: string) {
  const { profile } = await ensureSingletons(tx, userId);
  await tx.$queryRaw`SELECT "userId" FROM "TimerState" WHERE "userId" = ${userId} FOR UPDATE`;
  const timer = await tx.timerState.findUniqueOrThrow({ where: { userId } });
  return { timer, profile };
}

export interface TimerSegmentBounds {
  startedAt: Date;
  endedAt: Date;
  durationMs: number;
  totalCommittedMs: number;
  xpEarned: number;
}

export function computeActiveSegment(
  timerRow: Pick<
    DbTimerState,
    "status" | "durationMs" | "startedAt" | "accumulated" | "committedMs"
  >,
  nowMs: number
): TimerSegmentBounds | null {
  const totalElapsedMs = timerEngine.elapsedMs(toEngineTimer(timerRow as DbTimerState), nowMs);
  const uncommittedMs = Math.max(0, totalElapsedMs - timerRow.committedMs);
  if (uncommittedMs < 1000) return null;

  let startMs: number;
  let endMs: number;

  if (timerRow.status === "RUNNING" && timerRow.startedAt) {
    // Anchor to the real start time of the active run and cap end time at startedAt + remaining
    // so late completions (e.g. closing the tab overnight) end when work actually finished.
    startMs = timerRow.startedAt.getTime();
    const remainingBudgetMs = Math.max(0, timerRow.durationMs - timerRow.accumulated);
    endMs = Math.min(nowMs, startMs + remainingBudgetMs);
  } else {
    endMs = nowMs;
    startMs = nowMs - uncommittedMs;
  }

  const durationMs = Math.max(0, endMs - startMs);
  if (durationMs < 1000) return null;

  const totalCommittedMs = timerRow.committedMs + durationMs;
  const xpEarned = Math.max(
    0,
    rewards.xpForSession(totalCommittedMs) - rewards.xpForSession(timerRow.committedMs)
  );

  return {
    startedAt: new Date(startMs),
    endedAt: new Date(endMs),
    durationMs,
    totalCommittedMs,
    xpEarned,
  };
}

export const MAX_SAME_SESSION_PAUSE_GAP_MS = 60 * 60_000;

/**
 * Determines whether a resumed focus run belongs to the same Session row as its prior paused segment:
 * requires remaining on the same local calendar day and within a 60-minute pause gap.
 */
export function canContinueBlockSession(params: {
  previousStart: Date;
  previousEnd: Date | null;
  resumedAtMs: number;
  timeZone?: string | null;
}): boolean {
  const prevAnchor = params.previousEnd ?? params.previousStart;
  if (params.resumedAtMs - prevAnchor.getTime() > MAX_SAME_SESSION_PAUSE_GAP_MS) {
    return false;
  }
  const safeTz = normalizeTimeZone(params.timeZone);
  return (
    isoDateInTimeZone(prevAnchor, safeTz) ===
    isoDateInTimeZone(new Date(params.resumedAtMs), safeTz)
  );
}

/**
 * Atomically claims the observed timer state (resetting to IDLE or transitioning to PAUSED),
 * then creates or updates the block's single Session row alongside Activity.totalMs and Profile.xp.
 */
export async function commitElapsedTimerSession(
  tx: Prisma.TransactionClient,
  timerRow: DbTimerState,
  nowMs: number,
  options: {
    mode?: "reset" | "pause";
    nextAccumulatedMs?: number;
    profile?: ProfileUnlockContext;
  } = {}
): Promise<{
  sessionId: string;
  durationMs: number;
  blockDurationMs: number;
  xpEarned: number;
  startedAt: Date;
  endedAt: Date;
} | null> {
  if (!timerRow.activityId) return null;
  const { userId } = timerRow;

  const existingSessionId =
    (timerRow as { activeSessionId?: string | null }).activeSessionId ?? null;
  const mode = options.mode ?? "reset";
  const segment = computeActiveSegment(timerRow, nowMs);

  const activity = await tx.activity.findUnique({
    where: { id: timerRow.activityId, userId },
    select: { id: true },
  });
  if (!activity) return null;

  if (!segment) {
    // If the user already paused during this block (<1s left since last resume), still finalize
    // and return the existing block Session when resetting/completing.
    if (mode !== "reset" || !existingSessionId) {
      return null;
    }
    const casWhere = {
      userId,
      status: timerRow.status,
      activityId: timerRow.activityId,
      startedAt: timerRow.startedAt,
      accumulated: timerRow.accumulated,
      committedMs: timerRow.committedMs,
    };
    const claimed = await tx.timerState.updateMany({
      where: casWhere,
      data: {
        status: "IDLE",
        startedAt: null,
        accumulated: 0,
        committedMs: 0,
        activeSessionId: null,
      },
    });
    if (claimed.count === 0) {
      return null;
    }
    const existingSession = await tx.session.findUnique({
      where: { id: existingSessionId, userId },
    });
    const profile =
      options.profile ?? (await tx.profile.findUnique({ where: { userId } }));
    if (
      !existingSession ||
      existingSession.activityId !== activity.id ||
      !canContinueBlockSession({
        previousStart: existingSession.startedAt,
        previousEnd: existingSession.endedAt,
        resumedAtMs: nowMs,
        timeZone: profile?.timezone,
      })
    ) {
      return null;
    }
    return {
      sessionId: existingSession.id,
      durationMs: 0,
      blockDurationMs: existingSession.durationMs,
      xpEarned: 0,
      startedAt: existingSession.startedAt,
      endedAt: existingSession.endedAt ?? existingSession.startedAt,
    };
  }

  const nextData =
    mode === "pause"
      ? {
        status: "PAUSED" as const,
        startedAt: null,
        accumulated: options.nextAccumulatedMs ?? segment.totalCommittedMs,
        committedMs: segment.totalCommittedMs,
        activeSessionId: existingSessionId,
      }
      : {
        status: "IDLE" as const,
        startedAt: null,
        accumulated: 0,
        committedMs: 0,
        activeSessionId: null,
      };

  // Atomic compare-and-swap guard: only the transaction that transitions this exact
  // running/paused timer snapshot may persist the session and award XP.
  const claimed = await tx.timerState.updateMany({
    where: {
      userId,
      status: timerRow.status,
      activityId: timerRow.activityId,
      startedAt: timerRow.startedAt,
      accumulated: timerRow.accumulated,
      committedMs: timerRow.committedMs,
    },
    data: nextData,
  });

  if (claimed.count === 0) {
    return null;
  }

  let sessionRow: { id: string; startedAt: Date; endedAt: Date | null; durationMs: number };
  const existingSession = existingSessionId
    ? await tx.session.findUnique({ where: { id: existingSessionId, userId } })
    : null;
  const profile: ProfileUnlockContext | null =
    options.profile ??
    (existingSession
      ? await tx.profile.findUnique({ where: { userId } })
      : null);

  const canConsolidate =
    existingSession !== null &&
    existingSession.activityId === activity.id &&
    canContinueBlockSession({
      previousStart: existingSession.startedAt,
      previousEnd: existingSession.endedAt,
      resumedAtMs: segment.startedAt.getTime(),
      timeZone: profile?.timezone,
    });

  if (canConsolidate) {
    sessionRow = await tx.session.update({
      where: { id: existingSession.id },
      data: {
        endedAt: segment.endedAt,
        durationMs: { increment: segment.durationMs },
      },
    });
  } else {
    sessionRow = await tx.session.create({
      data: {
        userId,
        activityId: activity.id,
        startedAt: segment.startedAt,
        endedAt: segment.endedAt,
        durationMs: segment.durationMs,
      },
    });
    if (mode === "pause") {
      await tx.timerState.update({
        where: { userId },
        data: { activeSessionId: sessionRow.id },
      });
    }
  }

  const [, updatedProfile] = await Promise.all([
    tx.activity.update({
      where: { id: activity.id },
      data: { totalMs: { increment: segment.durationMs } },
    }),
    segment.xpEarned > 0
      ? tx.profile.upsert({
        where: { userId },
        update: { xp: { increment: segment.xpEarned } },
        create: { userId, xp: segment.xpEarned, dailyGoal: 60 },
      })
      : Promise.resolve(profile as DbProfile | ProfileUnlockContext | null),
  ]);

  await syncAchievementUnlocksInTx(tx, userId, nowMs, updatedProfile ?? undefined);

  return {
    sessionId: sessionRow.id,
    durationMs: segment.durationMs,
    blockDurationMs: sessionRow.durationMs,
    xpEarned: segment.xpEarned,
    startedAt: sessionRow.startedAt,
    endedAt: sessionRow.endedAt ?? segment.endedAt,
  };
}

export async function persistQueuePositions(
  tx: Prisma.TransactionClient,
  existing: Array<{ id: string; status: string; position: number }>,
  updated: Array<{ id: string; status: "QUEUED" | "PAUSED" | "COMPLETED"; position: number }>
) {
  const prevMap = new Map(existing.map((i) => [i.id, i]));
  const updates = updated.filter((item) => {
    const prev = prevMap.get(item.id);
    return !prev || prev.status !== item.status || prev.position !== item.position;
  });

  await Promise.all(
    updates.map((item) =>
      tx.activity.update({
        where: { id: item.id },
        data: {
          status: item.status,
          position: item.position,
        },
      })
    )
  );
}

export async function bumpWorkspaceVersion(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  await tx.timerState.update({
    where: { userId },
    data: { version: { increment: 1 } },
  });
}

export function isTimerInProgress(
  timer: Pick<DbTimerState, "status" | "accumulated" | "committedMs" | "activeSessionId">
): boolean {
  return (
    timer.status !== "IDLE" ||
    timer.accumulated > 0 ||
    timer.committedMs > 0 ||
    timer.activeSessionId !== null
  );
}

/**
 * Keeps the active (running or paused) timer task pinned at queue index 0 during
 * automatic or side-effect queue updates so live focus blocks never end without warning.
 */
export function keepActiveTimerAtFront<T extends queueEngine.QueueItem>(
  timer: DbTimerState,
  queue: T[]
): T[] {
  if (!timer.activityId || !isTimerInProgress(timer)) {
    return queue;
  }
  const hasQueuedTarget = queue.some(
    (item) => item.id === timer.activityId && item.status === "QUEUED"
  );
  if (!hasQueuedTarget) {
    return queue;
  }
  const cur = queueEngine.current(queue);
  if (cur?.id === timer.activityId) {
    return queue;
  }
  return queueEngine.reorder(queue, timer.activityId, 0);
}

/**
 * Keeps the owner's TimerState aligned with the active front queued task.
 * If the front task changes while a timer holds elapsed focus time or is running,
 * commits that elapsed focus time to the previous task before switching to the new front task.
 */
export async function syncTimerToFrontActivity(
  tx: Prisma.TransactionClient,
  timer: DbTimerState,
  nextFront: { id: string; estimateMin: number } | null,
  nowMs: number = Date.now(),
  profile?: ProfileUnlockContext
): Promise<void> {
  const { userId } = timer;
  const nextId = nextFront?.id ?? null;
  if (timer.activityId === nextId) {
    return;
  }

  if (timer.activityId && isTimerInProgress(timer)) {
    await commitElapsedTimerSession(tx, timer, nowMs, { profile });
  }

  await tx.timerState.update({
    where: { userId },
    data: {
      activityId: nextId,
      status: "IDLE",
      startedAt: null,
      accumulated: 0,
      committedMs: 0,
      activeSessionId: null,
      durationMs: nextFront ? estimateToTimerMs(nextFront.estimateMin) : DEFAULT_DURATION_MS,
    },
  });
}
