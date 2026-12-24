import { NextResponse } from "next/server";
import { apiErrorResponse, parseJsonBody } from "@/lib/api-error";
import { requireWriter } from "@/lib/current-user";
import { profileUpdateSchema } from "@/lib/schemas";
import {
  getWorkspaceState,
  updateProfileSettings,
} from "@/services/analytics-service";

export const dynamic = "force-dynamic";

export async function PATCH(req: Request) {
  try {
    const user = await requireWriter();
    const body = await parseJsonBody(req, profileUpdateSchema);

    await updateProfileSettings(user.id, {
      dailyGoal: body.dailyGoal,
      timezone: body.timezone,
    });
    const state = await getWorkspaceState(user.id);
    return NextResponse.json({ state });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
