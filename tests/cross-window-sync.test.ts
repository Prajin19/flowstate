import { describe, it, expect, vi, beforeEach } from "vitest";
import type { WorkspaceStateDTO } from "../src/types/flowstate";

describe("cross-window sync", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  it("delivers state updates between windows and ignores messages from the same tab", async () => {
    const listeners = new Set<(event: MessageEvent) => void>();

    class FakeBroadcastChannel {
      name: string;
      constructor(name: string) {
        this.name = name;
      }
      addEventListener(_type: string, fn: (event: MessageEvent) => void) {
        listeners.add(fn);
      }
      removeEventListener(_type: string, fn: (event: MessageEvent) => void) {
        listeners.delete(fn);
      }
      postMessage(data: unknown) {
        for (const fn of listeners) {
          fn({ data } as MessageEvent);
        }
      }
    }

    vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);

    const mod = await import("../src/lib/cross-window-sync");
    const received: WorkspaceStateDTO[] = [];
    const unsubscribe = mod.subscribeWorkspaceSync((state) => {
      received.push(state);
    });

    const sampleState = { currentActivity: null } as unknown as WorkspaceStateDTO;

    // Message from this same tab should be ignored
    mod.broadcastWorkspaceState(sampleState);
    expect(received).toHaveLength(0);

    // Message from another window (different senderId) should update subscribers
    const externalChannel = new FakeBroadcastChannel("flowstate-sync");
    externalChannel.postMessage({
      type: "STATE_UPDATED",
      senderId: "other-window-tab",
      state: sampleState,
    });
    expect(received).toHaveLength(1);
    expect(received[0]).toBe(sampleState);

    unsubscribe();
  });

  it("is a safe no-op when BroadcastChannel is unavailable", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    const mod = await import("../src/lib/cross-window-sync");

    const unsub = mod.subscribeWorkspaceSync(() => {});
    expect(() =>
      mod.broadcastWorkspaceState({} as WorkspaceStateDTO)
    ).not.toThrow();
    expect(() => unsub()).not.toThrow();
  });

  it("ignores out-of-order broadcast messages with an older version", async () => {
    const listeners = new Set<(event: MessageEvent) => void>();

    class FakeBroadcastChannel {
      name: string;
      constructor(name: string) {
        this.name = name;
      }
      addEventListener(_type: string, fn: (event: MessageEvent) => void) {
        listeners.add(fn);
      }
      removeEventListener(_type: string, fn: (event: MessageEvent) => void) {
        listeners.delete(fn);
      }
      postMessage(data: unknown) {
        for (const fn of listeners) {
          fn({ data } as MessageEvent);
        }
      }
    }

    vi.stubGlobal("BroadcastChannel", FakeBroadcastChannel);
    const mod = await import("../src/lib/cross-window-sync");
    const received: number[] = [];
    const unsubscribe = mod.subscribeWorkspaceSync((state) => {
      received.push(state.version);
    });

    const remoteChannel = new FakeBroadcastChannel("flowstate-sync");
    remoteChannel.postMessage({
      type: "STATE_UPDATED",
      senderId: "other-tab",
      version: 20,
      state: { version: 20 } as WorkspaceStateDTO,
    });
    // Late older message must be ignored
    remoteChannel.postMessage({
      type: "STATE_UPDATED",
      senderId: "other-tab",
      version: 15,
      state: { version: 15 } as WorkspaceStateDTO,
    });
    // Newer message is accepted
    remoteChannel.postMessage({
      type: "STATE_UPDATED",
      senderId: "other-tab",
      version: 25,
      state: { version: 25 } as WorkspaceStateDTO,
    });

    expect(received).toEqual([20, 25]);
    unsubscribe();
  });

  it("orders store updates by DB version and keeps in-flight rotations intact", async () => {
    const { useFlowstateStore } = await import("../src/stores/flowstate-store");

    const makeActivity = (id: string, position: number) => ({
      id,
      title: `Task ${id}`,
      category: "Engineering",
      type: "PRODUCTIVE" as const,
      priority: 2,
      estimateMin: 25,
      deadline: null,
      status: "QUEUED" as const,
      position,
      totalMs: 0,
      rotateCount: 0,
      recurrence: "NONE" as const,
      recurrenceDays: [],
      habitStreak: 0,
      habitLastCompletedDay: null,
      habitNextDueDay: null,
      isBreak: false,
      subtasks: [],
      createdAt: "2026-12-18T00:00:00.000Z",
    });

    const a1 = makeActivity("a1", 0);
    const a2 = makeActivity("a2", 1);

    const makeState = (version: number, frontId: string): WorkspaceStateDTO => ({
      version,
      activities: frontId === "a1" ? [a1, a2] : [a2, a1],
      currentActivity: frontId === "a1" ? a1 : a2,
      nextActivity: frontId === "a1" ? a2 : a1,
      timer: {
        activityId: frontId,
        status: "IDLE",
        durationMs: 25 * 60_000,
        startedAt: null,
        accumulatedMs: 0,
      },
      profile: {
        xp: 0,
        level: 1,
        currentLevelXp: 0,
        nextLevelXp: 150,
        dailyGoal: 60,
        timezone: "UTC",
        todayFocusMs: 0,
        goalMet: false,
        streakDays: 0,
      },
      analytics: {
        todayFocusMs: 0,
        todaySessionsCount: 0,
        totalFocusMs: 0,
        completedCount: 0,
        queuedCount: 2,
        pausedCount: 0,
        dailyTrend: [],
        typeBreakdown: [],
        todayTypeBreakdown: [],
        categoryBreakdown: [],
        categoryEstimates: [],
        heatmap: [],
        recentSessions: [],
        achievements: [],
      },
    });

    useFlowstateStore.getState().hydrate(makeState(1000, "a1"));

    // Late message older than 1000 must be ignored
    useFlowstateStore.getState().applyRemoteState(makeState(900, "a2"));
    expect(useFlowstateStore.getState().workspace?.version).toBe(1000);
    expect(useFlowstateStore.getState().workspace?.currentActivity?.id).toBe("a1");

    // Start an in-flight rotation (optimistically puts a2 in front)
    let resolveRotate!: (val: unknown) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/queue") {
          return await new Promise((resolve) => {
            resolveRotate = resolve;
          });
        }
        return new Response(JSON.stringify(makeState(950, "a1")), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      })
    );

    const rotatePromise = useFlowstateStore.getState().queueAction("rotate");
    // Optimistic rotation is active immediately
    expect(useFlowstateStore.getState().workspace?.currentActivity?.id).toBe("a2");

    await vi.waitFor(() => {
      expect(typeof resolveRotate).toBe("function");
    });

    // A concurrent broadcast from the other window (even with generatedAt 1050 before our server response)
    // must NOT cancel the optimistic rotation while it is still saving
    useFlowstateStore.getState().applyRemoteState(makeState(1050, "a1"));
    expect(useFlowstateStore.getState().workspace?.currentActivity?.id).toBe("a2");

    // Resolve the rotation HTTP call with generatedAt 1100 (newer than 1050)
    resolveRotate(
      new Response(JSON.stringify({ state: makeState(1100, "a2") }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    const ok = await rotatePromise;
    expect(ok).toBe(true);
    expect(useFlowstateStore.getState().workspace?.version).toBe(1100);
    expect(useFlowstateStore.getState().workspace?.currentActivity?.id).toBe("a2");

    // A slow refreshState returning version 950 must NOT overwrite version 1100
    await useFlowstateStore.getState().refreshState();
    expect(useFlowstateStore.getState().workspace?.version).toBe(1100);
    expect(useFlowstateStore.getState().workspace?.currentActivity?.id).toBe("a2");
  });
});
