"use client";

import { memo } from "react";
import dynamic from "next/dynamic";
import { Award, Download, Flame, History, Sparkles, Target, TrendingUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { ACTIVITY_TYPE_META, formatDurationCompact } from "@/lib/format";
import { buildDailyBalanceSummary } from "@/lib/energy-balance";
import type { AnalyticsDTO, ProfileDTO } from "@/types/flowstate";

const AnalyticsCharts = dynamic(
  () => import("@/components/analytics-charts").then((m) => m.AnalyticsCharts),
  {
    ssr: false,
    loading: () => (
      <div className="grid grid-cols-1 gap-4">
        <div className="h-[310px] animate-pulse rounded-xl border border-white/[0.08] bg-card/60" />
        <div className="h-[310px] animate-pulse rounded-xl border border-white/[0.08] bg-card/60" />
      </div>
    ),
  }
);

interface AnalyticsDashboardProps {
  profile: ProfileDTO;
  analytics: AnalyticsDTO;
  onEditGoal: () => void;
}

const BALANCE_RING_RADIUS = 40;
const BALANCE_RING_CIRCUMFERENCE = 2 * Math.PI * BALANCE_RING_RADIUS;

const HEATMAP_COLORS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: "bg-white/[0.04] border-white/[0.04]",
  1: "bg-emerald-950/80 border-emerald-900/60",
  2: "bg-emerald-700/70 border-emerald-600/50",
  3: "bg-emerald-500/80 border-emerald-400/50",
  4: "bg-emerald-400 border-emerald-300/60 shadow-[0_0_8px_rgba(52,211,153,0.35)]",
};

export const AnalyticsDashboard = memo(function AnalyticsDashboard({
  profile,
  analytics,
  onEditGoal,
}: AnalyticsDashboardProps) {
  const todayMin = Math.floor(profile.todayFocusMs / 60000);
  const goalPct =
    profile.dailyGoal > 0
      ? Math.min(100, Math.round((todayMin / profile.dailyGoal) * 100))
      : 0;

  const xpSpan = Math.max(1, profile.nextLevelXp - profile.currentLevelXp);
  const xpIntoLevel = Math.max(0, profile.xp - profile.currentLevelXp);
  const xpPct = Math.min(100, Math.round((xpIntoLevel / xpSpan) * 100));

  const heatmapWeeks: AnalyticsDTO["heatmap"][] = [];
  for (let i = 0; i < analytics.heatmap.length; i += 7) {
    heatmapWeeks.push(analytics.heatmap.slice(i, i + 7));
  }

  const dailyBalance = buildDailyBalanceSummary(
    analytics.todayTypeBreakdown ?? [],
    BALANCE_RING_CIRCUMFERENCE
  );

  return (
    <div className="space-y-4">
      {/* Top KPI Strip (2x2 rectangular cards inside 40% right column) */}
      <div className="grid grid-cols-2 gap-3.5">
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">
                Today&apos;s Focus
              </span>
              <button
                type="button"
                onClick={onEditGoal}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-primary transition-colors hover:bg-primary/10"
              >
                <Target className="h-3 w-3" />
                Edit Goal
              </button>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold tabular-nums">
                {todayMin}m
              </span>
              <span className="text-xs text-muted-foreground">
                / {profile.dailyGoal}m goal
              </span>
            </div>
            <Progress value={goalPct} className="mt-3 h-1.5" />
            <p className="mt-2 text-[11px] text-muted-foreground">
              {profile.goalMet
                ? "Daily goal reached"
                : `${Math.max(0, profile.dailyGoal - todayMin)}m remaining today`}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">
                Level &amp; XP
              </span>
              <Sparkles className="h-4 w-4 text-secondary" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold text-purple-300 tabular-nums">
                Lv.{profile.level}
              </span>
              <span className="font-mono text-xs text-muted-foreground">
                {profile.xp} XP
              </span>
            </div>
            <Progress
              value={xpPct}
              className="mt-3 h-1.5"
              indicatorClassName="bg-secondary"
            />
            <p className="mt-2 text-[11px] text-muted-foreground">
              {Math.max(0, profile.nextLevelXp - profile.xp)} XP to Lv.{profile.level + 1}
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">
                Active Streak
              </span>
              <Flame className="h-4 w-4 text-amber-400" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold tabular-nums">
                {profile.streakDays}
              </span>
              <span className="text-xs text-muted-foreground">
                {profile.streakDays === 1 ? "day" : "days"}
              </span>
            </div>
            <p className="mt-4 text-[11px] text-muted-foreground">
              {analytics.todaySessionsCount} focus{" "}
              {analytics.todaySessionsCount === 1 ? "session" : "sessions"} logged today
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">
                Cumulative Output
              </span>
              <TrendingUp className="h-4 w-4 text-primary" />
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="font-mono text-2xl font-semibold tabular-nums">
                {formatDurationCompact(analytics.totalFocusMs)}
              </span>
              <span className="text-xs text-muted-foreground">logged</span>
            </div>
            <p className="mt-4 text-[11px] text-muted-foreground">
              {analytics.completedCount} completed · {analytics.queuedCount} queued
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Today's Energy Balance Ring */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 pb-3">
          <div>
            <CardTitle>Today&apos;s Balance Ring</CardTitle>
            <CardDescription>
              Energy distribution across today&apos;s logged blocks
            </CardDescription>
          </div>
          <Badge variant="outline" className="text-[11px]">
            {dailyBalance.statusLabel}
          </Badge>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-6">
          <div className="relative flex h-28 w-28 shrink-0 items-center justify-center">
            <svg
              viewBox="0 0 104 104"
              className="h-28 w-28 -rotate-90"
              role="img"
              aria-label={`Today's activity balance: ${dailyBalance.totalMinutes} minutes`}
            >
              <circle
                cx="52"
                cy="52"
                r={BALANCE_RING_RADIUS}
                fill="none"
                stroke="rgba(255,255,255,0.08)"
                strokeWidth="12"
              />
              {dailyBalance.totalMinutes > 0 &&
                dailyBalance.segments.map((seg) =>
                  seg.minutes > 0 ? (
                    <circle
                      key={seg.type}
                      cx="52"
                      cy="52"
                      r={BALANCE_RING_RADIUS}
                      fill="none"
                      stroke={seg.color}
                      strokeWidth="12"
                      strokeDasharray={`${seg.dashLength} ${BALANCE_RING_CIRCUMFERENCE}`}
                      strokeDashoffset={seg.dashOffset}
                      strokeLinecap="butt"
                    />
                  ) : null
                )}
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="font-mono text-lg font-semibold tabular-nums text-foreground">
                {dailyBalance.totalMinutes}m
              </span>
              <span className="text-[10px] text-muted-foreground">today</span>
            </div>
          </div>

          <div className="grid min-w-[180px] flex-1 grid-cols-2 gap-x-4 gap-y-2.5 text-xs">
            {dailyBalance.segments.map((seg) => {
              const meta = ACTIVITY_TYPE_META[seg.type];
              return (
                <div
                  key={seg.type}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.05] bg-white/[0.02] px-2.5 py-1.5"
                >
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-muted-foreground">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dotClass}`} />
                    <span className="truncate">{seg.label}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[11px] text-foreground tabular-nums">
                    {seg.minutes}m
                    {dailyBalance.totalMinutes > 0 && (
                      <span className="ml-1 text-zinc-500">({seg.pct}%)</span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* Lazily loaded Recharts cards */}
      <AnalyticsCharts
        dailyTrend={analytics.dailyTrend}
        typeBreakdown={analytics.typeBreakdown}
      />

      {/* Heatmap Strip */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
          <div>
            <CardTitle>12-Week Consistency</CardTitle>
            <CardDescription>
              Daily focus intensity over the last 84 days
            </CardDescription>
          </div>
          <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <span>Less</span>
            {([0, 1, 2, 3, 4] as const).map((lvl) => (
              <span
                key={lvl}
                className={`inline-block h-2.5 w-2.5 rounded-[2px] border ${HEATMAP_COLORS[lvl]}`}
              />
            ))}
            <span>More</span>
          </div>
        </CardHeader>
        <CardContent>
          <div className="flex justify-between gap-1.5 overflow-x-auto pb-1">
            {heatmapWeeks.map((week, wIdx) => (
              <div key={wIdx} className="flex flex-col gap-1.5">
                {week.map((day) => (
                  <div
                    key={day.date}
                    title={`${day.date}: ${day.minutes}m`}
                    className={`h-3.5 w-3.5 rounded-[3px] border transition-colors sm:h-4 sm:w-4 ${HEATMAP_COLORS[day.level]}`}
                  />
                ))}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Recent Sessions + Milestones */}
      <div className="grid grid-cols-1 gap-4">
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
            <div>
              <CardTitle className="flex items-center gap-2">
                <History className="h-4 w-4 text-primary" />
                Recent Sessions
              </CardTitle>
              <CardDescription>
                Latest persisted focus blocks from PostgreSQL
              </CardDescription>
            </div>
            <div className="flex items-center gap-1.5">
              <a
                href="/api/export?format=csv"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-white/10 bg-white/[0.03] px-2 text-[11px] font-medium text-foreground transition-colors hover:border-white/20 hover:bg-white/[0.06]"
              >
                <Download className="h-3 w-3 text-primary" />
                CSV
              </a>
              <a
                href="/api/export?format=json"
                className="inline-flex h-7 items-center gap-1 rounded-md border border-white/10 bg-white/[0.03] px-2 text-[11px] font-medium text-foreground transition-colors hover:border-white/20 hover:bg-white/[0.06]"
              >
                <Download className="h-3 w-3 text-secondary" />
                JSON
              </a>
            </div>
          </CardHeader>
          <CardContent>
            {analytics.recentSessions.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No sessions logged yet. Start the timer to record your first block.
              </p>
            ) : (
              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {analytics.recentSessions.map((session) => {
                  const meta = ACTIVITY_TYPE_META[session.activityType];
                  return (
                    <div
                      key={session.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-foreground">
                          {session.activityTitle}
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          {meta.label} ·{" "}
                          {new Date(session.startedAt).toLocaleString("en-US", {
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                            timeZone: profile.timezone,
                          })}
                        </p>
                        {session.note && (
                          <p className="mt-1 truncate text-[11px] text-emerald-200/85">
                            &ldquo;{session.note}&rdquo;
                          </p>
                        )}
                      </div>
                      <Badge variant="outline" className="shrink-0 font-mono">
                        {formatDurationCompact(session.durationMs)}
                      </Badge>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Award className="h-4 w-4 text-secondary" />
              Milestones
            </CardTitle>
            <CardDescription>
              Unlocked directly from your focus and completion history
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2">
              {analytics.achievements.map((item) => (
                <div
                  key={item.id}
                  className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 transition-colors ${
                    item.unlocked
                      ? "border-secondary/35 bg-secondary/10"
                      : "border-white/[0.05] bg-white/[0.015] opacity-60"
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-foreground">{item.title}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {item.description}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-0.5">
                    <Badge variant={item.unlocked ? "secondary" : "outline"}>
                      {item.unlocked ? "Unlocked" : "Locked"}
                    </Badge>
                    {item.unlocked && item.unlockedDay && (
                      <span className="font-mono text-[10px] text-purple-300/80">
                        {new Date(`${item.unlockedDay}T00:00:00.000Z`).toLocaleDateString(
                          "en-US",
                          {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                            timeZone: "UTC",
                          }
                        )}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
});
