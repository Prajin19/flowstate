import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import {
  computeDeckCardTransform,
  getFocusDeckState,
} from "../src/lib/focus-deck";
import { FocusStage } from "../src/components/focus-stage";
import type { ActivityDTO, TimerSnapshotDTO } from "../src/types/flowstate";

const makeActivity = (id: string, title: string, position: number): ActivityDTO => ({
  id,
  title,
  category: "Engineering",
  type: "PRODUCTIVE",
  priority: 2,
  estimateMin: 25,
  deadline: null,
  status: "QUEUED",
  position,
  totalMs: 0,
  rotateCount: 0,
  recurrence: "NONE",
  recurrenceDays: [],
  habitStreak: 0,
  habitLastCompletedDay: null,
  habitNextDueDay: null,
  isBreak: false,
  subtasks: [],
  createdAt: "2026-12-15T00:00:00.000Z",
});

const idleTimer: TimerSnapshotDTO = {
  activityId: "a1",
  status: "IDLE",
  durationMs: 25 * 60000,
  startedAt: null,
  accumulatedMs: 0,
};

describe("focus deck state and progressive transforms", () => {
  it("disables rotation for 0 or 1 active tasks", () => {
    expect(
      getFocusDeckState({ queuedCount: 0, busy: false, isRotating: false })
    ).toEqual({
      hasMultipleTasks: false,
      canRotate: false,
    });

    expect(
      getFocusDeckState({ queuedCount: 1, busy: false, isRotating: false })
    ).toEqual({
      hasMultipleTasks: false,
      canRotate: false,
    });
  });

  it("blocks rotation while busy or mid-animation to prevent rapid-click overlap", () => {
    expect(
      getFocusDeckState({ queuedCount: 4, busy: false, isRotating: false }).canRotate
    ).toBe(true);
    expect(
      getFocusDeckState({ queuedCount: 4, busy: true, isRotating: false }).canRotate
    ).toBe(false);
    expect(
      getFocusDeckState({ queuedCount: 4, busy: false, isRotating: true }).canRotate
    ).toBe(false);
  });

  it("progressively reduces scale and increases upward depth across any queue size", () => {
    const total = 8;
    const transforms = Array.from({ length: total }, (_, idx) =>
      computeDeckCardTransform(idx, total)
    );

    expect(transforms[0]).toEqual({
      tx: 0,
      ty: 0,
      rot: 0,
      scale: 1,
      zIndex: 18,
    });

    for (let i = 1; i < total; i++) {
      expect(transforms[i].scale).toBeLessThan(transforms[i - 1].scale);
      expect(transforms[i].ty).toBeLessThan(transforms[i - 1].ty);
      expect(transforms[i].zIndex).toBeLessThan(transforms[i - 1].zIndex);
    }
  });
});

describe("FocusStage renders every queued activity as a real card", () => {
  it("renders a single clean card without Rotate Next when 1 task is queued", () => {
    const html = renderToStaticMarkup(
      React.createElement(FocusStage, {
        queuedActivities: [makeActivity("a1", "Solo Deep Work", 0)],
        timer: idleTimer,
        onAddActivity: () => {},
      })
    );

    expect(html).toContain("Solo Deep Work");
    expect(html).toContain("Complete Activity");
    expect(html).toContain('data-deck-card="a1"');
    expect(html.match(/data-deck-card=/g)).toHaveLength(1);
    expect(html).not.toContain("Rotate Next");
  });

  it("renders all 5 queued activities as real cards with Rotate Next enabled", () => {
    const items = [
      makeActivity("a1", "Task Alpha", 0),
      makeActivity("a2", "Task Beta", 1),
      makeActivity("a3", "Task Gamma", 2),
      makeActivity("a4", "Task Delta", 3),
      makeActivity("a5", "Task Epsilon", 4),
    ];

    const html = renderToStaticMarkup(
      React.createElement(FocusStage, {
        queuedActivities: items,
        timer: idleTimer,
        onAddActivity: () => {},
      })
    );

    expect(html).toContain('data-deck-total="5"');
    expect(html.match(/data-deck-card=/g)).toHaveLength(5);
    for (const item of items) {
      expect(html).toContain(`data-deck-card="${item.id}"`);
      expect(html).toContain(item.title);
    }
    expect(html).toContain("Rotate Next");
  });

  it("keeps rendering all cards for large queues without capping at 3", () => {
    const items = Array.from({ length: 10 }, (_, idx) =>
      makeActivity(`q${idx + 1}`, `Queued Item ${idx + 1}`, idx)
    );

    const html = renderToStaticMarkup(
      React.createElement(FocusStage, {
        queuedActivities: items,
        timer: idleTimer,
        onAddActivity: () => {},
      })
    );

    expect(html.match(/data-deck-card=/g)).toHaveLength(10);
    expect(html).toContain('data-deck-index="9"');
    expect(html).toContain("Queued Item 10");
  });

  it("never renders a running timer countdown on a card whose ID does not match timer.activityId", () => {
    const items = [
      makeActivity("front-b", "Front Task B", 0),
      makeActivity("back-a", "Back Task A", 1),
    ];
    const mismatchedRunningTimer: TimerSnapshotDTO = {
      activityId: "back-a",
      status: "RUNNING",
      durationMs: 45 * 60000,
      startedAt: Date.now() - 10_000,
      accumulatedMs: 0,
    };

    const html = renderToStaticMarkup(
      React.createElement(FocusStage, {
        queuedActivities: items,
        timer: mismatchedRunningTimer,
        onAddActivity: () => {},
      })
    );

    // Front card B should fall back to its own 25:00 static preview instead of showing A's 45m running timer
    expect(html).toContain("25:00");
    expect(html).not.toContain("45m block");
    expect(html).not.toContain("Pause Timer");
  });
});
