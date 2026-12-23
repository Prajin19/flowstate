import { NextResponse } from "next/server";
import { apiErrorResponse, parseJsonBody } from "@/lib/api-error";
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
    const body = await parseJsonBody(req, queueActionSchema);

    switch (body.action) {
      case "rotate":
        await rotateQueue();
        break;
      case "smartRotate":
        await smartRotateQueue();
        break;
      case "prioritize":
        await prioritizeQueue();
        break;
      case "syncRecurring":
        await syncRecurringActivities();
        break;
      case "complete":
        await completeCurrentActivity();
        break;
      case "pause":
        await pauseQueuedActivity(body.id);
        break;
      case "resume":
        await resumePausedActivity(body.id);
        break;
      case "reorder":
        await reorderQueuedActivity(body.id, body.newIndex);
        break;
    }

    const state = await getWorkspaceState();
    return NextResponse.json({ state });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
