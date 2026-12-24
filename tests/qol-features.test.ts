import { beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../src/app/manifest";
import { buildSessionsCsv, buildWorkspaceExportPayload, escapeCsvCell } from "../src/lib/export";
import { buildCategorySuggestions } from "../src/lib/format";
import { subtaskActionSchema } from "../src/lib/schemas";
import { getMlModelStatus, submitClassificationFeedback } from "../src/services/ml-classifier-service";

describe("CSV / JSON export helpers", () => {
  it("escapes CSV cells with commas, quotes, newlines, and leading formula triggers properly", () => {
    expect(escapeCsvCell("plain")).toBe("plain");
    expect(escapeCsvCell('Fixed "auth", deploy\nnotes')).toBe(
      '"Fixed ""auth"", deploy\nnotes"'
    );
    expect(escapeCsvCell("=1+1")).toBe("'=1+1");
    expect(escapeCsvCell("+SUM(A1:A2)")).toBe("'+SUM(A1:A2)");
    expect(escapeCsvCell("-cmd|'/C calc'!A0")).toBe("'-cmd|'/C calc'!A0");
    expect(escapeCsvCell("@HYPERLINK(\"http://example.com\")")).toBe(
      "\"'@HYPERLINK(\"\"http://example.com\"\")\""
    );
    expect(escapeCsvCell("  =cmd")).toBe("'  =cmd");
    expect(escapeCsvCell(25)).toBe("25");
  });

  it("builds valid CSV and JSON export payloads", () => {
    const csv = buildSessionsCsv([
      {
        id: "s1",
        activityId: "a1",
        activityTitle: 'Ship "API", v2',
        activityCategory: "Engineering",
        activityType: "PRODUCTIVE",
        estimateMin: 25,
        startedAt: "2026-12-17T09:00:00.000Z",
        endedAt: "2026-12-17T09:30:00.000Z",
        durationMs: 30 * 60_000,
        note: "Handled edge cases",
      },
    ]);

    expect(csv).toContain("sessionId,activityId,activityTitle");
    expect(csv).toContain('"Ship ""API"", v2",Engineering,PRODUCTIVE,25');
    expect(csv).toContain("30,Handled edge cases");

    const json = buildWorkspaceExportPayload({
      exportedAt: "2026-12-17T10:00:00.000Z",
      profile: { xp: 100, level: 2, dailyGoal: 60, timezone: "Asia/Kolkata" },
      activities: [],
      sessions: [],
    });
    expect(json.profile.timezone).toBe("Asia/Kolkata");
  });
});

describe("Category autocomplete suggestions", () => {
  it("deduplicates existing activity, analytics, and default categories case-insensitively", () => {
    const list = buildCategorySuggestions({
      activities: [{ category: "Backend" }, { category: "General" }],
      categoryEstimates: [{ category: "backend" }, { category: "Fitness" }],
      categoryBreakdown: [{ category: "Reading" }],
    });

    expect(list.filter((c) => c.toLowerCase() === "backend")).toHaveLength(1);
    expect(list).toContain("Fitness");
    expect(list).toContain("Reading");
    expect(list).not.toContain("General");
  });
});

describe("PWA manifest & subtask validation", () => {
  it("exposes standalone /player PWA manifest with PNG & SVG icons", () => {
    const mf = manifest();
    expect(mf.start_url).toBe("/player");
    expect(mf.display).toBe("standalone");
    expect(mf.icons?.some((i) => i.src === "/icon-192.png")).toBe(true);
    expect(mf.icons?.some((i) => i.src === "/icon-512.png")).toBe(true);
  });

  it("validates subtask actions cleanly", () => {
    expect(subtaskActionSchema.parse({ action: "add", title: "Step 1" })).toEqual({
      action: "add",
      title: "Step 1",
    });
    expect(
      subtaskActionSchema.parse({ action: "toggle", subtaskId: "sub1", completed: true })
    ).toEqual({
      action: "toggle",
      subtaskId: "sub1",
      completed: true,
    });
    expect(() => subtaskActionSchema.parse({ action: "add", title: "  " })).toThrow();
  });
});

describe("ML model status & accepted feedback", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("parses /status correctionsLearned and falls back safely when offline", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          online: true,
          model_version: "2026-12-17T10:00:00Z",
          corrections_learned: 7,
          accepted_samples: 12,
          feedback_samples: 19,
          pending_corrections: 1,
          pending_feedback: 2,
          retrain_interval_seconds: 3600,
        }),
      }))
    );

    const status = await getMlModelStatus();
    expect(status).toEqual({
      online: true,
      modelVersion: "2026-12-17T10:00:00Z",
      correctionsLearned: 7,
      acceptedSamples: 12,
      feedbackSamples: 19,
      pendingCorrections: 1,
      pendingFeedback: 2,
      retrainIntervalSeconds: 3600,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      })
    );
    const offline = await getMlModelStatus();
    expect(offline.online).toBe(false);
    expect(offline.correctionsLearned).toBe(0);
  });

  it("forwards isCorrection=false when feeding accepted ML predictions back, only when turned on", async () => {
    let capturedBody = "{}";
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      capturedBody = String(init?.body ?? "{}");
      return {
        ok: true,
        json: async () => ({ saved: true, total_corrections: 7 }),
      };
    });
    vi.stubGlobal("fetch", fetchMock);

    vi.stubEnv("ML_FEEDBACK_ENABLED", "");
    const correction = { title: "Private title", correctedType: "PRODUCTIVE" as const };
    expect(await submitClassificationFeedback(correction)).toEqual({ saved: false });
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubEnv("ML_FEEDBACK_ENABLED", "true");
    await submitClassificationFeedback({
      title: "Refactor auth service",
      predictedType: "PRODUCTIVE",
      correctedType: "PRODUCTIVE",
      confidence: 0.92,
      isCorrection: false,
    });

    expect(JSON.parse(capturedBody)).toMatchObject({
      predicted_type: "PRODUCTIVE",
      corrected_type: "PRODUCTIVE",
      is_correction: false,
    });
  });
});
