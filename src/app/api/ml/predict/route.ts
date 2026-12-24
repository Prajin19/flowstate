import { NextResponse } from "next/server";
import { apiErrorResponse, parseJsonBody } from "@/lib/api-error";
import { requireWriter } from "@/lib/current-user";
import { mlPredictSchema } from "@/lib/schemas";
import { predictActivityType } from "@/services/ml-classifier-service";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    await requireWriter();
    const body = await parseJsonBody(req, mlPredictSchema);
    const prediction = await predictActivityType(body.title, body.category);
    return NextResponse.json(prediction);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
