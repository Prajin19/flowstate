import { NotFoundError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import {
  MAX_TIMER_DURATION_MS,
  MIN_TIMER_DURATION_MS,
  clampTimerMs,
  estimateToTimerMs,
} from "@/lib/timer-bounds";
import * as queueEngine from "@/services/queue-engine";
import * as timerEngine from "@/services/timer";
import {
  canContinueBlockSession,
  commitElapsedTimerSession,
  lockTimerSingletons,
  persistQueuePositions,
  resolveReadOnlyTimerDTO,
  toEngineTimer,
  toTimerDTO,
} from "@/services/session-helper";
import type { TimerSnapshotDTO } from "@/types/flowstate";

export { MIN_TIMER_DURATION_MS, MAX_TIMER_DURATION_MS };

export function clampTimerDurationMs(durationMs: number): number {
  if (typeof durationMs !== "number" || !Number.isFinite(durationMs)) {
    throw new ValidationError("Invalid timer duration");
  }
  return clampTimerMs(durationMs);
}

export async function getTimerSnapshot(userId: string): Promise<TimerSnapshotDTO> {
  const [existingTimer, queued] = await Promise.all([
    prisma.timerState.findUnique({ where: { userId } }),
    prisma.activity.findMany({
      where: { userId, status: "QUEUED", archivedAt: null },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      take: 1,
    }),
  ]);

  return resolveReadOnlyTimerDTO(existingTimer, queued[0] ?? null);
}

export async function startTimer(
  userId: string,
  activityId?: string,
  durationMs?: number,
  nowMs: number = Date.now()
): Promise<TimerSnapshotDTO> {
  const now = nowMs;
  const validatedDurationMs =
    durationMs !== undefined ? clampTimerDurationMs(durationMs) : undefined;

  const updated = await prisma.$transaction(async (tx) => {
    const { timer: lockedTimer, profile } = await lockTimerSingletons(tx, userId);
    let timer = lockedTimer;
    const queued = await tx.activity.findMany({
      where: { userId, status: "QUEUED", archivedAt: null },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });
    const cur = queueEngine.current(queued);

    const targetActivityId = activityId ?? timer.activityId ?? cur?.id ?? null;
    if (!targetActivityId) {
      throw new ValidationError("Cannot start timer: no queued activity available");
    }

    const targetRow = await tx.activity.findUnique({ where: { id: targetActivityId, userId } });
    if (!targetRow || targetRow.archivedAt !== null) {
      throw new NotFoundError(`Activity ${targetActivityId} not found`);
    }
    if (targetRow.status !== "QUEUED") {
      throw new ValidationError(
        `Cannot start timer for ${targetRow.status.toLowerCase()} activity ${targetRow.id}`
      );
    }

    const switchingActivity =
      timer.activityId !== null && targetActivityId !== timer.activityId;
    const defaultTargetDurationMs = estimateToTimerMs(targetRow.estimateMin);

    if (switchingActivity) {
      await commitElapsedTimerSession(tx, timer, now, { profile });
      timer = await tx.timerState.update({
        where: { userId },
        data: {
          activityId: targetActivityId,
          status: "IDLE",
          startedAt: null,
          accumulated: 0,
          committedMs: 0,
          activeSessionId: null,
          durationMs: validatedDurationMs ?? defaultTargetDurationMs,
        },
      });
    } else if (!timer.activityId) {
      timer = await tx.timerState.update({
        where: { userId },
        data: {
          activityId: targetActivityId,
          durationMs: validatedDurationMs ?? defaultTargetDurationMs,
        },
      });
    } else if (
      validatedDurationMs !== undefined &&
      timer.status === "IDLE" &&
      timer.accumulated === 0
    ) {
      timer = await tx.timerState.update({
        where: { userId },
        data: { durationMs: validatedDurationMs },
      });
    }

    let nextActiveSessionId = timer.activeSessionId;
    if (!switchingActivity && timer.status === "PAUSED" && timer.activeSessionId) {
      const priorSession = await tx.session.findUnique({
        where: { id: timer.activeSessionId, userId },
      });
      if (
        !priorSession ||
        priorSession.activityId !== timer.activityId ||
        !canContinueBlockSession({
          previousStart: priorSession.startedAt,
          previousEnd: priorSession.endedAt,
          resumedAtMs: now,
          timeZone: profile.timezone,
        })
      ) {
        nextActiveSessionId = null;
      }
    }

    const nextEngine = timerEngine.start(toEngineTimer(timer), now);
    return tx.timerState.update({
      where: { userId },
      data: {
        status: nextEngine.status,
        startedAt: nextEngine.startedAt ? new Date(nextEngine.startedAt) : null,
        accumulated: nextEngine.accumulatedMs,
        durationMs: nextEngine.durationMs,
        activityId: timer.activityId,
        activeSessionId: nextActiveSessionId,
        version: { increment: 1 },
      },
    });
  });

  return toTimerDTO(updated);
}

export async function pauseTimer(userId: string, nowMs: number = Date.now()): Promise<TimerSnapshotDTO> {
  const now = nowMs;
  const updated = await prisma.$transaction(async (tx) => {
    const { timer, profile } = await lockTimerSingletons(tx, userId);
    const nextEngine = timerEngine.pause(toEngineTimer(timer), now);
    const committed = await commitElapsedTimerSession(tx, timer, now, {
      mode: "pause",
      nextAccumulatedMs: nextEngine.accumulatedMs,
      profile,
    });

    if (committed) {
      return tx.timerState.update({
        where: { userId },
        data: { version: { increment: 1 } },
      });
    }

    return tx.timerState.update({
      where: { userId },
      data: {
        status: nextEngine.status,
        startedAt: null,
        accumulated: nextEngine.accumulatedMs,
        version: { increment: 1 },
      },
    });
  });

  return toTimerDTO(updated);
}

export async function resetTimer(userId: string): Promise<TimerSnapshotDTO> {
  const updated = await prisma.$transaction(async (tx) => {
    const { timer } = await lockTimerSingletons(tx, userId);
    const nextEngine = timerEngine.reset(toEngineTimer(timer));
    return tx.timerState.update({
      where: { userId },
      data: {
        status: nextEngine.status,
        startedAt: null,
        accumulated: nextEngine.accumulatedMs,
        committedMs: 0,
        activeSessionId: null,
        version: { increment: 1 },
      },
    });
  });

  return toTimerDTO(updated);
}

export async function setTimerDuration(userId: string, durationMs: number): Promise<TimerSnapshotDTO> {
  const clamped = clampTimerDurationMs(durationMs);
  const updated = await prisma.$transaction(async (tx) => {
    const { timer } = await lockTimerSingletons(tx, userId);
    let activityId = timer.activityId;
    if (!activityId) {
      const queued = await tx.activity.findMany({
        where: { userId, status: "QUEUED", archivedAt: null },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        take: 1,
      });
      activityId = queued[0]?.id ?? null;
    }
    return tx.timerState.update({
      where: { userId },
      data: {
        activityId,
        durationMs: clamped,
        status: "IDLE",
        startedAt: null,
        accumulated: 0,
        committedMs: 0,
        activeSessionId: null,
        version: { increment: 1 },
      },
    });
  });

  return toTimerDTO(updated);
}

export async function completeTimerSession(userId: string, nowMs: number = Date.now()): Promise<{
  sessionId: string | null;
  timer: TimerSnapshotDTO;
  committedMs: number;
  blockDurationMs: number;
  xpEarned: number;
  completed: boolean;
}> {
  const now = nowMs;
  const result = await prisma.$transaction(async (tx) => {
    const { timer, profile } = await lockTimerSingletons(tx, userId);
    const committed = await commitElapsedTimerSession(tx, timer, now, { profile });

    if (committed) {
      // Auto-rotate finished recovery breaks away from the front so work resumes automatically
      if (timer.activityId) {
        const queued = await tx.activity.findMany({
          where: { userId, status: "QUEUED", archivedAt: null },
          orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        });
        const front = queueEngine.current(queued);
        if (
          front &&
          front.id === timer.activityId &&
          front.isBreak &&
          queued.length > 1
        ) {
          const allActive = await tx.activity.findMany({
            where: { userId, archivedAt: null },
            orderBy: [{ position: "asc" }, { createdAt: "asc" }],
          });
          const rotated = queueEngine.rotate(allActive);
          await persistQueuePositions(tx, allActive, rotated);
          const nextCur = queueEngine.current(rotated);
          if (nextCur && nextCur.id !== front.id) {
            await tx.timerState.update({
              where: { userId },
              data: {
                activityId: nextCur.id,
                durationMs: estimateToTimerMs(nextCur.estimateMin),
              },
            });
          }
        }
      }

      const resetRow = await tx.timerState.update({
        where: { userId },
        data: { version: { increment: 1 } },
      });
      return {
        sessionId: committed.sessionId,
        timer: toTimerDTO(resetRow),
        committedMs: committed.durationMs,
        blockDurationMs: committed.blockDurationMs,
        xpEarned: committed.xpEarned,
        completed: true,
      };
    }

    const latestTimer = await tx.timerState.findUniqueOrThrow({ where: { userId } });
    const alreadyClaimedByPeer =
      latestTimer.status !== timer.status ||
      latestTimer.startedAt?.getTime() !== timer.startedAt?.getTime() ||
      latestTimer.accumulated !== timer.accumulated ||
      latestTimer.committedMs !== timer.committedMs;

    if (alreadyClaimedByPeer || (latestTimer.status === "IDLE" && latestTimer.accumulated === 0 && !latestTimer.activeSessionId)) {
      return {
        sessionId: null,
        timer: toTimerDTO(latestTimer),
        committedMs: 0,
        blockDurationMs: 0,
        xpEarned: 0,
        completed: false,
      };
    }

    const nextEngine = timerEngine.reset(toEngineTimer(latestTimer));
    const claimedReset = await tx.timerState.updateMany({
      where: {
        userId,
        status: latestTimer.status,
        startedAt: latestTimer.startedAt,
        accumulated: latestTimer.accumulated,
        committedMs: latestTimer.committedMs,
      },
      data: {
        status: nextEngine.status,
        startedAt: null,
        accumulated: 0,
        committedMs: 0,
        activeSessionId: null,
        version: { increment: 1 },
      },
    });
    const resetRow = await tx.timerState.findUniqueOrThrow({ where: { userId } });

    return {
      sessionId: null,
      timer: toTimerDTO(resetRow),
      committedMs: 0,
      blockDurationMs: 0,
      xpEarned: 0,
      completed: claimedReset.count > 0,
    };
  });

  return result;
}
