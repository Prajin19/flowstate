export type QueueStatus = "QUEUED" | "PAUSED" | "COMPLETED";
export type QueueActivityType =
  | "PRODUCTIVE"
  | "RESTORATIVE"
  | "ENTERTAINMENT"
  | "ESSENTIAL";

export interface QueueItem {
  id: string;
  position: number;
  status: QueueStatus;
  priority?: number;
  deadline?: Date | string | null;
  type?: QueueActivityType;
  lastWorkedAt?: Date | string | number | null;
}

export interface SmartScheduleOptions {
  nowMs?: number;
  /** Outgoing or most recently worked activity type to balance energy against. */
  lastType?: QueueActivityType | null;
  /** Optional map of activityId -> last worked timestamp (Date, ISO string, or epoch ms). */
  lastWorkedMap?: ReadonlyMap<string, Date | string | number | null>;
}

const URGENT_DEADLINE_WINDOW_MS = 24 * 60 * 60 * 1000;

const norm = <T extends QueueItem>(items: T[]): T[] =>
  [...items].sort((a, b) => a.position - b.position).map((i, idx) => ({ ...i, position: idx }));

const active = <T extends QueueItem>(items: T[]) => items.filter((i) => i.status === "QUEUED");

function toTimestampMs(value: Date | string | number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

function resolveLastWorkedMs(item: QueueItem, options?: SmartScheduleOptions): number {
  const mapped = options?.lastWorkedMap?.get(item.id);
  const ts = toTimestampMs(mapped !== undefined ? mapped : item.lastWorkedAt);
  // Never worked on ranks before any historical session so stale tasks surface first.
  return ts ?? 0;
}

/** Compares two items strictly by deadline urgency (deadlines first, earliest first) then priority (3 > 2 > 1). */
export function compareDeadlineAndPriority(a: QueueItem, b: QueueItem): number {
  const aDeadline = toTimestampMs(a.deadline);
  const bDeadline = toTimestampMs(b.deadline);

  if (aDeadline !== null && bDeadline === null) return -1;
  if (aDeadline === null && bDeadline !== null) return 1;
  if (aDeadline !== null && bDeadline !== null && aDeadline !== bDeadline) {
    return aDeadline - bDeadline;
  }

  return (b.priority ?? 2) - (a.priority ?? 2);
}

/** Full scheduling comparator: deadline -> priority -> time since last worked on -> queue position. */
export function compareUrgency(
  a: QueueItem,
  b: QueueItem,
  options?: SmartScheduleOptions
): number {
  const base = compareDeadlineAndPriority(a, b);
  if (base !== 0) return base;

  const aWorked = resolveLastWorkedMs(a, options);
  const bWorked = resolveLastWorkedMs(b, options);
  if (aWorked !== bWorked) {
    return aWorked - bWorked;
  }

  return a.position - b.position;
}

function isUrgentDeadline(item: QueueItem, nowMs: number): boolean {
  const deadlineMs = toTimestampMs(item.deadline);
  return deadlineMs !== null && deadlineMs - nowMs <= URGENT_DEADLINE_WINDOW_MS;
}

/**
 * Reorders urgency-sorted candidates so consecutive items balance energy across activity types
 * unless the next item has an overdue or <24h deadline.
 */
function balanceByEnergy<T extends QueueItem>(
  sortedQueued: T[],
  options?: SmartScheduleOptions
): T[] {
  const nowMs = options?.nowMs ?? Date.now();
  const pool = [...sortedQueued];
  const result: T[] = [];
  let prevType: QueueActivityType | null = options?.lastType ?? null;

  while (pool.length > 0) {
    let pickIndex = 0;

    if (prevType && pool[0].type === prevType && !isUrgentDeadline(pool[0], nowMs)) {
      const altIndex = pool.findIndex(
        (candidate) => candidate.type !== undefined && candidate.type !== prevType
      );
      if (altIndex > 0) {
        pickIndex = altIndex;
      }
    }

    const [chosen] = pool.splice(pickIndex, 1);
    result.push(chosen);
    prevType = chosen.type ?? null;
  }

  return result;
}

function insertByDeadlineAndPriority<T extends QueueItem>(queued: T[], target: T): T[] {
  const next = [...queued];
  const idx = next.findIndex((existing) => compareDeadlineAndPriority(target, existing) < 0);
  if (idx < 0) {
    next.push(target);
  } else {
    next.splice(idx, 0, target);
  }
  return next;
}

function mergeQueuedAndRest<T extends QueueItem>(orderedQueued: T[], allItems: T[]): T[] {
  const queuedPositions = new Map(orderedQueued.map((item, idx) => [item.id, idx]));
  const rest = norm(allItems.filter((item) => item.status !== "QUEUED"));

  return norm([
    ...orderedQueued.map((item) => ({ ...item, position: queuedPositions.get(item.id)! })),
    ...rest.map((item, idx) => ({ ...item, position: orderedQueued.length + idx })),
  ]);
}

/** First eligible (QUEUED) item is the current activity. */
export function current<T extends QueueItem>(items: T[]): T | null {
  return norm(active(items))[0] ?? null;
}

/** Adds an item, placing queued items in deadline & priority order while preserving FIFO on ties. */
export function add<T extends QueueItem>(items: T[], item: Omit<T, "position">): T[] {
  const max = items.reduce((m, i) => Math.max(m, i.position), -1);
  const newItem = { ...item, position: max + 1 } as T;
  if (newItem.status !== "QUEUED") {
    return norm([...items, newItem]);
  }
  const orderedQueued = insertByDeadlineAndPriority(norm(active(items)), newItem);
  return mergeQueuedAndRest(orderedQueued, items);
}

/** Repositions an existing queued item when its priority or deadline changes. */
export function repositionByPriorityAndDeadline<T extends QueueItem>(items: T[], id: string): T[] {
  const target = items.find((i) => i.id === id);
  if (!target || target.status !== "QUEUED") return items;
  const remainingQueued = norm(active(items).filter((i) => i.id !== id));
  const orderedQueued = insertByDeadlineAndPriority(remainingQueued, target);
  return mergeQueuedAndRest(orderedQueued, items);
}

export function rotate<T extends QueueItem>(items: T[]): T[] {
  const cur = current(items);
  if (!cur) return items;
  const max = items.reduce((m, i) => Math.max(m, i.position), -1);
  return norm(items.map((i) => (i.id === cur.id ? { ...i, position: max + 1 } : i)));
}

/**
 * Smart rotate: moves the current activity to the back and selects the next activity
 * by deadline -> priority -> time since last worked on, balanced across energy types.
 */
export function smartRotate<T extends QueueItem>(
  items: T[],
  options?: SmartScheduleOptions
): T[] {
  const cur = current(items);
  if (!cur) return items;

  const remaining = norm(active(items).filter((i) => i.id !== cur.id));
  if (remaining.length === 0) return items;

  const sortedRemaining = [...remaining].sort((a, b) => compareUrgency(a, b, options));
  const balancedRemaining = balanceByEnergy(sortedRemaining, {
    ...options,
    lastType: options?.lastType ?? cur.type ?? null,
  });

  return mergeQueuedAndRest([...balancedRemaining, cur], items);
}

/**
 * Orders the entire active queue by deadline -> priority -> time since last worked on,
 * balancing consecutive activity types for sustainable energy.
 */
export function prioritize<T extends QueueItem>(
  items: T[],
  options?: SmartScheduleOptions
): T[] {
  const queued = norm(active(items));
  if (queued.length <= 1) return items;

  const sorted = [...queued].sort((a, b) => compareUrgency(a, b, options));
  const balanced = balanceByEnergy(sorted, options);
  return mergeQueuedAndRest(balanced, items);
}

function setStatus<T extends QueueItem>(items: T[], id: string, from: QueueStatus[], to: QueueStatus): T[] {
  const t = items.find((i) => i.id === id);
  if (!t) throw new Error(`Activity ${id} not found`);
  if (!from.includes(t.status)) throw new Error(`Cannot move ${t.status} to ${to}`);
  const max = items.reduce((m, i) => Math.max(m, i.position), -1);
  return norm(items.map((i) => (i.id === id ? { ...i, status: to, position: to === "QUEUED" ? max + 1 : i.position } : i)));
}

export function complete<T extends QueueItem>(items: T[]): T[] {
  const cur = current(items);
  return cur ? setStatus(items, cur.id, ["QUEUED"], "COMPLETED") : items;
}
export const pause = <T extends QueueItem>(items: T[], id: string) => setStatus(items, id, ["QUEUED"], "PAUSED");
export const resume = <T extends QueueItem>(items: T[], id: string) => setStatus(items, id, ["PAUSED"], "QUEUED");

export function reorder<T extends QueueItem>(items: T[], id: string, newIndex: number): T[] {
  const q = norm(active(items));
  const from = q.findIndex((i) => i.id === id);
  if (from < 0) throw new Error(`Activity ${id} is not in the active queue`);
  const [moved] = q.splice(from, 1);
  q.splice(Math.max(0, Math.min(newIndex, q.length)), 0, moved);
  return mergeQueuedAndRest(q, items);
}
