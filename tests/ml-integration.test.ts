import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  predictActivityType,
  submitClassificationFeedback,
} from "../src/services/ml-classifier-service";

describe("ml-classifier-service", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("maps valid predictions from the FastAPI service", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({
          predicted_type: "RESTORATIVE",
          confidence: 0.89,
          uncertain: false,
          reason: null,
          probabilities: {
            PRODUCTIVE: 0.05,
            RESTORATIVE: 0.89,
            ESSENTIAL: 0.04,
            ENTERTAINMENT: 0.02,
          },
          model_version: "2026-12-15T00:00:00Z",
        }),
      }))
    );

    const res = await predictActivityType("Morning walk in the park");
    expect(res.source).toBe("ml");
    expect(res.predictedType).toBe("RESTORATIVE");
    expect(res.confidence).toBe(0.89);
    expect(res.uncertain).toBe(false);
  });

  it("falls back gracefully when the Python ML service is unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ECONNREFUSED");
      })
    );

    const res = await predictActivityType("Debug API service");
    expect(res.source).toBe("fallback");
    expect(res.predictedType).toBe("PRODUCTIVE");
    expect(res.uncertain).toBe(true);
    expect(res.reason).toBe("service_unavailable");
  });

  it("submits user feedback corrections and handles offline service safely", async () => {
    vi.stubEnv("ML_FEEDBACK_ENABLED", "true");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ saved: true, total_corrections: 3 }),
      }))
    );

    const ok = await submitClassificationFeedback({
      title: "Read design essays",
      predictedType: "PRODUCTIVE",
      correctedType: "RESTORATIVE",
      confidence: 0.51,
    });
    expect(ok).toEqual({ saved: true, totalCorrections: 3 });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500 }))
    );
    const failed = await submitClassificationFeedback({
      title: "Read design essays",
      correctedType: "RESTORATIVE",
    });
    expect(failed).toEqual({ saved: false });
  });
});
