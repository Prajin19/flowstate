"use client";

import { useEffect, useState } from "react";
import { Pause, Play, RotateCcw, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { useLiveTimer } from "@/hooks/use-live-timer";
import { formatCountdown, formatDurationCompact } from "@/lib/format";
import { estimateToTimerMs } from "@/lib/timer-bounds";
import type { ActivityDTO, TimerSnapshotDTO } from "@/types/flowstate";

interface FocusTimerPanelProps {
  activity: ActivityDTO;
  timer: TimerSnapshotDTO;
  isFront: boolean;
  busy: boolean;
  isRotating: boolean;
  onStart: (activityId: string) => void;
  onPause: () => void;
  onReset: () => void;
  onSetDuration: (durationMs: number) => void;
  onCompleteSession: () => void;
}

const PRESET_MINUTES = [15, 25, 45, 60];

function StaticTimerPreview({ activity }: { activity: ActivityDTO }) {
  const durationMs = estimateToTimerMs(activity.estimateMin);
  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#0a0d12]/90 p-5 shadow-inner">
      <div className="flex items-baseline justify-between">
        <span className="text-xs font-medium text-muted-foreground">Focus Timer</span>
        <span className="font-mono text-xs text-muted-foreground">
          {activity.estimateMin}m block
        </span>
      </div>
      <div className="my-3 text-center font-mono text-5xl font-semibold tracking-tight text-foreground tabular-nums sm:text-6xl">
        {formatCountdown(durationMs)}
      </div>
      <Progress value={0} className="h-1.5" indicatorClassName="bg-secondary" />
      <div className="mt-3.5 flex items-center justify-center gap-1.5">
        {PRESET_MINUTES.map((min) => (
          <span
            key={min}
            className={`rounded-md border px-2.5 py-1 font-mono text-xs ${
              activity.estimateMin === min
                ? "border-primary/50 bg-primary/15 text-emerald-300"
                : "border-white/10 bg-white/[0.02] text-muted-foreground"
            }`}
          >
            {min}m
          </span>
        ))}
      </div>
      <div className="mt-4 flex items-center justify-center gap-2">
        <Button type="button" size="lg" tabIndex={-1} disabled className="min-w-[140px]">
          <Play className="h-4 w-4" />
          Start Focus
        </Button>
        <Button type="button" variant="outline" size="icon" tabIndex={-1} disabled>
          <RotateCcw className="h-4 w-4" />
        </Button>
      </div>
    </div>
  );
}

function LiveTimerInteractive({
  activity,
  timer,
  busy,
  isRotating,
  onStart,
  onPause,
  onReset,
  onSetDuration,
  onCompleteSession,
}: Omit<FocusTimerPanelProps, "isFront">) {
  const { remainingMs, elapsedMs, progressPct, isRunning, isPaused } = useLiveTimer(
    timer,
    activity.title,
    !isRotating
  );
  const [confirmingReset, setConfirmingReset] = useState(false);

  useEffect(() => {
    setConfirmingReset(false);
  }, [activity.id]);

  useEffect(() => {
    if (elapsedMs < 1000) {
      setConfirmingReset(false);
    }
  }, [elapsedMs]);

  function handleResetRequest() {
    if (elapsedMs >= 1000) {
      setConfirmingReset(true);
      return;
    }
    onReset();
  }

  return (
    <div className="rounded-2xl border border-white/[0.08] bg-[#0a0d12]/90 p-5 shadow-inner">
      <div className="flex items-baseline justify-between">
        <span className="text-xs font-medium text-muted-foreground">Focus Timer</span>
        <span className="font-mono text-xs text-muted-foreground">
          {Math.round(timer.durationMs / 60000)}m block
        </span>
      </div>

      <div className="my-3 text-center font-mono text-5xl font-semibold tracking-tight text-foreground tabular-nums sm:text-6xl">
        {formatCountdown(remainingMs)}
      </div>

      <Progress
        value={progressPct}
        className="h-1.5"
        indicatorClassName={
          isRunning ? "bg-primary" : isPaused ? "bg-amber-400" : "bg-secondary"
        }
      />

      <div className="mt-3.5 flex items-center justify-center gap-1.5">
        {PRESET_MINUTES.map((min) => {
          const active = Math.round(timer.durationMs / 60000) === min;
          return (
            <button
              key={min}
              type="button"
              disabled={busy || isRunning || isRotating}
              onClick={() => {
                setConfirmingReset(false);
                onSetDuration(min * 60000);
              }}
              className={`rounded-md border px-2.5 py-1 font-mono text-xs transition-colors disabled:opacity-40 ${
                active
                  ? "border-primary/50 bg-primary/15 text-emerald-300"
                  : "border-white/10 bg-white/[0.02] text-muted-foreground hover:border-white/20 hover:text-foreground"
              }`}
            >
              {min}m
            </button>
          );
        })}
      </div>

      {confirmingReset ? (
        <div
          role="alertdialog"
          aria-label="Confirm timer reset"
          className="mt-4 space-y-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-center"
        >
          <p className="text-xs text-amber-100">
            Discard{" "}
            <span className="font-mono font-semibold text-white">
              {formatDurationCompact(elapsedMs)}
            </span>{" "}
            of elapsed focus time?
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy || isRotating}
              onClick={() => {
                setConfirmingReset(false);
                onCompleteSession();
              }}
            >
              <Save className="h-3.5 w-3.5" />
              Log what I did
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={busy || isRotating}
              onClick={() => {
                setConfirmingReset(false);
                onReset();
              }}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Discard & Reset
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy || isRotating}
              onClick={() => setConfirmingReset(false)}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          {isRunning ? (
            <Button
              type="button"
              size="lg"
              disabled={busy || isRotating}
              onClick={onPause}
              className="min-w-[140px]"
            >
              <Pause className="h-4 w-4" />
              Pause
            </Button>
          ) : (
            <Button
              type="button"
              size="lg"
              disabled={busy || isRotating}
              onClick={() => onStart(activity.id)}
              className="min-w-[140px]"
            >
              <Play className="h-4 w-4" />
              {isPaused ? "Resume" : "Start Focus"}
            </Button>
          )}

          <Button
            type="button"
            variant="outline"
            size="icon"
            disabled={busy || isRotating || (elapsedMs === 0 && !isRunning)}
            title="Reset timer"
            onClick={handleResetRequest}
          >
            <RotateCcw className="h-4 w-4" />
          </Button>

          {elapsedMs >= 1000 && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy || isRotating}
              title="Persist elapsed focus time to your session log now"
              onClick={onCompleteSession}
            >
              <Save className="h-3.5 w-3.5" />
              Log {formatDurationCompact(elapsedMs)}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export function FocusTimerPanel(props: FocusTimerPanelProps) {
  const belongsToCard =
    props.isFront &&
    (!props.timer.activityId || props.timer.activityId === props.activity.id);
  if (!belongsToCard) {
    return <StaticTimerPreview activity={props.activity} />;
  }
  return <LiveTimerInteractive {...props} />;
}
