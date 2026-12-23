import type { ActivityType } from "@/types/flowstate";

export function formatCountdown(ms: number): string {
  const safe = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export function formatDurationCompact(ms: number): string {
  const totalMin = Math.floor(Math.max(0, ms) / 60000);
  if (totalMin < 1) {
    const secs = Math.floor(Math.max(0, ms) / 1000);
    return `${secs}s`;
  }
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export const ACTIVITY_TYPE_META: Record<
  ActivityType,
  { label: string; badgeVariant: "default" | "secondary" | "warning" | "sky"; dotClass: string }
> = {
  PRODUCTIVE: {
    label: "Productive",
    badgeVariant: "default",
    dotClass: "bg-emerald-400",
  },
  RESTORATIVE: {
    label: "Restorative",
    badgeVariant: "secondary",
    dotClass: "bg-purple-400",
  },
  ESSENTIAL: {
    label: "Essential",
    badgeVariant: "sky",
    dotClass: "bg-sky-400",
  },
  ENTERTAINMENT: {
    label: "Entertainment",
    badgeVariant: "warning",
    dotClass: "bg-amber-400",
  },
};

export function priorityLabel(priority: number): string {
  if (priority >= 3) return "High";
  if (priority === 2) return "Medium";
  return "Low";
}

const DEFAULT_CATEGORIES = [
  "Engineering",
  "Deep Work",
  "Health",
  "Reading",
  "Writing",
  "Admin",
];

/** Builds a case-insensitive deduplicated list of categories for autocomplete. */
export function buildCategorySuggestions(params: {
  activities?: Array<{ category: string }>;
  categoryBreakdown?: Array<{ category: string }>;
  categoryEstimates?: Array<{ category: string }>;
}): string[] {
  const seen = new Set<string>();
  const list: string[] = [];

  const pushUnique = (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (key === "general" || seen.has(key)) return;
    seen.add(key);
    list.push(clean);
  };

  for (const a of params.activities ?? []) pushUnique(a.category);
  for (const c of params.categoryEstimates ?? []) pushUnique(c.category);
  for (const c of params.categoryBreakdown ?? []) pushUnique(c.category);
  for (const d of DEFAULT_CATEGORIES) pushUnique(d);

  return list;
}
