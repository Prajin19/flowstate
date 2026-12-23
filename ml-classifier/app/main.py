from __future__ import annotations

import asyncio
import contextlib
import json
import os
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock
from typing import Literal

from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

from app.classifier import (
    DEFAULT_MODEL_PATH,
    VALID_LABELS,
    ActivityClassifierService,
    normalize_input_text,
)
from app.training import (
    DEFAULT_DATASET_PATH,
    DEFAULT_FEEDBACK_PATH,
    count_feedback_stats,
    train_and_evaluate,
)

ActivityLabel = Literal["PRODUCTIVE", "RESTORATIVE", "ESSENTIAL", "ENTERTAINMENT"]
DEFAULT_RETRAIN_INTERVAL_SECONDS = int(os.getenv("ML_RETRAIN_INTERVAL_SECONDS", "3600"))

_feedback_lock = Lock()
_train_lock = Lock()


class PredictRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    context: str | None = Field(default=None, max_length=100)


class PredictResponse(BaseModel):
    predicted_type: ActivityLabel
    confidence: float
    uncertain: bool
    reason: str | None = None
    probabilities: dict[str, float]
    model_version: str


class FeedbackRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    context: str | None = Field(default=None, max_length=100)
    predicted_type: ActivityLabel | None = None
    corrected_type: ActivityLabel
    confidence: float | None = Field(default=None, ge=0.0, le=1.0)
    is_correction: bool | None = None


class FeedbackResponse(BaseModel):
    saved: bool
    total_corrections: int


def create_app(
    model_path: Path = DEFAULT_MODEL_PATH,
    dataset_path: Path = DEFAULT_DATASET_PATH,
    feedback_path: Path = DEFAULT_FEEDBACK_PATH,
    retrain_interval_seconds: int = DEFAULT_RETRAIN_INTERVAL_SECONDS,
) -> FastAPI:
    def run_retrain_if_needed(force: bool = False) -> dict | None:
        with _train_lock:
            clf = getattr(fastapi_app.state, "classifier", None)
            trained_feedback = int((clf.metadata if clf else {}).get("feedback_samples", 0))
            with _feedback_lock:
                total_feedback, _, _ = count_feedback_stats(feedback_path)

            if not force and total_feedback <= trained_feedback:
                return None

            result = train_and_evaluate(
                dataset_path=dataset_path,
                feedback_path=feedback_path,
                model_path=model_path,
                include_feedback=True,
            )
            fastapi_app.state.classifier = ActivityClassifierService.load(model_path)
            return result

    @asynccontextmanager
    async def lifespan(fastapi_app: FastAPI):
        if not model_path.exists():
            train_and_evaluate(
                dataset_path=dataset_path,
                feedback_path=feedback_path,
                model_path=model_path,
            )
        fastapi_app.state.classifier = ActivityClassifierService.load(model_path)

        scheduler_task: asyncio.Task[None] | None = None
        if retrain_interval_seconds > 0:
            async def scheduled_retrain_loop():
                while True:
                    await asyncio.sleep(retrain_interval_seconds)
                    await asyncio.to_thread(run_retrain_if_needed, False)

            scheduler_task = asyncio.create_task(scheduled_retrain_loop())

        try:
            yield
        finally:
            if scheduler_task is not None:
                scheduler_task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await scheduler_task

    fastapi_app = FastAPI(
        title="FLOWSTATE Activity Classifier Service",
        version="1.1.0",
        lifespan=lifespan,
    )
    fastapi_app.state.run_retrain_if_needed = run_retrain_if_needed

    def get_classifier() -> ActivityClassifierService:
        clf = getattr(fastapi_app.state, "classifier", None)
        if clf is None:
            if not model_path.exists():
                raise HTTPException(status_code=503, detail="Classifier model not loaded")
            clf = ActivityClassifierService.load(model_path)
            fastapi_app.state.classifier = clf
        return clf

    def build_status_payload() -> dict:
        clf = get_classifier()
        meta = clf.metadata or {}
        with _feedback_lock:
            total_feedback, total_corrections, total_accepted = count_feedback_stats(feedback_path)
        corrections_learned = int(meta.get("corrections_learned", 0))
        accepted_learned = int(meta.get("accepted_samples", 0))
        feedback_learned = int(meta.get("feedback_samples", 0))

        return {
            "online": True,
            "model_version": str(meta.get("trained_at", "unknown")),
            "corrections_learned": corrections_learned,
            "accepted_samples": accepted_learned,
            "feedback_samples": feedback_learned,
            "pending_corrections": max(0, total_corrections - corrections_learned),
            "pending_feedback": max(0, total_feedback - feedback_learned),
            "total_corrections_logged": total_corrections,
            "total_accepted_logged": total_accepted,
            "retrain_interval_seconds": retrain_interval_seconds,
        }

    @fastapi_app.get("/health")
    def health():
        clf = get_classifier()
        return {
            "status": "ok",
            "model_loaded": True,
            "classes": list(VALID_LABELS),
            "metadata": clf.metadata,
        }

    @fastapi_app.get("/status")
    def status():
        return build_status_payload()

    @fastapi_app.post("/predict", response_model=PredictResponse)
    def predict(req: PredictRequest):
        clf = get_classifier()
        result = clf.predict(req.title, req.context)
        return PredictResponse(
            predicted_type=result.predicted_type,  # type: ignore[arg-type]
            confidence=result.confidence,
            uncertain=result.uncertain,
            reason=result.reason,
            probabilities=result.probabilities,
            model_version=result.model_version,
        )

    @fastapi_app.post("/feedback", response_model=FeedbackResponse)
    def save_feedback(req: FeedbackRequest):
        clean_title = normalize_input_text(req.title)
        if not clean_title:
            raise HTTPException(status_code=400, detail="Activity title is required")

        is_correction = (
            req.is_correction
            if req.is_correction is not None
            else (req.predicted_type is None or req.predicted_type != req.corrected_type)
        )

        entry = {
            "title": clean_title,
            "context": req.context.strip() if req.context else None,
            "predicted_type": req.predicted_type,
            "corrected_type": req.corrected_type,
            "confidence": req.confidence,
            "is_correction": is_correction,
            "recorded_at": datetime.now(timezone.utc).isoformat(),
        }

        with _feedback_lock:
            feedback_path.parent.mkdir(parents=True, exist_ok=True)
            with feedback_path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(entry) + "\n")
            _, total_corrections, _ = count_feedback_stats(feedback_path)

        return FeedbackResponse(saved=True, total_corrections=total_corrections)

    @fastapi_app.post("/retrain")
    def retrain():
        result = run_retrain_if_needed(force=True)
        assert result is not None
        return {
            "retrained": True,
            "metadata": result["metadata"],
            "status": build_status_payload(),
        }

    return fastapi_app


app = create_app()
