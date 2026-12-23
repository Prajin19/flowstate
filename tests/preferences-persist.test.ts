import { beforeEach, describe, expect, it, vi } from "vitest";

describe("flowstate-store preference persistence", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllGlobals();
  });

  it("persists soundEnabled and notificationsEnabled in localStorage across store reloads", async () => {
    const map = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, val: string) => {
        map.set(key, val);
      },
      removeItem: (key: string) => {
        map.delete(key);
      },
    };

    vi.stubGlobal("window", { localStorage: fakeStorage });

    const first = await import("../src/stores/flowstate-store");
    expect(first.useFlowstateStore.getState().soundEnabled).toBe(true);
    expect(first.useFlowstateStore.getState().notificationsEnabled).toBe(false);

    first.useFlowstateStore.getState().setSoundEnabled(false);
    first.useFlowstateStore.getState().setNotificationsEnabled(true);

    const raw = fakeStorage.getItem("flowstate-preferences");
    expect(raw).toBeTruthy();
    const parsed = JSON.parse(raw!) as {
      state: Record<string, unknown>;
    };
    expect(parsed.state).toEqual({
      soundEnabled: false,
      notificationsEnabled: true,
    });

    // Simulate full page reload by clearing module cache while keeping localStorage
    vi.resetModules();
    const reloaded = await import("../src/stores/flowstate-store");
    expect(reloaded.useFlowstateStore.getState().soundEnabled).toBe(false);
    expect(reloaded.useFlowstateStore.getState().notificationsEnabled).toBe(true);
    expect(reloaded.useFlowstateStore.getState().workspace).toBeNull();
  });
});
