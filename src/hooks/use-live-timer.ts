"use client";

import { useEffect, useRef, useState } from "react";
import * as timerEngine from "@/services/timer";
import { playCompletionChime, sendFocusNotification } from "@/lib/notify";
import { useFlowstateStore } from "@/stores/flowstate-store";
import type { TimerSnapshotDTO } from "@/types/flowstate";

export function computeAutoCompleteRetryDelayMs(attempt: number): number {
  return Math.min(15_000, 2000 * 2 ** Math.max(0, attempt));
}

export async function runAutoCompleteAttempt(params: {
  timer: Pick<TimerSnapshotDTO, "activityId" | "startedAt">;
  activityTitle?: string | null;
  completeSession: () => Promise<{ completed: boolean } | null>;
  getPreferences: () => { soundEnabled: boolean; notificationsEnabled: boolean };
  onCompleteFeedback: (opts: {
    soundEnabled: boolean;
    notificationsEnabled: boolean;
    title: string;
    body: string;
    tag: string;
  }) => void;
  retryAttempt: number;
  scheduleRetry: (delayMs: number) => void;
}): Promise<boolean> {
  const result = await params.completeSession();
  if (result === null) {
    params.scheduleRetry(computeAutoCompleteRetryDelayMs(params.retryAttempt));
    return false;
  }

  // Only the window whose transaction completed the block fires the chime and notification.
  if (result.completed) {
    const { soundEnabled, notificationsEnabled } = params.getPreferences();
    params.onCompleteFeedback({
      soundEnabled,
      notificationsEnabled,
      title: "Flow block complete",
      body: params.activityTitle
        ? `Finished focus block for "${params.activityTitle}".`
        : "Your scheduled focus block has finished.",
      tag: `flowstate-complete-${params.timer.activityId ?? "block"}-${params.timer.startedAt ?? 0}`,
    });
  }
  return true;
}

export function useLiveTimer(
  timer: TimerSnapshotDTO | undefined,
  activityTitle?: string | null,
  autoCompleteOnZero = true
) {
  const [now, setNow] = useState<number>(() => Date.now());
  const [retryTrigger, setRetryTrigger] = useState(0);
  const completingRef = useRef(false);
  const retryAttemptRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);
  const timerAction = useFlowstateStore((s) => s.timerAction);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, []);

  const isTicking = timer?.status === "RUNNING";

  useEffect(() => {
    setNow(Date.now());
    if (!isTicking) return;

    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 500);

    return () => window.clearInterval(id);
  }, [isTicking, timer?.status, timer?.startedAt, timer?.accumulatedMs, timer?.durationMs]);

  const engineState: timerEngine.TimerState = timer
    ? {
        status: timer.status,
        durationMs: timer.durationMs,
        startedAt: timer.startedAt,
        accumulatedMs: timer.accumulatedMs,
      }
    : timerEngine.initTimer(25 * 60 * 1000);

  const remainingMs = timerEngine.remainingMs(engineState, now);
  const elapsedMs = timerEngine.elapsedMs(engineState, now);
  const progressPct =
    engineState.durationMs > 0
      ? Math.min(100, Math.max(0, (elapsedMs / engineState.durationMs) * 100))
      : 0;

  useEffect(() => {
    if (!autoCompleteOnZero) return;
    if (!timer || timer.status !== "RUNNING") {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      completingRef.current = false;
      retryAttemptRef.current = 0;
      return;
    }

    if (
      remainingMs <= 0 &&
      !completingRef.current &&
      retryTimerRef.current === null
    ) {
      completingRef.current = true;
      void runAutoCompleteAttempt({
        timer,
        activityTitle,
        completeSession: () => timerAction("completeSession"),
        getPreferences: () => {
          const { soundEnabled, notificationsEnabled } =
            useFlowstateStore.getState();
          return { soundEnabled, notificationsEnabled };
        },
        onCompleteFeedback: ({ soundEnabled, notificationsEnabled, title, body, tag }) => {
          if (soundEnabled) playCompletionChime();
          if (notificationsEnabled) sendFocusNotification(title, body, tag);
        },
        retryAttempt: retryAttemptRef.current,
        scheduleRetry: (delayMs) => {
          retryAttemptRef.current += 1;
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            setRetryTrigger((n) => n + 1);
          }, delayMs);
        },
      })
        .then((succeeded) => {
          if (succeeded) {
            retryAttemptRef.current = 0;
          }
        })
        .finally(() => {
          completingRef.current = false;
        });
    }
  }, [
    autoCompleteOnZero,
    remainingMs,
    timer,
    activityTitle,
    timerAction,
    retryTrigger,
  ]);

  return {
    remainingMs,
    elapsedMs,
    progressPct,
    isRunning: timer?.status === "RUNNING",
    isPaused: timer?.status === "PAUSED",
    isIdle: !timer || timer.status === "IDLE",
  };
}
