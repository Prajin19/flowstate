import { NextResponse } from "next/server";
import { ZodError, type z } from "zod";
import { AppError, LimitError, ValidationError } from "@/lib/errors";

const GENERIC_ERROR = "Something went wrong on the server. Please try again.";

/** Logs the real error on the server and returns text that is safe to show a visitor. */
export function publicErrorMessage(err: unknown): string {
  if (err instanceof AppError) return err.message;
  console.error(err);
  return GENERIC_ERROR;
}

export function apiErrorResponse(err: unknown) {
  if (err instanceof AppError) {
    return NextResponse.json(
      { error: err.message },
      {
        status: err.status,
        headers:
          err instanceof LimitError ? { "Retry-After": String(err.retryAfterSeconds) } : undefined,
      }
    );
  }

  if (err instanceof ZodError) {
    const message = err.issues
      .map((issue) =>
        issue.path.length > 0
          ? `${issue.path.join(".")}: ${issue.message}`
          : issue.message
      )
      .join("; ");
    return NextResponse.json(
      { error: message || "Invalid request payload" },
      { status: 400 }
    );
  }

  return NextResponse.json({ error: publicErrorMessage(err) }, { status: 500 });
}

export async function parseJsonBody<T extends z.ZodTypeAny>(
  req: Request,
  schema: T
): Promise<z.infer<T>> {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ValidationError("Invalid JSON request body");
  }

  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw parsed.error;
  }
  return parsed.data;
}
