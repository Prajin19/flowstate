import { NextResponse } from "next/server";
import { apiErrorResponse, parseJsonBody } from "@/lib/api-error";
import { subtaskActionSchema } from "@/lib/schemas";
import {
  addSubtask,
  deleteSubtask,
  toggleSubtask,
} from "@/services/activity-service";
import { getWorkspaceState } from "@/services/analytics-service";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const body = await parseJsonBody(req, subtaskActionSchema);
    const { id: activityId } = await context.params;

    switch (body.action) {
      case "add":
        await addSubtask(activityId, body.title);
        break;
      case "toggle":
        await toggleSubtask(activityId, body.subtaskId, body.completed);
        break;
      case "delete":
        await deleteSubtask(activityId, body.subtaskId);
        break;
    }

    const state = await getWorkspaceState();
    return NextResponse.json({ state });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
