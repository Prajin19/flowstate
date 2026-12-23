from __future__ import annotations

import argparse
import csv
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix
from sklearn.model_selection import StratifiedKFold, cross_val_score, train_test_split

from app.classifier import (
    DEFAULT_MODEL_PATH,
    VALID_LABELS,
    build_pipeline,
    normalize_input_text,
)

BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_DATASET_PATH = BASE_DIR / "data" / "activities_train.csv"
DEFAULT_FEEDBACK_PATH = BASE_DIR / "data" / "feedback_corrections.jsonl"


def is_correction_entry(entry: dict[str, Any]) -> bool:
    if "is_correction" in entry and entry["is_correction"] is not None:
        return bool(entry["is_correction"])
    predicted = (entry.get("predicted_type") or "").strip().upper()
    corrected = (entry.get("corrected_type") or "").strip().upper()
    return not predicted or predicted != corrected


def count_feedback_stats(feedback_path: Path = DEFAULT_FEEDBACK_PATH) -> tuple[int, int, int]:
    """Returns (total_feedback, total_corrections, total_accepted) from the JSONL log."""
    if not feedback_path.exists():
        return 0, 0, 0
    total = 0
    corrections = 0
    accepted = 0
    with feedback_path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            entry = json.loads(line)
            total += 1
            if is_correction_entry(entry):
                corrections += 1
            else:
                accepted += 1
    return total, corrections, accepted


def load_training_samples_detailed(
    dataset_path: Path = DEFAULT_DATASET_PATH,
    feedback_path: Path = DEFAULT_FEEDBACK_PATH,
    include_feedback: bool = True,
) -> tuple[list[str], list[str], int, int, int]:
    samples: dict[str, str] = {}

    with dataset_path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            text = normalize_input_text(row.get("text", ""))
            label = (row.get("label") or "").strip().upper()
            if text and label in VALID_LABELS:
                samples[text.lower()] = f"{text}||{label}"

    accepted_entries: list[tuple[str, str]] = []
    correction_entries: list[tuple[str, str]] = []

    if include_feedback and feedback_path.exists():
        with feedback_path.open("r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                entry = json.loads(line)
                text = normalize_input_text(entry.get("title", ""), entry.get("context"))
                label = (entry.get("corrected_type") or "").strip().upper()
                if text and label in VALID_LABELS:
                    if is_correction_entry(entry):
                        correction_entries.append((text, label))
                    else:
                        accepted_entries.append((text, label))

    # Apply accepted predictions first, then user corrections so corrections take precedence.
    for text, label in accepted_entries:
        samples[text.lower()] = f"{text}||{label}"
    for text, label in correction_entries:
        samples[text.lower()] = f"{text}||{label}"

    texts: list[str] = []
    labels: list[str] = []
    for packed in samples.values():
        text, label = packed.rsplit("||", 1)
        texts.append(text)
        labels.append(label)

    feedback_count = len(accepted_entries) + len(correction_entries)
    return texts, labels, feedback_count, len(correction_entries), len(accepted_entries)


def load_training_samples(
    dataset_path: Path = DEFAULT_DATASET_PATH,
    feedback_path: Path = DEFAULT_FEEDBACK_PATH,
    include_feedback: bool = True,
) -> tuple[list[str], list[str], int]:
    texts, labels, feedback_count, _, _ = load_training_samples_detailed(
        dataset_path=dataset_path,
        feedback_path=feedback_path,
        include_feedback=include_feedback,
    )
    return texts, labels, feedback_count


def train_and_evaluate(
    dataset_path: Path = DEFAULT_DATASET_PATH,
    feedback_path: Path = DEFAULT_FEEDBACK_PATH,
    model_path: Path = DEFAULT_MODEL_PATH,
    include_feedback: bool = True,
) -> dict[str, Any]:
    texts, labels, feedback_count, corrections_learned, accepted_samples = (
        load_training_samples_detailed(
            dataset_path=dataset_path,
            feedback_path=feedback_path,
            include_feedback=include_feedback,
        )
    )

    if len(texts) < 20:
        raise ValueError(f"Expected at least 20 training examples, found {len(texts)}")

    X_train, X_test, y_train, y_test = train_test_split(
        texts,
        labels,
        test_size=0.2,
        random_state=42,
        stratify=labels,
    )

    eval_pipeline = build_pipeline()
    eval_pipeline.fit(X_train, y_train)
    y_pred = eval_pipeline.predict(X_test)

    test_accuracy = float(accuracy_score(y_test, y_pred))
    report = classification_report(y_test, y_pred, labels=list(VALID_LABELS), digits=4)
    matrix = confusion_matrix(y_test, y_pred, labels=list(VALID_LABELS)).tolist()

    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=42)
    cv_scores = cross_val_score(build_pipeline(), texts, labels, cv=cv, scoring="accuracy")
    cv_accuracy = float(cv_scores.mean())

    # Fit final production pipeline on all available examples
    final_pipeline = build_pipeline()
    final_pipeline.fit(texts, labels)

    metadata: dict[str, Any] = {
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "num_samples": len(texts),
        "feedback_samples": feedback_count,
        "corrections_learned": corrections_learned,
        "accepted_samples": accepted_samples,
        "test_accuracy": round(test_accuracy, 4),
        "cv_accuracy": round(cv_accuracy, 4),
        "cv_std": round(float(cv_scores.std()), 4),
        "classes": list(final_pipeline.classes_),
        "confusion_matrix": matrix,
    }

    model_path.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump({"pipeline": final_pipeline, "metadata": metadata}, model_path)

    return {
        "metadata": metadata,
        "classification_report": report,
        "model_path": str(model_path),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Train FLOWSTATE activity classifier")
    parser.add_argument("--dataset", type=Path, default=DEFAULT_DATASET_PATH)
    parser.add_argument("--feedback", type=Path, default=DEFAULT_FEEDBACK_PATH)
    parser.add_argument("--output", type=Path, default=DEFAULT_MODEL_PATH)
    parser.add_argument("--no-feedback", action="store_true")
    args = parser.parse_args()

    result = train_and_evaluate(
        dataset_path=args.dataset,
        feedback_path=args.feedback,
        model_path=args.output,
        include_feedback=not args.no_feedback,
    )

    meta = result["metadata"]
    print(f"Trained on {meta['num_samples']} samples (feedback incorporated: {meta['feedback_samples']})")
    print(f"5-fold CV accuracy: {meta['cv_accuracy']:.4f} (+/- {meta['cv_std']:.4f})")
    print(f"Holdout test accuracy: {meta['test_accuracy']:.4f}")
    print("\nClassification Report:")
    print(result["classification_report"])
    print(f"Saved Joblib model to: {result['model_path']}")


if __name__ == "__main__":
    main()
