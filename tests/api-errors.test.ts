import { describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { parseApiResponse } from "../src/lib/api-client";
import { apiErrorResponse, parseJsonBody } from "../src/lib/api-error";
import { AppError, NotFoundError, ValidationError } from "../src/lib/errors";
import {
  createActivitySchema,
  profileUpdateSchema,
  queueActionSchema,
  timerActionSchema,
} from "../src/lib/schemas";
import { buildAnalyticsFromAggregates } from "../src/services/analytics-service";
import { resolveReadOnlyTimerDTO } from "../src/services/session-helper";

describe("Typed API Errors & Zod Request Parsing", () => {
  it("maps AppError subclasses to their explicit status codes", async () => {
    const valRes = apiErrorResponse(new ValidationError("Bad input"));
    expect(valRes.status).toBe(400);
    expect(await valRes.json()).toEqual({ error: "Bad input" });

    const notFoundRes = apiErrorResponse(new NotFoundError("Activity missing"));
    expect(notFoundRes.status).toBe(404);
    expect(await notFoundRes.json()).toEqual({ error: "Activity missing" });

    const conflictRes = apiErrorResponse(new AppError("Conflict", 409));
    expect(conflictRes.status).toBe(409);
    expect(await conflictRes.json()).toEqual({ error: "Conflict" });
  });

  it("never classifies untyped Errors by searching message text", async () => {
    const prismaMsgRes = apiErrorResponse(
      new Error("Prisma internal error: record not found in pool")
    );
    expect(prismaMsgRes.status).toBe(500);

    const genericRequiredRes = apiErrorResponse(new Error("Field is required internally"));
    expect(genericRequiredRes.status).toBe(500);
  });

  it("rejects malformed JSON bodies with 400 ValidationError", async () => {
    const req = new Request("http://localhost/api/activities", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad json",
    });

    await expect(parseJsonBody(req, createActivitySchema)).rejects.toBeInstanceOf(
      ValidationError
    );
  });

  it("rejects schema-invalid JSON payloads with 400 ZodError", async () => {
    const req = new Request("http://localhost/api/queue", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reorder", id: "act-1", newIndex: -2 }),
    });

    let caught: unknown;
    try {
      await parseJsonBody(req, queueActionSchema);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ZodError);
    const res = apiErrorResponse(caught);
    expect(res.status).toBe(400);
    const payload = (await res.json()) as { error: string };
    expect(payload.error).toContain("newIndex");
  });

  it("validates profile and timer discriminated payloads cleanly", async () => {
    const emptyProfileReq = new Request("http://localhost/api/profile", {
      method: "PATCH",
      body: JSON.stringify({}),
    });
    await expect(parseJsonBody(emptyProfileReq, profileUpdateSchema)).rejects.toBeInstanceOf(
      ZodError
    );

    const offsetTzReq = new Request("http://localhost/api/profile", {
      method: "PATCH",
      body: JSON.stringify({ timezone: "+05:30" }),
    });
    await expect(parseJsonBody(offsetTzReq, profileUpdateSchema)).rejects.toBeInstanceOf(
      ZodError
    );

    const validTimerReq = new Request("http://localhost/api/timer", {
      method: "POST",
      body: JSON.stringify({ action: "setDuration", durationMs: 1500000 }),
    });
    const parsed = await parseJsonBody(validTimerReq, timerActionSchema);
    expect(parsed).toEqual({ action: "setDuration", durationMs: 1500000 });
  });
});

describe("buildAnalyticsFromAggregates", () => {
  it("combines windowed 84-day buckets with all-time totals and recent sessions", () => {
    const now = new Date("2026-12-17T10:00:00.000Z");
    const result = buildAnalyticsFromAggregates({
      msByDay: new Map([
        ["2026-12-17", 45 * 60000],
        ["2026-12-16", 30 * 60000],
      ]),
      msByType: new Map([
        ["PRODUCTIVE", 120 * 60000],
        ["RESTORATIVE", 30 * 60000],
      ]),
      categoryBreakdown: [{ category: "Engineering", minutes: 120 }],
      todayFocusMs: 45 * 60000,
      todaySessionsCount: 2,
      totalFocusMs: 150 * 60000,
      totalSessionsCount: 5,
      recentSessions: [
        {
          id: "s1",
          activityId: "a1",
          activityTitle: "Ship feature",
          activityType: "PRODUCTIVE",
          startedAt: "2026-12-17T09:00:00.000Z",
          durationMs: 25 * 60000,
          note: null,
        },
      ],
      activities: [
        { id: "a1", status: "QUEUED" },
        { id: "a2", status: "COMPLETED" },
        { id: "a3", status: "PAUSED" },
      ],
      profileXp: 150,
      dailyGoal: 45,
      timezone: "UTC",
      now,
    });

    expect(result.profile.todayFocusMs).toBe(45 * 60000);
    expect(result.profile.goalMet).toBe(true);
    expect(result.profile.streakDays).toBe(2);
    expect(result.analytics.totalFocusMs).toBe(150 * 60000);
    expect(result.analytics.todaySessionsCount).toBe(2);
    expect(result.analytics.dailyTrend).toHaveLength(14);
    expect(result.analytics.heatmap).toHaveLength(84);
    expect(result.analytics.recentSessions).toHaveLength(1);
    expect(result.analytics.completedCount).toBe(1);
    expect(result.analytics.queuedCount).toBe(1);
    expect(result.analytics.pausedCount).toBe(1);
    expect(result.analytics.achievements.find((a) => a.id === "first-session")?.unlocked).toBe(
      true
    );
    expect(result.analytics.achievements.find((a) => a.id === "deep-hour")?.unlocked).toBe(
      true
    );
  });
});

describe("parseApiResponse", () => {
  it("reports HTTP status for HTML gateway error pages without throwing SyntaxError", async () => {
    const html502 = new Response("<html><body><h1>502 Bad Gateway</h1></body></html>", {
      status: 502,
      statusText: "Bad Gateway",
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });

    await expect(parseApiResponse(html502)).rejects.toThrow("Request failed (502 Bad Gateway)");
  });

  it("extracts JSON error messages when error response is JSON", async () => {
    const json404 = new Response(JSON.stringify({ error: "Activity act-1 not found" }), {
      status: 404,
      statusText: "Not Found",
      headers: { "Content-Type": "application/json" },
    });

    await expect(parseApiResponse(json404)).rejects.toThrow("Activity act-1 not found");
  });

  it("handles non-JSON 200 responses cleanly and parses valid JSON", async () => {
    const html200 = new Response("<html>Login</html>", {
      status: 200,
      statusText: "OK",
      headers: { "Content-Type": "text/html" },
    });
    await expect(parseApiResponse(html200)).rejects.toThrow(
      "Invalid response from server (200 OK)"
    );

    const okRes = new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
    expect(await parseApiResponse<{ ok: boolean }>(okRes)).toEqual({ ok: true });
  });
});

describe("resolveReadOnlyTimerDTO", () => {
  it("derives timer defaults in memory without requiring a TimerState row or DB write", () => {
    const derived = resolveReadOnlyTimerDTO(null, { id: "act-1", estimateMin: 45 });
    expect(derived).toEqual({
      activityId: "act-1",
      status: "IDLE",
      durationMs: 45 * 60000,
      startedAt: null,
      accumulatedMs: 0,
    });
  });

  it("binds current queued activity in memory when existing TimerState row has null activityId", () => {
    const derived = resolveReadOnlyTimerDTO(
      {
        userId: "user_1",
        activityId: null,
        status: "IDLE",
        durationMs: 25 * 60000,
        startedAt: null,
        accumulated: 0,
        committedMs: 0,
        activeSessionId: null,
        version: 1,
      },
      { id: "act-2", estimateMin: 30 }
    );
    expect(derived).toEqual({
      activityId: "act-2",
      status: "IDLE",
      durationMs: 30 * 60000,
      startedAt: null,
      accumulatedMs: 0,
    });
  });
});
