import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE_PREFIX } from "@/lib/auth-config";
import { isTrustedRequest } from "@/lib/request-origin";
import { safeNextPath } from "@/lib/safe-path";

/** Everything not listed here needs a login, so new pages and routes are locked by default. */
const PUBLIC_PATHS = new Set([
  "/login",
  "/signup",
  "/privacy",
  "/api/health",
  "/manifest.webmanifest",
  "/sw.js",
  "/icon.svg",
  "/icon-192.png",
  "/icon-512.png",
]);

/**
 * A quick first check: it only looks for a session cookie. `requireUser` and `requirePageUser`
 * check the session itself, so passing this doesn't give access to anything.
 */
export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  if (!isTrustedRequest(req.method, req.headers)) {
    return NextResponse.json(
      { error: "This request did not come from FLOWSTATE." },
      { status: 403 }
    );
  }

  if (PUBLIC_PATHS.has(pathname) || pathname.startsWith("/api/auth/")) return NextResponse.next();
  if (getSessionCookie(req, { cookiePrefix: AUTH_COOKIE_PREFIX })) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  }

  const loginUrl = new URL("/login", req.url);
  const next = safeNextPath(`${pathname}${search}`);
  if (next !== "/") loginUrl.searchParams.set("next", next);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  // Build files contain no personal data, and the login page needs them.
  matcher: ["/((?!_next/static/).*)"],
};
