import { NextResponse } from "next/server";
import { apiErrorResponse, parseJsonBody } from "@/lib/api-error";
import { createActivitySchema } from "@/lib/schemas";
import { createActivity, listActivities } from "@/services/activity-service";
import { getWorkspaceState } from "@/services/analytics-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const activities = await listActivities();
    return NextResponse.json({ activities });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(req: Request) {
  try {
    const body = await parseJsonBody(req, createActivitySchema);
    const activity = await createActivity(body);
    const state = await getWorkspaceState();
    return NextResponse.json({ activity, state }, { status: 201 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
