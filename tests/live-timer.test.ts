import { describe, expect, it, vi } from "vitest";
import {
  computeAutoCompleteRetryDelayMs,
  runAutoCompleteAttempt,
} from "../src/hooks/use-live-timer";

describe("live timer auto-complete retries and single notification", () => {
  it("schedules bounded exponential retries when completeSession fails and suppresses chime until success", async () => {
    expect(computeAutoCompleteRetryDelayMs(0)).toBe(2000);
    expect(computeAutoCompleteRetryDelayMs(1)).toBe(4000);
    expect(computeAutoCompleteRetryDelayMs(2)).toBe(8000);
    expect(computeAutoCompleteRetryDelayMs(3)).toBe(15000);

    const feedbackSpy = vi.fn();
    const retryDelays: number[] = [];

    // Failure attempt: must schedule retry and NOT fire chime/notification
    const ok1 = await runAutoCompleteAttempt({
      timer: { activityId: "act-1", startedAt: 1700000000000 },
      activityTitle: "Ship API",
      completeSession: async () => null,
      getPreferences: () => ({ soundEnabled: true, notificationsEnabled: true }),
      onCompleteFeedback: feedbackSpy,
      retryAttempt: 0,
      scheduleRetry: (delayMs) => retryDelays.push(delayMs),
    });

    expect(ok1).toBe(false);
    expect(retryDelays).toEqual([2000]);
    expect(feedbackSpy).not.toHaveBeenCalled();

    // Retry succeeds and claims completion: fires feedback ONCE
    const ok2 = await runAutoCompleteAttempt({
      timer: { activityId: "act-1", startedAt: 1700000000000 },
      activityTitle: "Ship API",
      completeSession: async () => ({ completed: true }),
      getPreferences: () => ({ soundEnabled: true, notificationsEnabled: true }),
      onCompleteFeedback: feedbackSpy,
      retryAttempt: 1,
      scheduleRetry: (delayMs) => retryDelays.push(delayMs),
    });

    expect(ok2).toBe(true);
    expect(retryDelays).toEqual([2000]);
    expect(feedbackSpy).toHaveBeenCalledTimes(1);
    expect(feedbackSpy.mock.calls[0][0]).toMatchObject({
      soundEnabled: true,
      notificationsEnabled: true,
      tag: "flowstate-complete-act-1-1700000000000",
    });
  });

  it("does not fire chime or notification in the second window when the block was already completed", async () => {
    const feedbackSpy = vi.fn();

    const ok = await runAutoCompleteAttempt({
      timer: { activityId: "act-1", startedAt: 1700000000000 },
      activityTitle: "Ship API",
      completeSession: async () => ({ completed: false }),
      getPreferences: () => ({ soundEnabled: true, notificationsEnabled: true }),
      onCompleteFeedback: feedbackSpy,
      retryAttempt: 0,
      scheduleRetry: vi.fn(),
    });

    expect(ok).toBe(true);
    expect(feedbackSpy).not.toHaveBeenCalled();
  });
});
