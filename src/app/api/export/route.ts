import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/lib/api-error";
import { requireExporter } from "@/lib/current-user";
import { ValidationError } from "@/lib/errors";
import { buildSessionsCsv, buildWorkspaceExportPayload } from "@/lib/export";
import { prisma } from "@/lib/prisma";
import { isoDateInTimeZone, normalizeTimeZone } from "@/lib/timezone";
import * as rewards from "@/services/rewards";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireExporter();
    const url = new URL(req.url);
    const format = (url.searchParams.get("format") ?? "json").toLowerCase();
    if (format !== "json" && format !== "csv") {
      throw new ValidationError("format query parameter must be 'json' or 'csv'");
    }

    const [profile, activities, sessions] = await Promise.all([
      prisma.profile.findUnique({ where: { userId: user.id } }),
      prisma.activity.findMany({
        where: { userId: user.id },
        orderBy: [{ status: "asc" }, { position: "asc" }, { createdAt: "asc" }],
      }),
      prisma.session.findMany({
        where: { userId: user.id },
        orderBy: { startedAt: "desc" },
        include: {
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
    ]);

    const xp = profile?.xp ?? 0;
    const dailyGoal = profile?.dailyGoal ?? 60;
    const timezone = normalizeTimeZone(profile?.timezone);
    const dateStamp = isoDateInTimeZone(new Date(), timezone);

    const exportSessions = sessions.map((s) => ({
      id: s.id,
      activityId: s.activityId,
      activityTitle: s.activity.title,
      activityCategory: s.activity.category,
      activityType: s.activity.type,
      estimateMin: s.activity.estimateMin,
      startedAt: s.startedAt.toISOString(),
      endedAt: s.endedAt ? s.endedAt.toISOString() : null,
      durationMs: s.durationMs,
      note: s.note ?? null,
    }));

    if (format === "csv") {
      const csv = buildSessionsCsv(exportSessions);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="flowstate-sessions-${dateStamp}.csv"`,
        },
      });
    }

    const payload = buildWorkspaceExportPayload({
      profile: {
        xp,
        level: rewards.levelFromXp(xp),
        dailyGoal,
        timezone,
      },
      activities: activities.map((a) => ({
        id: a.id,
        title: a.title,
        category: a.category,
        type: a.type,
        priority: a.priority,
        estimateMin: a.estimateMin,
        deadline: a.deadline ? a.deadline.toISOString() : null,
        status: a.status,
        totalMs: a.totalMs,
        rotateCount: a.rotateCount,
        recurrence: a.recurrence,
        recurrenceDays: a.recurrenceDays,
        habitStreak: a.habitStreak,
        archivedAt: a.archivedAt ? a.archivedAt.toISOString() : null,
        createdAt: a.createdAt.toISOString(),
      })),
      sessions: exportSessions,
    });

    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="flowstate-export-${dateStamp}.json"`,
      },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
