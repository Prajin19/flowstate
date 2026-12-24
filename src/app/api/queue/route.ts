import { NextResponse } from "next/server";
import { apiErrorResponse, parseJsonBody } from "@/lib/api-error";
import { requireWriter } from "@/lib/current-user";
import { queueActionSchema } from "@/lib/schemas";
import { getWorkspaceState } from "@/services/analytics-service";
import {
  completeCurrentActivity,
  pauseQueuedActivity,
  prioritizeQueue,
  reorderQueuedActivity,
  resumePausedActivity,
  rotateQueue,
  smartRotateQueue,
  syncRecurringActivities,
} from "@/services/queue-service";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const user = await requireWriter();
    const body = await parseJsonBody(req, queueActionSchema);

    switch (body.action) {
      case "rotate":
        await rotateQueue(user.id);
        break;
      case "smartRotate":
        await smartRotateQueue(user.id);
        break;
      case "prioritize":
        await prioritizeQueue(user.id);
        break;
      case "syncRecurring":
        await syncRecurringActivities(user.id);
        break;
      case "complete":
        await completeCurrentActivity(user.id);
        break;
      case "pause":
        await pauseQueuedActivity(user.id, body.id);
        break;
      case "resume":
        await resumePausedActivity(user.id, body.id);
        break;
      case "reorder":
        await reorderQueuedActivity(user.id, body.id, body.newIndex);
        break;
    }

    const state = await getWorkspaceState(user.id);
    return NextResponse.json({ state });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
