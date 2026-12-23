import { describe, expect, it } from "vitest";
import * as q from "../src/services/queue-engine";

describe("smart queue ordering & energy balance", () => {
  const now = new Date("2026-12-17T10:00:00.000Z").getTime();

  it("uses deadline then priority when adding items, while keeping FIFO on ties", () => {
    let items: q.QueueItem[] = [];
    items = q.add(items, { id: "low", status: "QUEUED", priority: 1 });
    items = q.add(items, { id: "med-1", status: "QUEUED", priority: 2 });
    items = q.add(items, { id: "med-2", status: "QUEUED", priority: 2 });
    items = q.add(items, { id: "high", status: "QUEUED", priority: 3 });
    items = q.add(items, {
      id: "deadline-later",
      status: "QUEUED",
      priority: 1,
      deadline: "2026-12-22T00:00:00.000Z",
    });
    items = q.add(items, {
      id: "deadline-soon",
      status: "QUEUED",
      priority: 1,
      deadline: "2026-12-19T00:00:00.000Z",
    });

    expect(items.map((i) => i.id)).toEqual([
      "deadline-soon",
      "deadline-later",
      "high",
      "med-1",
      "med-2",
      "low",
    ]);
  });

  it("repositions an existing queued activity when its priority or deadline changes", () => {
    const items: q.QueueItem[] = [
      { id: "a", position: 0, status: "QUEUED", priority: 2 },
      { id: "b", position: 1, status: "QUEUED", priority: 2 },
      { id: "c", position: 2, status: "QUEUED", priority: 1 },
    ];

    const upgraded = q.repositionByPriorityAndDeadline(
      items.map((i) => (i.id === "c" ? { ...i, priority: 3 } : i)),
      "c"
    );
    expect(upgraded.map((i) => i.id)).toEqual(["c", "a", "b"]);
  });

  it("smartRotate ranks remaining tasks by deadline, priority, then time since last worked on", () => {
    const items: q.QueueItem[] = [
      { id: "cur", position: 0, status: "QUEUED", priority: 2, type: "PRODUCTIVE" },
      {
        id: "worked-recently",
        position: 1,
        status: "QUEUED",
        priority: 2,
        type: "RESTORATIVE",
        lastWorkedAt: now - 10 * 60_000,
      },
      {
        id: "worked-long-ago",
        position: 2,
        status: "QUEUED",
        priority: 2,
        type: "RESTORATIVE",
        lastWorkedAt: now - 5 * 60 * 60_000,
      },
      {
        id: "high-prio",
        position: 3,
        status: "QUEUED",
        priority: 3,
        type: "ESSENTIAL",
      },
      {
        id: "earliest-deadline",
        position: 4,
        status: "QUEUED",
        priority: 1,
        type: "RESTORATIVE",
        deadline: "2026-12-20T00:00:00.000Z",
      },
    ];

    const rotated = q.smartRotate(items, { nowMs: now });
    expect(rotated.map((i) => i.id)).toEqual([
      "earliest-deadline",
      "high-prio",
      "worked-long-ago",
      "worked-recently",
      "cur",
    ]);
  });

  it("balances energy across types by avoiding back-to-back same-type tasks when non-urgent", () => {
    const items: q.QueueItem[] = [
      { id: "cur-prod", position: 0, status: "QUEUED", priority: 2, type: "PRODUCTIVE" },
      { id: "high-prod", position: 1, status: "QUEUED", priority: 3, type: "PRODUCTIVE" },
      { id: "med-rest", position: 2, status: "QUEUED", priority: 2, type: "RESTORATIVE" },
      { id: "low-ess", position: 3, status: "QUEUED", priority: 1, type: "ESSENTIAL" },
    ];

    const rotated = q.smartRotate(items, { nowMs: now });
    // After outgoing PRODUCTIVE, RESTORATIVE leads before high-priority PRODUCTIVE
    expect(rotated.map((i) => i.id)).toEqual([
      "med-rest",
      "high-prod",
      "low-ess",
      "cur-prod",
    ]);
  });

  it("never delays an urgent (<24h or overdue) deadline just to switch energy types", () => {
    const items: q.QueueItem[] = [
      { id: "cur-prod", position: 0, status: "QUEUED", priority: 2, type: "PRODUCTIVE" },
      {
        id: "urgent-prod",
        position: 1,
        status: "QUEUED",
        priority: 3,
        type: "PRODUCTIVE",
        deadline: new Date(now + 2 * 60 * 60_000),
      },
      { id: "rest", position: 2, status: "QUEUED", priority: 2, type: "RESTORATIVE" },
    ];

    const rotated = q.smartRotate(items, { nowMs: now });
    expect(rotated[0].id).toBe("urgent-prod");
  });

  it("prioritize balances full queue energy across types while respecting urgency", () => {
    const items: q.QueueItem[] = [
      { id: "p1", position: 0, status: "QUEUED", priority: 3, type: "PRODUCTIVE" },
      { id: "p2", position: 1, status: "QUEUED", priority: 3, type: "PRODUCTIVE" },
      { id: "r1", position: 2, status: "QUEUED", priority: 2, type: "RESTORATIVE" },
      { id: "e1", position: 3, status: "QUEUED", priority: 2, type: "ESSENTIAL" },
      { id: "paused", position: 4, status: "PAUSED", priority: 3, type: "PRODUCTIVE" },
    ];

    const balanced = q.prioritize(items, {
      nowMs: now,
      lastType: "PRODUCTIVE",
    });

    expect(balanced.filter((i) => i.status === "QUEUED").map((i) => i.id)).toEqual([
      "r1",
      "p1",
      "e1",
      "p2",
    ]);
    expect(balanced.find((i) => i.id === "paused")?.status).toBe("PAUSED");
  });
});
