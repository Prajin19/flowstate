from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

from app.classifier import ActivityClassifierService, VALID_LABELS
from app.main import create_app
from app.training import train_and_evaluate


def test_training_evaluates_and_saves_joblib(tmp_path: Path):
    model_path = tmp_path / "model.joblib"
    result = train_and_evaluate(
        model_path=model_path,
        feedback_path=tmp_path / "feedback.jsonl",
        include_feedback=False,
    )

    assert model_path.exists()
    meta = result["metadata"]
    assert meta["num_samples"] >= 200
    assert meta["cv_accuracy"] >= 0.75
    assert meta["test_accuracy"] >= 0.75
    assert set(meta["classes"]) == set(VALID_LABELS)


def test_classifier_predicts_all_four_categories_and_handles_uncertainty(tmp_path: Path):
    model_path = tmp_path / "model.joblib"
    train_and_evaluate(
        model_path=model_path,
        feedback_path=tmp_path / "feedback.jsonl",
        include_feedback=False,
    )
    svc = ActivityClassifierService.load(model_path)

    assert svc.predict("Debug API authentication bug").predicted_type == "PRODUCTIVE"
    assert svc.predict("Morning walk and guided meditation").predicted_type == "RESTORATIVE"
    assert svc.predict("Buy groceries and pay electricity bill").predicted_type == "ESSENTIAL"
    assert svc.predict("Watch Netflix movie and play Valorant").predicted_type == "ENTERTAINMENT"

    # Non-informative / gibberish input should be flagged as uncertain gracefully
    gibberish = svc.predict("12345 ???")
    assert gibberish.uncertain is True
    assert gibberish.reason == "insufficient_signal"
    assert gibberish.predicted_type in VALID_LABELS

    oov = svc.predict("zzzzxqwkjvbnm")
    assert oov.uncertain is True
    assert oov.predicted_type in VALID_LABELS


def test_fastapi_endpoints_predict_feedback_and_retrain(tmp_path: Path):
    model_path = tmp_path / "model.joblib"
    feedback_path = tmp_path / "feedback.jsonl"
    app = create_app(model_path=model_path, feedback_path=feedback_path)

    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        assert health.json()["model_loaded"] is True

        pred = client.post("/predict", json={"title": "Schedule dentist appointment"})
        assert pred.status_code == 200
        body = pred.json()
        assert body["predicted_type"] == "ESSENTIAL"
        assert 0.0 <= body["confidence"] <= 1.0
        assert set(body["probabilities"].keys()) == set(VALID_LABELS)

        fb = client.post(
            "/feedback",
            json={
                "title": "Read philosophy essays",
                "predicted_type": "PRODUCTIVE",
                "corrected_type": "RESTORATIVE",
                "confidence": 0.52,
            },
        )
        assert fb.status_code == 200
        assert fb.json() == {"saved": True, "total_corrections": 1}

        lines = [json.loads(line) for line in feedback_path.read_text(encoding="utf-8").splitlines() if line.strip()]
        assert len(lines) == 1
        assert lines[0]["corrected_type"] == "RESTORATIVE"
        assert lines[0]["is_correction"] is True

        # Accepted prediction (predicted == corrected) is also logged for scheduled retraining
        accepted = client.post(
            "/feedback",
            json={
                "title": "Code review for release",
                "predicted_type": "PRODUCTIVE",
                "corrected_type": "PRODUCTIVE",
                "confidence": 0.91,
                "is_correction": False,
            },
        )
        assert accepted.status_code == 200
        # Correction count remains 1 (accepted prediction doesn't inflate corrections)
        assert accepted.json() == {"saved": True, "total_corrections": 1}

        status_before = client.get("/status")
        assert status_before.status_code == 200
        assert status_before.json()["corrections_learned"] == 0
        assert status_before.json()["pending_corrections"] == 1

        retrain = client.post("/retrain")
        assert retrain.status_code == 200
        assert retrain.json()["retrained"] is True
        assert retrain.json()["metadata"]["feedback_samples"] == 2
        assert retrain.json()["metadata"]["corrections_learned"] == 1
        assert retrain.json()["metadata"]["accepted_samples"] == 1

        status_after = client.get("/status")
        assert status_after.json()["corrections_learned"] == 1
        assert status_after.json()["pending_corrections"] == 0
