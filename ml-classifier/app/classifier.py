from __future__ import annotations

import inspect
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import joblib
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import FeatureUnion, Pipeline

VALID_LABELS = ("PRODUCTIVE", "RESTORATIVE", "ESSENTIAL", "ENTERTAINMENT")
DEFAULT_MODEL_PATH = Path(__file__).resolve().parent.parent / "models" / "activity_classifier.joblib"
DEFAULT_CONFIDENCE_THRESHOLD = float(os.getenv("ML_CONFIDENCE_THRESHOLD", "0.48"))
DEFAULT_MARGIN_THRESHOLD = float(os.getenv("ML_MARGIN_THRESHOLD", "0.10"))

_ALPHA_RE = re.compile(r"[a-zA-Z]{2,}")


@dataclass(frozen=True)
class PredictionResult:
    predicted_type: str
    confidence: float
    uncertain: bool
    reason: str | None
    probabilities: dict[str, float]
    model_version: str


def build_pipeline() -> Pipeline:
    """Create a TF-IDF (word + character n-grams) + Logistic Regression pipeline."""
    features = FeatureUnion(
        transformer_list=[
            (
                "word_tfidf",
                TfidfVectorizer(
                    ngram_range=(1, 2),
                    lowercase=True,
                    strip_accents="unicode",
                    sublinear_tf=True,
                    min_df=1,
                ),
            ),
            (
                "char_tfidf",
                TfidfVectorizer(
                    analyzer="char_wb",
                    ngram_range=(3, 5),
                    lowercase=True,
                    sublinear_tf=True,
                    min_df=1,
                ),
            ),
        ]
    )

    lr_params: dict[str, Any] = {
        "max_iter": 1000,
        "class_weight": "balanced",
        "random_state": 42,
    }
    if "alpha" in inspect.signature(LogisticRegression).parameters:
        lr_params["alpha"] = 0.4
    else:
        lr_params["C"] = 2.5

    clf = LogisticRegression(**lr_params)

    return Pipeline([("features", features), ("classifier", clf)])


def normalize_input_text(title: str, context: str | None = None) -> str:
    clean_title = " ".join((title or "").strip().split())
    if context and context.strip() and context.strip().lower() not in {"general", "auto"}:
        clean_ctx = " ".join(context.strip().split())
        return f"{clean_title} {clean_ctx}"
    return clean_title


class ActivityClassifierService:
    """Wrapper around the trained Joblib artifact with uncertainty handling."""

    def __init__(
        self,
        pipeline: Pipeline,
        metadata: dict[str, Any] | None = None,
        confidence_threshold: float = DEFAULT_CONFIDENCE_THRESHOLD,
        margin_threshold: float = DEFAULT_MARGIN_THRESHOLD,
    ) -> None:
        self.pipeline = pipeline
        self.metadata = metadata or {}
        self.confidence_threshold = confidence_threshold
        self.margin_threshold = margin_threshold

    @classmethod
    def load(cls, model_path: Path = DEFAULT_MODEL_PATH) -> "ActivityClassifierService":
        artifact = joblib.load(model_path)
        return cls(
            pipeline=artifact["pipeline"],
            metadata=artifact.get("metadata", {}),
        )

    def predict(self, title: str, context: str | None = None) -> PredictionResult:
        text = normalize_input_text(title, context)
        model_version = str(self.metadata.get("trained_at", "unknown"))

        # Guard against empty, numeric-only, or single-character inputs
        if not _ALPHA_RE.search(text):
            uniform = {label: round(1.0 / len(VALID_LABELS), 4) for label in VALID_LABELS}
            return PredictionResult(
                predicted_type="PRODUCTIVE",
                confidence=0.25,
                uncertain=True,
                reason="insufficient_signal",
                probabilities=uniform,
                model_version=model_version,
            )

        features = self.pipeline.named_steps["features"].transform([text])
        if features.nnz == 0:
            uniform = {label: round(1.0 / len(VALID_LABELS), 4) for label in VALID_LABELS}
            return PredictionResult(
                predicted_type="PRODUCTIVE",
                confidence=0.25,
                uncertain=True,
                reason="out_of_vocabulary",
                probabilities=uniform,
                model_version=model_version,
            )

        classes = list(self.pipeline.classes_)
        raw_probs = self.pipeline.predict_proba([text])[0]
        probs_map = {
            str(label): round(float(prob), 4) for label, prob in zip(classes, raw_probs)
        }

        sorted_pairs = sorted(probs_map.items(), key=lambda item: item[1], reverse=True)
        top_label, top_prob = sorted_pairs[0]
        second_prob = sorted_pairs[1][1] if len(sorted_pairs) > 1 else 0.0
        margin = round(top_prob - second_prob, 4)

        uncertain = False
        reason: str | None = None
        if top_prob < self.confidence_threshold:
            uncertain = True
            reason = "low_confidence"
        elif margin < self.margin_threshold:
            uncertain = True
            reason = "close_tie"

        return PredictionResult(
            predicted_type=top_label,
            confidence=top_prob,
            uncertain=uncertain,
            reason=reason,
            probabilities=probs_map,
            model_version=model_version,
        )
