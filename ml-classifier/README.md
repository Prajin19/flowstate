# FLOWSTATE ML Activity Classifier

Standalone FastAPI + scikit-learn service that classifies activities into `PRODUCTIVE`, `RESTORATIVE`, `ESSENTIAL`, or `ENTERTAINMENT` using TF-IDF (word + character n-grams) and Logistic Regression. No external LLM APIs or API keys are required.

## 1. Installation

From `ml-classifier/`:

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

## 2. Train & Evaluate the Model

Training reads `data/activities_train.csv` (and any user corrections in `data/feedback_corrections.jsonl`), runs 5-fold stratified cross-validation plus an 80/20 holdout evaluation, and saves the artifact with Joblib to `models/activity_classifier.joblib`:

```powershell
python -m app.training
```

To train without incorporating saved user corrections:

```powershell
python -m app.training --no-feedback
```

## 3. Run the FastAPI Service

```powershell
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

Endpoints:
- `GET /health` — Service status, valid classes, and model training metadata.
- `POST /predict` — Body `{ "title": "...", "context": "..." }` → returns `{ predicted_type, confidence, uncertain, reason, probabilities, model_version }`.
- `POST /feedback` — Body `{ "title": "...", "predicted_type": "...", "corrected_type": "...", "confidence": 0.52 }` → appends user overrides to `data/feedback_corrections.jsonl`.
- `POST /retrain` — Retrains from `data/activities_train.csv` + `data/feedback_corrections.jsonl`, updates `models/activity_classifier.joblib`, and hot-reloads the in-memory model.

## 4. Connect Next.js to the ML Service

In the app's `.env`, optionally set (defaults to `http://127.0.0.1:8000`):

```env
ML_SERVICE_URL="http://127.0.0.1:8000"
```

If the Python service is offline, Next.js gracefully falls back to `PRODUCTIVE` (`uncertain: true`, `reason: "service_unavailable"`) so activity creation never breaks.

## 5. Tests & Continuous Improvement

Run the Python test suite from `ml-classifier/`:

```powershell
pytest -v
```

User overrides made in the Next.js Activity dialog are appended to `data/feedback_corrections.jsonl`. Run `python -m app.training` (or `POST /retrain`) periodically to fold verified corrections into the saved Joblib model.
