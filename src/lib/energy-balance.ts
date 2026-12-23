import type {
  ActivityDTO,
  ActivityType,
  RecentSessionDTO,
  TypeBreakdownPoint,
} from "@/types/flowstate";

export const SINGLE_PRODUCTIVE_BLOCK_THRESHOLD_MS = 25 * 60_000;
export const CONSECUTIVE_PRODUCTIVE_THRESHOLD_MS = 45 * 60_000;
const SESSION_GAP_WINDOW_MS = 4 * 60 * 60_000;

export interface BreakSuggestion {
  triggerSessionId: string;
  productiveMinutes: number;
  recommendedBreakMin: number;
  restorativeActivity: ActivityDTO | null;
}

/**
 * Suggests an automatic Pomodoro-style Restorative break right after a long Productive block
 * (25m+ single block or 45m+ consecutive Productive streak without a non-Productive break).
 */
export function computeBreakSuggestion(params: {
  recentSessions: RecentSessionDTO[];
  activities: ActivityDTO[];
  currentActivity: ActivityDTO | null;
}): BreakSuggestion | null {
  if (params.currentActivity?.type === "RESTORATIVE") {
    return null;
  }

  const latest = params.recentSessions[0];
  if (!latest || latest.activityType !== "PRODUCTIVE") {
    return null;
  }

  const latestMs = new Date(latest.startedAt).getTime();
  let consecutiveProductiveMs = 0;

  for (const s of params.recentSessions) {
    if (s.activityType !== "PRODUCTIVE") break;
    const sStartMs = new Date(s.startedAt).getTime();
    if (Number.isFinite(latestMs) && Number.isFinite(sStartMs)) {
      if (latestMs - sStartMs > SESSION_GAP_WINDOW_MS) break;
    }
    consecutiveProductiveMs += s.durationMs;
  }

  const isLongBlock =
    latest.durationMs >= SINGLE_PRODUCTIVE_BLOCK_THRESHOLD_MS ||
    consecutiveProductiveMs >= CONSECUTIVE_PRODUCTIVE_THRESHOLD_MS;

  if (!isLongBlock) {
    return null;
  }

  const recommendedBreakMin = consecutiveProductiveMs >= 50 * 60_000 ? 10 : 5;
  const restorativeActivity =
    params.activities
      .filter((a) => a.status === "QUEUED" && a.type === "RESTORATIVE")
      .sort((a, b) => a.position - b.position)[0] ?? null;

  return {
    triggerSessionId: latest.id,
    productiveMinutes: Math.max(1, Math.round(consecutiveProductiveMs / 60000)),
    recommendedBreakMin,
    restorativeActivity,
  };
}

export interface DailyBalanceSegment {
  type: ActivityType;
  label: string;
  minutes: number;
  pct: number;
  color: string;
  dashLength: number;
  dashOffset: number;
}

export interface DailyBalanceSummary {
  totalMinutes: number;
  statusLabel: string;
  segments: DailyBalanceSegment[];
}

const RING_COLORS: Record<ActivityType, string> = {
  PRODUCTIVE: "#22c55e",
  RESTORATIVE: "#a855f7",
  ESSENTIAL: "#38bdf8",
  ENTERTAINMENT: "#f59e0b",
};

/**
 * Computes SVG stroke segments and summary status for today's activity type balance ring.
 */
export function buildDailyBalanceSummary(
  todayTypeBreakdown: TypeBreakdownPoint[],
  circumference: number
): DailyBalanceSummary {
  const totalMinutes = todayTypeBreakdown.reduce((sum, item) => sum + item.minutes, 0);

  let consumed = 0;
  const segments: DailyBalanceSegment[] = todayTypeBreakdown.map((item) => {
    const ratio = totalMinutes > 0 ? item.minutes / totalMinutes : 0;
    const dashLength = totalMinutes > 0 ? ratio * circumference : 0;
    const dashOffset = -consumed;
    consumed += dashLength;
    return {
      type: item.type,
      label: item.label,
      minutes: item.minutes,
      pct: totalMinutes > 0 ? Math.round(ratio * 100) : 0,
      color: RING_COLORS[item.type],
      dashLength,
      dashOffset,
    };
  });

  let statusLabel = "No focus logged today";
  if (totalMinutes > 0) {
    const byType = new Map(todayTypeBreakdown.map((i) => [i.type, i.minutes]));
    const productiveMin = byType.get("PRODUCTIVE") ?? 0;
    const restorativeMin = byType.get("RESTORATIVE") ?? 0;
    const productiveRatio = productiveMin / totalMinutes;

    if (productiveRatio >= 0.85 && restorativeMin === 0 && totalMinutes >= 25) {
      statusLabel = "Needs recovery";
    } else if (restorativeMin > 0 && productiveMin > 0) {
      statusLabel = "Balanced flow";
    } else if (productiveRatio >= 0.5) {
      statusLabel = "Deep focus";
    } else {
      statusLabel = "Recharging";
    }
  }

  return {
    totalMinutes,
    statusLabel,
    segments,
  };
}
