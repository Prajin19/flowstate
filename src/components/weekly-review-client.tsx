"use client";

import { useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Download,
  MessageSquare,
  Pencil,
  RefreshCw,
  Scale,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useActiveUser } from "@/hooks/use-active-user";
import { apiRequest } from "@/lib/api-client";
import { ACTIVITY_TYPE_META, formatDurationCompact } from "@/lib/format";
import type { WeeklyReviewDTO, WeeklyReviewSessionDTO } from "@/types/flowstate";

interface WeeklyReviewClientProps {
  userId: string;
  initialReview: WeeklyReviewDTO | null;
  dbError?: string | null;
}

export function WeeklyReviewClient({
  userId,
  initialReview,
  dbError,
}: WeeklyReviewClientProps) {
  useActiveUser(userId);
  const [sessions, setSessions] = useState<WeeklyReviewSessionDTO[]>(
    initialReview?.sessions ?? []
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const notedCount = sessions.filter((s) => s.note && s.note.trim().length > 0).length;
  const maxHourMinutes = Math.max(
    1,
    ...(initialReview?.hourlyFocus.map((h) => h.minutes) ?? [1])
  );

  async function handleSaveNote(sessionId: string) {
    setSaving(true);
    setSaveError(null);
    try {
      const res = await apiRequest<{ session: { id: string; note: string | null } }>(
        `/api/sessions/${sessionId}`,
        {
          method: "PATCH",
          body: JSON.stringify({ note: draftNote }),
        }
      );
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, note: res.session.note } : s))
      );
      setEditingId(null);
      setDraftNote("");
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Failed to save note");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="border-b border-white/[0.07] bg-[#0b0d10]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              prefetch
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-xs font-medium text-foreground transition-colors hover:border-white/20 hover:bg-white/[0.06]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Workspace
            </Link>
            <div>
              <h1 className="text-sm font-semibold tracking-tight">Weekly Review</h1>
              {initialReview && (
                <p className="text-[11px] text-muted-foreground">
                  {initialReview.weekStart} to {initialReview.weekEnd} ·{" "}
                  {initialReview.timezone}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <a
              href="/api/export?format=csv"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 text-xs font-medium text-foreground transition-colors hover:border-white/20 hover:bg-white/[0.06]"
            >
              <Download className="h-3.5 w-3.5 text-primary" />
              CSV
            </a>
            <a
              href="/api/export?format=json"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-2.5 text-xs font-medium text-foreground transition-colors hover:border-white/20 hover:bg-white/[0.06]"
            >
              <Download className="h-3.5 w-3.5 text-secondary" />
              JSON
            </a>
            <Badge variant="outline" className="hidden font-mono text-xs sm:inline-flex">
              7-Day Insights
            </Badge>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
        {dbError && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div>
              <p className="font-medium">Database connection unavailable</p>
              <p className="mt-0.5 text-amber-200/80">{dbError}</p>
            </div>
          </div>
        )}

        {saveError && (
          <div className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
            {saveError}
          </div>
        )}

        {initialReview && (
          <>
            {/* Summary KPI Row */}
            <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
              <Card>
                <CardContent className="p-4">
                  <span className="text-xs text-muted-foreground">Weekly Focus</span>
                  <p className="mt-1.5 font-mono text-2xl font-semibold tabular-nums">
                    {formatDurationCompact(initialReview.totalFocusMs)}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {initialReview.sessionCount}{" "}
                    {initialReview.sessionCount === 1 ? "block" : "blocks"} logged
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <span className="text-xs text-muted-foreground">Peak Focus Hour</span>
                  <p className="mt-1.5 font-mono text-2xl font-semibold text-primary tabular-nums">
                    {initialReview.bestHours[0]?.label ?? "—"}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {initialReview.bestHours[0]
                      ? `${initialReview.bestHours[0].minutes}m across ${initialReview.bestHours[0].sessions} blocks`
                      : "Log blocks to detect peaks"}
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <span className="text-xs text-muted-foreground">Session Notes</span>
                  <p className="mt-1.5 font-mono text-2xl font-semibold text-purple-300 tabular-nums">
                    {notedCount}/{sessions.length}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Reflections captured this week
                  </p>
                </CardContent>
              </Card>

              <Card>
                <CardContent className="p-4">
                  <span className="text-xs text-muted-foreground">Top Rotated</span>
                  <p className="mt-1.5 truncate text-base font-semibold text-foreground">
                    {initialReview.mostRotatedTasks[0]?.title ?? "None yet"}
                  </p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {initialReview.mostRotatedTasks[0]
                      ? `Rotated ${initialReview.mostRotatedTasks[0].rotateCount}x`
                      : "No queue rotations recorded"}
                  </p>
                </CardContent>
              </Card>
            </div>

            {/* Best Hours & Most-Rotated Tasks */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-primary" />
                    Best Hours ({initialReview.timezone})
                  </CardTitle>
                  <CardDescription>
                    Focus minutes grouped by local hour of day over the past 7 days
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {initialReview.bestHours.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {initialReview.bestHours.map((h, idx) => (
                        <Badge
                          key={h.hour}
                          variant={idx === 0 ? "default" : "outline"}
                          className="font-mono text-xs"
                        >
                          #{idx + 1} {h.label} · {h.minutes}m
                        </Badge>
                      ))}
                    </div>
                  )}

                  <div className="flex h-36 items-end gap-1 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 pb-2 pt-4">
                    {initialReview.hourlyFocus.map((h) => {
                      const heightPct =
                        h.minutes > 0
                          ? Math.max(8, Math.round((h.minutes / maxHourMinutes) * 100))
                          : 3;
                      const isPeak = initialReview.bestHours.some((b) => b.hour === h.hour);
                      return (
                        <div
                          key={h.hour}
                          title={`${h.label}: ${h.minutes}m (${h.sessions} blocks)`}
                          className="flex h-full flex-1 flex-col items-center justify-end gap-1"
                        >
                          <div
                            className={`w-full rounded-t-sm transition-all ${
                              h.minutes === 0
                                ? "bg-white/[0.05]"
                                : isPeak
                                ? "bg-primary shadow-[0_0_10px_rgba(34,197,94,0.35)]"
                                : "bg-primary/45"
                            }`}
                            style={{ height: `${heightPct}%` }}
                          />
                        </div>
                      );
                    })}
                  </div>
                  <div className="flex justify-between font-mono text-[10px] text-muted-foreground">
                    <span>12 AM</span>
                    <span>6 AM</span>
                    <span>12 PM</span>
                    <span>6 PM</span>
                    <span>11 PM</span>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <RefreshCw className="h-4 w-4 text-secondary" />
                    Most-Rotated Tasks
                  </CardTitle>
                  <CardDescription>
                    Tasks moved back in the queue most frequently before completion
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {initialReview.mostRotatedTasks.length === 0 ? (
                    <p className="py-10 text-center text-xs text-muted-foreground">
                      No task rotations tracked yet. Use Rotate Next or Smart Rotate to see
                      which tasks get deferred most.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {initialReview.mostRotatedTasks.map((task) => {
                        const meta = ACTIVITY_TYPE_META[task.type];
                        return (
                          <div
                            key={task.id}
                            className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-xs font-medium text-foreground">
                                {task.title}
                              </p>
                              <p className="text-[11px] text-muted-foreground">
                                {meta.label} · {task.category} · {task.totalMinutes}m logged
                              </p>
                            </div>
                            <Badge variant="outline" className="shrink-0 font-mono text-xs">
                              {task.rotateCount}x rotated
                            </Badge>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* Estimate vs Actual */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Scale className="h-4 w-4 text-primary" />
                  Estimate vs. Actual Time
                </CardTitle>
                <CardDescription>
                  Planned target blocks (sessions × estimate) compared to actual logged focus
                  time this week
                </CardDescription>
              </CardHeader>
              <CardContent>
                {initialReview.estimateComparisons.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted-foreground">
                    Complete focus sessions this week to compare planned estimates with actual
                    duration.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {initialReview.estimateComparisons.map((item) => {
                      const ratio =
                        item.plannedMin > 0
                          ? Math.min(160, Math.round((item.actualMin / item.plannedMin) * 100))
                          : 100;
                      const varianceLabel =
                        item.varianceMin === 0
                          ? "On target"
                          : item.varianceMin > 0
                          ? `+${item.varianceMin}m over`
                          : `${Math.abs(item.varianceMin)}m under`;
                      return (
                        <div
                          key={item.activityId}
                          className="space-y-1.5 rounded-lg border border-white/[0.06] bg-white/[0.02] p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="truncate font-medium text-foreground">
                                {item.title}
                              </span>
                              <span className="text-[11px] text-muted-foreground">
                                ({item.sessionCount}{" "}
                                {item.sessionCount === 1 ? "block" : "blocks"} ·{" "}
                                {item.estimateMin}m est)
                              </span>
                            </div>
                            <div className="flex items-center gap-2 font-mono text-[11px]">
                              <span className="text-muted-foreground">
                                Est {item.plannedMin}m vs Actual {item.actualMin}m
                              </span>
                              <Badge
                                variant={
                                  item.varianceMin > 0
                                    ? "warning"
                                    : item.varianceMin === 0
                                    ? "default"
                                    : "outline"
                                }
                              >
                                {varianceLabel}
                              </Badge>
                            </div>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                            <div
                              className={`h-full rounded-full ${
                                item.varianceMin > 0 ? "bg-amber-400" : "bg-primary"
                              }`}
                              style={{ width: `${Math.min(100, ratio)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Learned Category Block Lengths */}
            {initialReview.categoryEstimates.length > 0 && (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Clock className="h-4 w-4 text-primary" />
                    Suggested Block Lengths by Category
                  </CardTitle>
                  <CardDescription>
                    Learned from completed tasks&apos; actual time vs. original estimates
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {initialReview.categoryEstimates.map((cat) => (
                      <div
                        key={cat.category}
                        className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-white/[0.02] px-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-foreground">
                            {cat.category}
                          </p>
                          <p className="text-[11px] text-muted-foreground">
                            Avg {cat.avgActualMin}m actual vs {cat.avgEstimateMin}m est (
                            {cat.sampleCount} {cat.sampleCount === 1 ? "task" : "tasks"})
                          </p>
                        </div>
                        <Badge variant="default" className="shrink-0 font-mono">
                          Use {cat.suggestedMin}m
                        </Badge>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {/* Session Notes Feed */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <MessageSquare className="h-4 w-4 text-purple-300" />
                  Weekly Session Notes
                </CardTitle>
                <CardDescription>
                  &ldquo;What did you get done?&rdquo; notes captured after each block
                </CardDescription>
              </CardHeader>
              <CardContent>
                {sessions.length === 0 ? (
                  <p className="py-8 text-center text-xs text-muted-foreground">
                    No focus sessions logged during this 7-day window.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {sessions.map((session) => {
                      const meta = ACTIVITY_TYPE_META[session.activityType];
                      const isEditing = editingId === session.id;
                      return (
                        <div
                          key={session.id}
                          className="rounded-lg border border-white/[0.06] bg-white/[0.02] p-3"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-medium text-foreground">
                                  {session.activityTitle}
                                </span>
                                <Badge variant={meta.badgeVariant} className="text-[10px]">
                                  {meta.label}
                                </Badge>
                              </div>
                              <p className="mt-0.5 text-[11px] text-muted-foreground">
                                {new Date(session.startedAt).toLocaleString("en-US", {
                                  weekday: "short",
                                  month: "short",
                                  day: "numeric",
                                  hour: "numeric",
                                  minute: "2-digit",
                                  timeZone: initialReview.timezone,
                                })}{" "}
                                · {formatDurationCompact(session.durationMs)}
                              </p>
                            </div>

                            {!isEditing && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-[11px]"
                                onClick={() => {
                                  setEditingId(session.id);
                                  setDraftNote(session.note ?? "");
                                }}
                              >
                                <Pencil className="h-3 w-3" />
                                {session.note ? "Edit Note" : "Add Note"}
                              </Button>
                            )}
                          </div>

                          {isEditing ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                void handleSaveNote(session.id);
                              }}
                              className="mt-2 flex flex-wrap items-center gap-2"
                            >
                              <Input
                                value={draftNote}
                                onChange={(e) => setDraftNote(e.target.value)}
                                placeholder="What did you get done?"
                                className="h-8 flex-1 text-xs"
                                maxLength={500}
                                autoFocus
                              />
                              <Button type="submit" size="sm" className="h-8" disabled={saving}>
                                Save
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-8"
                                onClick={() => setEditingId(null)}
                              >
                                Cancel
                              </Button>
                            </form>
                          ) : session.note ? (
                            <p className="mt-2 rounded-md border border-primary/20 bg-primary/[0.06] px-2.5 py-1.5 text-xs text-emerald-100">
                              <Sparkles className="mr-1.5 inline h-3 w-3 text-primary" />
                              {session.note}
                            </p>
                          ) : (
                            <p className="mt-1.5 text-[11px] italic text-zinc-500">
                              No note recorded for this block.
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </main>
    </div>
  );
}
