"use client";

import { useEffect, useMemo, useState } from "react";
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
import { userScopedKey } from "@/lib/active-user";
import { useFlowstateStore } from "@/stores/flowstate-store";

interface GoalDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  currentGoal: number;
  currentTimezone: string;
}

const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Australia/Sydney",
  "UTC",
];

export function GoalDialog({
  open,
  onOpenChange,
  currentGoal,
  currentTimezone,
}: GoalDialogProps) {
  const updateProfile = useFlowstateStore((s) => s.updateProfile);
  const busy = useFlowstateStore((s) => s.busy);
  const [goal, setGoal] = useState(currentGoal);
  const [timezone, setTimezone] = useState(currentTimezone);

  const browserTz = useMemo(() => {
    if (typeof Intl === "undefined") return "UTC";
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  }, []);

  const timezoneOptions = useMemo(() => {
    const set = new Set([currentTimezone, browserTz, ...COMMON_TIMEZONES]);
    return Array.from(set).filter(Boolean);
  }, [currentTimezone, browserTz]);

  useEffect(() => {
    if (open) {
      setGoal(currentGoal);
      setTimezone(currentTimezone);
    }
  }, [open, currentGoal, currentTimezone]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (typeof window !== "undefined") {
      if (timezone === "UTC") {
        window.localStorage.setItem(userScopedKey("flowstate_tz_manual"), "1");
      } else {
        window.localStorage.removeItem(userScopedKey("flowstate_tz_manual"));
      }
    }
    const ok = await updateProfile({ dailyGoal: goal, timezone });
    if (ok) onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Daily Focus Target &amp; Timezone</DialogTitle>
          <DialogDescription>
            Set your daily focus goal and local timezone for streaks and heatmaps.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="daily-goal-input">Daily target (minutes)</Label>
            <Input
              id="daily-goal-input"
              type="number"
              min={10}
              max={720}
              value={goal}
              onChange={(e) => setGoal(Number(e.target.value) || 60)}
            />
            <div className="flex gap-2">
              {[30, 60, 90, 120, 180].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setGoal(preset)}
                  className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                >
                  {preset}m
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="profile-timezone-select">Timezone</Label>
              {browserTz && browserTz !== timezone && (
                <button
                  type="button"
                  onClick={() => setTimezone(browserTz)}
                  className="text-[11px] text-primary hover:underline"
                >
                  Use {browserTz}
                </button>
              )}
            </div>
            <select
              id="profile-timezone-select"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="flex h-9 w-full rounded-lg border border-border bg-background/80 px-3 py-1.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {timezoneOptions.map((tz) => (
                <option key={tz} value={tz} className="bg-[#12161c]">
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              Save Settings
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
