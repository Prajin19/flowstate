export type TimerStatus = "IDLE" | "RUNNING" | "PAUSED";
/** Timestamp-based so it survives refreshes: persist this object, not a countdown. */
export interface TimerState { status: TimerStatus; durationMs: number; startedAt: number | null; accumulatedMs: number }

export const initTimer = (durationMs: number): TimerState => ({ status: "IDLE", durationMs, startedAt: null, accumulatedMs: 0 });
export const elapsedMs = (t: TimerState, now: number) =>
  Math.min(t.durationMs, t.accumulatedMs + (t.status === "RUNNING" && t.startedAt !== null ? now - t.startedAt : 0));
export const remainingMs = (t: TimerState, now: number) => t.durationMs - elapsedMs(t, now);
export const isDone = (t: TimerState, now: number) => remainingMs(t, now) <= 0;
export const start = (t: TimerState, now: number): TimerState =>
  t.status === "RUNNING" ? t : { ...t, status: "RUNNING", startedAt: now };
export const pause = (t: TimerState, now: number): TimerState =>
  t.status !== "RUNNING" ? t : { ...t, status: "PAUSED", accumulatedMs: elapsedMs(t, now), startedAt: null };
export const reset = (t: TimerState): TimerState => initTimer(t.durationMs);
