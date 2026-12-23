import { NextResponse } from "next/server";
import { apiErrorResponse, parseJsonBody } from "@/lib/api-error";
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  createSessionToken,
  getAuthConfig,
} from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { verifyPassword } from "@/lib/password";
import { loginSchema } from "@/lib/schemas";
import {
  clearLoginAttempts,
  clientAddress,
  registerLoginAttempt,
} from "@/services/login-throttle-service";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const config = getAuthConfig();
    if (!config) throw new AppError("Login has not been set up on this server yet.", 503);

    const { password } = await parseJsonBody(req, loginSchema);
    const address = clientAddress(req.headers);

    const waitSeconds = await registerLoginAttempt(address, config.sessionSecret);
    if (waitSeconds !== null) {
      const minutes = Math.ceil(waitSeconds / 60);
      return NextResponse.json(
        {
          error: `Too many attempts. Try again in ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`,
        },
        { status: 429, headers: { "Retry-After": String(waitSeconds) } }
      );
    }

    if (!(await verifyPassword(password, config.passwordHash))) {
      throw new AppError("That password isn't right.", 401);
    }
    await clearLoginAttempts(address, config.sessionSecret);

    const res = NextResponse.json({ ok: true });
    res.cookies.set(SESSION_COOKIE, await createSessionToken(config), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: SESSION_MAX_AGE_SECONDS,
    });
    return res;
  } catch (err) {
    return apiErrorResponse(err);
  }
}
