export const DEFAULT_TIMER_DURATION_MS = 25 * 60_000;
export const MIN_TIMER_DURATION_MS = 60_000;
export const MAX_TIMER_DURATION_MS = 240 * 60_000;

export function clampTimerMs(durationMs: number): number {
  if (!Number.isFinite(durationMs)) {
    return DEFAULT_TIMER_DURATION_MS;
  }
  return Math.max(
    MIN_TIMER_DURATION_MS,
    Math.min(MAX_TIMER_DURATION_MS, Math.round(durationMs))
  );
}

export function estimateToTimerMs(estimateMin?: number | null): number {
  if (!estimateMin || !Number.isFinite(estimateMin)) {
    return DEFAULT_TIMER_DURATION_MS;
  }
  return clampTimerMs(estimateMin * 60_000);
}
