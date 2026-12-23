"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import {
  Bell,
  BellOff,
  CheckCircle2,
  Clock,
  Coffee,
  Flame,
  Plus,
  RefreshCw,
  Repeat,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { FocusTimerPanel } from "@/components/focus-timer-panel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { computeBreakSuggestion } from "@/lib/energy-balance";
import { formatRecurrenceLabel } from "@/lib/habits";
import { computeDeckCardTransform, getFocusDeckState } from "@/lib/focus-deck";
import {
  ACTIVITY_TYPE_META,
  formatDurationCompact,
  priorityLabel,
} from "@/lib/format";
import { requestNotificationPermission } from "@/lib/notify";
import { useFlowstateStore } from "@/stores/flowstate-store";
import type { ActivityDTO, TimerSnapshotDTO } from "@/types/flowstate";

interface FocusStageProps {
  queuedActivities: ActivityDTO[];
  timer: TimerSnapshotDTO;
  onAddActivity: () => void;
}

const ROTATION_ANIMATION_MS = 500;

export function FocusStage({
  queuedActivities,
  timer,
  onAddActivity,
}: FocusStageProps) {
  const busy = useFlowstateStore((s) => s.busy);
  const timerAction = useFlowstateStore((s) => s.timerAction);
  const queueAction = useFlowstateStore((s) => s.queueAction);
  const soundEnabled = useFlowstateStore((s) => s.soundEnabled);
  const setSoundEnabled = useFlowstateStore((s) => s.setSoundEnabled);
  const notificationsEnabled = useFlowstateStore((s) => s.notificationsEnabled);
  const setNotificationsEnabled = useFlowstateStore((s) => s.setNotificationsEnabled);
  const recentSessions = useFlowstateStore(
    (s) => s.workspace?.analytics.recentSessions ?? []
  );
  const takeRestorativeBreak = useFlowstateStore((s) => s.takeRestorativeBreak);
  const subtaskAction = useFlowstateStore((s) => s.subtaskAction);

  const [outgoingId, setOutgoingId] = useState<string | null>(null);
  const [prefsHydrated, setPrefsHydrated] = useState(false);
  const [dismissedBreakSessionId, setDismissedBreakSessionId] = useState<string | null>(null);
  const [newStepDraft, setNewStepDraft] = useState("");
  const rotationLockRef = useRef(false);
  const mountedRef = useRef(true);
  const timeoutRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    setPrefsHydrated(true);
    return () => {
      mountedRef.current = false;
      if (timeoutRef.current !== null) {
        window.clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  const currentActivity = queuedActivities[0] ?? null;
  const nextActivity = queuedActivities[1] ?? null;
  const isRotating = outgoingId !== null;
  const breakSuggestion = useMemo(
    () =>
      computeBreakSuggestion({
        recentSessions,
        activities: queuedActivities,
        currentActivity,
      }),
    [recentSessions, queuedActivities, currentActivity]
  );
  const showBreakSuggestion =
    breakSuggestion !== null &&
    dismissedBreakSessionId !== breakSuggestion.triggerSessionId;
  const deck = getFocusDeckState({
    queuedCount: queuedActivities.length,
    busy,
    isRotating,
  });

  const displaySoundEnabled = prefsHydrated ? soundEnabled : true;
  const displayNotificationsEnabled = prefsHydrated ? notificationsEnabled : false;

  async function toggleNotifications() {
    if (notificationsEnabled) {
      setNotificationsEnabled(false);
      return;
    }
    const permission = await requestNotificationPermission();
    setNotificationsEnabled(permission === "granted");
  }

  function handleRotate(mode: "rotate" | "smartRotate") {
    if (!deck.canRotate || !currentActivity || rotationLockRef.current) return;

    rotationLockRef.current = true;
    setOutgoingId(currentActivity.id);
    void queueAction(mode);

    if (timeoutRef.current !== null) {
      window.clearTimeout(timeoutRef.current);
    }
    timeoutRef.current = window.setTimeout(() => {
      timeoutRef.current = null;
      if (mountedRef.current) {
        setOutgoingId(null);
      }
      rotationLockRef.current = false;
    }, ROTATION_ANIMATION_MS);
  }

  // Keep DOM order stable by activity.id so Chromium never cancels CSS transitions via insertBefore on rotate
  const { stableDomCards, deckIndexById } = useMemo(() => {
    const indexMap = new Map<string, number>();
    queuedActivities.forEach((a, idx) => indexMap.set(a.id, idx));
    const sorted = [...queuedActivities].sort((a, b) => a.id.localeCompare(b.id));
    return { stableDomCards: sorted, deckIndexById: indexMap };
  }, [queuedActivities]);

  if (queuedActivities.length === 0) {
    return (
      <div className="relative mx-auto my-auto flex w-full max-w-[670px] flex-1 items-stretch min-h-0 lg:h-[87%] lg:max-h-[620px] lg:flex-none">
        <Card className="relative z-10 flex w-full flex-col justify-between overflow-hidden rounded-[4rem] border-white/[0.15] bg-gradient-to-b from-[#161d28] via-[#11161f] to-[#0c1016] shadow-[0_24px_60px_-18px_rgba(0,0,0,0.9)] backdrop-blur-none lg:h-full">
          <div className="pointer-events-none absolute inset-x-20 top-0 h-[2px] bg-gradient-to-r from-transparent via-primary/85 to-transparent" />
          <div className="pointer-events-none absolute inset-x-20 bottom-0 h-[2px] bg-gradient-to-r from-transparent via-primary/85 to-transparent" />
          <CardContent className="relative flex h-full flex-col items-center justify-center p-7 text-center sm:p-9">
            <div className="flex w-full flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-white/[0.015] px-6 py-10">
              <p className="text-sm font-medium text-foreground">
                Your rotation queue is currently empty
              </p>
              <p className="mt-1 max-w-sm text-xs text-muted-foreground">
                Add a task, break, or study block to start rotating through focused work sessions.
              </p>
              <Button type="button" className="mt-4" onClick={onAddActivity}>
                <Plus className="h-4 w-4" />
                Add First Activity
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  const total = queuedActivities.length;

  return (
    <div
      data-deck-total={total}
      className="relative mx-auto my-auto flex w-full max-w-[670px] flex-1 items-stretch min-h-0 lg:h-[87%] lg:min-h-[520px] lg:max-h-[620px] lg:flex-none"
    >
      {stableDomCards.map((activity) => {
        const index = deckIndexById.get(activity.id) ?? 0;
        const isFront = index === 0;
        const isMovingToBack = activity.id === outgoingId;
        const { tx, ty, rot, scale, zIndex } = computeDeckCardTransform(index, total);
        const typeMeta = ACTIVITY_TYPE_META[activity.type];

        const deckStyle = {
          ...(isMovingToBack
            ? {}
            : {
              zIndex,
              transform: `translate3d(${tx}px, ${ty}px, 0) rotate(${rot}deg) scale(${scale})`,
            }),
          "--deck-tx": `${tx}px`,
          "--deck-ty": `${ty}px`,
          "--deck-rot": `${rot}deg`,
          "--deck-scale": scale,
        } as CSSProperties;

        // Keep outgoing card looking like a crisp front card during lift so content doesn't vanish at t=0
        const surfaceClass =
          isFront || isMovingToBack
            ? "border-white/[0.15] bg-gradient-to-b from-[#161d28] via-[#11161f] to-[#0c1016] shadow-[0_24px_60px_-18px_rgba(0,0,0,0.92)]"
            : index % 2 === 1
              ? "border-emerald-400/50 bg-gradient-to-br from-[#17382d] via-[#11251f] to-[#0c1715] shadow-[0_18px_45px_-15px_rgba(0,0,0,0.85)]"
              : "border-purple-400/45 bg-gradient-to-br from-[#2b2245] via-[#1c1830] to-[#121020] shadow-[0_18px_45px_-15px_rgba(0,0,0,0.85)]";

        const isRunningHere = isFront && timer.status === "RUNNING";
        const isPausedHere = isFront && timer.status === "PAUSED";

        return (
          <Card
            key={activity.id}
            data-deck-card={activity.id}
            data-deck-index={index}
            aria-hidden={!isFront}
            style={deckStyle}
            className={`${isFront ? "relative" : "pointer-events-none absolute inset-0"
              } lg:absolute lg:inset-0 flex w-full flex-col justify-between overflow-hidden rounded-[4rem] backdrop-blur-none will-change-transform lg:h-full ${surfaceClass} ${isMovingToBack ? "animate-solitaire-to-back" : "deck-card-transition"
              }`}
          >
            <div className="pointer-events-none absolute inset-x-20 top-0 h-[2px] bg-gradient-to-r from-transparent via-primary/85 to-transparent" />
            <div className="pointer-events-none absolute inset-x-20 bottom-0 h-[2px] bg-gradient-to-r from-transparent via-primary/85 to-transparent" />
            <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_15%_0%,rgba(34,197,94,0.09),transparent_45%)]" />

            <CardContent
              className={`relative flex h-full flex-col justify-between gap-3 overflow-y-auto p-7 transition-opacity duration-500 ease-in-out sm:p-9 ${isFront || isMovingToBack ? "opacity-100" : "opacity-35"
                }`}
            >
              {/* Top Status & Audio/Notification Bar */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${isRunningHere
                      ? "animate-pulse bg-primary"
                      : isPausedHere
                        ? "bg-amber-400"
                        : "bg-zinc-500"
                      }`}
                  />
                  <span className="text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
                    {isFront
                      ? isRunningHere
                        ? "Active Focus Session"
                        : isPausedHere
                          ? "Session Paused"
                          : "Up Next in Rotation"
                      : `Queued #${index + 1}`}
                  </span>
                </div>

                {isFront && (
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      title={
                        displaySoundEnabled
                          ? "Mute completion chime"
                          : "Enable completion chime"
                      }
                      onClick={() => setSoundEnabled(!soundEnabled)}
                    >
                      {displaySoundEnabled ? (
                        <Volume2 className="h-4 w-4 text-primary" />
                      ) : (
                        <VolumeX className="h-4 w-4" />
                      )}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      title={
                        displayNotificationsEnabled
                          ? "Disable desktop notifications"
                          : "Enable desktop notifications"
                      }
                      onClick={toggleNotifications}
                    >
                      {displayNotificationsEnabled ? (
                        <Bell className="h-4 w-4 text-purple-400" />
                      ) : (
                        <BellOff className="h-4 w-4" />
                      )}
                    </Button>
                  </div>
                )}
              </div>

              {/* Activity Details & Rotation Actions */}
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={typeMeta.badgeVariant}>{typeMeta.label}</Badge>
                  <Badge variant="outline">{activity.category}</Badge>
                  <Badge variant="outline">
                    Priority: {priorityLabel(activity.priority)}
                  </Badge>
                  {formatRecurrenceLabel(activity.recurrence, activity.recurrenceDays) && (
                    <Badge variant="outline" className="gap-1 text-emerald-300/90">
                      <Repeat className="h-3 w-3" />
                      {formatRecurrenceLabel(activity.recurrence, activity.recurrenceDays)}
                    </Badge>
                  )}
                  {activity.habitStreak > 0 && (
                    <Badge variant="outline" className="gap-1 text-amber-300">
                      <Flame className="h-3 w-3" />
                      {activity.habitStreak} streak
                    </Badge>
                  )}
                </div>

                <div>
                  <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl xl:leading-tight">
                    {activity.title}
                  </h1>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="h-3.5 w-3.5 text-primary/80" />
                      Target block: {activity.estimateMin}m
                    </span>
                    <span>Logged total: {formatDurationCompact(activity.totalMs)}</span>
                    {activity.deadline && (
                      <span>
                        Due:{" "}
                        {new Date(activity.deadline).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                        })}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {deck.hasMultipleTasks && (
                    <>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        tabIndex={isFront ? 0 : -1}
                        disabled={!isFront || !deck.canRotate}
                        onClick={() => handleRotate("rotate")}
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Rotate Next
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        tabIndex={isFront ? 0 : -1}
                        disabled={!isFront || !deck.canRotate}
                        title="Smart Rotate: next by deadline, priority, idle time & energy balance"
                        onClick={() => handleRotate("smartRotate")}
                      >
                        <Sparkles className="h-3.5 w-3.5 text-primary" />
                        Smart Rotate
                      </Button>
                    </>
                  )}
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    tabIndex={isFront ? 0 : -1}
                    disabled={!isFront || busy || isRotating}
                    onClick={() => queueAction("complete")}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Complete Activity
                  </Button>
                </div>
              </div>

              {isFront && showBreakSuggestion && breakSuggestion && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-secondary/35 bg-secondary/10 px-3.5 py-2.5 text-xs">
                  <div className="flex min-w-0 items-center gap-2 text-purple-100">
                    <Coffee className="h-4 w-4 shrink-0 text-purple-300" />
                    <span className="truncate">
                      {breakSuggestion.productiveMinutes}m Productive block done — take a{" "}
                      {breakSuggestion.recommendedBreakMin}m Restorative break?
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      className="h-7 px-2.5 text-[11px]"
                      disabled={busy || isRotating}
                      onClick={() => {
                        setDismissedBreakSessionId(breakSuggestion.triggerSessionId);
                        void takeRestorativeBreak({
                          activityId: breakSuggestion.restorativeActivity?.id,
                          durationMin: breakSuggestion.restorativeActivity
                            ? breakSuggestion.restorativeActivity.estimateMin
                            : breakSuggestion.recommendedBreakMin,
                        });
                      }}
                    >
                      {breakSuggestion.restorativeActivity
                        ? `Switch to ${breakSuggestion.restorativeActivity.title}`
                        : `Start ${breakSuggestion.recommendedBreakMin}m Break`}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-purple-200 hover:text-white"
                      title="Dismiss break suggestion"
                      onClick={() =>
                        setDismissedBreakSessionId(breakSuggestion.triggerSessionId)
                      }
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              )}

              <FocusTimerPanel
                activity={activity}
                timer={timer}
                isFront={isFront}
                busy={busy}
                isRotating={isRotating}
                onStart={(activityId) => timerAction("start", { activityId })}
                onPause={() => timerAction("pause")}
                onReset={() => timerAction("reset")}
                onSetDuration={(durationMs) =>
                  timerAction("setDuration", { durationMs })
                }
                onCompleteSession={() => timerAction("completeSession")}
              />

              {/* Subtasks Checklist */}
              {isFront && (
                <div className="space-y-1.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5 text-xs">
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span className="font-medium text-zinc-300">
                      Checklist{" "}
                      {activity.subtasks.length > 0 &&
                        `(${activity.subtasks.filter((s) => s.completed).length}/${activity.subtasks.length})`}
                    </span>
                    <span className="hidden font-mono text-[10px] text-zinc-500 sm:inline">
                      Space Start/Pause · N Rotate · C Complete
                    </span>
                  </div>
                  {activity.subtasks.length > 0 && (
                    <div className="max-h-24 space-y-1 overflow-y-auto pr-1">
                      {activity.subtasks.map((st) => (
                        <div
                          key={st.id}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                            <input
                              type="checkbox"
                              checked={st.completed}
                              onChange={(e) =>
                                void subtaskAction(activity.id, {
                                  action: "toggle",
                                  subtaskId: st.id,
                                  completed: e.target.checked,
                                })
                              }
                              className="h-3.5 w-3.5 rounded border-white/20 accent-emerald-500"
                            />
                            <span
                              className={`truncate ${
                                st.completed
                                  ? "text-zinc-500 line-through"
                                  : "text-zinc-200"
                              }`}
                            >
                              {st.title}
                            </span>
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              void subtaskAction(activity.id, {
                                action: "delete",
                                subtaskId: st.id,
                              })
                            }
                            className="text-[10px] text-zinc-500 hover:text-red-400"
                            title="Remove step"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = newStepDraft.trim();
                      if (!clean) return;
                      setNewStepDraft("");
                      void subtaskAction(activity.id, { action: "add", title: clean });
                    }}
                    className="flex items-center gap-1.5 pt-0.5"
                  >
                    <input
                      value={newStepDraft}
                      onChange={(e) => setNewStepDraft(e.target.value)}
                      placeholder="+ Add checklist step..."
                      className="h-7 flex-1 rounded-md border border-white/[0.08] bg-black/25 px-2 text-[11px] text-foreground placeholder:text-zinc-500 focus:border-primary/50 focus:outline-none"
                    />
                    {newStepDraft.trim().length > 0 && (
                      <button
                        type="submit"
                        className="h-7 rounded-md bg-primary/20 px-2 text-[11px] font-medium text-emerald-300 hover:bg-primary/30"
                      >
                        Add
                      </button>
                    )}
                  </form>
                </div>
              )}

              {/* Bottom Next-Up Preview */}
              <div className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-2.5 text-xs text-muted-foreground">
                {isFront && nextActivity ? (
                  <>
                    <span className="font-medium text-zinc-400">
                      Next after rotation:
                    </span>{" "}
                    <span className="text-foreground">{nextActivity.title}</span>{" "}
                    <span className="text-zinc-500">
                      ({nextActivity.estimateMin}m · {nextActivity.category})
                    </span>
                  </>
                ) : (
                  <span>
                    {isFront
                      ? "Only this activity is currently in the active queue."
                      : `${activity.title} · Position ${index + 1} in queue`}
                  </span>
                )}
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
