import { NextResponse } from "next/server";
import { apiErrorResponse, parseJsonBody } from "@/lib/api-error";
import { requireUser, requireWriter } from "@/lib/current-user";
import { timerActionSchema } from "@/lib/schemas";
import { getWorkspaceState } from "@/services/analytics-service";
import {
  completeTimerSession,
  getTimerSnapshot,
  pauseTimer,
  resetTimer,
  setTimerDuration,
  startTimer,
} from "@/services/timer-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await requireUser();
    const timer = await getTimerSnapshot(user.id);
    return NextResponse.json({ timer });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireWriter();
    const body = await parseJsonBody(req, timerActionSchema);

    let sessionId: string | null = null;
    let committedMs = 0;
    let blockDurationMs = 0;
    let xpEarned = 0;
    let completed = false;

    switch (body.action) {
      case "start":
        await startTimer(user.id, body.activityId, body.durationMs);
        break;
      case "pause":
        await pauseTimer(user.id);
        break;
      case "reset":
        await resetTimer(user.id);
        break;
      case "setDuration":
        await setTimerDuration(user.id, body.durationMs);
        break;
      case "completeSession": {
        const res = await completeTimerSession(user.id);
        sessionId = res.sessionId;
        committedMs = res.committedMs;
        blockDurationMs = res.blockDurationMs;
        xpEarned = res.xpEarned;
        completed = res.completed;
        break;
      }
    }

    const state = await getWorkspaceState(user.id);
    return NextResponse.json({
      sessionId,
      committedMs,
      blockDurationMs,
      xpEarned,
      completed,
      state,
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
