"use client";

import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { apiRequest } from "@/lib/api-client";
import { broadcastWorkspaceState } from "@/lib/cross-window-sync";
import type { SubtaskChangesPayload } from "@/lib/subtask-diff";
import { clampTimerMs, estimateToTimerMs } from "@/lib/timer-bounds";
import * as queueEngine from "@/services/queue-engine";
import * as timerEngine from "@/services/timer";
import type { ActivityType, RecurrenceRule, WorkspaceStateDTO } from "@/types/flowstate";

export interface ActivityFormValues {
  title: string;
  category?: string;
  type?: ActivityType;
  predictedType?: ActivityType;
  predictionConfidence?: number;
  priority: number;
  estimateMin: number;
  deadline: string | null;
  recurrence?: RecurrenceRule;
  recurrenceDays?: number[];
  isBreak?: boolean;
  subtasks?: Array<{ id?: string; title: string; completed?: boolean }>;
  subtaskChanges?: SubtaskChangesPayload;
}

interface FlowstateStore {
  workspace: WorkspaceStateDTO | null;
  busy: boolean;
  error: string | null;
  lastRewardBanner: string | null;
  lastArchived: { id: string; title: string } | null;
  pendingSessionNote: {
    sessionId: string;
    activityTitle: string;
    durationMs: number;
    xpEarned: number;
  } | null;
  soundEnabled: boolean;
  notificationsEnabled: boolean;

  hydrate: (state: WorkspaceStateDTO) => void;
  applyRemoteState: (state: WorkspaceStateDTO) => void;
  setError: (error: string | null) => void;
  clearRewardBanner: () => void;
  clearLastArchived: () => void;
  dismissSessionNote: () => void;
  setSoundEnabled: (enabled: boolean) => void;
  setNotificationsEnabled: (enabled: boolean) => void;

  refreshState: (opts?: { minIntervalMs?: number }) => Promise<void>;
  createActivity: (values: ActivityFormValues) => Promise<boolean>;
  updateActivity: (id: string, values: Partial<ActivityFormValues>) => Promise<boolean>;
  deleteActivity: (id: string) => Promise<boolean>;
  restoreActivity: (id: string) => Promise<boolean>;

  queueAction: (
    action:
      | "rotate"
      | "smartRotate"
      | "prioritize"
      | "syncRecurring"
      | "complete"
      | "pause"
      | "resume"
      | "reorder",
    payload?: { id?: string; newIndex?: number }
  ) => Promise<boolean>;

  timerAction: (
    action: "start" | "pause" | "reset" | "completeSession" | "setDuration",
    payload?: { activityId?: string; durationMs?: number }
  ) => Promise<{
    committedMs: number;
    blockDurationMs: number;
    xpEarned: number;
    completed: boolean;
  } | null>;

  updateDailyGoal: (dailyGoal: number) => Promise<boolean>;
  updateProfile: (values: { dailyGoal?: number; timezone?: string }) => Promise<boolean>;
  takeRestorativeBreak: (params: {
    activityId?: string;
    durationMin: number;
  }) => Promise<boolean>;
  saveSessionNote: (sessionId: string, note: string) => Promise<boolean>;
  subtaskAction: (
    activityId: string,
    payload:
      | { action: "add"; title: string }
      | { action: "toggle"; subtaskId: string; completed: boolean }
      | { action: "delete"; subtaskId: string }
  ) => Promise<boolean>;
}

function buildLastWorkedMap(workspace: WorkspaceStateDTO): Map<string, number> {
  const lastWorkedMap = new Map<string, number>();
  for (const s of workspace.analytics.recentSessions) {
    const ts = new Date(s.startedAt).getTime();
    if (!Number.isNaN(ts)) {
      lastWorkedMap.set(
        s.activityId,
        Math.max(lastWorkedMap.get(s.activityId) ?? 0, ts)
      );
    }
  }
  return lastWorkedMap;
}

let queueSyncChain: Promise<void> = Promise.resolve();
let pendingRotateSyncs = 0;
let pendingQueueSyncs = 0;
let pendingLocalMutations = 0;
let lastStateSyncedAt = 0;
let lastWorkspaceVersion = 0;
let pendingRemoteState: WorkspaceStateDTO | null = null;

function getStateVersion(state: WorkspaceStateDTO | null | undefined): number {
  return typeof state?.version === "number" && Number.isFinite(state.version)
    ? state.version
    : 0;
}

function hasPendingSyncs(): boolean {
  return pendingRotateSyncs > 0 || pendingQueueSyncs > 0 || pendingLocalMutations > 0;
}

function resolveCommittedState(
  currentWorkspace: WorkspaceStateDTO | null,
  serverState: WorkspaceStateDTO
): { nextWorkspace: WorkspaceStateDTO; shouldBroadcast: boolean } {
  const serverAt = getStateVersion(serverState);
  const deferred = pendingRemoteState;
  const deferredAt = getStateVersion(deferred);

  if (!hasPendingSyncs() && deferred && deferredAt > serverAt) {
    pendingRemoteState = null;
    lastWorkspaceVersion = Math.max(lastWorkspaceVersion, deferredAt);
    lastStateSyncedAt = Date.now();
    return { nextWorkspace: deferred, shouldBroadcast: false };
  }

  if (currentWorkspace !== null && serverAt > 0 && serverAt < lastWorkspaceVersion) {
    return { nextWorkspace: currentWorkspace, shouldBroadcast: false };
  }

  if (!hasPendingSyncs() && serverAt >= deferredAt) {
    pendingRemoteState = null;
  }
  lastWorkspaceVersion = Math.max(lastWorkspaceVersion, serverAt);
  lastStateSyncedAt = Date.now();
  return { nextWorkspace: serverState, shouldBroadcast: true };
}

function resolveRollbackState(prevWorkspace: WorkspaceStateDTO | null): WorkspaceStateDTO | null {
  const deferred = pendingRemoteState;
  if (!hasPendingSyncs() && deferred && getStateVersion(deferred) > getStateVersion(prevWorkspace)) {
    pendingRemoteState = null;
    lastWorkspaceVersion = Math.max(lastWorkspaceVersion, getStateVersion(deferred));
    lastStateSyncedAt = Date.now();
    return deferred;
  }
  return prevWorkspace;
}

const noopStorage: StateStorage = {
  getItem: () => null,
  setItem: () => { },
  removeItem: () => { },
};

export const PREFERENCES_KEY = "flowstate-preferences";

export const useFlowstateStore = create<FlowstateStore>()(
  persist(
    (set, get) => ({
      workspace: null,
      busy: false,
      error: null,
      lastRewardBanner: null,
      lastArchived: null,
      pendingSessionNote: null,
      soundEnabled: true,
      notificationsEnabled: false,

      hydrate: (workspace) => {
        const incomingAt = getStateVersion(workspace);
        if (get().workspace === null) {
          lastWorkspaceVersion = incomingAt;
          pendingRemoteState = null;
          lastStateSyncedAt = Date.now();
          set({ workspace, error: null });
          return;
        }
        if (hasPendingSyncs()) return;
        if (incomingAt > 0 && incomingAt <= lastWorkspaceVersion) return;
        pendingRemoteState = null;
        lastWorkspaceVersion = Math.max(lastWorkspaceVersion, incomingAt);
        lastStateSyncedAt = Date.now();
        set({ workspace, error: null });
      },
      applyRemoteState: (remoteState) => {
        const incomingAt = getStateVersion(remoteState);
        if (get().workspace !== null && incomingAt > 0 && incomingAt <= lastWorkspaceVersion) {
          return;
        }
        if (hasPendingSyncs() || get().busy) {
          const deferredAt = getStateVersion(pendingRemoteState);
          if (incomingAt === 0 || incomingAt > deferredAt) {
            pendingRemoteState = remoteState;
          }
          return;
        }
        pendingRemoteState = null;
        lastWorkspaceVersion = Math.max(lastWorkspaceVersion, incomingAt);
        lastStateSyncedAt = Date.now();
        set({ workspace: remoteState, error: null });
      },
      setError: (error) => set({ error }),
      clearRewardBanner: () => set({ lastRewardBanner: null }),
      clearLastArchived: () => set({ lastArchived: null }),
      dismissSessionNote: () => set({ pendingSessionNote: null }),
      setSoundEnabled: (soundEnabled) => set({ soundEnabled }),
      setNotificationsEnabled: (notificationsEnabled) => set({ notificationsEnabled }),

      refreshState: async (opts) => {
        if (get().busy || hasPendingSyncs()) return;
        if (opts?.minIntervalMs && Date.now() - lastStateSyncedAt < opts.minIntervalMs) {
          return;
        }
        try {
          const workspace = await apiRequest<WorkspaceStateDTO>("/api/state", {
            cache: "no-store",
          });
          if (get().busy || hasPendingSyncs()) return;
          const incomingAt = getStateVersion(workspace);
          if (get().workspace !== null && incomingAt > 0 && incomingAt <= lastWorkspaceVersion) {
            return;
          }
          pendingRemoteState = null;
          lastWorkspaceVersion = Math.max(lastWorkspaceVersion, incomingAt);
          lastStateSyncedAt = Date.now();
          set({ workspace, error: null });
        } catch (err) {
          set({ error: err instanceof Error ? err.message : "Failed to refresh state" });
        }
      },

      createActivity: async (values) => {
        pendingLocalMutations += 1;
        set({ busy: true, error: null });
        try {
          const res = await apiRequest<{ state: WorkspaceStateDTO }>("/api/activities", {
            method: "POST",
            body: JSON.stringify(values),
          });
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          const { nextWorkspace, shouldBroadcast } = resolveCommittedState(
            get().workspace,
            res.state
          );
          set({ workspace: nextWorkspace, busy: false });
          if (shouldBroadcast) broadcastWorkspaceState(res.state);
          return true;
        } catch (err) {
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          set({
            busy: false,
            error: err instanceof Error ? err.message : "Failed to create activity",
          });
          return false;
        }
      },

      updateActivity: async (id, values) => {
        pendingLocalMutations += 1;
        set({ busy: true, error: null });
        try {
          const res = await apiRequest<{ state: WorkspaceStateDTO }>(`/api/activities/${id}`, {
            method: "PATCH",
            body: JSON.stringify(values),
          });
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          const { nextWorkspace, shouldBroadcast } = resolveCommittedState(
            get().workspace,
            res.state
          );
          set({ workspace: nextWorkspace, busy: false });
          if (shouldBroadcast) broadcastWorkspaceState(res.state);
          return true;
        } catch (err) {
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          set({
            busy: false,
            error: err instanceof Error ? err.message : "Failed to update activity",
          });
          return false;
        }
      },

      deleteActivity: async (id) => {
        const prevWorkspace = get().workspace;
        const archivedItem = prevWorkspace?.activities.find((a) => a.id === id) ?? null;
        pendingLocalMutations += 1;

        if (prevWorkspace) {
          const nextActivities = prevWorkspace.activities.filter((a) => a.id !== id);
          const nextQueued = nextActivities.filter((a) => a.status === "QUEUED");
          const nextCur = nextQueued[0] ?? null;
          const nextAfter = nextQueued[1] ?? null;
          const deletedActive = prevWorkspace.timer.activityId === id;

          set({
            error: null,
            lastArchived: archivedItem
              ? { id: archivedItem.id, title: archivedItem.title }
              : null,
            workspace: {
              ...prevWorkspace,
              activities: nextActivities,
              currentActivity: nextCur,
              nextActivity: nextAfter,
              timer: deletedActive
                ? {
                  activityId: nextCur?.id ?? null,
                  status: "IDLE",
                  startedAt: null,
                  accumulatedMs: 0,
                  durationMs: estimateToTimerMs(nextCur?.estimateMin),
                }
                : prevWorkspace.timer,
              analytics: {
                ...prevWorkspace.analytics,
                queuedCount: nextQueued.length,
                pausedCount: nextActivities.filter((a) => a.status === "PAUSED").length,
                completedCount: nextActivities.filter((a) => a.status === "COMPLETED").length,
              },
            },
          });
        }

        try {
          const res = await apiRequest<{ state: WorkspaceStateDTO }>(`/api/activities/${id}`, {
            method: "DELETE",
          });
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          const { nextWorkspace, shouldBroadcast } = resolveCommittedState(
            get().workspace,
            res.state
          );
          set({ workspace: nextWorkspace });
          if (shouldBroadcast) broadcastWorkspaceState(res.state);
          return true;
        } catch (err) {
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          set({
            workspace: resolveRollbackState(prevWorkspace),
            lastArchived: null,
            error: err instanceof Error ? err.message : "Failed to archive activity",
          });
          return false;
        }
      },

      restoreActivity: async (id) => {
        pendingLocalMutations += 1;
        set({ busy: true, error: null, lastArchived: null });
        try {
          const res = await apiRequest<{ state: WorkspaceStateDTO }>(`/api/activities/${id}`, {
            method: "PATCH",
            body: JSON.stringify({ restore: true }),
          });
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          const { nextWorkspace, shouldBroadcast } = resolveCommittedState(
            get().workspace,
            res.state
          );
          set({ workspace: nextWorkspace, busy: false });
          if (shouldBroadcast) broadcastWorkspaceState(res.state);
          return true;
        } catch (err) {
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          set({
            busy: false,
            error: err instanceof Error ? err.message : "Failed to restore activity",
          });
          return false;
        }
      },

      queueAction: async (action, payload) => {
        const prevWorkspace = get().workspace;

        // Non-blocking optimistic queue rotation so cards move immediately without waiting on HTTP
        if (prevWorkspace && (action === "rotate" || action === "smartRotate")) {
          const queued = prevWorkspace.activities.filter((a) => a.status === "QUEUED");
          if (queued.length < 2) return false;

          const lastWorkedMap = buildLastWorkedMap(prevWorkspace);

          const rotatedActivities =
            action === "smartRotate"
              ? queueEngine.smartRotate(prevWorkspace.activities, {
                nowMs: Date.now(),
                lastType: prevWorkspace.currentActivity?.type ?? null,
                lastWorkedMap,
              })
              : queueEngine.rotate(prevWorkspace.activities);
          const nextQueued = rotatedActivities.filter((a) => a.status === "QUEUED");
          const nextCur = nextQueued[0] ?? null;
          const nextAfter = nextQueued[1] ?? null;

          set({
            error: null,
            workspace: {
              ...prevWorkspace,
              activities: rotatedActivities,
              currentActivity: nextCur,
              nextActivity: nextAfter,
              timer: {
                activityId: nextCur?.id ?? null,
                status: "IDLE",
                startedAt: null,
                accumulatedMs: 0,
                durationMs: estimateToTimerMs(nextCur?.estimateMin),
              },
            },
          });

          pendingRotateSyncs += 1;
          const animSafeUntil = Date.now() + 520;
          let ok = true;
          const syncTask = queueSyncChain.then(async () => {
            try {
              const res = await apiRequest<{ state: WorkspaceStateDTO }>("/api/queue", {
                method: "POST",
                body: JSON.stringify({ action }),
              });
              const resAt = getStateVersion(res.state);
              if (resAt === 0 || resAt >= lastWorkspaceVersion) {
                lastWorkspaceVersion = Math.max(lastWorkspaceVersion, resAt);
                broadcastWorkspaceState(res.state);
              }
              // Wait until any active card transform completes before reconciling so no mid-frame re-render occurs
              const remainingAnimMs = animSafeUntil - Date.now();
              if (remainingAnimMs > 0) {
                await new Promise((r) => setTimeout(r, remainingAnimMs));
              }
              pendingRotateSyncs = Math.max(0, pendingRotateSyncs - 1);
              if (pendingRotateSyncs === 0) {
                const { nextWorkspace } = resolveCommittedState(get().workspace, res.state);
                set({ workspace: nextWorkspace });
              }
            } catch (err) {
              ok = false;
              pendingRotateSyncs = Math.max(0, pendingRotateSyncs - 1);
              set({
                workspace: resolveRollbackState(prevWorkspace),
                error: err instanceof Error ? err.message : "Queue rotation failed",
              });
            }
          });
          queueSyncChain = syncTask;
          await syncTask;
          return ok;
        }

        // Optimistically apply reorder / pause / resume / complete so queue navigation feels instant
        if (prevWorkspace && action !== "syncRecurring") {
          try {
            let nextActivities = prevWorkspace.activities;
            if (action === "complete") {
              nextActivities = queueEngine.complete(prevWorkspace.activities);
            } else if (action === "prioritize") {
              nextActivities = queueEngine.prioritize(prevWorkspace.activities, {
                nowMs: Date.now(),
                lastType: prevWorkspace.analytics.recentSessions[0]?.activityType ?? null,
                lastWorkedMap: buildLastWorkedMap(prevWorkspace),
              });
            } else if (action === "pause" && payload?.id) {
              nextActivities = queueEngine.pause(prevWorkspace.activities, payload.id);
            } else if (action === "resume" && payload?.id) {
              nextActivities = queueEngine.resume(prevWorkspace.activities, payload.id);
            } else if (action === "reorder" && payload?.id && typeof payload.newIndex === "number") {
              nextActivities = queueEngine.reorder(
                prevWorkspace.activities,
                payload.id,
                payload.newIndex
              );
            }

            const nextQueued = nextActivities.filter((a) => a.status === "QUEUED");
            const nextCur = nextQueued[0] ?? null;
            const nextAfter = nextQueued[1] ?? null;
            const timerTargetChanged =
              nextCur?.id !== prevWorkspace.currentActivity?.id;

            set({
              error: null,
              workspace: {
                ...prevWorkspace,
                activities: nextActivities,
                currentActivity: nextCur,
                nextActivity: nextAfter,
                timer: timerTargetChanged
                  ? {
                    activityId: nextCur?.id ?? null,
                    status: "IDLE",
                    startedAt: null,
                    accumulatedMs: 0,
                    durationMs: estimateToTimerMs(nextCur?.estimateMin),
                  }
                  : prevWorkspace.timer,
                analytics: {
                  ...prevWorkspace.analytics,
                  queuedCount: nextQueued.length,
                  pausedCount: nextActivities.filter((a) => a.status === "PAUSED").length,
                  completedCount: nextActivities.filter((a) => a.status === "COMPLETED").length,
                },
              },
            });
          } catch {
            // Let server validation handle edge cases cleanly
          }
        }

        pendingQueueSyncs += 1;
        try {
          let ok = true;
          const syncTask = queueSyncChain.then(async () => {
            try {
              const res = await apiRequest<{ state: WorkspaceStateDTO }>("/api/queue", {
                method: "POST",
                body: JSON.stringify({ action, ...payload }),
              });
              pendingQueueSyncs = Math.max(0, pendingQueueSyncs - 1);
              const { nextWorkspace, shouldBroadcast } = resolveCommittedState(
                get().workspace,
                res.state
              );
              set({
                workspace: nextWorkspace,
                lastRewardBanner:
                  action === "complete" ? "Activity completed and XP awarded." : null,
              });
              if (shouldBroadcast) broadcastWorkspaceState(res.state);
            } catch (err) {
              ok = false;
              pendingQueueSyncs = Math.max(0, pendingQueueSyncs - 1);
              set({
                workspace: resolveRollbackState(prevWorkspace),
                error: err instanceof Error ? err.message : "Queue action failed",
              });
            }
          });
          queueSyncChain = syncTask;
          await syncTask;
          return ok;
        } catch (err) {
          pendingQueueSyncs = Math.max(0, pendingQueueSyncs - 1);
          set({
            workspace: resolveRollbackState(prevWorkspace),
            error: err instanceof Error ? err.message : "Queue action failed",
          });
          return false;
        }
      },

      timerAction: async (action, payload) => {
        const prevWorkspace = get().workspace;
        pendingLocalMutations += 1;
        // Optimistic local state update for instant start/pause/reset responsiveness
        if (prevWorkspace && (action === "start" || action === "pause" || action === "reset")) {
          const now = Date.now();
          const curTimer = {
            status: prevWorkspace.timer.status,
            durationMs: prevWorkspace.timer.durationMs,
            startedAt: prevWorkspace.timer.startedAt,
            accumulatedMs: prevWorkspace.timer.accumulatedMs,
          };
          const nextTimer =
            action === "start"
              ? timerEngine.start(curTimer, now)
              : action === "pause"
                ? timerEngine.pause(curTimer, now)
                : timerEngine.reset(curTimer);

          set({
            busy: true,
            error: null,
            workspace: {
              ...prevWorkspace,
              timer: {
                ...prevWorkspace.timer,
                ...nextTimer,
                activityId: payload?.activityId ?? prevWorkspace.timer.activityId,
              },
            },
          });
        } else {
          set({ busy: true, error: null });
        }

        try {
          const res = await apiRequest<{
            sessionId: string | null;
            committedMs: number;
            blockDurationMs?: number;
            xpEarned: number;
            completed?: boolean;
            state: WorkspaceStateDTO;
          }>("/api/timer", {
            method: "POST",
            body: JSON.stringify({ action, ...payload }),
          });
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          const { nextWorkspace, shouldBroadcast } = resolveCommittedState(
            get().workspace,
            res.state
          );
          const blockDurationMs = res.blockDurationMs ?? res.committedMs;
          const completed = Boolean(res.completed ?? res.committedMs >= 1000);
          const shouldPromptNote =
            action === "completeSession" &&
            completed &&
            typeof res.sessionId === "string";
          const finishedActivityTitle =
            res.state.analytics.recentSessions[0]?.activityTitle ??
            prevWorkspace?.currentActivity?.title ??
            "Focus block";
          set({
            workspace: nextWorkspace,
            busy: false,
            lastRewardBanner:
              action === "completeSession" && completed
                ? res.xpEarned > 0
                  ? `Session logged (+${res.xpEarned} XP).`
                  : "Focus block completed."
                : null,
            pendingSessionNote:
              shouldPromptNote && res.sessionId
                ? {
                  sessionId: res.sessionId,
                  activityTitle: finishedActivityTitle,
                  durationMs: blockDurationMs,
                  xpEarned: res.xpEarned,
                }
                : get().pendingSessionNote,
          });
          if (shouldBroadcast) broadcastWorkspaceState(res.state);
          return {
            committedMs: res.committedMs,
            blockDurationMs,
            xpEarned: res.xpEarned,
            completed,
          };
        } catch (err) {
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          set({
            workspace: resolveRollbackState(prevWorkspace),
            busy: false,
            error: err instanceof Error ? err.message : "Timer action failed",
          });
          return null;
        }
      },

      updateProfile: async (values) => {
        pendingLocalMutations += 1;
        set({ busy: true, error: null });
        try {
          const res = await apiRequest<{ state: WorkspaceStateDTO }>("/api/profile", {
            method: "PATCH",
            body: JSON.stringify(values),
          });
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          const { nextWorkspace, shouldBroadcast } = resolveCommittedState(
            get().workspace,
            res.state
          );
          set({ workspace: nextWorkspace, busy: false });
          if (shouldBroadcast) broadcastWorkspaceState(res.state);
          return true;
        } catch (err) {
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          set({
            busy: false,
            error: err instanceof Error ? err.message : "Failed to update profile",
          });
          return false;
        }
      },

      updateDailyGoal: async (dailyGoal) => {
        return get().updateProfile({ dailyGoal });
      },

      takeRestorativeBreak: async ({ activityId, durationMin }) => {
        pendingLocalMutations += 1;
        set({ busy: true, error: null });
        try {
          let targetId = activityId;
          let latestState: WorkspaceStateDTO | null = null;

          if (!targetId) {
            const created = await apiRequest<{
              activity: { id: string };
              state: WorkspaceStateDTO;
            }>("/api/activities", {
              method: "POST",
              body: JSON.stringify({
                title: "Restorative Break",
                category: "Recovery",
                type: "RESTORATIVE",
                priority: 1,
                estimateMin: durationMin,
                deadline: null,
                isBreak: true,
              }),
            });
            targetId = created.activity.id;
            latestState = created.state;
          }

          if (!latestState || latestState.currentActivity?.id !== targetId) {
            const reordered = await apiRequest<{ state: WorkspaceStateDTO }>("/api/queue", {
              method: "POST",
              body: JSON.stringify({ action: "reorder", id: targetId, newIndex: 0 }),
            });
            latestState = reordered.state;
          }

          const started = await apiRequest<{ state: WorkspaceStateDTO }>("/api/timer", {
            method: "POST",
            body: JSON.stringify({
              action: "start",
              activityId: targetId,
              durationMs: clampTimerMs(durationMin * 60000),
            }),
          });

          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          const { nextWorkspace, shouldBroadcast } = resolveCommittedState(
            get().workspace,
            started.state
          );
          set({ workspace: nextWorkspace, busy: false });
          if (shouldBroadcast) broadcastWorkspaceState(started.state);
          return true;
        } catch (err) {
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          set({
            busy: false,
            error: err instanceof Error ? err.message : "Failed to start restorative break",
          });
          return false;
        }
      },

      saveSessionNote: async (sessionId, note) => {
        pendingLocalMutations += 1;
        set({ busy: true, error: null });
        try {
          const res = await apiRequest<{ state: WorkspaceStateDTO }>(
            `/api/sessions/${sessionId}`,
            {
              method: "PATCH",
              body: JSON.stringify({ note }),
            }
          );
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          const { nextWorkspace, shouldBroadcast } = resolveCommittedState(
            get().workspace,
            res.state
          );
          const currentPending = get().pendingSessionNote;
          set({
            workspace: nextWorkspace,
            busy: false,
            pendingSessionNote:
              currentPending?.sessionId === sessionId ? null : currentPending,
          });
          if (shouldBroadcast) broadcastWorkspaceState(res.state);
          return true;
        } catch (err) {
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          set({
            busy: false,
            error: err instanceof Error ? err.message : "Failed to save session note",
          });
          return false;
        }
      },

      subtaskAction: async (activityId, payload) => {
        const prevWorkspace = get().workspace;
        pendingLocalMutations += 1;
        if (prevWorkspace && payload.action === "toggle") {
          const nextActivities = prevWorkspace.activities.map((a) =>
            a.id === activityId
              ? {
                ...a,
                subtasks: a.subtasks.map((st) =>
                  st.id === payload.subtaskId
                    ? { ...st, completed: payload.completed }
                    : st
                ),
              }
              : a
          );
          const nextQueued = nextActivities.filter((a) => a.status === "QUEUED");
          set({
            error: null,
            workspace: {
              ...prevWorkspace,
              activities: nextActivities,
              currentActivity: nextQueued[0] ?? null,
              nextActivity: nextQueued[1] ?? null,
            },
          });
        }

        try {
          const res = await apiRequest<{ state: WorkspaceStateDTO }>(
            `/api/activities/${activityId}/subtasks`,
            {
              method: "POST",
              body: JSON.stringify(payload),
            }
          );
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          const { nextWorkspace, shouldBroadcast } = resolveCommittedState(
            get().workspace,
            res.state
          );
          set({ workspace: nextWorkspace, error: null });
          if (shouldBroadcast) broadcastWorkspaceState(res.state);
          return true;
        } catch (err) {
          pendingLocalMutations = Math.max(0, pendingLocalMutations - 1);
          set({
            workspace: resolveRollbackState(prevWorkspace),
            error: err instanceof Error ? err.message : "Failed to update checklist",
          });
          return false;
        }
      },
    }),
    {
      name: PREFERENCES_KEY,
      storage: createJSONStorage(() =>
        typeof window !== "undefined" && window.localStorage
          ? window.localStorage
          : noopStorage
      ),
      partialize: (state) => ({
        soundEnabled: state.soundEnabled,
        notificationsEnabled: state.notificationsEnabled,
      }),
    }
  )
);
