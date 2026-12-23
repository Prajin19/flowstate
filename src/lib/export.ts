import type { ActivityType, QueueStatus, RecurrenceRule } from "@prisma/client";

export interface ExportActivityRow {
  id: string;
  title: string;
  category: string;
  type: ActivityType;
  priority: number;
  estimateMin: number;
  deadline: string | null;
  status: QueueStatus;
  totalMs: number;
  rotateCount: number;
  recurrence: RecurrenceRule;
  recurrenceDays: number[];
  habitStreak: number;
  archivedAt: string | null;
  createdAt: string;
}

export interface ExportSessionRow {
  id: string;
  activityId: string;
  activityTitle: string;
  activityCategory: string;
  activityType: ActivityType;
  estimateMin: number;
  startedAt: string;
  endedAt: string | null;
  durationMs: number;
  note: string | null;
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const raw = String(value);
  // Neutralize spreadsheet formula injection on string cells without altering numeric fields.
  const str =
    typeof value !== "number" && (/^[=+\-@\t\r]/.test(raw) || /^[ ]+[=+\-@]/.test(raw))
      ? `'${raw}`
      : raw;
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildSessionsCsv(sessions: ExportSessionRow[]): string {
  const headers = [
    "sessionId",
    "activityId",
    "activityTitle",
    "category",
    "type",
    "estimateMin",
    "startedAt",
    "endedAt",
    "durationMs",
    "durationMin",
    "note",
  ];

  const lines = [headers.join(",")];
  for (const s of sessions) {
    lines.push(
      [
        escapeCsvCell(s.id),
        escapeCsvCell(s.activityId),
        escapeCsvCell(s.activityTitle),
        escapeCsvCell(s.activityCategory),
        escapeCsvCell(s.activityType),
        escapeCsvCell(s.estimateMin),
        escapeCsvCell(s.startedAt),
        escapeCsvCell(s.endedAt),
        escapeCsvCell(s.durationMs),
        escapeCsvCell(Math.round((s.durationMs / 60_000) * 100) / 100),
        escapeCsvCell(s.note),
      ].join(",")
    );
  }
  return `${lines.join("\n")}\n`;
}

export function buildWorkspaceExportPayload(params: {
  exportedAt?: string;
  profile: { xp: number; level: number; dailyGoal: number; timezone: string };
  activities: ExportActivityRow[];
  sessions: ExportSessionRow[];
}) {
  return {
    exportedAt: params.exportedAt ?? new Date().toISOString(),
    profile: params.profile,
    activities: params.activities,
    sessions: params.sessions,
  };
}
