"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, Clock, ListChecks, Plus, Repeat, Sparkles, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { findCategoryEstimateSuggestion } from "@/lib/estimate-learning";
import { ACTIVITY_TYPE_META, buildCategorySuggestions } from "@/lib/format";
import { formatRecurrenceLabel, WEEKDAY_OPTIONS } from "@/lib/habits";
import { diffSubtasks } from "@/lib/subtask-diff";
import { useFlowstateStore } from "@/stores/flowstate-store";
import type {
  ActivityDTO,
  ActivityType,
  MlPredictionDTO,
  MlStatusDTO,
  RecurrenceRule,
} from "@/types/flowstate";

interface ActivityDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingActivity?: ActivityDTO | null;
}

const ACTIVITY_TYPES: { value: ActivityType; label: string }[] = [
  { value: "PRODUCTIVE", label: "Productive" },
  { value: "RESTORATIVE", label: "Restorative" },
  { value: "ESSENTIAL", label: "Essential" },
  { value: "ENTERTAINMENT", label: "Entertainment" },
];

function toLocalDateInputValue(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export function ActivityDialog({
  open,
  onOpenChange,
  editingActivity,
}: ActivityDialogProps) {
  const createActivity = useFlowstateStore((s) => s.createActivity);
  const updateActivity = useFlowstateStore((s) => s.updateActivity);
  const workspace = useFlowstateStore((s) => s.workspace);
  const savedEstimates = workspace?.analytics.categoryEstimates;
  const categoryEstimates = useMemo(() => savedEstimates ?? [], [savedEstimates]);
  const busy = useFlowstateStore((s) => s.busy);

  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("");
  const [manualType, setManualType] = useState<ActivityType | null>(null);
  const [priority, setPriority] = useState(2);
  const [estimateMin, setEstimateMin] = useState(25);
  const [estimateTouched, setEstimateTouched] = useState(false);
  const [deadline, setDeadline] = useState("");
  const [recurrence, setRecurrence] = useState<RecurrenceRule>("NONE");
  const [recurrenceDays, setRecurrenceDays] = useState<number[]>([]);
  const [subtasks, setSubtasks] = useState<
    Array<{ id?: string; title: string; completed: boolean }>
  >([]);
  const [subtasksDirty, setSubtasksDirty] = useState(false);
  const [newSubtaskTitle, setNewSubtaskTitle] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const [prediction, setPrediction] = useState<MlPredictionDTO | null>(null);
  const [predicting, setPredicting] = useState(false);
  const [mlStatus, setMlStatus] = useState<MlStatusDTO | null>(null);

  useEffect(() => {
    if (!open) return;
    setLocalError(null);
    setPrediction(null);
    setPredicting(false);

    if (editingActivity) {
      setTitle(editingActivity.title);
      setCategory(editingActivity.category === "General" ? "" : editingActivity.category);
      setManualType(editingActivity.type);
      setPriority(editingActivity.priority);
      setEstimateMin(editingActivity.estimateMin);
      setEstimateTouched(true);
      setDeadline(toLocalDateInputValue(editingActivity.deadline));
      setRecurrence(editingActivity.recurrence ?? "NONE");
      setRecurrenceDays(editingActivity.recurrenceDays ?? []);
      setSubtasks(
        (editingActivity.subtasks ?? []).map((st) => ({
          id: st.id,
          title: st.title,
          completed: st.completed,
        }))
      );
      setSubtasksDirty(false);
      setNewSubtaskTitle("");
    } else {
      setTitle("");
      setCategory("");
      setManualType(null);
      setPriority(2);
      setEstimateMin(25);
      setEstimateTouched(false);
      setDeadline("");
      setRecurrence("NONE");
      setRecurrenceDays([]);
      setSubtasks([]);
      setSubtasksDirty(false);
      setNewSubtaskTitle("");
    }

    let cancelled = false;
    void fetch("/api/ml/status")
      .then((res) => (res.ok ? (res.json() as Promise<MlStatusDTO>) : null))
      .then((data) => {
        if (!cancelled && data) setMlStatus(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, editingActivity]);

  // Debounced live ML classification preview while creating an activity
  useEffect(() => {
    if (!open || editingActivity) return;
    const cleanTitle = title.trim();
    if (cleanTitle.length < 2) {
      setPrediction(null);
      setPredicting(false);
      return;
    }

    const controller = new AbortController();
    setPredicting(true);

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch("/api/ml/predict", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: cleanTitle,
            category: category.trim() || undefined,
          }),
          signal: controller.signal,
        });
        if (!res.ok) return;
        const data = (await res.json()) as MlPredictionDTO;
        setPrediction(data);
      } catch {
        // Abort or transient error handled gracefully
      } finally {
        setPredicting(false);
      }
    }, 220);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, editingActivity, title, category]);

  const learnedEstimate = useMemo(
    () => findCategoryEstimateSuggestion(categoryEstimates, category),
    [categoryEstimates, category]
  );

  const allCategorySuggestions = useMemo(
    () =>
      buildCategorySuggestions({
        activities: workspace?.activities,
        categoryBreakdown: workspace?.analytics.categoryBreakdown,
        categoryEstimates,
      }),
    [workspace?.activities, workspace?.analytics.categoryBreakdown, categoryEstimates]
  );

  const filteredCategoryChips = useMemo(() => {
    const query = category.trim().toLowerCase();
    return allCategorySuggestions
      .filter((c) => !query || (c.toLowerCase().includes(query) && c.toLowerCase() !== query))
      .slice(0, 5);
  }, [allCategorySuggestions, category]);

  useEffect(() => {
    if (!open || editingActivity || estimateTouched) return;
    setEstimateMin(learnedEstimate ? learnedEstimate.suggestedMin : 25);
  }, [open, editingActivity, estimateTouched, learnedEstimate]);

  const effectiveType: ActivityType =
    manualType ?? prediction?.predictedType ?? "PRODUCTIVE";
  const isOverriddenInCreate =
    !editingActivity &&
    manualType !== null &&
    prediction !== null &&
    manualType !== prediction.predictedType;
  const isEditedTypeChanged =
    Boolean(editingActivity) &&
    manualType !== null &&
    manualType !== editingActivity?.type;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      setLocalError("Please enter an activity title.");
      return;
    }

    if (recurrence === "WEEKLY" && recurrenceDays.length === 0) {
      setLocalError("Select at least one weekday for a weekly habit.");
      return;
    }

    const cleanTitle = title.trim();
    const cleanCategory = category.trim() || "General";

    const hasConfirmedCreateType = !editingActivity && manualType !== null;
    const mlPreview =
      !editingActivity && prediction?.source === "ml" ? prediction : null;

    const initialDeadlineStr = editingActivity
      ? toLocalDateInputValue(editingActivity.deadline)
      : "";

    const basePayload = {
      title: cleanTitle,
      category: cleanCategory,
      type: editingActivity
        ? effectiveType
        : manualType ?? mlPreview?.predictedType,
      predictedType: hasConfirmedCreateType ? mlPreview?.predictedType : undefined,
      predictionConfidence: hasConfirmedCreateType ? mlPreview?.confidence : undefined,
      estimateMin,
      recurrence,
      recurrenceDays: recurrence === "WEEKLY" ? recurrenceDays : [],
    };

    const subtaskChanges =
      editingActivity && subtasksDirty
        ? diffSubtasks(editingActivity.subtasks ?? [], subtasks)
        : null;

    const ok = editingActivity
      ? await updateActivity(editingActivity.id, {
          ...basePayload,
          ...(priority !== editingActivity.priority ? { priority } : {}),
          ...(deadline !== initialDeadlineStr
            ? { deadline: deadline ? new Date(`${deadline}T23:59:00`).toISOString() : null }
            : {}),
          ...(subtaskChanges ? { subtaskChanges } : {}),
        })
      : await createActivity({
          ...basePayload,
          priority,
          deadline: deadline ? new Date(`${deadline}T23:59:00`).toISOString() : null,
          subtasks,
        });

    if (ok) {
      if (isEditedTypeChanged && editingActivity && manualType) {
        void fetch("/api/ml/feedback", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: cleanTitle,
            category: cleanCategory,
            predictedType: editingActivity.type,
            correctedType: manualType,
          }),
        }).catch(() => {});
      }
      onOpenChange(false);
    }
  }

  const activeMeta = ACTIVITY_TYPE_META[effectiveType];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {editingActivity ? "Edit Activity" : "Add Activity to Rotation"}
          </DialogTitle>
          <DialogDescription>
            {editingActivity
              ? "Update activity details, classification, or focus block estimate."
              : "Enter your task — FLOWSTATE automatically classifies it for you."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="activity-title">Title</Label>
            <Input
              id="activity-title"
              placeholder="e.g. Debug auth API, Morning walk, Buy groceries, Watch movie"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              autoFocus
            />
          </div>

          {/* ML Classification Preview + Quick Override */}
          <div className="space-y-2.5 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Sparkles className="h-3.5 w-3.5 text-primary" />
                <span>
                  {editingActivity
                    ? "Activity Classification"
                    : manualType
                    ? prediction && manualType === prediction.predictedType
                      ? "Confirmed Classification"
                      : "Manual Override"
                    : "ML Auto-Classification"}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {!editingActivity && manualType !== null && (
                  <button
                    type="button"
                    onClick={() => setManualType(null)}
                    className="text-[11px] text-primary hover:underline"
                  >
                    Use Auto
                  </button>
                )}
                <Badge variant={activeMeta.badgeVariant}>{activeMeta.label}</Badge>
              </div>
            </div>

            {!editingActivity && (
              <div className="text-[11px] text-muted-foreground">
                {predicting ? (
                  <span>Analyzing activity title...</span>
                ) : prediction ? (
                  prediction.source === "fallback" ? (
                    <span className="inline-flex items-center gap-1.5 text-amber-300/90">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      ML service offline — defaulting to Productive. Pick below to override.
                    </span>
                  ) : prediction.uncertain ? (
                    <span className="inline-flex items-center gap-1.5 text-amber-300/90">
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      Low confidence ({Math.round(prediction.confidence * 100)}%) — please
                      confirm or override below.
                    </span>
                  ) : (
                    <span>
                      Predicted{" "}
                      <span className="text-foreground">
                        {ACTIVITY_TYPE_META[prediction.predictedType].label}
                      </span>{" "}
                      with {Math.round(prediction.confidence * 100)}% confidence.
                    </span>
                  )
                ) : (
                  <span>
                    Start typing a title to classify as Productive, Restorative,
                    Essential, or Entertainment.
                  </span>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {ACTIVITY_TYPES.map((t) => {
                const selected = effectiveType === t.value;
                return (
                  <button
                    key={t.value}
                    type="button"
                    onClick={() => setManualType(t.value)}
                    className={`flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors ${
                      selected
                        ? "border-primary/60 bg-primary/15 text-foreground"
                        : "border-white/10 bg-background/50 text-muted-foreground hover:border-white/20 hover:text-foreground"
                    }`}
                  >
                    {selected && <Check className="h-3 w-3 text-primary" />}
                    {t.label}
                  </button>
                );
              })}
            </div>

            {(isOverriddenInCreate || isEditedTypeChanged) && (
              <p className="text-[11px] text-purple-300">
                Override recorded — this correction will be saved for future classifier
                training.
              </p>
            )}
            {!editingActivity &&
              manualType !== null &&
              prediction?.source === "ml" &&
              manualType === prediction.predictedType && (
                <p className="text-[11px] text-emerald-300/90">
                  Confirmed — this label will be saved for future classifier training.
                </p>
              )}
            {mlStatus?.online && (
              <p className="text-[11px] text-muted-foreground">
                The model learned from{" "}
                <span className="font-mono font-medium text-emerald-300">
                  {mlStatus.correctionsLearned}
                </span>{" "}
                of your corrections
                {mlStatus.acceptedSamples > 0
                  ? ` (+${mlStatus.acceptedSamples} accepted)`
                  : ""}
                .
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="activity-category">Tag / Sub-label (optional)</Label>
              <Input
                id="activity-category"
                list="flowstate-category-options"
                placeholder="Optional (defaults to General)"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
              />
              {allCategorySuggestions.length > 0 && (
                <datalist id="flowstate-category-options">
                  {allCategorySuggestions.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              )}
              {filteredCategoryChips.length > 0 && (
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {filteredCategoryChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setCategory(chip)}
                      className="rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="activity-priority">Priority</Label>
              <select
                id="activity-priority"
                value={priority}
                onChange={(e) => setPriority(Number(e.target.value))}
                className="flex h-9 w-full rounded-lg border border-border bg-background/80 px-3 py-1.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value={1} className="bg-[#12161c]">
                  Low (1)
                </option>
                <option value={2} className="bg-[#12161c]">
                  Medium (2)
                </option>
                <option value={3} className="bg-[#12161c]">
                  High (3)
                </option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="activity-estimate">Block (min)</Label>
              <Input
                id="activity-estimate"
                type="number"
                min={1}
                max={480}
                value={estimateMin}
                onChange={(e) => {
                  setEstimateTouched(true);
                  setEstimateMin(Number(e.target.value) || 25);
                }}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="activity-deadline">Deadline</Label>
              <Input
                id="activity-deadline"
                type="date"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
              />
            </div>
          </div>

          {learnedEstimate && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/25 bg-primary/[0.06] px-3 py-2 text-[11px] text-emerald-200">
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 shrink-0 text-primary" />
                Learned for <strong className="font-medium">{learnedEstimate.category}</strong>
                : ~{learnedEstimate.avgActualMin}m actual vs {learnedEstimate.avgEstimateMin}m
                est ({learnedEstimate.sampleCount}{" "}
                {learnedEstimate.sampleCount === 1 ? "task" : "tasks"})
              </span>
              {estimateMin !== learnedEstimate.suggestedMin && (
                <button
                  type="button"
                  onClick={() => {
                    setEstimateTouched(true);
                    setEstimateMin(learnedEstimate.suggestedMin);
                  }}
                  className="font-medium text-primary hover:underline"
                >
                  Use {learnedEstimate.suggestedMin}m
                </button>
              )}
            </div>
          )}

          {/* Recurring Schedule / Habit */}
          <div className="space-y-2 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                <Repeat className="h-3.5 w-3.5 text-primary" />
                Habit Schedule
              </span>
              {recurrence !== "NONE" && (
                <span className="text-[11px] text-primary">
                  {formatRecurrenceLabel(recurrence, recurrenceDays)}
                </span>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: "NONE", label: "One-time" },
                  { id: "DAILY", label: "Daily" },
                  { id: "WEEKLY", label: "Weekly" },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setRecurrence(opt.id);
                    if (opt.id === "WEEKLY" && recurrenceDays.length === 0) {
                      setRecurrenceDays([1, 3, 5]);
                    }
                  }}
                  className={`rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors ${
                    recurrence === opt.id
                      ? "border-primary/60 bg-primary/15 text-foreground"
                      : "border-white/10 bg-background/50 text-muted-foreground hover:border-white/20 hover:text-foreground"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {recurrence === "WEEKLY" && (
              <div className="flex items-center justify-between gap-1 pt-1">
                {WEEKDAY_OPTIONS.map((wd) => {
                  const selected = recurrenceDays.includes(wd.day);
                  return (
                    <button
                      key={wd.day}
                      type="button"
                      onClick={() =>
                        setRecurrenceDays((prev) =>
                          prev.includes(wd.day)
                            ? prev.filter((d) => d !== wd.day)
                            : [...prev, wd.day]
                        )
                      }
                      className={`flex-1 rounded-md border py-1 text-[11px] font-medium transition-colors ${
                        selected
                          ? "border-primary/60 bg-primary/20 text-emerald-300"
                          : "border-white/10 bg-background/40 text-muted-foreground hover:text-foreground"
                      }`}
                    >
                      {wd.short}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Subtasks / Checklist */}
          <div className="space-y-2 rounded-xl border border-white/[0.08] bg-white/[0.02] p-3">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                <ListChecks className="h-3.5 w-3.5 text-primary" />
                Checklist ({subtasks.length})
              </span>
            </div>
            {subtasks.length > 0 && (
              <div className="max-h-28 space-y-1.5 overflow-y-auto pr-1">
                {subtasks.map((st, idx) => (
                  <div
                    key={st.id ?? `${st.title}-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-md border border-white/[0.06] bg-background/50 px-2.5 py-1 text-xs"
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={st.completed}
                        onChange={(e) => {
                          setSubtasksDirty(true);
                          setSubtasks((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, completed: e.target.checked } : item
                            )
                          );
                        }}
                        className="h-3.5 w-3.5 rounded border-white/20 accent-emerald-500"
                      />
                      <span
                        className={`truncate ${
                          st.completed ? "text-zinc-500 line-through" : "text-foreground"
                        }`}
                      >
                        {st.title}
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setSubtasksDirty(true);
                        setSubtasks((prev) => prev.filter((_, i) => i !== idx));
                      }}
                      className="text-muted-foreground hover:text-red-400"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="flex items-center gap-1.5">
              <Input
                value={newSubtaskTitle}
                onChange={(e) => setNewSubtaskTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const clean = newSubtaskTitle.trim();
                    if (clean) {
                      setSubtasksDirty(true);
                      setSubtasks((prev) => [...prev, { title: clean, completed: false }]);
                      setNewSubtaskTitle("");
                    }
                  }
                }}
                placeholder="Add step (e.g. Write unit tests)"
                className="h-8 flex-1 text-xs"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-2.5"
                onClick={() => {
                  const clean = newSubtaskTitle.trim();
                  if (clean) {
                    setSubtasksDirty(true);
                    setSubtasks((prev) => [...prev, { title: clean, completed: false }]);
                    setNewSubtaskTitle("");
                  }
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </Button>
            </div>
          </div>

          {localError && <p className="text-xs text-red-400">{localError}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {editingActivity ? "Save Changes" : "Add to Queue"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
