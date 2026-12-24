import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/lib/api-error";
import { requireUser } from "@/lib/current-user";
import { getMlModelStatus } from "@/services/ml-classifier-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireUser();
    const status = await getMlModelStatus();
    return NextResponse.json(status);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
