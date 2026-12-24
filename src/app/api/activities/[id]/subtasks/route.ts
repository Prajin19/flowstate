import { NextResponse } from "next/server";
import { apiErrorResponse, parseJsonBody } from "@/lib/api-error";
import { requireWriter } from "@/lib/current-user";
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
    const user = await requireWriter();
    const body = await parseJsonBody(req, subtaskActionSchema);
    const { id: activityId } = await context.params;

    switch (body.action) {
      case "add":
        await addSubtask(user.id, activityId, body.title);
        break;
      case "toggle":
        await toggleSubtask(user.id, activityId, body.subtaskId, body.completed);
        break;
      case "delete":
        await deleteSubtask(user.id, activityId, body.subtaskId);
        break;
    }

    const state = await getWorkspaceState(user.id);
    return NextResponse.json({ state });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
