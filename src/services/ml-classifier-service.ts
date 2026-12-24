import type { ActivityType, MlPredictionDTO, MlStatusDTO } from "@/types/flowstate";

const DEFAULT_ML_SERVICE_URL = "http://127.0.0.1:8000";
const ML_TIMEOUT_MS = 1500;

const VALID_TYPES: ReadonlySet<ActivityType> = new Set([
  "PRODUCTIVE",
  "RESTORATIVE",
  "ESSENTIAL",
  "ENTERTAINMENT",
]);

function getMlServiceUrl(): string {
  return (process.env.ML_SERVICE_URL || DEFAULT_ML_SERVICE_URL).replace(/\/+$/, "");
}

function fallbackPrediction(reason: string): MlPredictionDTO {
  return {
    predictedType: "PRODUCTIVE",
    confidence: 0,
    uncertain: true,
    reason,
    probabilities: null,
    modelVersion: "fallback",
    source: "fallback",
  };
}

export async function predictActivityType(
  title: string,
  context?: string
): Promise<MlPredictionDTO> {
  const cleanTitle = title.trim();
  if (!cleanTitle) {
    return fallbackPrediction("empty_title");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ML_TIMEOUT_MS);

  try {
    const res = await fetch(`${getMlServiceUrl()}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: cleanTitle,
        context: context?.trim() || undefined,
      }),
      signal: controller.signal,
      cache: "no-store",
    });

    if (!res.ok) {
      return fallbackPrediction(`http_${res.status}`);
    }

    const data = (await res.json()) as {
      predicted_type?: string;
      confidence?: number;
      uncertain?: boolean;
      reason?: string | null;
      probabilities?: Record<ActivityType, number>;
      model_version?: string;
    };

    const predictedType =
      data.predicted_type && VALID_TYPES.has(data.predicted_type as ActivityType)
        ? (data.predicted_type as ActivityType)
        : "PRODUCTIVE";

    return {
      predictedType,
      confidence: typeof data.confidence === "number" ? data.confidence : 0,
      uncertain: Boolean(data.uncertain),
      reason: data.reason ?? null,
      probabilities: data.probabilities ?? null,
      modelVersion: data.model_version ?? "unknown",
      source: "ml",
    };
  } catch {
    return fallbackPrediction("service_unavailable");
  } finally {
    clearTimeout(timer);
  }
}

export async function getMlModelStatus(): Promise<MlStatusDTO> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ML_TIMEOUT_MS);

  try {
    const res = await fetch(`${getMlServiceUrl()}/status`, {
      method: "GET",
      signal: controller.signal,
      cache: "no-store",
    });

    if (!res.ok) {
      return {
        online: false,
        modelVersion: "offline",
        correctionsLearned: 0,
        acceptedSamples: 0,
        feedbackSamples: 0,
        pendingCorrections: 0,
        pendingFeedback: 0,
        retrainIntervalSeconds: 3600,
      };
    }

    const data = (await res.json()) as {
      online?: boolean;
      model_version?: string;
      corrections_learned?: number;
      accepted_samples?: number;
      feedback_samples?: number;
      pending_corrections?: number;
      pending_feedback?: number;
      retrain_interval_seconds?: number;
    };

    return {
      online: Boolean(data.online ?? true),
      modelVersion: data.model_version ?? "unknown",
      correctionsLearned: data.corrections_learned ?? 0,
      acceptedSamples: data.accepted_samples ?? 0,
      feedbackSamples: data.feedback_samples ?? 0,
      pendingCorrections: data.pending_corrections ?? 0,
      pendingFeedback: data.pending_feedback ?? 0,
      retrainIntervalSeconds: data.retrain_interval_seconds ?? 3600,
    };
  } catch {
    return {
      online: false,
      modelVersion: "offline",
      correctionsLearned: 0,
      acceptedSamples: 0,
      feedbackSamples: 0,
      pendingCorrections: 0,
      pendingFeedback: 0,
      retrainIntervalSeconds: 3600,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function submitClassificationFeedback(input: {
  title: string;
  context?: string;
  predictedType?: ActivityType;
  correctedType: ActivityType;
  confidence?: number;
  isCorrection?: boolean;
}): Promise<{ saved: boolean; totalCorrections?: number }> {
  // The classifier is shared, so private activity titles stay out of it unless the owner opts in.
  if (process.env.ML_FEEDBACK_ENABLED !== "true") return { saved: false };

  const cleanTitle = input.title.trim();
  if (!cleanTitle || !VALID_TYPES.has(input.correctedType)) {
    return { saved: false };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ML_TIMEOUT_MS);

  try {
    const res = await fetch(`${getMlServiceUrl()}/feedback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: cleanTitle,
        context: input.context?.trim() || undefined,
        predicted_type: input.predictedType,
        corrected_type: input.correctedType,
        confidence: input.confidence,
        is_correction: input.isCorrection,
      }),
      signal: controller.signal,
      cache: "no-store",
    });

    if (!res.ok) {
      return { saved: false };
    }

    const data = (await res.json()) as {
      saved?: boolean;
      total_corrections?: number;
    };

    return {
      saved: Boolean(data.saved),
      totalCorrections: data.total_corrections,
    };
  } catch {
    return { saved: false };
  } finally {
    clearTimeout(timer);
  }
}
