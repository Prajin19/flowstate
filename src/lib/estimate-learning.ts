import type { CategoryEstimateDTO, QueueStatus, RecurrenceRule } from "@/types/flowstate";

export interface EstimateSampleActivity {
  category: string;
  status: QueueStatus;
  estimateMin: number;
  totalMs: number;
  recurrence?: RecurrenceRule;
  archivedAt?: Date | null;
}

/**
 * Rounds learned minutes into realistic Pomodoro/focus block increments, clamped to [5, 240].
 */
export function roundBlockMinutes(rawMinutes: number): number {
  if (!Number.isFinite(rawMinutes) || rawMinutes <= 0) return 25;
  const clamped = Math.max(5, Math.min(240, rawMinutes));
  if (clamped < 15) {
    return Math.max(5, Math.round(clamped));
  }
  return Math.max(15, Math.min(240, Math.round(clamped / 5) * 5));
}

export function buildCategoryEstimateFromTotals(params: {
  category: string;
  sampleCount: number;
  sumEstimateMin: number;
  sumTotalMs: number;
}): CategoryEstimateDTO {
  const count = Math.max(1, params.sampleCount);
  const avgEstimateMin = Math.max(1, Math.round(params.sumEstimateMin / count));
  const avgActualMin = Math.max(1, Math.round(params.sumTotalMs / 60_000 / count));
  const suggestedMin = roundBlockMinutes(avgActualMin);
  return {
    category: params.category.trim() || "General",
    sampleCount: count,
    avgEstimateMin,
    avgActualMin,
    suggestedMin,
    varianceMin: avgActualMin - avgEstimateMin,
  };
}

export function isQualifyingEstimateSample(item: EstimateSampleActivity): boolean {
  // Exclude recurring habits: totalMs accumulates across every occurrence while estimateMin is per occurrence.
  if (item.recurrence && item.recurrence !== "NONE") return false;
  if (item.totalMs < 60_000 || item.estimateMin <= 0) return false;
  if (item.status === "COMPLETED") return true;
  return !item.archivedAt && item.totalMs >= item.estimateMin * 60_000;
}

/**
 * Learns realistic block durations per category from completed (and estimate-exceeding) tasks.
 */
export function learnCategoryEstimates(
  activities: EstimateSampleActivity[]
): CategoryEstimateDTO[] {
  const buckets = new Map<
    string,
    { label: string; sampleCount: number; sumEstimateMin: number; sumTotalMs: number }
  >();

  for (const act of activities) {
    if (!isQualifyingEstimateSample(act)) continue;
    const displayLabel = act.category.trim() || "General";
    const key = displayLabel.toLowerCase();
    const existing = buckets.get(key);
    if (existing) {
      existing.sampleCount += 1;
      existing.sumEstimateMin += act.estimateMin;
      existing.sumTotalMs += act.totalMs;
    } else {
      buckets.set(key, {
        label: displayLabel,
        sampleCount: 1,
        sumEstimateMin: act.estimateMin,
        sumTotalMs: act.totalMs,
      });
    }
  }

  return Array.from(buckets.values())
    .map((b) =>
      buildCategoryEstimateFromTotals({
        category: b.label,
        sampleCount: b.sampleCount,
        sumEstimateMin: b.sumEstimateMin,
        sumTotalMs: b.sumTotalMs,
      })
    )
    .sort((a, b) => b.sampleCount - a.sampleCount || b.avgActualMin - a.avgActualMin);
}

export function findCategoryEstimateSuggestion(
  estimates: CategoryEstimateDTO[],
  categoryInput: string
): CategoryEstimateDTO | null {
  const key = (categoryInput.trim() || "General").toLowerCase();
  return estimates.find((e) => e.category.trim().toLowerCase() === key) ?? null;
}
