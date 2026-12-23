import { NotFoundError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { normalizeTimeZone } from "@/lib/timezone";
import { buildWeeklyReview } from "@/lib/weekly-review";
import { fetchLearnedCategoryEstimates } from "@/services/analytics-service";
import { bumpWorkspaceVersion, lockTimerSingletons } from "@/services/session-helper";
import type { WeeklyReviewDTO } from "@/types/flowstate";

export async function updateSessionNote(
  sessionId: string,
  rawNote: string
): Promise<{ id: string; note: string | null }> {
  const trimmed = rawNote.trim();
  return prisma.$transaction(async (tx) => {
    await lockTimerSingletons(tx);
    const existing = await tx.session.findUnique({
      where: { id: sessionId },
      select: { id: true },
    });
    if (!existing) {
      throw new NotFoundError(`Session ${sessionId} not found`);
    }

    const updated = await tx.session.update({
      where: { id: sessionId },
      data: { note: trimmed.length > 0 ? trimmed : null },
      select: { id: true, note: true },
    });
    await bumpWorkspaceVersion(tx);
    return updated;
  });
}

/**
 * Loads the trailing 7-day weekly review in the user's configured timezone (read-only).
 */
export async function getWeeklyReview(): Promise<WeeklyReviewDTO> {
  const now = new Date();
  // 9-day UTC buffer ensures full 7 local calendar days across any UTC-12..UTC+14 timezone.
  const cutoff = new Date(now.getTime() - 9 * 24 * 60 * 60 * 1000);

  const [profile, sessionRows, rotatedActivities, categoryEstimates] = await Promise.all([
    prisma.profile.findUnique({ where: { id: 1 } }),
    prisma.session.findMany({
      where: { startedAt: { gte: cutoff } },
      orderBy: { startedAt: "desc" },
      select: {
        id: true,
        activityId: true,
        startedAt: true,
        durationMs: true,
        note: true,
        activity: {
          select: {
            title: true,
            category: true,
            type: true,
            estimateMin: true,
          },
        },
      },
    }),
    prisma.activity.findMany({
      where: {
        archivedAt: null,
        rotateCount: { gt: 0 },
      },
      orderBy: [{ rotateCount: "desc" }, { totalMs: "desc" }],
      take: 6,
      select: {
        id: true,
        title: true,
        category: true,
        type: true,
        status: true,
        rotateCount: true,
        totalMs: true,
        estimateMin: true,
      },
    }),
    fetchLearnedCategoryEstimates(),
  ]);

  return buildWeeklyReview({
    sessions: sessionRows.map((s) => ({
      id: s.id,
      activityId: s.activityId,
      activityTitle: s.activity.title,
      activityCategory: s.activity.category,
      activityType: s.activity.type,
      activityEstimateMin: s.activity.estimateMin,
      startedAt: s.startedAt,
      durationMs: s.durationMs,
      note: s.note,
    })),
    rotatedActivities,
    categoryEstimates,
    timezone: normalizeTimeZone(profile?.timezone),
    now,
  });
}
