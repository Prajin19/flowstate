"use client";

import { memo, useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Flame,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  Repeat,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  ACTIVITY_TYPE_META,
  formatDurationCompact,
  priorityLabel,
} from "@/lib/format";
import { formatRecurrenceLabel } from "@/lib/habits";
import { useFlowstateStore } from "@/stores/flowstate-store";
import type { ActivityDTO } from "@/types/flowstate";

interface ActivityQueueProps {
  activities: ActivityDTO[];
  onAddActivity: () => void;
  onEditActivity: (activity: ActivityDTO) => void;
}

type QueueTab = "QUEUED" | "PAUSED" | "COMPLETED";

export const ActivityQueue = memo(function ActivityQueue({
  activities,
  onAddActivity,
  onEditActivity,
}: ActivityQueueProps) {
  const [tab, setTab] = useState<QueueTab>("QUEUED");
  const [confirmArchiveId, setConfirmArchiveId] = useState<string | null>(null);
  const busy = useFlowstateStore((s) => s.busy);
  const queueAction = useFlowstateStore((s) => s.queueAction);
  const deleteActivity = useFlowstateStore((s) => s.deleteActivity);

  useEffect(() => {
    if (!confirmArchiveId) return;
    const id = window.setTimeout(() => setConfirmArchiveId(null), 3500);
    return () => window.clearTimeout(id);
  }, [confirmArchiveId]);

  const { queued, paused, completed } = useMemo(
    () => ({
      queued: activities.filter((a) => a.status === "QUEUED"),
      paused: activities.filter((a) => a.status === "PAUSED"),
      completed: activities.filter((a) => a.status === "COMPLETED"),
    }),
    [activities]
  );

  const visibleList =
    tab === "QUEUED" ? queued : tab === "PAUSED" ? paused : completed;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3 space-y-0 pb-4">
        <div>
          <CardTitle>Activity Rotation Queue</CardTitle>
          <CardDescription>
            Item #1 is active on stage. Reorder, pause, or cycle anytime.
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          {queued.length > 1 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              title="Order queue by deadline, priority, idle time & energy balance"
              onClick={() => void queueAction("prioritize")}
            >
              <Sparkles className="h-3.5 w-3.5 text-primary" />
              Smart Balance
            </Button>
          )}
          <Button type="button" size="sm" onClick={onAddActivity}>
            <Plus className="h-3.5 w-3.5" />
            Add Activity
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Status Filter Tabs */}
        <div className="flex items-center gap-1 rounded-lg border border-white/[0.06] bg-background/60 p-1">
          {(
            [
              { id: "QUEUED", label: `Queue (${queued.length})` },
              { id: "PAUSED", label: `Paused (${paused.length})` },
              { id: "COMPLETED", label: `Completed (${completed.length})` },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                tab === item.id
                  ? "bg-white/[0.08] text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* List */}
        {visibleList.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/10 py-10 text-center text-xs text-muted-foreground">
            {tab === "QUEUED" && "No queued activities. Add one to begin rotating."}
            {tab === "PAUSED" && "No paused activities."}
            {tab === "COMPLETED" && "No completed activities yet."}
          </div>
        ) : (
          <div className="space-y-2">
            {visibleList.map((item, idx) => {
              const typeMeta = ACTIVITY_TYPE_META[item.type];
              const isCurrent = tab === "QUEUED" && idx === 0;

              return (
                <div
                  key={item.id}
                  className={`group flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-3 transition-colors ${
                    isCurrent
                      ? "border-primary/40 bg-primary/[0.06]"
                      : "border-white/[0.06] bg-white/[0.02] hover:border-white/15"
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <div
                      className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-md font-mono text-xs font-semibold ${
                        isCurrent
                          ? "bg-primary text-primary-foreground"
                          : "bg-white/[0.06] text-muted-foreground"
                      }`}
                    >
                      {tab === "QUEUED" ? idx + 1 : tab === "PAUSED" ? "P" : "✓"}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-medium text-foreground">
                          {item.title}
                        </span>
                        {isCurrent && (
                          <Badge variant="default" className="text-[10px]">
                            Current
                          </Badge>
                        )}
                        {formatRecurrenceLabel(item.recurrence, item.recurrenceDays) && (
                          <Badge variant="outline" className="gap-1 text-[10px] text-emerald-300/90">
                            <Repeat className="h-2.5 w-2.5" />
                            {formatRecurrenceLabel(item.recurrence, item.recurrenceDays)}
                          </Badge>
                        )}
                        {item.habitStreak > 0 && (
                          <Badge variant="outline" className="gap-1 text-[10px] text-amber-300">
                            <Flame className="h-2.5 w-2.5" />
                            {item.habitStreak}
                          </Badge>
                        )}
                        {item.subtasks.length > 0 && (
                          <Badge variant="outline" className="font-mono text-[10px] text-zinc-300">
                            {item.subtasks.filter((s) => s.completed).length}/{item.subtasks.length} steps
                          </Badge>
                        )}
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <span className={`h-1.5 w-1.5 rounded-full ${typeMeta.dotClass}`} />
                          {typeMeta.label}
                        </span>
                        <span>·</span>
                        <span>{item.category}</span>
                        <span>·</span>
                        <span>{item.estimateMin}m block</span>
                        <span>·</span>
                        <span>{priorityLabel(item.priority)}</span>
                        {item.deadline && (
                          <>
                            <span>·</span>
                            <span>
                              Due{" "}
                              {new Date(item.deadline).toLocaleDateString("en-US", {
                                month: "short",
                                day: "numeric",
                              })}
                            </span>
                          </>
                        )}
                        {item.status === "COMPLETED" && item.habitNextDueDay && (
                          <>
                            <span>·</span>
                            <span className="text-sky-300/90">
                              Returns {item.habitNextDueDay}
                            </span>
                          </>
                        )}
                        {item.totalMs > 0 && (
                          <>
                            <span>·</span>
                            <span className="text-emerald-300/90">
                              {formatDurationCompact(item.totalMs)} logged
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Row Actions */}
                  <div className="flex items-center gap-1">
                    {tab === "QUEUED" && (
                      <>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          disabled={busy || idx === 0}
                          title="Move up"
                          onClick={() =>
                            queueAction("reorder", { id: item.id, newIndex: idx - 1 })
                          }
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          disabled={busy || idx === queued.length - 1}
                          title="Move down"
                          onClick={() =>
                            queueAction("reorder", { id: item.id, newIndex: idx + 1 })
                          }
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-7 w-7"
                          disabled={busy}
                          title="Pause activity"
                          onClick={() => queueAction("pause", { id: item.id })}
                        >
                          <PauseCircle className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}

                    {tab === "PAUSED" && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        disabled={busy}
                        onClick={() => queueAction("resume", { id: item.id })}
                      >
                        <PlayCircle className="h-3.5 w-3.5 text-primary" />
                        Resume
                      </Button>
                    )}

                    {tab === "COMPLETED" && (
                      <CheckCircle2 className="mr-1 h-4 w-4 text-primary/70" />
                    )}

                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7"
                      disabled={busy}
                      title="Edit activity"
                      onClick={() => onEditActivity(item)}
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </Button>

                    {confirmArchiveId === item.id ? (
                      <div className="flex items-center gap-1">
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          className="h-7 px-2 text-[11px]"
                          disabled={busy}
                          onClick={() => {
                            setConfirmArchiveId(null);
                            void deleteActivity(item.id);
                          }}
                        >
                          Remove
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-1.5 text-[11px]"
                          onClick={() => setConfirmArchiveId(null)}
                        >
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 hover:text-red-400"
                        disabled={busy}
                        title="Remove activity (preserves history)"
                        onClick={() => setConfirmArchiveId(item.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
});
