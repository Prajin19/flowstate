import { describe, it, expect } from "vitest";
import * as q from "../src/services/queue-engine";
import * as t from "../src/services/timer";
import * as r from "../src/services/rewards";

const mk = (ids: string[]) => ids.reduce<q.QueueItem[]>((a, id) => q.add(a, { id, status: "QUEUED" }), []);
const ids = (x: q.QueueItem[]) => x.filter((i) => i.status === "QUEUED").map((i) => i.id);

describe("queue", () => {
  it("handles empty queue", () => { expect(q.current([])).toBeNull(); expect(q.rotate([])).toEqual([]); expect(q.complete([])).toEqual([]); });
  it("rotate moves current to back", () => expect(ids(q.rotate(mk(["a", "b", "c"])))).toEqual(["b", "c", "a"]));
  it("complete removes current from rotation", () => { const x = q.complete(mk(["a", "b"])); expect(q.current(x)?.id).toBe("b"); expect(x.find((i) => i.id === "a")?.status).toBe("COMPLETED"); });
  it("pause skips item; resume requeues at back", () => {
    let x = q.pause(mk(["a", "b", "c"]), "a"); expect(q.current(x)?.id).toBe("b");
    x = q.resume(x, "a"); expect(ids(x)).toEqual(["b", "c", "a"]);
  });
  it("rejects invalid transitions", () => expect(() => q.resume(mk(["a"]), "a")).toThrow());
  it("reorders", () => expect(ids(q.reorder(mk(["a", "b", "c"]), "c", 0))).toEqual(["c", "a", "b"]));
});

describe("timer", () => {
  it("survives refresh via timestamps", () => {
    let s = t.start(t.initTimer(60000), 1000);
    s = JSON.parse(JSON.stringify(s));
    expect(t.remainingMs(s, 21000)).toBe(40000);
  });
  it("pause freezes, resume continues, done at zero", () => {
    let s = t.pause(t.start(t.initTimer(60000), 0), 10000);
    expect(t.remainingMs(s, 99999)).toBe(50000);
    s = t.start(s, 100000); expect(t.isDone(s, 150000)).toBe(true);
  });
  it("reset", () => expect(t.reset(t.start(t.initTimer(5), 0)).status).toBe("IDLE"));
});

describe("rewards", () => {
  it("xp and levels", () => { expect(r.xpForSession(25 * 60000)).toBe(50); expect(r.levelFromXp(0)).toBe(1); expect(r.levelFromXp(100)).toBe(2); });
  it("streak", () => { expect(r.currentStreak(["2026-12-13", "2026-12-14", "2026-12-15"], "2026-12-15")).toBe(3); expect(r.currentStreak(["2026-12-10"], "2026-12-15")).toBe(0); });
});
