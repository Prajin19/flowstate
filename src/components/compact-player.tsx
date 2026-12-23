"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Save,
} from "lucide-react";
import {
  subscribeInstallPrompt,
  triggerPwaInstall,
} from "@/components/pwa-register";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLiveTimer } from "@/hooks/use-live-timer";
import {
  ACTIVITY_TYPE_META,
  formatCountdown,
  formatDurationCompact,
} from "@/lib/format";
import { estimateToTimerMs } from "@/lib/timer-bounds";
import { useFlowstateStore } from "@/stores/flowstate-store";
import type { ActivityDTO, TimerSnapshotDTO } from "@/types/flowstate";

interface CompactPlayerProps {
  currentActivity: ActivityDTO | null;
  nextActivity: ActivityDTO | null;
  timer: TimerSnapshotDTO;
  standalone?: boolean;
}

export function CompactPlayer({
  currentActivity,
  nextActivity,
  timer,
  standalone = false,
}: CompactPlayerProps) {
  const [minimized, setMinimized] = useState(false);
  const [canInstallPwa, setCanInstallPwa] = useState(false);
  const busy = useFlowstateStore((s) => s.busy);

  useEffect(() => subscribeInstallPrompt(setCanInstallPwa), []);
  const timerAction = useFlowstateStore((s) => s.timerAction);
  const queueAction = useFlowstateStore((s) => s.queueAction);

  const boundTimer: TimerSnapshotDTO =
    currentActivity && timer.activityId && timer.activityId !== currentActivity.id
      ? {
          activityId: currentActivity.id,
          status: "IDLE",
          durationMs: estimateToTimerMs(currentActivity.estimateMin),
          startedAt: null,
          accumulatedMs: 0,
        }
      : timer;

  const { remainingMs, elapsedMs, progressPct, isRunning, isPaused } = useLiveTimer(
    boundTimer,
    currentActivity?.title,
    standalone
  );

  function openMiniWindow() {
    window.open(
      "/player",
      "flowstate-player",
      "width=420,height=300,menubar=no,toolbar=no,location=no,status=no"
    );
  }

  if (standalone) {
    const typeMeta = currentActivity
      ? ACTIVITY_TYPE_META[currentActivity.type]
      : null;

    return (
      <div className="flex min-h-screen flex-col justify-between bg-[#0b0d10] p-4 text-foreground">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Link
                href="/"
                prefetch
                title="Back to full dashboard"
                className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-white/10 text-muted-foreground transition-colors hover:border-white/20 hover:text-foreground"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
              </Link>
              <span
                className={`h-2 w-2 rounded-full ${
                  isRunning
                    ? "animate-pulse bg-primary"
                    : isPaused
                    ? "bg-amber-400"
                    : "bg-zinc-500"
                }`}
              />
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Flowstate Player
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              {canInstallPwa && (
                <button
                  type="button"
                  title="Install Flowstate Player as desktop app"
                  onClick={() => void triggerPwaInstall()}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-primary/40 bg-primary/15 px-2 text-[10px] font-medium text-emerald-300 transition-colors hover:bg-primary/25"
                >
                  <Download className="h-3 w-3" />
                  Install
                </button>
              )}
              {typeMeta && <Badge variant={typeMeta.badgeVariant}>{typeMeta.label}</Badge>}
            </div>
          </div>

          {currentActivity ? (
            <>
              <div>
                <h1 className="truncate text-lg font-semibold">{currentActivity.title}</h1>
                <p className="text-xs text-muted-foreground">
                  {currentActivity.category} · {currentActivity.estimateMin}m block
                </p>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#12161d] p-4 text-center">
                <div className="font-mono text-4xl font-semibold tabular-nums">
                  {formatCountdown(remainingMs)}
                </div>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                  <div
                    className="h-full rounded-full bg-primary transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>

              <div className="flex items-center justify-center gap-2">
                {isRunning ? (
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() => timerAction("pause")}
                  >
                    <Pause className="h-3.5 w-3.5" />
                    Pause
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      timerAction("start", { activityId: currentActivity.id })
                    }
                  >
                    <Play className="h-3.5 w-3.5" />
                    {isPaused ? "Resume" : "Start"}
                  </Button>
                )}

                {nextActivity && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => queueAction("rotate")}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Rotate
                  </Button>
                )}

                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => queueAction("complete")}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Done
                </Button>
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-muted-foreground">
              Queue is empty. Add activities in the main Flowstate dashboard.
            </div>
          )}
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-2 text-[11px] text-muted-foreground">
          <span className="truncate">
            {nextActivity ? `Next: ${nextActivity.title}` : "No next item queued"}
          </span>
          {elapsedMs >= 1000 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => timerAction("completeSession")}
              className="shrink-0 text-primary hover:underline"
            >
              Log {formatDurationCompact(elapsedMs)}
            </button>
          )}
        </div>
      </div>
    );
  }

  if (minimized) {
    return (
      <div className="fixed bottom-4 right-4 z-40 lg:right-7">
        <button
          type="button"
          onClick={() => setMinimized(false)}
          className="flex items-center gap-3 rounded-full border border-white/15 bg-[#12161d]/95 px-4 py-2 text-xs shadow-2xl backdrop-blur-md transition-colors hover:border-primary/50"
        >
          <span
            className={`h-2 w-2 rounded-full ${
              isRunning
                ? "animate-pulse bg-primary"
                : isPaused
                ? "bg-amber-400"
                : "bg-zinc-500"
            }`}
          />
          <span className="font-mono font-semibold tabular-nums">
            {formatCountdown(remainingMs)}
          </span>
          <span className="max-w-[140px] truncate text-muted-foreground">
            {currentActivity ? currentActivity.title : "Idle"}
          </span>
          <Maximize2 className="h-3.5 w-3.5 text-muted-foreground" />
        </button>
      </div>
    );
  }

  return (
    <div className="fixed bottom-4 right-4 z-40 w-[calc(100%-2rem)] max-w-md lg:right-7 lg:w-[calc(40%-2.375rem)] lg:max-w-none">
      <div className="overflow-hidden rounded-2xl border border-white/15 bg-[#11151c]/95 shadow-[0_20px_50px_rgba(0,0,0,0.8)] backdrop-blur-xl">
        <div className="h-0.5 w-full bg-white/[0.06]">
          <div
            className="h-full bg-gradient-to-r from-primary to-secondary transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                isRunning
                  ? "animate-pulse bg-primary"
                  : isPaused
                  ? "bg-amber-400"
                  : "bg-zinc-500"
              }`}
            />
            <div className="min-w-0">
              <p className="truncate text-xs font-medium text-foreground">
                {currentActivity ? currentActivity.title : "No active task"}
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                {nextActivity
                  ? `Next: ${nextActivity.title}`
                  : currentActivity
                  ? `${currentActivity.category} · Compact Player`
                  : "Add an activity to start"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="font-mono text-base font-semibold tabular-nums text-foreground">
              {formatCountdown(remainingMs)}
            </span>

            {currentActivity && (
              <>
                {isRunning ? (
                  <Button
                    type="button"
                    size="icon"
                    className="h-8 w-8"
                    disabled={busy}
                    title="Pause"
                    onClick={() => timerAction("pause")}
                  >
                    <Pause className="h-3.5 w-3.5" />
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="icon"
                    className="h-8 w-8"
                    disabled={busy}
                    title="Start"
                    onClick={() =>
                      timerAction("start", { activityId: currentActivity.id })
                    }
                  >
                    <Play className="h-3.5 w-3.5" />
                  </Button>
                )}

                {elapsedMs >= 1000 && (
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="h-8 w-8"
                    disabled={busy}
                    title={`Log ${formatDurationCompact(elapsedMs)} session`}
                    onClick={() => timerAction("completeSession")}
                  >
                    <Save className="h-3.5 w-3.5 text-primary" />
                  </Button>
                )}

                {nextActivity && (
                  <Button
                    type="button"
                    size="icon"
                    variant="outline"
                    className="h-8 w-8"
                    disabled={busy}
                    title="Rotate next"
                    onClick={() => queueAction("rotate")}
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </Button>
                )}

                <Button
                  type="button"
                  size="icon"
                  variant="secondary"
                  className="h-8 w-8"
                  disabled={busy}
                  title="Complete activity"
                  onClick={() => queueAction("complete")}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                </Button>
              </>
            )}

            {canInstallPwa && (
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-8 w-8 text-primary"
                title="Install Flowstate Player as desktop app"
                onClick={() => void triggerPwaInstall()}
              >
                <Download className="h-3.5 w-3.5" />
              </Button>
            )}

            <Link
              href="/player"
              prefetch
              title="Open player view"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <PictureInPicture2 className="h-3.5 w-3.5" />
            </Link>

            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              title="Open standalone mini player window"
              onClick={openMiniWindow}
            >
              <ExternalLink className="h-3.5 w-3.5" />
            </Button>

            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="h-8 w-8"
              title="Minimize player"
              onClick={() => setMinimized(true)}
            >
              <Minimize2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
