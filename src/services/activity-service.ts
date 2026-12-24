import type { Activity, ActivityType, RecurrenceRule, Subtask } from "@prisma/client";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { normalizeRecurrence } from "@/lib/habits";
import { MAX_ACTIVE_ACTIVITIES, MAX_SUBTASKS } from "@/lib/limits";
import type { SubtaskChangesPayload } from "@/lib/subtask-diff";
import { prisma } from "@/lib/prisma";
import { estimateToTimerMs } from "@/lib/timer-bounds";
import * as queueEngine from "@/services/queue-engine";
import {
  predictActivityType,
  submitClassificationFeedback,
} from "@/services/ml-classifier-service";
import {
  DEFAULT_DURATION_MS,
  bumpWorkspaceVersion,
  commitElapsedTimerSession,
  keepActiveTimerAtFront,
  lockTimerSingletons,
  persistQueuePositions,
  syncTimerToFrontActivity,
} from "@/services/session-helper";
import type { ActivityDTO, SubtaskDTO } from "@/types/flowstate";

const VALID_TYPES: ActivityType[] = [
  "PRODUCTIVE",
  "RESTORATIVE",
  "ENTERTAINMENT",
  "ESSENTIAL",
];

export interface SubtaskInput {
  id?: string;
  title: string;
  completed?: boolean;
}

export interface CreateActivityInput {
  title: string;
  category?: string;
  type?: ActivityType;
  predictedType?: ActivityType;
  predictionConfidence?: number;
  priority?: number;
  estimateMin?: number;
  deadline?: string | null;
  recurrence?: RecurrenceRule;
  recurrenceDays?: number[];
  isBreak?: boolean;
  subtasks?: SubtaskInput[];
  subtaskChanges?: SubtaskChangesPayload;
}

export interface UpdateActivityInput {
  title?: string;
  category?: string;
  type?: ActivityType;
  priority?: number;
  estimateMin?: number;
  deadline?: string | null;
  recurrence?: RecurrenceRule;
  recurrenceDays?: number[];
  isBreak?: boolean;
  subtasks?: SubtaskInput[];
  subtaskChanges?: SubtaskChangesPayload;
}

export function validateCreateActivity(input: CreateActivityInput) {
  const title = input.title?.trim();
  if (!title) {
    throw new ValidationError("Activity title is required");
  }
  if (title.length > 140) {
    throw new ValidationError("Activity title must be 140 characters or fewer");
  }

  const category = input.category?.trim() || "General";
  const type: ActivityType =
    input.type && VALID_TYPES.includes(input.type) ? input.type : "PRODUCTIVE";
  const priority = clampPriority(input.priority ?? 2);
  const estimateMin = clampEstimate(input.estimateMin ?? 25);
  const deadline = parseDeadline(input.deadline);
  const { recurrence, recurrenceDays } = normalizeRecurrence(
    input.recurrence ?? "NONE",
    input.recurrenceDays
  );

  return {
    title,
    category,
    type,
    priority,
    estimateMin,
    deadline,
    recurrence,
    recurrenceDays,
    isBreak: Boolean(input.isBreak),
  };
}

export function validateUpdateActivity(input: UpdateActivityInput) {
  const data: {
    title?: string;
    category?: string;
    type?: ActivityType;
    priority?: number;
    estimateMin?: number;
    deadline?: Date | null;
    recurrence?: RecurrenceRule;
    recurrenceDays?: number[];
    habitStreak?: number;
    habitLastCompletedDay?: string | null;
    habitNextDueDay?: string | null;
  } = {};

  if (input.title !== undefined) {
    const title = input.title.trim();
    if (!title) throw new ValidationError("Activity title cannot be empty");
    if (title.length > 140) {
      throw new ValidationError("Activity title must be 140 characters or fewer");
    }
    data.title = title;
  }
  if (input.category !== undefined) {
    data.category = input.category.trim() || "General";
  }
  if (input.type !== undefined) {
    if (!VALID_TYPES.includes(input.type)) {
      throw new ValidationError(`Invalid activity type: ${input.type}`);
    }
    data.type = input.type;
  }
  if (input.priority !== undefined) {
    data.priority = clampPriority(input.priority);
  }
  if (input.estimateMin !== undefined) {
    data.estimateMin = clampEstimate(input.estimateMin);
  }
  if (input.deadline !== undefined) {
    data.deadline = parseDeadline(input.deadline);
  }
  if (input.recurrence !== undefined || input.recurrenceDays !== undefined) {
    const rule = input.recurrence ?? (input.recurrenceDays?.length ? "WEEKLY" : "NONE");
    const norm = normalizeRecurrence(rule, input.recurrenceDays);
    data.recurrence = norm.recurrence;
    data.recurrenceDays = norm.recurrenceDays;
    if (norm.recurrence === "NONE") {
      data.habitStreak = 0;
      data.habitLastCompletedDay = null;
      data.habitNextDueDay = null;
    }
  }

  return data;
}

function clampPriority(priority: number): number {
  const n = Math.round(Number(priority));
  if (!Number.isFinite(n)) return 2;
  return Math.max(1, Math.min(3, n));
}

function clampEstimate(estimateMin: number): number {
  const n = Math.round(Number(estimateMin));
  if (!Number.isFinite(n)) return 25;
  return Math.max(1, Math.min(480, n));
}

function parseDeadline(deadline: string | null | undefined): Date | null {
  if (!deadline) return null;
  const parsed = new Date(deadline);
  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError("Invalid deadline date");
  }
  return parsed;
}

export function toSubtaskDTO(row: Subtask): SubtaskDTO {
  return {
    id: row.id,
    activityId: row.activityId,
    title: row.title,
    completed: row.completed,
    position: row.position,
  };
}

export function toActivityDTO(
  row: Activity & { subtasks?: Subtask[] },
  effectiveStreakOverride?: number
): ActivityDTO {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    type: row.type,
    priority: row.priority,
    estimateMin: row.estimateMin,
    deadline: row.deadline ? row.deadline.toISOString() : null,
    status: row.status,
    position: row.position,
    totalMs: row.totalMs,
    rotateCount: row.rotateCount ?? 0,
    recurrence: row.recurrence ?? "NONE",
    recurrenceDays: row.recurrenceDays ?? [],
    habitStreak: effectiveStreakOverride ?? row.habitStreak ?? 0,
    habitLastCompletedDay: row.habitLastCompletedDay ?? null,
    habitNextDueDay: row.habitNextDueDay ?? null,
    isBreak: Boolean(row.isBreak),
    subtasks: (row.subtasks ?? []).map(toSubtaskDTO),
    createdAt: row.createdAt.toISOString(),
  };
}

function normalizeSubtasksList(subtasks?: SubtaskInput[]) {
  if (!Array.isArray(subtasks)) return [];
  return subtasks
    .map((item) => ({
      id: item.id?.trim() || undefined,
      title: item.title?.trim() ?? "",
      completed: Boolean(item.completed),
    }))
    .filter((item) => item.title.length > 0);
}

function assertRoomForActivity(activeCount: number): void {
  if (activeCount >= MAX_ACTIVE_ACTIVITIES) {
    throw new ValidationError(
      `You can keep up to ${MAX_ACTIVE_ACTIVITIES} activities. Remove one to make room.`
    );
  }
}

function assertSubtaskCount(count: number): void {
  if (count > MAX_SUBTASKS) {
    throw new ValidationError(`A checklist can have up to ${MAX_SUBTASKS} items.`);
  }
}

export async function listActivities(userId: string): Promise<ActivityDTO[]> {
  const rows = await prisma.activity.findMany({
    where: { userId, archivedAt: null },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    include: {
      subtasks: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] },
    },
  });
  return rows.map((row) => toActivityDTO(row));
}

export async function createActivity(userId: string, input: CreateActivityInput): Promise<ActivityDTO> {
  const validated = validateCreateActivity(input);
  const cleanSubtasks = normalizeSubtasksList(input.subtasks);
  assertSubtaskCount(cleanSubtasks.length);
  const hasExplicitType =
    input.type !== undefined && VALID_TYPES.includes(input.type);

  if (!hasExplicitType) {
    const prediction = await predictActivityType(
      validated.title,
      validated.category
    );
    validated.type = prediction.predictedType;
  } else if (input.predictedType && VALID_TYPES.includes(input.predictedType)) {
    const isCorrection = input.predictedType !== validated.type;
    // Feed only user-confirmed predictions and explicit overrides back to the ML service
    void submitClassificationFeedback({
      title: validated.title,
      context: validated.category,
      predictedType: input.predictedType,
      correctedType: validated.type,
      confidence: input.predictionConfidence,
      isCorrection,
    });
  }

  const created = await prisma.$transaction(async (tx) => {
    const { timer, profile } = await lockTimerSingletons(tx, userId);
    const existing = await tx.activity.findMany({
      where: { userId, archivedAt: null },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });

    assertRoomForActivity(existing.length);

    const newRow = await tx.activity.create({
      data: {
        ...validated,
        userId,
        status: "QUEUED",
        position: existing.length,
      },
    });

    if (cleanSubtasks.length > 0) {
      await tx.subtask.createMany({
        data: cleanSubtasks.map((st, idx) => ({
          activityId: newRow.id,
          title: st.title,
          completed: st.completed,
          position: idx,
        })),
      });
    }

    const allWithNew = existing.map((a) => ({
      id: a.id,
      position: a.position,
      status: a.status,
      priority: a.priority,
      deadline: a.deadline,
      type: a.type,
    }));
    const nextQueue = keepActiveTimerAtFront(
      timer,
      queueEngine.add(allWithNew, {
        id: newRow.id,
        status: "QUEUED",
        priority: newRow.priority,
        deadline: newRow.deadline,
        type: newRow.type,
      })
    );

    await persistQueuePositions(
      tx,
      [...existing, newRow],
      nextQueue
    );

    const cur = queueEngine.current(nextQueue);
    if (cur && timer.activityId !== cur.id) {
      const curRow = cur.id === newRow.id ? newRow : existing.find((a) => a.id === cur.id);
      await syncTimerToFrontActivity(tx, timer, curRow ?? null, Date.now(), profile);
    }

    await bumpWorkspaceVersion(tx, userId);

    return tx.activity.findUniqueOrThrow({
      where: { id: newRow.id },
      include: { subtasks: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] } },
    });
  });

  return toActivityDTO(created);
}

export async function updateActivity(
  userId: string,
  id: string,
  input: UpdateActivityInput
): Promise<ActivityDTO> {
  const data = validateUpdateActivity(input);
  const hasSubtasksUpdate = input.subtasks !== undefined;
  const cleanSubtasks = normalizeSubtasksList(input.subtasks);
  assertSubtaskCount(cleanSubtasks.length);

  const updated = await prisma.$transaction(async (tx) => {
    const { timer, profile } = await lockTimerSingletons(tx, userId);
    const existing = await tx.activity.findUnique({ where: { id, userId } });
    if (!existing || existing.archivedAt !== null) {
      throw new NotFoundError(`Activity ${id} not found`);
    }

    const row = await tx.activity.update({
      where: { id },
      data,
    });

    if (input.subtaskChanges) {
      const { add, update, deleteIds } = input.subtaskChanges;
      const existingRows = await tx.subtask.findMany({
        where: { activityId: id },
        select: { id: true, position: true },
      });
      const existingIds = new Set(existingRows.map((s) => s.id));
      let nextPos = maxSubtaskPosition(existingRows) + 1;

      if (deleteIds && deleteIds.length > 0) {
        const ownedDeletes = deleteIds.filter((sid) => existingIds.has(sid));
        if (ownedDeletes.length > 0) {
          await tx.subtask.deleteMany({
            where: { activityId: id, id: { in: ownedDeletes } },
          });
        }
      }

      if (update && update.length > 0) {
        const ownedUpdates = update.filter((u) => existingIds.has(u.id));
        await Promise.all(
          ownedUpdates.map((u) => {
            const patch: { title?: string; completed?: boolean } = {};
            if (u.title !== undefined && u.title.trim()) {
              patch.title = u.title.trim();
            }
            if (u.completed !== undefined) {
              patch.completed = u.completed;
            }
            if (patch.title === undefined && patch.completed === undefined) {
              return Promise.resolve();
            }
            return tx.subtask.update({
              where: { id: u.id },
              data: patch,
            });
          })
        );
      }

      if (add && add.length > 0) {
        const validAdds = add
          .map((item) => ({
            title: item.title.trim(),
            completed: Boolean(item.completed),
          }))
          .filter((item) => item.title.length > 0);
        if (validAdds.length > 0) {
          const kept = await tx.subtask.count({ where: { activityId: id } });
          assertSubtaskCount(kept + validAdds.length);
          await tx.subtask.createMany({
            data: validAdds.map((item) => ({
              activityId: id,
              title: item.title,
              completed: item.completed,
              position: nextPos++,
            })),
          });
        }
      }
    } else if (hasSubtasksUpdate) {
      const existingRows = await tx.subtask.findMany({
        where: { activityId: id },
        select: { id: true },
      });
      const existingIdSet = new Set(existingRows.map((s) => s.id));
      const retainedIds = cleanSubtasks
        .map((st) => st.id)
        .filter((sid): sid is string => Boolean(sid && existingIdSet.has(sid)));

      await tx.subtask.deleteMany({
        where:
          retainedIds.length > 0
            ? { activityId: id, id: { notIn: retainedIds } }
            : { activityId: id },
      });

      await Promise.all(
        cleanSubtasks.map((st, idx) =>
          st.id && existingIdSet.has(st.id)
            ? tx.subtask.update({
              where: { id: st.id },
              data: {
                title: st.title,
                completed: st.completed,
                position: idx,
              },
            })
            : tx.subtask.create({
              data: {
                activityId: id,
                title: st.title,
                completed: st.completed,
                position: idx,
              },
            })
        )
      );
    }

    const priorityChanged =
      data.priority !== undefined && data.priority !== existing.priority;
    const existingDeadlineMs = existing.deadline ? existing.deadline.getTime() : null;
    const nextDeadlineMs =
      data.deadline !== undefined
        ? data.deadline
          ? data.deadline.getTime()
          : null
        : existingDeadlineMs;
    const rankingChanged = priorityChanged || nextDeadlineMs !== existingDeadlineMs;

    let frontTargetAfterSort: { id: string; estimateMin: number } | null = null;
    let activeFrontChanged = false;
    if (rankingChanged && row.status === "QUEUED") {
      const allRows = await tx.activity.findMany({
        where: { userId, archivedAt: null },
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
      });
      const prevFront = queueEngine.current(allRows);
      const nextQueue = keepActiveTimerAtFront(
        timer,
        queueEngine.repositionByPriorityAndDeadline(allRows, id)
      );
      await persistQueuePositions(tx, allRows, nextQueue);
      const nextFront = queueEngine.current(nextQueue);
      if (nextFront) {
        frontTargetAfterSort =
          nextFront.id === id ? row : allRows.find((a) => a.id === nextFront.id) ?? null;
        activeFrontChanged = nextFront.id !== prevFront?.id;
      }
    }

    if (activeFrontChanged || (frontTargetAfterSort && timer.activityId !== frontTargetAfterSort.id)) {
      await syncTimerToFrontActivity(tx, timer, frontTargetAfterSort, Date.now(), profile);
    } else if (
      data.estimateMin !== undefined &&
      timer.activityId === id &&
      timer.status === "IDLE" &&
      timer.accumulated === 0
    ) {
      await tx.timerState.update({
        where: { userId },
        data: { durationMs: estimateToTimerMs(row.estimateMin) },
      });
    }

    await bumpWorkspaceVersion(tx, userId);

    return tx.activity.findUniqueOrThrow({
      where: { id },
      include: { subtasks: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] } },
    });
  });

  return toActivityDTO(updated);
}

export async function deleteActivity(userId: string, id: string): Promise<void> {
  const now = Date.now();
  await prisma.$transaction(async (tx) => {
    const { timer, profile } = await lockTimerSingletons(tx, userId);
    const existing = await tx.activity.findUnique({ where: { id, userId } });
    if (!existing || existing.archivedAt !== null) {
      throw new NotFoundError(`Activity ${id} not found`);
    }

    if (timer.activityId === id) {
      await commitElapsedTimerSession(tx, timer, now, { profile });
    }

    await tx.activity.update({
      where: { id },
      data: { archivedAt: new Date(now) },
    });

    const remaining = await tx.activity.findMany({
      where: { userId, archivedAt: null },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });

    // Re-normalize positions after archiving in parallel
    const positionFixes: Promise<unknown>[] = [];
    for (let i = 0; i < remaining.length; i++) {
      if (remaining[i].position !== i) {
        remaining[i].position = i;
        positionFixes.push(
          tx.activity.update({
            where: { id: remaining[i].id },
            data: { position: i },
          })
        );
      }
    }
    if (positionFixes.length > 0) {
      await Promise.all(positionFixes);
    }

    if (timer.activityId === id) {
      const nextCur = queueEngine.current(remaining);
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
  });
}

export async function restoreActivity(userId: string, id: string): Promise<ActivityDTO> {
  const restored = await prisma.$transaction(async (tx) => {
    const { timer, profile } = await lockTimerSingletons(tx, userId);
    const existing = await tx.activity.findUnique({ where: { id, userId } });
    if (!existing) {
      throw new NotFoundError(`Activity ${id} not found`);
    }
    if (!existing.archivedAt) {
      return tx.activity.findUniqueOrThrow({
        where: { id },
        include: { subtasks: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] } },
      });
    }

    const active = await tx.activity.findMany({
      where: { userId, archivedAt: null },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });

    assertRoomForActivity(active.length);

    const restoredRow = await tx.activity.update({
      where: { id },
      data: {
        archivedAt: null,
        position: active.length,
      },
    });

    const nextQueue = keepActiveTimerAtFront(
      timer,
      queueEngine.add(
        active.map((a) => ({
          id: a.id,
          position: a.position,
          status: a.status,
          priority: a.priority,
          deadline: a.deadline,
          type: a.type,
        })),
        {
          id: restoredRow.id,
          status: restoredRow.status,
          priority: restoredRow.priority,
          deadline: restoredRow.deadline,
          type: restoredRow.type,
        }
      )
    );
    await persistQueuePositions(tx, [...active, restoredRow], nextQueue);

    const cur = queueEngine.current(nextQueue);
    if (cur && timer.activityId !== cur.id) {
      const curRow =
        cur.id === restoredRow.id ? restoredRow : active.find((a) => a.id === cur.id);
      await syncTimerToFrontActivity(tx, timer, curRow ?? null, Date.now(), profile);
    }

    await bumpWorkspaceVersion(tx, userId);

    return tx.activity.findUniqueOrThrow({
      where: { id },
      include: { subtasks: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] } },
    });
  });

  return toActivityDTO(restored);
}

function maxSubtaskPosition(rows: Array<{ position: number }>): number {
  return rows.reduce((m, s) => Math.max(m, s.position), -1);
}

export async function addSubtask(userId: string, activityId: string, title: string): Promise<SubtaskDTO> {
  const cleanTitle = title.trim();
  if (!cleanTitle) {
    throw new ValidationError("Subtask title is required");
  }
  const row = await prisma.$transaction(async (tx) => {
    await lockTimerSingletons(tx, userId);
    const activity = await tx.activity.findUnique({
      where: { id: activityId, userId },
      select: { id: true, archivedAt: true },
    });
    if (!activity || activity.archivedAt !== null) {
      throw new NotFoundError(`Activity ${activityId} not found`);
    }

    const existingRows = await tx.subtask.findMany({
      where: { activityId },
      select: { position: true },
    });
    assertSubtaskCount(existingRows.length + 1);
    const created = await tx.subtask.create({
      data: {
        activityId,
        title: cleanTitle,
        completed: false,
        position: maxSubtaskPosition(existingRows) + 1,
      },
    });
    await bumpWorkspaceVersion(tx, userId);
    return created;
  });
  return toSubtaskDTO(row);
}

export async function toggleSubtask(
  userId: string,
  activityId: string,
  subtaskId: string,
  completed: boolean
): Promise<SubtaskDTO> {
  const row = await prisma.$transaction(async (tx) => {
    await lockTimerSingletons(tx, userId);
    const existing = await tx.subtask.findUnique({
      where: { id: subtaskId, activity: { userId } },
    });
    if (!existing || existing.activityId !== activityId) {
      throw new NotFoundError(`Subtask ${subtaskId} not found`);
    }

    const updated = await tx.subtask.update({
      where: { id: subtaskId },
      data: { completed },
    });
    await bumpWorkspaceVersion(tx, userId);
    return updated;
  });
  return toSubtaskDTO(row);
}

export async function deleteSubtask(userId: string, activityId: string, subtaskId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await lockTimerSingletons(tx, userId);
    const existing = await tx.subtask.findUnique({
      where: { id: subtaskId, activity: { userId } },
    });
    if (!existing || existing.activityId !== activityId) {
      throw new NotFoundError(`Subtask ${subtaskId} not found`);
    }

    await tx.subtask.delete({ where: { id: subtaskId } });
    await bumpWorkspaceVersion(tx, userId);
  });
}
