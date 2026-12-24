import { NextResponse } from "next/server";
import { apiErrorResponse, parseJsonBody } from "@/lib/api-error";
import { requireWriter } from "@/lib/current-user";
import { mlFeedbackSchema } from "@/lib/schemas";
import { submitClassificationFeedback } from "@/services/ml-classifier-service";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    await requireWriter();
    const body = await parseJsonBody(req, mlFeedbackSchema);

    const result = await submitClassificationFeedback({
      title: body.title,
      context: body.category,
      predictedType: body.predictedType,
      correctedType: body.correctedType,
      confidence: body.confidence,
      isCorrection: body.isCorrection,
    });

    return NextResponse.json(result);
  } catch (err) {
    return apiErrorResponse(err);
  }
}
