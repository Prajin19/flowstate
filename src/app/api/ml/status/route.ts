import { NextResponse } from "next/server";
import { apiErrorResponse } from "@/lib/api-error";
import { getMlModelStatus } from "@/services/ml-classifier-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const status = await getMlModelStatus();
    return NextResponse.json(status);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
