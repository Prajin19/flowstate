import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/lib/api-error";
import { getWorkspaceState } from "@/services/analytics-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const state = await getWorkspaceState();
    return NextResponse.json(state, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
