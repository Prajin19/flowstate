import { NextResponse } from "next/server";
import { apiErrorResponse, parseJsonBody } from "@/lib/api-error";
import { requireWriter } from "@/lib/current-user";
import { sessionNoteSchema } from "@/lib/schemas";
import { getWorkspaceState } from "@/services/analytics-service";
import { updateSessionNote } from "@/services/review-service";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireWriter();
    const { id } = await context.params;
    const body = await parseJsonBody(req, sessionNoteSchema);
    const session = await updateSessionNote(user.id, id, body.note);
    const state = await getWorkspaceState(user.id);
    return NextResponse.json({ session, state });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
