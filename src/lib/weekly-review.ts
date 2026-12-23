import { isoDateInTimeZone, normalizeTimeZone } from "@/lib/timezone";
import type {
  ActivityType,
  CategoryEstimateDTO,
  EstimateComparisonDTO,
  HourlyFocusPoint,
  QueueStatus,
  RotatedTaskSummaryDTO,
  WeeklyReviewDTO,
  WeeklyReviewSessionDTO,
} from "@/types/flowstate";

export interface WeeklyReviewSessionInput {
  id: string;
  activityId: string;
  activityTitle: string;
  activityCategory: string;
  activityType: ActivityType;
  activityEstimateMin: number;
  startedAt: Date;
  durationMs: number;
  note: string | null;
}

export interface RotatedActivityInput {
  id: string;
  title: string;
  category: string;
  type: ActivityType;
  status: QueueStatus;
  rotateCount: number;
  totalMs: number;
  estimateMin: number;
}

function addDaysIso(baseDateStr: string, deltaDays: number): string {
  const d = new Date(`${baseDateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

function formatHourLabel(hour: number): string {
  const normalized = ((hour % 24) + 24) % 24;
  if (normalized === 0) return "12 AM";
  if (normalized === 12) return "12 PM";
  return normalized < 12 ? `${normalized} AM` : `${normalized - 12} PM`;
}

export function localHourInTimeZone(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: normalizeTimeZone(timeZone),
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const raw = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  return Number.isFinite(raw) ? raw % 24 : 0;
}

/**
 * Builds the 7-day weekly review summary (best hours, most-rotated tasks,
 * estimate vs. actual comparison, and session notes feed) in the user's timezone.
 */
export function buildWeeklyReview(params: {
  sessions: WeeklyReviewSessionInput[];
  rotatedActivities: RotatedActivityInput[];
  categoryEstimates?: CategoryEstimateDTO[];
  timezone?: string;
  now?: Date;
}): WeeklyReviewDTO {
  const timeZone = normalizeTimeZone(params.timezone);
  const now = params.now ?? new Date();
  const weekEnd = isoDateInTimeZone(now, timeZone);
  const weekStart = addDaysIso(weekEnd, -6);

  const hourMinutes = new Array<number>(24).fill(0);
  const hourSessions = new Array<number>(24).fill(0);

  const activityBuckets = new Map<
    string,
    {
      activityId: string;
      title: string;
      category: string;
      type: ActivityType;
      estimateMin: number;
      sessionCount: number;
      actualMs: number;
    }
  >();

  const weekSessions: WeeklyReviewSessionDTO[] = [];
  let totalFocusMs = 0;
  let notedCount = 0;

  const sortedSessions = [...params.sessions].sort(
    (a, b) => b.startedAt.getTime() - a.startedAt.getTime()
  );

  for (const s of sortedSessions) {
    const localDay = isoDateInTimeZone(s.startedAt, timeZone);
    if (localDay < weekStart || localDay > weekEnd) continue;

    totalFocusMs += s.durationMs;
    if (s.note && s.note.trim().length > 0) {
      notedCount += 1;
    }

    const hour = localHourInTimeZone(s.startedAt, timeZone);
    hourMinutes[hour] += Math.round(s.durationMs / 60_000);
    hourSessions[hour] += 1;

    const existing = activityBuckets.get(s.activityId);
    if (existing) {
      existing.sessionCount += 1;
      existing.actualMs += s.durationMs;
    } else {
      activityBuckets.set(s.activityId, {
        activityId: s.activityId,
        title: s.activityTitle,
        category: s.activityCategory,
        type: s.activityType,
        estimateMin: s.activityEstimateMin,
        sessionCount: 1,
        actualMs: s.durationMs,
      });
    }

    weekSessions.push({
      id: s.id,
      activityId: s.activityId,
      activityTitle: s.activityTitle,
      activityCategory: s.activityCategory,
      activityType: s.activityType,
      startedAt: s.startedAt.toISOString(),
      durationMs: s.durationMs,
      note: s.note ?? null,
    });
  }

  const hourlyFocus: HourlyFocusPoint[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    label: formatHourLabel(hour),
    minutes: hourMinutes[hour],
    sessions: hourSessions[hour],
  }));

  const bestHours = [...hourlyFocus]
    .filter((h) => h.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes || b.sessions - a.sessions || a.hour - b.hour)
    .slice(0, 3);

  const mostRotatedTasks: RotatedTaskSummaryDTO[] = [...params.rotatedActivities]
    .filter((a) => a.rotateCount > 0)
    .sort((a, b) => b.rotateCount - a.rotateCount || b.totalMs - a.totalMs)
    .slice(0, 6)
    .map((a) => ({
      id: a.id,
      title: a.title,
      category: a.category,
      type: a.type,
      status: a.status,
      rotateCount: a.rotateCount,
      totalMinutes: Math.round(a.totalMs / 60_000),
      estimateMin: a.estimateMin,
    }));

  const estimateComparisons: EstimateComparisonDTO[] = Array.from(activityBuckets.values())
    .map((b) => {
      const actualMin = Math.round(b.actualMs / 60_000);
      const plannedMin = b.estimateMin * b.sessionCount;
      return {
        activityId: b.activityId,
        title: b.title,
        category: b.category,
        type: b.type,
        estimateMin: b.estimateMin,
        sessionCount: b.sessionCount,
        plannedMin,
        actualMin,
        varianceMin: actualMin - plannedMin,
      };
    })
    .sort((a, b) => b.actualMin - a.actualMin);

  return {
    weekStart,
    weekEnd,
    timezone: timeZone,
    totalFocusMs,
    sessionCount: weekSessions.length,
    notedCount,
    hourlyFocus,
    bestHours,
    mostRotatedTasks,
    estimateComparisons,
    categoryEstimates: params.categoryEstimates ?? [],
    sessions: weekSessions,
  };
}
