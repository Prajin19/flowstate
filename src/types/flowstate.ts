import type { ActivityType, QueueStatus, RecurrenceRule, TimerStatus } from "@prisma/client";

export type { ActivityType, QueueStatus, RecurrenceRule, TimerStatus };

export interface SubtaskDTO {
  id: string;
  activityId: string;
  title: string;
  completed: boolean;
  position: number;
}

export interface ActivityDTO {
  id: string;
  title: string;
  category: string;
  type: ActivityType;
  priority: number;
  estimateMin: number;
  deadline: string | null;
  status: QueueStatus;
  position: number;
  totalMs: number;
  rotateCount: number;
  recurrence: RecurrenceRule;
  recurrenceDays: number[];
  habitStreak: number;
  habitLastCompletedDay: string | null;
  habitNextDueDay: string | null;
  isBreak: boolean;
  subtasks: SubtaskDTO[];
  createdAt: string;
}

export interface TimerSnapshotDTO {
  activityId: string | null;
  status: TimerStatus;
  durationMs: number;
  startedAt: number | null;
  accumulatedMs: number;
}

export interface ProfileDTO {
  xp: number;
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  dailyGoal: number;
  timezone: string;
  todayFocusMs: number;
  goalMet: boolean;
  streakDays: number;
}

export interface DailyTrendPoint {
  date: string;
  label: string;
  minutes: number;
}

export interface TypeBreakdownPoint {
  type: ActivityType;
  label: string;
  minutes: number;
}

export interface CategoryBreakdownPoint {
  category: string;
  minutes: number;
}

export interface CategoryEstimateDTO {
  category: string;
  sampleCount: number;
  avgEstimateMin: number;
  avgActualMin: number;
  suggestedMin: number;
  varianceMin: number;
}

export interface HeatmapPoint {
  date: string;
  minutes: number;
  level: 0 | 1 | 2 | 3 | 4;
}

export interface RecentSessionDTO {
  id: string;
  activityId: string;
  activityTitle: string;
  activityType: ActivityType;
  startedAt: string;
  durationMs: number;
  note: string | null;
}

export interface AchievementDTO {
  id: string;
  title: string;
  description: string;
  unlocked: boolean;
  unlockedAt: string | null;
  unlockedDay: string | null;
}

export interface AnalyticsDTO {
  todayFocusMs: number;
  todaySessionsCount: number;
  totalFocusMs: number;
  completedCount: number;
  queuedCount: number;
  pausedCount: number;
  dailyTrend: DailyTrendPoint[];
  typeBreakdown: TypeBreakdownPoint[];
  todayTypeBreakdown: TypeBreakdownPoint[];
  categoryBreakdown: CategoryBreakdownPoint[];
  categoryEstimates: CategoryEstimateDTO[];
  heatmap: HeatmapPoint[];
  recentSessions: RecentSessionDTO[];
  achievements: AchievementDTO[];
}

export interface WorkspaceStateDTO {
  version: number;
  activities: ActivityDTO[];
  currentActivity: ActivityDTO | null;
  nextActivity: ActivityDTO | null;
  timer: TimerSnapshotDTO;
  profile: ProfileDTO;
  analytics: AnalyticsDTO;
}

export interface HourlyFocusPoint {
  hour: number;
  label: string;
  minutes: number;
  sessions: number;
}

export interface RotatedTaskSummaryDTO {
  id: string;
  title: string;
  category: string;
  type: ActivityType;
  status: QueueStatus;
  rotateCount: number;
  totalMinutes: number;
  estimateMin: number;
}

export interface EstimateComparisonDTO {
  activityId: string;
  title: string;
  category: string;
  type: ActivityType;
  estimateMin: number;
  sessionCount: number;
  plannedMin: number;
  actualMin: number;
  varianceMin: number;
}

export interface WeeklyReviewSessionDTO {
  id: string;
  activityId: string;
  activityTitle: string;
  activityCategory: string;
  activityType: ActivityType;
  startedAt: string;
  durationMs: number;
  note: string | null;
}

export interface WeeklyReviewDTO {
  weekStart: string;
  weekEnd: string;
  timezone: string;
  totalFocusMs: number;
  sessionCount: number;
  notedCount: number;
  hourlyFocus: HourlyFocusPoint[];
  bestHours: HourlyFocusPoint[];
  mostRotatedTasks: RotatedTaskSummaryDTO[];
  estimateComparisons: EstimateComparisonDTO[];
  categoryEstimates: CategoryEstimateDTO[];
  sessions: WeeklyReviewSessionDTO[];
}

export interface MlPredictionDTO {
  predictedType: ActivityType;
  confidence: number;
  uncertain: boolean;
  reason: string | null;
  probabilities: Record<ActivityType, number> | null;
  modelVersion: string;
  source: "ml" | "fallback";
}

export interface MlStatusDTO {
  online: boolean;
  modelVersion: string;
  correctionsLearned: number;
  acceptedSamples: number;
  feedbackSamples: number;
  pendingCorrections: number;
  pendingFeedback: number;
  retrainIntervalSeconds: number;
}
