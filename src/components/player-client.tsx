"use client";

import { useEffect } from "react";
import { CompactPlayer } from "@/components/compact-player";
import { subscribeWorkspaceSync } from "@/lib/cross-window-sync";
import { useActiveUser } from "@/hooks/use-active-user";
import { useFlowstateStore } from "@/stores/flowstate-store";
import type { ActivityDTO, TimerSnapshotDTO } from "@/types/flowstate";

interface PlayerSnapshot {
  currentActivity: ActivityDTO | null;
  nextActivity: ActivityDTO | null;
  timer: TimerSnapshotDTO;
}

interface PlayerClientProps {
  userId: string;
  initialSnapshot: PlayerSnapshot | null;
  dbError?: string | null;
}

export function PlayerClient({ userId, initialSnapshot, dbError }: PlayerClientProps) {
  useActiveUser(userId);
  const workspace = useFlowstateStore((s) => s.workspace);
  const applyRemoteState = useFlowstateStore((s) => s.applyRemoteState);
  const refreshState = useFlowstateStore((s) => s.refreshState);

  // Hydrate store immediately on mount and listen for real-time updates from the main window
  useEffect(() => {
    void refreshState();
    const unsubscribe = subscribeWorkspaceSync((remoteState) => {
      applyRemoteState(remoteState);
    });
    const onFocus = () => {
      void refreshState({ minIntervalMs: 3000 });
    };
    window.addEventListener("focus", onFocus);
    return () => {
      unsubscribe();
      window.removeEventListener("focus", onFocus);
    };
  }, [applyRemoteState, refreshState]);

  const currentActivity = workspace
    ? workspace.currentActivity
    : initialSnapshot?.currentActivity ?? null;
  const nextActivity = workspace
    ? workspace.nextActivity
    : initialSnapshot?.nextActivity ?? null;
  const timer = workspace ? workspace.timer : initialSnapshot?.timer ?? null;

  const isRunning = timer?.status === "RUNNING";

  // Light fallback polling while running if BroadcastChannel is unavailable
  useEffect(() => {
    if (!isRunning) return;
    if (typeof BroadcastChannel !== "undefined") return;
    const id = window.setInterval(() => {
      void refreshState({ minIntervalMs: 4000 });
    }, 5000);
    return () => window.clearInterval(id);
  }, [isRunning, refreshState]);

  if (!timer) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#0b0d10] p-6 text-center text-xs text-amber-300">
        {dbError ?? "Database unavailable."}
      </div>
    );
  }

  return (
    <CompactPlayer
      currentActivity={currentActivity}
      nextActivity={nextActivity}
      timer={timer}
      standalone
    />
  );
}
