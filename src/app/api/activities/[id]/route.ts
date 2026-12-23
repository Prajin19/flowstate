import { NextResponse } from "next/server";
import { apiErrorResponse, parseJsonBody } from "@/lib/api-error";
import { updateActivityBodySchema } from "@/lib/schemas";
import {
  deleteActivity,
  restoreActivity,
  updateActivity,
} from "@/services/activity-service";
import { getWorkspaceState } from "@/services/analytics-service";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = await parseJsonBody(req, updateActivityBodySchema);
    const activity =
      body.restore === true
        ? await restoreActivity(id)
        : await updateActivity(id, body);
    const state = await getWorkspaceState();
    return NextResponse.json({ activity, state });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    await deleteActivity(id);
    const state = await getWorkspaceState();
    return NextResponse.json({ ok: true, state });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
