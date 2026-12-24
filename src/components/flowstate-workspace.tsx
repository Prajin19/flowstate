"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  BarChart3,
  Flame,
  LogOut,
  MessageSquarePlus,
  Plus,
  Sparkles,
  UserRound,
  X,
} from "lucide-react";
import { ActivityDialog } from "@/components/activity-dialog";
import { ActivityQueue } from "@/components/activity-queue";
import { AnalyticsDashboard } from "@/components/analytics-dashboard";
import { CompactPlayer } from "@/components/compact-player";
import { FocusStage } from "@/components/focus-stage";
import { GoalDialog } from "@/components/goal-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useActiveUser } from "@/hooks/use-active-user";
import { userScopedKey } from "@/lib/active-user";
import { authRequest } from "@/lib/auth-request";
import { subscribeWorkspaceSync } from "@/lib/cross-window-sync";
import { formatDurationCompact } from "@/lib/format";
import { isHabitDueForRequeue } from "@/lib/habits";
import { isoDateInTimeZone } from "@/lib/timezone";
import { useFlowstateStore } from "@/stores/flowstate-store";
import type { ActivityDTO, WorkspaceStateDTO } from "@/types/flowstate";

interface FlowstateWorkspaceProps {
  userId: string;
  initialState: WorkspaceStateDTO | null;
  dbError?: string | null;
}

export function FlowstateWorkspace({
  userId,
  initialState,
  dbError,
}: FlowstateWorkspaceProps) {
  useActiveUser(userId);
  const workspace = useFlowstateStore((s) => s.workspace) ?? initialState;
  const hydrate = useFlowstateStore((s) => s.hydrate);
  const applyRemoteState = useFlowstateStore((s) => s.applyRemoteState);
  const refreshState = useFlowstateStore((s) => s.refreshState);
  const queueAction = useFlowstateStore((s) => s.queueAction);
  const timerAction = useFlowstateStore((s) => s.timerAction);
  const updateProfile = useFlowstateStore((s) => s.updateProfile);
  const error = useFlowstateStore((s) => s.error);
  const setError = useFlowstateStore((s) => s.setError);
  const lastRewardBanner = useFlowstateStore((s) => s.lastRewardBanner);
  const clearRewardBanner = useFlowstateStore((s) => s.clearRewardBanner);
  const lastArchived = useFlowstateStore((s) => s.lastArchived);
  const clearLastArchived = useFlowstateStore((s) => s.clearLastArchived);
  const restoreActivity = useFlowstateStore((s) => s.restoreActivity);
  const pendingSessionNote = useFlowstateStore((s) => s.pendingSessionNote);
  const saveSessionNote = useFlowstateStore((s) => s.saveSessionNote);
  const dismissSessionNote = useFlowstateStore((s) => s.dismissSessionNote);
  const busy = useFlowstateStore((s) => s.busy);

  const [activityDialogOpen, setActivityDialogOpen] = useState(false);
  const [editingActivity, setEditingActivity] = useState<ActivityDTO | null>(null);
  const [goalDialogOpen, setGoalDialogOpen] = useState(false);
  const [sessionNoteDraft, setSessionNoteDraft] = useState("");
  const lastRecurringSyncDayRef = useRef<string | null>(null);
  const recurringSyncInFlightRef = useRef(false);

  useEffect(() => {
    setSessionNoteDraft("");
  }, [pendingSessionNote?.sessionId]);

  useEffect(() => {
    if (initialState) {
      hydrate(initialState);
    }
  }, [initialState, hydrate]);

  const activities = workspace?.activities;
  const profileTimezone = workspace?.profile.timezone;

  // Automatically sync browser timezone into Profile when still at default UTC
  useEffect(() => {
    if (profileTimezone !== "UTC") return;
    if (typeof window === "undefined") return;
    if (window.localStorage.getItem(userScopedKey("flowstate_tz_manual")) === "1") return;
    const browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (browserTz && browserTz !== "UTC") {
      void updateProfile({ timezone: browserTz });
    }
  }, [profileTimezone, updateProfile]);

  // Automatically re-queue recurring habits when their next scheduled day arrives
  useEffect(() => {
    if (!activities || !profileTimezone) return;
    const syncIfDue = async () => {
      if (recurringSyncInFlightRef.current) return;
      const todayStr = isoDateInTimeZone(new Date(), profileTimezone);
      const hasDue = activities.some((a) => isHabitDueForRequeue(a, todayStr));
      if (!hasDue || lastRecurringSyncDayRef.current === todayStr) return;

      recurringSyncInFlightRef.current = true;
      try {
        const ok = await queueAction("syncRecurring");
        if (ok) {
          lastRecurringSyncDayRef.current = todayStr;
        }
      } finally {
        recurringSyncInFlightRef.current = false;
      }
    };
    void syncIfDue();
    const id = window.setInterval(() => {
      void syncIfDue();
    }, 60_000);
    return () => window.clearInterval(id);
  }, [activities, profileTimezone, queueAction]);

  useEffect(() => {
    const unsubscribe = subscribeWorkspaceSync((remoteState) => {
      applyRemoteState(remoteState);
    });
    const onFocus = () => {
      void refreshState({ minIntervalMs: 5000 });
    };
    window.addEventListener("focus", onFocus);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", onFocus);
    };
  }, [applyRemoteState, refreshState]);

  const logOut = useCallback(async () => {
    try {
      await authRequest("/sign-out");
      window.location.replace("/login");
    } catch {
      setError("Could not log out. Check your connection and try again.");
    }
  }, [setError]);

  const openAddDialog = useCallback(() => {
    setEditingActivity(null);
    setActivityDialogOpen(true);
  }, []);

  const openEditDialog = useCallback((activity: ActivityDTO) => {
    setEditingActivity(activity);
    setActivityDialogOpen(true);
  }, []);

  const openGoalDialog = useCallback(() => {
    setGoalDialogOpen(true);
  }, []);

  const queuedActivities = useMemo(
    () => activities?.filter((a) => a.status === "QUEUED") ?? [],
    [activities]
  );

  // Global keyboard shortcuts: Space (start/pause), N (rotate next), C (complete current)
  useEffect(() => {
    if (!workspace) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
      if (activityDialogOpen || goalDialogOpen || pendingSessionNote) return;

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase() ?? "";
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable ||
        document.querySelector('[role="dialog"]')
      ) {
        return;
      }

      if (e.code === "Space") {
        if (tag === "BUTTON" || tag === "A" || target?.closest("button, a, [role='button']")) {
          return;
        }
        e.preventDefault();
        if (busy) return;
        if (workspace.timer.status === "RUNNING") {
          void timerAction("pause");
        } else if (workspace.currentActivity) {
          void timerAction("start", { activityId: workspace.currentActivity.id });
        }
        return;
      }

      if (e.key === "n" || e.key === "N") {
        if (queuedActivities.length >= 2 && !busy) {
          e.preventDefault();
          void queueAction("rotate");
        }
        return;
      }

      if (e.key === "c" || e.key === "C") {
        if (workspace.currentActivity && !busy) {
          e.preventDefault();
          void queueAction("complete");
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    workspace,
    queuedActivities.length,
    busy,
    activityDialogOpen,
    goalDialogOpen,
    pendingSessionNote,
    timerAction,
    queueAction,
  ]);

  return (
    <div className="flex min-h-screen flex-col lg:h-screen lg:overflow-hidden">
      {/* Top SaaS Navigation Bar */}
      <header className="shrink-0 border-b border-white/[0.07] bg-[#0b0d10]/90 backdrop-blur-md">
        <div className="flex w-full items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-primary/90 to-emerald-600 text-xs font-bold text-primary-foreground shadow-[0_0_20px_-4px_rgba(34,197,94,0.7)]">
              FS
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="sr-only text-sm font-semibold tracking-tight sm:not-sr-only">FLOWSTATE</span>
                <Badge variant="outline" className="hidden text-[10px] sm:inline-flex">
                  MVP
                </Badge>
              </div>
              <p className="hidden text-[11px] text-muted-foreground sm:block">
                Activity rotation &amp; focus execution
              </p>
            </div>
          </div>

          {workspace && (
            <div className="flex items-center gap-2 sm:gap-3">
              <div className="hidden items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.03] px-3 py-1 text-xs md:inline-flex">
                <Flame className="h-3.5 w-3.5 text-amber-400" />
                <span className="font-mono">{workspace.profile.streakDays}d</span>
              </div>
              <div className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-secondary/30 bg-secondary/10 px-3 py-1 text-xs text-purple-200">
                <Sparkles className="h-3.5 w-3.5 text-purple-300" />
                <span className="font-mono">
                  Lv.{workspace.profile.level}
                  <span className="hidden sm:inline"> · {workspace.profile.xp} XP</span>
                </span>
              </div>
              <Link
                href="/review"
                prefetch
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/10 bg-white/[0.03] px-3 text-xs font-medium text-foreground transition-colors hover:border-white/20 hover:bg-white/[0.06]"
              >
                <BarChart3 className="h-3.5 w-3.5 text-primary" />
                <span className="sr-only md:not-sr-only">Weekly Review</span>
              </Link>
              <Button type="button" size="sm" onClick={openAddDialog}>
                <Plus className="h-3.5 w-3.5" />
                <span className="sr-only md:not-sr-only">New Activity</span>
              </Button>
            </div>
          )}
          <div className="ml-1 flex items-center gap-1 sm:ml-2">
            <Link
              href="/account"
              aria-label="Your account"
              title="Your account"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-foreground transition-colors hover:bg-white/[0.06]"
            >
              <UserRound className="h-3.5 w-3.5" />
            </Link>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8"
              onClick={() => void logOut()}
              aria-label="Log out"
              title="Log out"
            >
              <LogOut className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </header>

      {/* Main Split Workspace: Left 60% Static Centerpiece | Right 40% Scrollable Rectangular Boards */}
      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* Left Side (60%): Static centered stacked card centerpiece */}
        <section className="flex flex-col px-4 py-6 lg:h-full lg:w-[60%] lg:shrink-0 lg:items-center lg:justify-center lg:overflow-visible lg:px-8 lg:py-6">
          {dbError && (
            <div className="mb-3 flex w-full items-start gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
              <div>
                <p className="font-medium">Database connection unavailable</p>
                <p className="mt-0.5 text-amber-200/80">
                  {dbError} If it keeps happening, check the server logs and the database
                  settings.
                </p>
              </div>
            </div>
          )}

          {error && (
            <div className="mb-3 flex w-full items-center justify-between gap-3 rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {pendingSessionNote && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void saveSessionNote(pendingSessionNote.sessionId, sessionNoteDraft);
              }}
              className="mb-3 w-full space-y-2 rounded-xl border border-primary/40 bg-primary/10 px-4 py-3 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-200">
                  <MessageSquarePlus className="h-3.5 w-3.5 text-primary" />
                  Block ended ({formatDurationCompact(pendingSessionNote.durationMs)} · +
                  {pendingSessionNote.xpEarned} XP) — What did you get done?
                </span>
                <span className="truncate text-[11px] text-emerald-300/80">
                  {pendingSessionNote.activityTitle}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={sessionNoteDraft}
                  onChange={(e) => setSessionNoteDraft(e.target.value)}
                  placeholder="Quick win, milestone, or blocker for your weekly review..."
                  className="h-8 flex-1 border-white/15 bg-black/30 text-xs"
                  maxLength={500}
                  autoFocus
                />
                <Button type="submit" size="sm" className="h-8" disabled={busy}>
                  Save Note
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 text-muted-foreground"
                  onClick={dismissSessionNote}
                >
                  Skip
                </Button>
              </div>
            </form>
          )}

          {lastRewardBanner && !pendingSessionNote && (
            <div className="mb-3 flex w-full items-center justify-between gap-3 rounded-xl border border-primary/35 bg-primary/10 px-4 py-2.5 text-xs text-emerald-200">
              <span>{lastRewardBanner}</span>
              <button type="button" onClick={clearRewardBanner}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {lastArchived && (
            <div className="mb-3 flex w-full items-center justify-between gap-3 rounded-xl border border-white/15 bg-white/[0.04] px-4 py-2.5 text-xs text-foreground">
              <span>
                Removed &ldquo;{lastArchived.title}&rdquo; — focus history and XP preserved.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void restoreActivity(lastArchived.id)}
                  className="font-medium text-primary hover:underline"
                >
                  Undo
                </button>
                <button type="button" onClick={clearLastArchived}>
                  <X className="h-3.5 w-3.5 text-muted-foreground" />
                </button>
              </div>
            </div>
          )}

          {workspace && (
            <div className="flex w-full flex-1 items-center justify-center min-h-0">
              <FocusStage
                queuedActivities={queuedActivities}
                timer={workspace.timer}
                onAddActivity={openAddDialog}
              />
            </div>
          )}
        </section>

        {/* Right Side (Strictly 40%): Independent scrollable rectangular boards */}
        {workspace && (
          <aside className="flex-1 space-y-5 px-4 py-5 pb-24 lg:h-full lg:w-[40%] lg:flex-none lg:overflow-y-auto lg:pl-2.5 lg:pr-7 lg:py-5 lg:pb-24">
            <ActivityQueue
              activities={workspace.activities}
              onAddActivity={openAddDialog}
              onEditActivity={openEditDialog}
            />

            <AnalyticsDashboard
              profile={workspace.profile}
              analytics={workspace.analytics}
              onEditGoal={openGoalDialog}
            />
          </aside>
        )}
      </main>

      {workspace && (
        <>
          <CompactPlayer
            currentActivity={workspace.currentActivity}
            nextActivity={workspace.nextActivity}
            timer={workspace.timer}
          />

          <ActivityDialog
            open={activityDialogOpen}
            onOpenChange={setActivityDialogOpen}
            editingActivity={editingActivity}
          />

          <GoalDialog
            open={goalDialogOpen}
            onOpenChange={setGoalDialogOpen}
            currentGoal={workspace.profile.dailyGoal}
            currentTimezone={workspace.profile.timezone}
          />
        </>
      )}
    </div>
  );
}
